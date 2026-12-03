/**
 * One write in two halves, sent together, drawn once.
 *
 * Equipping is two writes: the slot assignments (an actor flag) and the items' `system.equipped`.
 * Sent one after the other they cost two server round trips. Sent together, their replies can reach a
 * client in either order, and a render on the first would draw the loadout half-changed — an item
 * equipped into a slot the flag does not hold yet, or the reverse — with nothing to correct it.
 *
 * So both halves go with `render: false` and a shared pair id, which Foundry hands to every client
 * along with each update. Each client counts the halves as they land and renders the actor (its
 * sheets, any dock) and the changed items once it has seen them all. The client that wrote renders as
 * soon as both requests have returned, whatever it counted; any other client falls back to rendering
 * after {@link FALLBACK_MS}, should a half never reach it (refused by a hook, or a no-op Foundry
 * skipped).
 */

import { MODULE_ID } from "../config.mjs";

/** How long a client waits for a missing half before it renders anyway. */
const FALLBACK_MS = 1500;

/** Pairs in flight, by id: `{actor, parts, seen, items, timer}`. */
const PENDING = new Map();

/**
 * Write actor changes and item updates together, rendering once both have landed.
 * @param {Actor} actor
 * @param {object} actorChanges
 * @param {object[]} itemUpdates  For `updateEmbeddedDocuments("Item", …)`; not empty.
 * @returns {Promise<void>}
 */
export async function writePaired(actor, actorChanges, itemUpdates) {
  const pair = { id: foundry.utils.randomID(), parts: 1 + itemUpdates.length };
  const options = () => ({ render: false, [MODULE_ID]: { pair: { ...pair } } });
  track(actor, pair);
  try {
    await Promise.all([
      actor.update(actorChanges, options()),
      actor.updateEmbeddedDocuments("Item", itemUpdates, options())
    ]);
  } finally {
    settle(pair.id);
  }
}

/** Count paired updates on every client. Call once, at init. */
export function installPairedRender() {
  Hooks.on("updateActor", (actor, _changes, options) => note(actor, actor, options));
  Hooks.on("updateItem", (item, _changes, options) => {
    if ( item.parent ) note(item.parent, item, options);
  });
}

/**
 * Count one landed half.
 * @param {Actor} actor
 * @param {Actor|Item} doc
 * @param {object} options  The update's options.
 */
function note(actor, doc, options) {
  const pair = options?.[MODULE_ID]?.pair;
  if ( !pair?.id ) return;
  const entry = PENDING.get(pair.id) ?? track(actor, pair);
  if ( doc !== actor ) entry.items.add(doc);
  if ( ++entry.seen >= entry.parts ) settle(pair.id);
}

/** Start waiting for a pair's halves. */
function track(actor, { id, parts }) {
  const entry = { actor, parts, seen: 0, items: new Set(), timer: setTimeout(() => settle(id), FALLBACK_MS) };
  PENDING.set(id, entry);
  return entry;
}

/** Render what a pair changed, once. */
function settle(id) {
  const entry = PENDING.get(id);
  if ( !entry ) return;
  PENDING.delete(id);
  clearTimeout(entry.timer);
  entry.actor.render?.(false);
  for ( const item of entry.items ) item.render?.(false);
}
