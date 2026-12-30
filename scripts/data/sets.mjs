/**
 * Saved sets: a named record of what a character wears where — "Battle", "Travel", "Court" — that one
 * click puts back on.
 *
 * A set is a snapshot of the loadout: every filled slot, plus the items worn under Also Worn. Applying
 * it means "wear exactly this": the saved items go back in their saved slots, and every other item
 * worn in a slot comes off. A saved item that has been deleted and added again (re-imported, rebuilt
 * by a character builder) has a new id, so it is found again by its real name and type. Items that
 * are no longer carried at all are skipped and reported. An item whose
 * saved slot has gone (the GM changed the layout) or no longer takes it (Strict Slot Matching) is
 * still worn, and the loadout places it wherever it fits, the same as an item equipped from the
 * inventory.
 *
 * Sets live in one actor flag as an array, so an update replaces the list whole and deleting a set
 * needs no deletion operators.
 *
 * Pure: plans the writes, performs none (`loadout/actions.mjs` does).
 */

import { accepts } from "./classify.mjs";
import { diffLayouts, handPairs, resolveLayout, snapshot } from "./layout.mjs";
import { adoptKeys, isCampSlot, kindOfKey } from "./slots.mjs";

/** Most sets a character keeps. Past this the drawer stops being a quick choice. */
export const MAX_SETS = 10;

/** Longest set name kept. */
export const MAX_SET_NAME = 40;

/**
 * @typedef {object} SavedSet
 * @property {string} id
 * @property {string} name
 * @property {Record<string, string>} slots  Slot key → item id, filled slots only.
 * @property {string[]} alsoWorn             Items worn with no slot when the set was saved.
 * @property {Record<string, string>} names  Item id → name when saved, to name what has gone missing.
 * @property {Record<string, {name: string, type: string}>} sources  Item id → its real (source) name
 *   and document type, to find the item again when its id has changed.
 */

/** Trim and shorten a name; empty when there is nothing usable. */
export function cleanSetName(name) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SET_NAME);
}

/**
 * Read the stored sets, dropping anything malformed rather than failing the loadout over it.
 * @param {*} raw  The `sets` flag.
 * @returns {SavedSet[]}
 */
export function normaliseSets(raw) {
  if ( !Array.isArray(raw) ) return [];
  const seen = new Set();
  const sets = [];
  for ( const entry of raw ) {
    const id = typeof entry?.id === "string" ? entry.id : "";
    const name = cleanSetName(entry?.name);
    if ( !id || !name || seen.has(id) ) continue;
    seen.add(id);
    const slots = {};
    for ( const [key, itemId] of Object.entries(entry.slots ?? {}) ) {
      if ( (typeof itemId === "string") && itemId ) slots[key] = itemId;
    }
    const alsoWorn = Array.isArray(entry.alsoWorn) ? entry.alsoWorn.filter(i => (typeof i === "string") && i) : [];
    const names = (entry.names && (typeof entry.names === "object")) ? { ...entry.names } : {};
    // Sets saved before `sources` existed have none, and fall back on `names` alone.
    const sources = {};
    for ( const [itemId, ref] of Object.entries(entry.sources ?? {}) ) {
      if ( (typeof ref?.name === "string") && ref.name ) sources[itemId] = { name: ref.name, type: String(ref.type ?? "") };
    }
    sets.push({ id, name, slots, alsoWorn, names, sources });
    if ( sets.length >= MAX_SETS ) break;
  }
  return sets;
}

/**
 * Record what the loadout shows now as a set.
 * @param {import("./layout.mjs").Layout} layout
 * @param {{id: string, name: string}} identity
 * @returns {SavedSet}
 */
export function captureSet(layout, { id, name }) {
  const slots = {};
  const names = {};
  const sources = {};
  const remember = item => {
    names[item.id] = item.name;
    sources[item.id] = { name: item.sourceName || item.name, type: item.type };
  };
  for ( const cell of layout.cells ) {
    if ( !cell.item ) continue;
    slots[cell.key] = cell.item.id;
    remember(cell.item);
  }
  const alsoWorn = layout.unslotted.map(item => item.id);
  for ( const item of layout.unslotted ) remember(item);
  return { id, name: cleanSetName(name), slots, alsoWorn, names, sources };
}

/**
 * A copy of a set with some item ids replaced, for storing a set whose items were found again under
 * new ids.
 * @param {SavedSet} set
 * @param {Record<string, string>} relinked  Old item id → new item id.
 * @returns {SavedSet}
 */
export function relinkSet(set, relinked) {
  const swap = id => relinked[id] ?? id;
  const rekey = map => Object.fromEntries(Object.entries(map ?? {}).map(([id, value]) => [swap(id), value]));
  return {
    ...set,
    slots: Object.fromEntries(Object.entries(set.slots).map(([key, id]) => [key, swap(id)])),
    alsoWorn: set.alsoWorn.map(swap),
    names: rekey(set.names),
    sources: rekey(set.sources)
  };
}

/**
 * Find a set by id, or failing that by name, ignoring case.
 * @param {SavedSet[]} sets
 * @param {string} idOrName
 * @returns {SavedSet|null}
 */
export function findSet(sets, idOrName) {
  const wanted = String(idOrName ?? "");
  const byId = sets.find(s => s.id === wanted);
  if ( byId ) return byId;
  const name = cleanSetName(wanted).toLocaleLowerCase();
  return name ? (sets.find(s => s.name.toLocaleLowerCase() === name) ?? null) : null;
}

/**
 * Add a set, or replace the one with the same name (which keeps its id).
 * @param {SavedSet[]} sets
 * @param {SavedSet} set
 * @returns {{sets: SavedSet[], set: SavedSet, replaced: boolean}|{error: string}}
 *   `error` is a key under `reject.` in lang.
 */
