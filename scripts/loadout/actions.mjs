/**
 * The only code that writes to the world.
 *
 * Every change to what is worn goes through {@link commit}: a plan from `data/layout.mjs` or
 * `data/sets.mjs` is checked against permissions and the `preEquip` or `preApplySet` hook, then
 * committed in at most two writes, sent together, then — when the GM has asked for them — told in a chat card
 * (`chat.mjs`). Saved sets themselves are one actor flag, also written here.
 * Callers — the controller's drag/click handlers, the public API — never touch documents directly,
 * which keeps "who may do what" in one place.
 *
 * Changes to one actor run one at a time, in the order they were asked for ({@link inTurn}), so each is
 * planned from the loadout the one before it left. What is reported afterwards — the return value, the
 * hooks, the chat card — is what the actor shows once the writes are done, not what was asked for:
 * another module can cancel an update, and Foundry says nothing when one does.
 */

import {
  FLAGS, FOREIGN_DROP_MODES, HOOKS, MODULE_ID, SETTINGS, callCancellable, fireHook, log, setting, t
} from "../config.mjs";
import { itemFacts } from "../data/item-facts.mjs";
import { assignmentsToStore, planPlace, planRemove, suggestSlot } from "../data/layout.mjs";
import { MAX_SETS, captureSet, cleanSetName, findSet, planApplySet, relinkSet, upsertSet } from "../data/sets.mjs";
import { postChangeCard } from "./chat.mjs";
import { writePaired } from "./paired-write.mjs";
import { readLayout, readSets, slotLabel } from "./context.mjs";

/** Show a refusal to the user. `data` fills the reason's placeholders. */
export function notifyRefusal(reason, data = {}) {
  ui.notifications?.warn(t(`reject.${reason}`, data));
}

/** The last change under way for each actor, settled either way. @type {WeakMap<Actor, Promise<void>>} */
const TURNS = new WeakMap();

/**
 * Run a change once every earlier change to the same actor has finished. With none under way it starts
 * at once, in the same tick, so a preview is as quick as ever.
 *
 * Not re-entrant: a change must call the functions below that take no turn of their own.
 * @template T
 * @param {Actor} actor
 * @param {() => Promise<T>} change
 * @returns {Promise<T>}
 */
function inTurn(actor, change) {
  if ( !actor ) return change();
  const earlier = TURNS.get(actor);
  const result = earlier ? earlier.then(change) : change();
  const settled = result.then(() => {}, () => {}).then(() => {
    if ( TURNS.get(actor) === settled ) TURNS.delete(actor);
  });
  TURNS.set(actor, settled);
  return result;
}

/**
 * Put an item the actor owns into a slot.
 * @param {Actor} actor
 * @param {Item} item           An item embedded on `actor`.
 * @param {string|null} targetKey  Null for the slot that suits it best.
 * @param {object} [options]
 * @param {string|null} [options.sourceKey]  The slot it was dragged from.
 * @param {boolean} [options.notify=true]    Show refusals as notifications.
 * @param {Function} [options.preview]       Called with the plan once it has passed every check, just
 *                                           before it is written, so the UI can show it at once.
 * @returns {Promise<boolean>}  Whether anything changed. False too for an item already in the slot.
 */
export async function equipToSlot(actor, item, targetKey, options = {}) {
  return inTurn(actor, () => place(actor, item, targetKey, options));
}

