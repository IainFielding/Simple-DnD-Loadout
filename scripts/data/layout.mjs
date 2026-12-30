/**
 * What the loadout shows, and what a drag or click should change.
 *
 * ## Two sources of truth, reconciled
 *
 * dnd5e already records *whether* an item is worn: `system.equipped`, which its own inventory tab
 * toggles, which drives AC, and which other modules read. The loadout adds *where*: an actor flag
 * mapping slot keys to item ids. The two can disagree — a player unequips a cloak from the
 * inventory tab and the flag still says "back: cloak" — and the rule for that is simple:
 *
 *   **`system.equipped` wins.** The flag is a remembered preference, not a claim.
 *
 * Camp slots are the one exception, and the mirror image: they hold clothes packed for downtime,
 * so they show an assigned item only while it is *not* equipped. Equip it anywhere and it leaves
 * camp; put it in camp and it is unequipped, so a camp pair of Boots of Speed grants no speed.
 *
 * So an assignment to an unequipped, deleted or no-longer-fitting item is ignored (the slot draws
 * empty), and an equipped item with no assignment is placed where it naturally belongs. Nothing is
 * written while resolving — rendering a sheet must never update a document — but a stale entry
 * is harmless and useful: re-equip the cloak from the inventory and it returns to the slot it was
 * last in, because that entry is still there to honour.
 *
 * ## Planning
 *
 * {@link planPlace} and {@link planRemove} turn a player's intent into the exact writes needed,
 * without performing them: the next assignments map, plus which items to mark equipped or
 * unequipped. The controller applies a plan; the tests assert on one. Keeping these pure is what
 * lets every awkward case — swaps, two-handed weapons, a full ring row — be tested without
 * Foundry.
 */

import { accepts, classify } from "./classify.mjs";
import { adoptKeys, aliasKey, isCampSlot } from "./slots.mjs";

/**
 * @typedef {import("./slots.mjs").SlotInstance & {
 *   item: import("./item-facts.mjs").ItemFacts|null,
 *   pinned: boolean,
 *   blocked: boolean,
 *   blockedBy: import("./item-facts.mjs").ItemFacts|null,
 *   conflict: boolean
 * }} Cell
 *
 * `pinned`   the item is here because the player put it here (an assignment), not by auto-placement
 * `blocked`  the off hand while a two-handed weapon is held; drawn as a ghost of that weapon
 * `conflict` blocked *and* holding something — only reachable through edits made elsewhere
 */

/**
 * @typedef {object} Layout
 * @property {Cell[]} cells
 * @property {import("./item-facts.mjs").ItemFacts[]} unslotted  Worn, but no free slot fits.
 * @property {boolean} strict
 */