export function upsertSet(sets, set) {
  if ( !set.name ) return { error: "setNoName" };
  const existing = findSet(sets, set.name);
  if ( existing ) {
    const replacement = { ...set, id: existing.id };
    return { sets: sets.map(s => (s === existing ? replacement : s)), set: replacement, replaced: true };
  }
  if ( sets.length >= MAX_SETS ) return { error: "setsFull" };
  return { sets: [...sets, set], set, replaced: false };
}

/**
 * The saved set the loadout is wearing exactly right now, if any.
 * @param {SavedSet[]} sets
 * @param {import("./layout.mjs").Layout} layout
 * @returns {SavedSet|null}
 */
export function matchingSet(sets, layout) {
  const current = snapshot(layout);
  const unslotted = new Set(layout.unslotted.map(item => item.id));
  return sets.find(set => {
    const saved = adoptKeys(set.slots, layout.cells);
    const keys = new Set([...Object.keys(current), ...Object.keys(saved)]);
    for ( const key of keys ) if ( (saved[key] ?? null) !== (current[key] ?? null) ) return false;
    return (set.alsoWorn.length === unslotted.size) && set.alsoWorn.every(id => unslotted.has(id));
  }) ?? null;
}

/**
 * Plan putting a saved set back on.
 * @param {import("./layout.mjs").Layout} layout  The loadout as it is now.
 * @param {import("./item-facts.mjs").ItemFacts[]} items  Everything the actor carries.
 * @param {SavedSet} set
 * @returns {import("./layout.mjs").Plan & {missing: string[], relinked: Record<string, string>, unchanged: boolean}}
 *   `missing` names saved items the actor no longer carries. `relinked` maps the saved id of each item
 *   found again under a new id to that new id.
 */
export function planApplySet(layout, items, set) {
  const byId = new Map(items.map(item => [item.id, item]));
  const pairs = handPairs(layout.cells);
  // Saved slots by the keys they have now, should the GM have changed how many there are.
  const saved = adoptKeys(set.slots, layout.cells);
  const next = Object.fromEntries(layout.cells.map(cell => [cell.key, null]));
  const wear = new Set();
  const missing = new Set();
  const placedIds = new Set();
  const relinked = {};

  // An item found again by name must not be one the set already names by id, nor one already taken
  // for another missing entry: two lost daggers come back as two daggers, not one dagger twice.
  const named = new Set([...Object.values(set.slots), ...set.alsoWorn].filter(id => byId.get(id)?.slottable));
  const taken = new Set();
  const findAgain = id => {
    const ref = set.sources?.[id] ?? (set.names?.[id] ? { name: set.names[id], type: "" } : null);
    if ( !ref?.name ) return null;
    const found = items
      .filter(item => item.slottable && !named.has(item.id) && !taken.has(item.id)
        && ((item.sourceName || item.name) === ref.name) && (!ref.type || (item.type === ref.type)))
      .sort((a, b) => (a.sort - b.sort) || a.id.localeCompare(b.id))[0];
    if ( !found ) return null;
    taken.add(found.id);
    relinked[id] = found.id;
    return found;
  };

  const lookup = id => {
    const item = byId.get(id);
    if ( item?.slottable ) return item;
    // Still carried, but no longer something the loadout holds: skipped, and not missing.
    if ( item ) return null;
    const again = relinked[id] ? byId.get(relinked[id]) : findAgain(id);
    if ( again ) return again;
    missing.add(set.names?.[id] || id);
    return null;
  };

  // Cells run main hand before off hand in each pair, so the off hand is judged against the main
  // hand this set puts on, not the one being taken off.
  for ( const cell of layout.cells ) {
    const savedId = saved[cell.key];
    if ( !savedId ) continue;
    const item = lookup(savedId);
    if ( !item || placedIds.has(item.id) ) continue;
    const camp = isCampSlot(cell);
    const asOff = pairs.find(p => p.off === cell);
    const mainItem = asOff ? byId.get(next[asOff.main.key] ?? "") : null;
    const fits = accepts(cell.kind, item, { strict: layout.strict }).ok
      && !(asOff && (item.twoHanded || mainItem?.twoHanded));
    if ( fits ) {
      next[cell.key] = item.id;
      placedIds.add(item.id);
    }
    // Packed items stay packed even when their camp slot won't take them; anything else is worn.
    if ( !camp ) wear.add(item.id);
  }

  // Saved slots the layout no longer has: the items are still worn, wherever they now fit.
  for ( const [key, savedId] of Object.entries(saved) ) {
    if ( key in next ) continue;
    const kind = kindOfKey(key);
    const item = lookup(savedId);
    if ( item && !(kind && isCampSlot({ kind })) ) wear.add(item.id);
  }
  for ( const savedId of set.alsoWorn ) {
    const item = lookup(savedId);
    if ( item ) wear.add(item.id);
  }

  const equip = [];
  const unequip = [];
  for ( const item of items ) {
    if ( !item.slottable ) continue;
    const shouldWear = wear.has(item.id);
    if ( shouldWear && !item.equipped ) equip.push(item.id);
    else if ( !shouldWear && item.equipped ) unequip.push(item.id);
  }

  // What the loadout will show, rather than what was asked for: an item the set wears but its slot will
  // not take lands wherever it fits, and may not move at all.
  const after = resolveLayout({
    slots: layout.cells,
    assignments: next,
    items: items.map(item => (item.slottable ? { ...item, equipped: wear.has(item.id) } : item)),
    strict: layout.strict
  });
  const { placed, removed } = diffLayouts(layout, after);
  const unchanged = !equip.length && !unequip.length && !placed.length && !removed.length;
  return { assignments: next, equip, unequip, placed, removed, missing: [...missing], relinked, unchanged };
}