/** {@link equipToSlot}, for a caller whose turn it already is. */
async function place(actor, item, targetKey, { sourceKey = null, notify = true, preview = null } = {}) {
  if ( !actor?.isOwner ) return refuse("notOwner", { actor: actor?.name ?? "" }, notify);
  if ( item?.parent !== actor ) return refuse("foreign", { actor: actor.name }, notify);

  const before = readLayout(actor);
  const { layout, counts } = before;
  const facts = itemFacts(item);
  targetKey ??= suggestSlot(layout, facts);
  const plan = planPlace(layout, { targetKey, item: facts, sourceKey });
  if ( plan.error ) return refuse(plan.error, refusalData(layout, counts, plan, targetKey, item.name), notify);

  // Already there: nothing to ask about or announce. An item only placed there by default is kept there
  // from now on, since the player has just said so.
  if ( !plan.placed.length && !plan.removed.length && !plan.equip.length && !plan.unequip.length ) {
    if ( !layout.cells.find(c => c.key === targetKey).pinned ) await writePlan(actor, plan, before);
    return false;
  }

  if ( !callCancellable(HOOKS.preEquip, { actor, item, slot: targetKey }) ) {
    return refuse("vetoed", {}, notify);
  }
  preview?.(plan);
  return commit(actor, plan, { before });
}

/**
 * Empty a slot, unequipping what was in it.
 * @param {Actor} actor
 * @param {string} key
 * @param {object} [options]
 * @param {boolean} [options.notify=true]
 * @param {Function} [options.preview]  As for {@link equipToSlot}.
 * @returns {Promise<boolean>}
 */
export async function unequipSlot(actor, key, options = {}) {
  return inTurn(actor, () => clear(actor, key, options));
}

/** {@link unequipSlot}, for a caller whose turn it already is. */
async function clear(actor, key, { notify = true, preview = null } = {}) {
  if ( !actor?.isOwner ) return refuse("notOwner", { actor: actor?.name ?? "" }, notify);
  const before = readLayout(actor);
  const plan = planRemove(before.layout, key);
  if ( plan.error ) return refuse(plan.error, {}, notify);
  preview?.(plan);
  return commit(actor, plan, { before });
}

/**
 * Take an item off, wherever the loadout shows it: its slot, or Also Worn.
 * @param {Actor} actor
 * @param {Item} item
 * @param {object} [options]
 * @param {boolean} [options.notify=true]
 * @returns {Promise<boolean>}
 */
export async function unequipItem(actor, item, options = {}) {
  return inTurn(actor, () => takeOff(actor, item, options));
}

/** {@link unequipItem}, for a caller whose turn it already is. */
async function takeOff(actor, item, { notify = true } = {}) {
  if ( !actor?.isOwner ) return refuse("notOwner", { actor: actor?.name ?? "" }, notify);
  if ( item?.parent !== actor ) return refuse("foreign", { actor: actor.name }, notify);
  const { layout, counts } = readLayout(actor);
  const cell = layout.cells.find(c => c.item?.id === item.id);
  if ( cell ) return clear(actor, cell.key, { notify });
  const worn = layout.unslotted.find(i => i.id === item.id);
  if ( !worn ) return refuse("emptySlot", {}, notify);
  await item.update({ "system.equipped": false });
  if ( item.system.equipped ) return false;
  fireHook(HOOKS.unequipped, { actor, item, slot: null });
  await postChangeCard(actor, { layout, counts }, { placed: [], removed: [{ item: worn, key: null }] });
  return true;
}

/* -------------------------------------------- */
/*  Saved sets                                  */
/* -------------------------------------------- */

/**
 * Save what the character wears now as a named set, replacing a set with the same name.
 * @param {Actor} actor
 * @param {string} name
 * @param {object} [options]
 * @param {boolean} [options.notify=true]
 * @returns {Promise<import("../data/sets.mjs").SavedSet|null>}  The saved set.
 */
export async function saveSet(actor, name, options = {}) {
  return inTurn(actor, () => storeSet(actor, name, options));
}