/** Stable ordering for auto-placement: the inventory's own sort, then name, then id. */
function bySortThenName(a, b) {
  return (a.sort - b.sort) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * Resolve slot contents from assignments and item state.
 * @param {object} params
 * @param {import("./slots.mjs").SlotInstance[]} params.slots
 * @param {Record<string, string|null>} [params.assignments]
 * @param {import("./item-facts.mjs").ItemFacts[]} [params.items]
 * @param {boolean} [params.strict]
 * @returns {Layout}
 */
export function resolveLayout({ slots, assignments = {}, items = [], strict = false }) {
  const byId = new Map(items.map(item => [item.id, item]));
  const chosen = adoptKeys(assignments, slots);
  const cells = slots.map(slot => ({
    ...slot, item: null, pinned: false, blocked: false, blockedBy: null, conflict: false
  }));
  const used = new Set();

  // 1. Honour what the player chose, where it is still true.
  for ( const cell of cells ) {
    const item = byId.get(chosen[cell.key] ?? "");
    if ( !item?.slottable || used.has(item.id) ) continue;
    // Worn slots show equipped items; camp slots show packed, unequipped ones.
    if ( item.equipped === isCampSlot(cell) ) continue;
    if ( !accepts(cell.kind, item, { strict }).ok ) continue;
    Object.assign(cell, { item, pinned: true });
    used.add(item.id);
  }

  // 2. Everything else that is worn goes where it naturally belongs, if there is room.
  const unslotted = [];
  const worn = items.filter(item => item.equipped && item.slottable && !used.has(item.id)).sort(bySortThenName);
  for ( const item of worn ) {
    const home = findHome(cells, item, strict);
    if ( home ) {
      home.item = item;
      used.add(item.id);
    }
    else unslotted.push(item);
  }

  markTwoHanded(cells);
  return { cells, unslotted, strict };
}

/** The kinds an item may auto-place into, most natural first. */
export function candidateKinds(item) {
  const natural = classify(item);
  if ( !natural ) return [];
  switch ( natural.kind ) {
    case "mainHand":
      return (item.type === "weapon") && !item.twoHanded ? ["mainHand", "offHand"] : ["mainHand"];
    case "ranged":
      // Slung first. A character with more bows than ranged slots is holding the next one.
      return item.twoHanded ? ["ranged", "mainHand"] : ["ranged", "mainHand", "offHand"];
    case "offHand":
    case "body":
    case "ring":
    case "trinket":
    case "light":
    case "instrument":
    case "tools":
      return [natural.kind];
    default:
      // A worn accessory with its own slot taken still counts: park it among the trinkets.
      return [natural.kind, "trinket"];
  }
}

/**
 * The loadout's hand pairs, as in Baldur's Gate 3's two weapon sets: the melee hands, and — when the GM
 * has given the loadout two ranged slots — `ranged-1` as the ranged main hand and `ranged-2` as its off
 * hand. Each pair follows the same two-handed rule, independently: a longbow in `ranged-1` blocks
 * `ranged-2` but leaves the melee off hand free.
 * @param {Cell[]|import("./slots.mjs").SlotInstance[]} cells
 * @returns {{main: object, off: object}[]}
 */
export function handPairs(cells) {
  const pairs = [];
  const main = cells.find(c => c.kind === "mainHand");
  const off = cells.find(c => c.kind === "offHand");
  if ( main && off ) pairs.push({ main, off });
  const rangedMain = cells.find(c => (c.kind === "ranged") && (c.index === 1));
  const rangedOff = cells.find(c => (c.kind === "ranged") && (c.index === 2));
  if ( rangedMain && rangedOff ) pairs.push({ main: rangedMain, off: rangedOff });
  return pairs;
}

/**
 * Whether an item may go in a slot right now: what the slot accepts, plus the two-handed rule for
 * the pair the slot belongs to. The one check shared by planning, auto-placement, the picker and the
 * drag preview, so all four agree.
 * @param {Layout} layout
 * @param {string} key
 * @param {import("./item-facts.mjs").ItemFacts} item
 * @returns {{ok: true}|{ok: false, reason: string, pairMain?: Cell}}
 *   `pairMain` is the main-hand slot of the pair, for refusals that name it.
 */
export function checkPlacement(layout, key, item) {
  const target = layout.cells.find(c => c.key === key);
  if ( !target ) return { ok: false, reason: "unknownSlot" };
  const pair = handPairs(layout.cells).find(p => p.off === target);
  const verdict = accepts(target.kind, item, { strict: layout.strict });
  if ( !verdict.ok ) return pair ? { ...verdict, pairMain: pair.main } : verdict;
  if ( pair ) {
    if ( item.twoHanded ) return { ok: false, reason: "twoHandedOffHand", pairMain: pair.main };
    if ( pair.main.item?.twoHanded && (pair.main.item.id !== item.id) ) {
      return { ok: false, reason: "offHandBlocked", pairMain: pair.main };
    }
  }
  return { ok: true };
}

/** The first empty cell an item can auto-place into without breaking a two-handed rule. */
function findHome(cells, item, strict) {
  const pairs = handPairs(cells);
  for ( const kind of candidateKinds(item) ) {
    for ( const cell of cells ) {
      if ( (cell.kind !== kind) || cell.item ) continue;
      if ( !accepts(kind, item, { strict }).ok ) continue;
      // Never *create* a two-handed conflict by auto-placement.
      const asMain = pairs.find(p => p.main === cell);
      const asOff = pairs.find(p => p.off === cell);
      if ( asMain && item.twoHanded && asMain.off.item ) continue;
      if ( asOff && (item.twoHanded || asOff.main.item?.twoHanded) ) continue;
      return cell;
    }
  }
  return null;
}

/** Flag each pair's off hand while its main hand holds a two-handed weapon. */
function markTwoHanded(cells) {
  for ( const { main, off } of handPairs(cells) ) {
    if ( !main.item?.twoHanded ) continue;
    off.blocked = true;
    off.blockedBy = main.item;
    off.conflict = !!off.item;
  }
}

/** The layout's current contents as an assignments map: every cell, auto-placed ones included. */
export function snapshot(layout) {
  return Object.fromEntries(layout.cells.map(cell => [cell.key, cell.item?.id ?? null]));
}

/**
 * The assignments to store for a plan. The plan speaks for every slot, and says "empty" for one that was
 * empty before too; but such a slot may still remember an item that is off for now, and that memory is
 * what brings a cloak unequipped from the inventory back to its slot. So a slot that was and stays empty
 * keeps what it remembers, unless the plan does something with that very item.
 *
 * The first slot of a counted kind is stored under both its names (see `slots.mjs#aliasKey`), so
 * changing how many there are never brings back an older placement.
 * @param {Layout} layout  The loadout before the plan.
 * @param {Record<string, string|null>} stored  The assignments stored now.
 * @param {Plan} plan
 * @returns {Record<string, string|null>}
 */
export function assignmentsToStore(layout, stored, plan) {
  const remembered = adoptKeys(stored, layout.cells);
  const touched = new Set([
    ...Object.values(plan.assignments), ...plan.equip, ...plan.unequip, ...plan.removed.map(r => r.item.id)
  ]);
  const next = { ...plan.assignments };
  for ( const cell of layout.cells ) {
    const id = remembered[cell.key];
    if ( !next[cell.key] && !cell.item && id && !touched.has(id) ) next[cell.key] = id;
    const alias = aliasKey(cell);
    if ( alias ) next[alias] = next[cell.key] ?? null;
  }
  return next;
}

/**
 * What a change of layout comes to, slot by slot: what is in a slot it was not in, and what is no longer
 * worn or packed anywhere. An item that moved is only placed, never removed.
 * @param {Layout} before
 * @param {Layout} after
 * @returns {{placed: {item: object, key: string}[], removed: {item: object, key: string|null}[]}}
 *   `key` is null for an item that was under Also Worn.
 */
export function diffLayouts(before, after) {
  const shown = new Set([...after.cells.map(c => c.item?.id), ...after.unslotted.map(item => item.id)]);
  const previous = snapshot(before);
  const placed = [];
  const removed = [];
  for ( const { key, item } of before.cells ) if ( item && !shown.has(item.id) ) removed.push({ item, key });
  for ( const item of before.unslotted ) if ( !shown.has(item.id) ) removed.push({ item, key: null });
  for ( const { key, item } of after.cells ) if ( item && (previous[key] !== item.id) ) placed.push({ item, key });
  return { placed, removed };
}

/**
 * @typedef {object} Plan
 * @property {Record<string, string|null>} assignments  The complete next assignments map.
 * @property {string[]} equip     Item ids to mark `system.equipped = true`.
 * @property {string[]} unequip   Item ids to mark `system.equipped = false`.
 * @property {{item: object, key: string}[]} placed    For the `equipped` hook.
 * @property {{item: object, key: string}[]} removed   For the `unequipped` hook.
 */

/**
 * @typedef {{error: string}} Refusal  `error` is a key under `reject.` in lang.
 */

/**
 * Plan putting an item into a slot.
 *
 * - **Into an empty slot**: it goes there, and is marked equipped if it was not.
 * - **Onto an occupied slot**: the occupant comes off (unequipped) — unless the item was dragged
 *   *from another slot* and the occupant fits back where it came from, in which case they swap. A
 *   two-handed occupant fits a main hand only while that pair's off hand is empty.
 * - **An item already in a different slot** moves rather than duplicating.
 * - **A two-handed weapon into a main hand** clears that pair's off hand — the melee off hand, or
 *   `ranged-2` for a bow in `ranged-1`.
 * - **Anything into a blocked off hand** is refused, with a reason that names the weapon's rule,
 *   rather than silently unequipping the greatsword the player is holding.
 *
 * @param {Layout} layout
 * @param {object} params
 * @param {string} params.targetKey
 * @param {import("./item-facts.mjs").ItemFacts} params.item
 * @param {string|null} [params.sourceKey]  The slot the item was dragged from, if any.
 * @returns {Plan|Refusal}  A refusal may carry `pairMain`, the main-hand slot its reason refers to.
 */
export function planPlace(layout, { targetKey, item, sourceKey = null }) {
  const cell = (key) => layout.cells.find(c => c.key === key);
  const target = cell(targetKey);
  if ( !target ) return { error: "unknownSlot" };
  if ( !item ) return { error: "notSlottable" };

  const verdict = checkPlacement(layout, targetKey, item);
  if ( !verdict.ok ) return verdict.pairMain ? { error: verdict.reason, pairMain: verdict.pairMain } : { error: verdict.reason };
  const pairs = handPairs(layout.cells);

  const next = snapshot(layout);
  const itemsById = new Map(layout.cells.filter(c => c.item).map(c => [c.item.id, c.item]));
  // An item already in the slot is not placed there again, though the plan may still clear its off hand.
  const placed = target.item?.id === item.id ? [] : [{ item, key: targetKey }];
  const removed = [];
  const involved = new Map([[item.id, item]]);

  // Lift the item out of wherever it currently sits.
  for ( const [key, id] of Object.entries(next) ) if ( (id === item.id) && (key !== targetKey) ) next[key] = null;

  const occupantId = next[targetKey];
  next[targetKey] = item.id;

  if ( occupantId && (occupantId !== item.id) ) {
    const occupant = itemsById.get(occupantId);
    const source = sourceKey && (sourceKey !== targetKey) ? cell(sourceKey) : null;
    // A two-handed occupant can never be swapped into an off hand, nor into a main hand whose off hand
    // is in use: it comes off instead.
    const asOff = pairs.find(p => p.off === source);
    const asMain = pairs.find(p => p.main === source);
    const gripOk = !occupant.twoHanded || (!asOff && !(asMain && next[asMain.off.key]));
    const swapOk = source && (next[sourceKey] === null)
      && accepts(source.kind, occupant, { strict: layout.strict }).ok
      && gripOk;
    involved.set(occupant.id, occupant);
    if ( swapOk ) {
      next[sourceKey] = occupant.id;
      placed.push({ item: occupant, key: sourceKey });
    } else {
      removed.push({ item: occupant, key: targetKey });
    }
  }

  // A two-handed grip needs the other hand of its pair free.
  const targetPair = pairs.find(p => p.main === target);
  if ( targetPair && item.twoHanded ) {
    const offKey = targetPair.off.key;
    const offId = next[offKey];
    if ( offId && (offId !== item.id) ) {
      next[offKey] = null;
      involved.set(offId, itemsById.get(offId));
      removed.push({ item: itemsById.get(offId), key: offKey });
    }
  }

  // Equipped state follows from where each touched item ends up: in a worn slot it is equipped;
  // in a camp slot, or nowhere, it is not. Items this plan did not touch keep their state.
  const wornKeys = new Set(layout.cells.filter(c => !isCampSlot(c)).map(c => c.key));
  const worn = id => Object.entries(next).some(([key, value]) => (value === id) && wornKeys.has(key));
  const equip = [];
  const unequip = [];
  for ( const touched of involved.values() ) {
    const shouldWear = worn(touched.id);
    if ( shouldWear && !touched.equipped ) equip.push(touched.id);
    else if ( !shouldWear && touched.equipped ) unequip.push(touched.id);
  }

  return { assignments: next, equip, unequip, placed, removed };
}

/**
 * Plan emptying a slot: the item comes off and is marked unequipped.
 * @param {Layout} layout
 * @param {string} key
 * @returns {Plan|Refusal}
 */
export function planRemove(layout, key) {
  const target = layout.cells.find(c => c.key === key);
  if ( !target ) return { error: "unknownSlot" };
  if ( !target.item ) return { error: "emptySlot" };
  const next = snapshot(layout);
  next[key] = null;
  return {
    assignments: next,
    equip: [],
    // A camp item was never equipped; taking it out of camp just unpacks it.
    unequip: target.item.equipped ? [target.item.id] : [],
    placed: [],
    removed: [{ item: target.item, key }]
  };
}

/**
 * The best slot for an item when the caller did not name one — the API's `equip(actor, item)`.
 * An empty slot the item naturally belongs in is preferred; failing that, the first natural slot
 * whose current occupant it would replace. A slot that would refuse the item is never suggested.
 * @param {Layout} layout
 * @param {import("./item-facts.mjs").ItemFacts} item
 * @returns {string|null}
 */
export function suggestSlot(layout, item) {
  const kinds = candidateKinds(item);
  const ordered = kinds.flatMap(kind => layout.cells.filter(c => c.kind === kind));
  const placeable = cell => !planPlace(layout, { targetKey: cell.key, item }).error;
  const current = ordered.find(c => c.item?.id === item.id);
  if ( current ) return current.key;
  return (ordered.find(c => !c.item && !c.blocked && placeable(c)) ?? ordered.find(placeable))?.key ?? null;
}

/**
 * The items a player could put in a slot right now, for the click-to-pick drawer: everything the
 * slot accepts, worn items elsewhere included (picking one moves it), the slot's own occupant
 * excluded. Unworn items are listed first, since those are what a picker is usually for.
 * @param {Layout} layout
 * @param {string} key
 * @param {import("./item-facts.mjs").ItemFacts[]} items  The actor's items.
 * @returns {{item: object, wornIn: string|null}[]}
 */
export function candidatesFor(layout, key, items) {
  const target = layout.cells.find(c => c.key === key);
  if ( !target ) return [];
  const where = new Map(layout.cells.filter(c => c.item).map(c => [c.item.id, c.key]));
  return items
    .filter(item => item.slottable && (item.id !== target.item?.id))
    .filter(item => checkPlacement(layout, key, item).ok)
    .map(item => ({ item, wornIn: where.get(item.id) ?? null }))
    .sort((a, b) => (Number(a.item.equipped) - Number(b.item.equipped)) || bySortThenName(a.item, b.item));
}