async function storeSet(actor, name, { notify = true } = {}) {
  if ( !actor?.isOwner ) return refuse("notOwner", { actor: actor?.name ?? "" }, notify) || null;
  const { layout } = readLayout(actor);
  const set = captureSet(layout, { id: foundry.utils.randomID(), name: cleanSetName(name) });
  const result = upsertSet(readSets(actor), set);
  if ( result.error ) return refuse(result.error, { max: MAX_SETS }, notify) || null;
  await actor.update({ [`flags.${MODULE_ID}.${FLAGS.sets}`]: result.sets });
  if ( !readSets(actor).some(s => s.id === result.set.id) ) return null;
  if ( notify ) {
    const data = { set: result.set.name };
    ui.notifications?.info(result.replaced ? t("sets.updated", data) : t("sets.saved", data));
  }
  return result.set;
}

/**
 * Forget a saved set.
 * @param {Actor} actor
 * @param {string} idOrName
 * @returns {Promise<boolean>}
 */
export async function deleteSet(actor, idOrName, options = {}) {
  return inTurn(actor, () => forgetSet(actor, idOrName, options));
}

async function forgetSet(actor, idOrName, { notify = true } = {}) {
  if ( !actor?.isOwner ) return refuse("notOwner", { actor: actor?.name ?? "" }, notify);
  const sets = readSets(actor);
  const set = findSet(sets, idOrName);
  if ( !set ) return refuse("setUnknown", {}, notify);
  await actor.update({ [`flags.${MODULE_ID}.${FLAGS.sets}`]: sets.filter(s => s !== set) });
  return !readSets(actor).some(s => s.id === set.id);
}

/**
 * Put a saved set back on: its items in their saved slots, everything else in a slot off.
 * @param {Actor} actor
 * @param {string} idOrName
 * @param {object} [options]
 * @param {boolean} [options.notify=true]  Show refusals, and which saved items are no longer carried.
 * @returns {Promise<boolean>}  Whether the loadout changed.
 */
export async function applySet(actor, idOrName, options = {}) {
  return inTurn(actor, () => wearSet(actor, idOrName, options));
}

async function wearSet(actor, idOrName, { notify = true } = {}) {
  if ( !actor?.isOwner ) return refuse("notOwner", { actor: actor?.name ?? "" }, notify);
  const sets = readSets(actor);
  const set = findSet(sets, idOrName);
  if ( !set ) return refuse("setUnknown", {}, notify);
  const before = readLayout(actor);
  const plan = planApplySet(before.layout, before.items, set);
  // Items found again under new ids are written back into the set, so next time it needs no search
  // and the footer recognises the loadout as this set.
  const relinkedSets = Object.keys(plan.relinked).length
    ? { [`flags.${MODULE_ID}.${FLAGS.sets}`]: sets.map(s => (s === set ? relinkSet(s, plan.relinked) : s)) }
    : null;
  if ( plan.unchanged ) {
    if ( relinkedSets ) await actor.update(relinkedSets);
    return false;
  }
  if ( !callCancellable(HOOKS.preApplySet, { actor, set }) ) return refuse("vetoed", {}, notify);
  // A set is many equips at once, and a module refusing one of them through `preEquip` (a cursed
  // item, a slot it reserves) must not be bypassed by saving the loadout first.
  for ( const { item, key } of plan.placed ) {
    if ( !callCancellable(HOOKS.preEquip, { actor, item: actor.items.get(item.id) ?? null, slot: key }) ) {
      return refuse("vetoed", {}, notify);
    }
  }
  if ( !(await commit(actor, plan, { actorChanges: relinkedSets, before, set })) ) return false;
  if ( notify && plan.missing.length ) {
    const list = game.i18n.getListFormatter?.({ type: "conjunction" })?.format(plan.missing) ?? plan.missing.join(", ");
    ui.notifications?.warn(t("sets.missing", { set: set.name, items: list }));
  }
  fireHook(HOOKS.setApplied, { actor, set, missing: plan.missing });
  return true;
}

/**
 * Drop handling for an item that may not belong to the actor yet.
 *
 * An owned item is simply placed. A foreign one — dragged from a compendium, the Items sidebar or
 * another actor — is first copied into the inventory, if the `foreignDrops` setting lets this user
 * do that, and then placed. Copying rather than moving matches what dropping an item on a dnd5e
 * sheet does, and like there the copy arrives unattuned and outside any container. A copy that cannot
 * be equipped after all is taken out again.
 * @param {Actor} actor
 * @param {Item} dropped
 * @param {string} targetKey
 * @param {object} [options]
 * @param {string|null} [options.sourceKey]
 * @param {Function} [options.preview]  As for {@link equipToSlot}.
 * @returns {Promise<boolean>}
 */
export async function dropItemOnSlot(actor, dropped, targetKey, options = {}) {
  if ( !dropped ) return false;
  return inTurn(actor, () => drop(actor, dropped, targetKey, options));
}

async function drop(actor, dropped, targetKey, { sourceKey = null, preview = null } = {}) {
  if ( dropped.parent === actor ) return place(actor, dropped, targetKey, { sourceKey, preview });
  if ( !mayDropForeign(game.user, actor) ) return refuse("foreign", { actor: actor.name }, true);

  // Check the slot would take it *before* creating anything, so a refused drop leaves no stray
  // copy in the inventory.
  const { layout, counts } = readLayout(actor);
  const probe = planPlace(layout, { targetKey, item: { ...itemFacts(dropped), id: "__probe__", equipped: false } });
  if ( probe.error ) return refuse(probe.error, refusalData(layout, counts, probe, targetKey, dropped.name), true);

  const data = dropped.toObject();
  delete data._id;
  foundry.utils.setProperty(data, "system.equipped", false);
  // Attunement and the container it was in belong to its old owner.
  if ( "attuned" in data.system ) data.system.attuned = false;
  if ( "container" in data.system ) data.system.container = null;
  const [created] = await actor.createEmbeddedDocuments("Item", [data]);
  if ( !created ) return false;
  const done = await place(actor, created, targetKey, { preview });
  // Refused by another module once it existed. Dropping it on a slot did not ask for a spare in the pack.
  if ( !done && !created.system.equipped && !isShown(actor, created) ) {
    await actor.deleteEmbeddedDocuments("Item", [created.id]);
    return false;
  }
  ui.notifications?.info(t("notify.created", { item: created.name, actor: actor.name }));
  return true;
}

/**
 * Whether a user may drop items the actor does not own, per the `foreignDrops` setting.
 * @param {User} user
 * @param {Actor} actor
 * @returns {boolean}
 */
export function mayDropForeign(user, actor) {
  const mode = FOREIGN_DROP_MODES.includes(setting(SETTINGS.foreignDrops)) ? setting(SETTINGS.foreignDrops) : "gm";
  if ( mode === "none" ) return false;
  if ( mode === "gm" ) return !!user?.isGM;
  return !!actor?.isOwner;
}

/**
 * Toggle attunement on a worn item. Going over the limit is allowed — dnd5e allows it and flags
 * it on the sheet — but is called out, since it is almost always a mistake.
 * @param {Actor} actor
 * @param {Item} item
 * @returns {Promise<void>}
 */
export async function toggleAttunement(actor, item) {
  if ( !actor?.isOwner || (item?.parent !== actor) ) return;
  const attuned = !item.system.attuned;
  await item.update({ "system.attuned": attuned });
  const { value, max } = actor.system.attributes?.attunement ?? {};
  if ( attuned && Number.isFinite(max) && (value > max) ) {
    ui.notifications?.warn(t("notify.attuneOver", { actor: actor.name, used: value, max }));
  }
}

/* -------------------------------------------- */

/**
 * The placeholders a refusal message fills: the item, the slot, and — for the two-handed reasons —
 * the main-hand slot of the pair and the weapon gripped in it. Taken from the refusal's own pair,
 * so a blocked `ranged-2` names the longbow in `ranged-1`, not whatever is in the melee main hand.
 */
function refusalData(layout, counts, refusal, targetKey, itemName) {
  const target = layout.cells.find(c => c.key === targetKey);
  const main = refusal.pairMain ?? null;
  return {
    item: itemName,
    slot: target ? slotLabel(target, counts) : targetKey,
    main: main ? slotLabel(main, counts) : "",
    weapon: main?.item?.name ?? ""
  };
}

/** Log and optionally show a refusal; always resolves `false` so callers can `return refuse(…)`. */
function refuse(reason, data, notify) {
  log(`refused: ${reason}`, data);
  if ( notify ) notifyRefusal(reason, data);
  return false;
}

/** Whether the loadout shows an item anywhere: in a slot, packed for camp or under Also Worn. */
function isShown(actor, item) {
  const { layout } = readLayout(actor);
  return layout.cells.some(c => c.item?.id === item.id) || layout.unslotted.some(i => i.id === item.id);
}

/**
 * Send a plan's writes. The slots and the items go together and are drawn once, when both have landed
 * (see paired-write.mjs): one round trip, not two. When no item changes (a pure move between slots) the
 * flag write is the only write, so it renders.
 * @param {Actor} actor
 * @param {import("../data/layout.mjs").Plan} plan
 * @param {{layout: object, assignments: object}} before  The loadout the plan was made from.
 * @param {object|null} [actorChanges]  More actor changes to make in the same write.
 */
async function writePlan(actor, plan, before, actorChanges = null) {
  const updates = [
    ...plan.equip.map(_id => ({ _id, "system.equipped": true })),
    ...plan.unequip.map(_id => ({ _id, "system.equipped": false }))
  ];
  const assignments = assignmentsToStore(before.layout, before.assignments, plan);
  const changes = { [`flags.${MODULE_ID}.${FLAGS.slots}`]: assignments, ...(actorChanges ?? {}) };
  if ( updates.length ) await writePaired(actor, changes, updates);
  else await actor.update(changes, { render: true });
}

/**
 * Write a plan, then fire the hooks and post the chat card for the part of it that happened.
 *
 * The chat card goes last, once every hook has fired, and is awaited so a caller's `await` covers it;
 * it never throws.
 * @param {Actor} actor
 * @param {import("../data/layout.mjs").Plan} plan
 * @param {object} options
 * @param {{layout: object, counts: object, assignments: object}} options.before  The loadout the plan was made from.
 * @param {object|null} [options.actorChanges]  More actor changes to make in the same first write.
 * @param {object|null} [options.set]           The saved set being put on, for the chat card.
 * @returns {Promise<boolean>}  Whether anything changed.
 */
async function commit(actor, plan, { before, actorChanges = null, set = null }) {
  log("commit", plan);
  await writePlan(actor, plan, before, actorChanges);

  // Another module can cancel either half (`preUpdateActor`, `preUpdateItem`), and Foundry resolves the
  // update all the same. Only what the actor now shows is reported.
  const { layout } = readLayout(actor);
  const wearing = id => actor.items.get(id)?.system.equipped === true;
  const placed = plan.placed.filter(({ item, key }) => layout.cells.find(c => c.key === key)?.item?.id === item.id);
  const removed = plan.removed.filter(({ item }) => !isShown(actor, item));
  if ( (placed.length < plan.placed.length) || (removed.length < plan.removed.length) ) {
    log("some of the change was refused", { placed, removed });
    // A cancelled update draws nothing, which would leave the preview on screen.
    actor.render?.(false);
  }
  const changed = !!(placed.length || removed.length
    || plan.equip.some(wearing) || plan.unequip.some(id => !wearing(id)));
  if ( !changed ) return false;

  for ( const { item, key } of removed ) {
    fireHook(HOOKS.unequipped, { actor, item: actor.items.get(item.id) ?? null, slot: key });
  }
  for ( const { item, key } of placed ) {
    fireHook(HOOKS.equipped, { actor, item: actor.items.get(item.id) ?? null, slot: key });
  }
  await postChangeCard(actor, before, { placed, removed }, { set });
  return true;
}
