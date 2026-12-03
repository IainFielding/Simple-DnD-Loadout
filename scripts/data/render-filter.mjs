/**
 * Whether a change to a character can alter what its loadout draws.
 *
 * Foundry re-renders every application registered on an actor after every change to the actor or its
 * items. For the docked loadout most of those are noise: in a fight the actor's hit points, spell slots
 * and its features' uses change constantly, and none of them moves a slot, a badge or a footer number.
 * Each render rebuilds the dock's DOM, so skipping them is what keeps the dock out of a busy combat's
 * way.
 *
 * The test errs towards rendering. Only changes known to be irrelevant are skipped; anything not
 * recognised — a new kind of render, an effect, an item created or deleted — still renders.
 *
 * No Foundry globals here, so the unit tests can import it.
 */

/**
 * Actor data paths the loadout never reads. A change touching only these skips the render. Derived
 * numbers the loadout does show (armour class, encumbrance, attunement) move with the items, effects,
 * abilities or currency that produce them, none of which is listed.
 */
export const IGNORED_ACTOR_PATHS = Object.freeze([
  "system.attributes.hp",
  "system.attributes.death",
  "system.attributes.inspiration",
  "system.spells",
  "system.resources",
  "system.details",
  "system.favorites",
  "_stats"
]);

/**
 * Item types that are never physical: they have no slot, no weight and no badge on the loadout.
 * dnd5e's spells, features, classes and the like.
 */
export const NON_PHYSICAL_ITEM_TYPES = Object.freeze([
  "spell", "feat", "class", "subclass", "background", "race", "species", "facility"
]);

/**
 * Every leaf path of a changes object, as Foundry's `flattenObject` would give it.
 * @param {object} changes
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function changedPaths(changes, prefix = "") {
  const paths = [];
  for ( const [key, value] of Object.entries(changes ?? {}) ) {
    const path = prefix ? `${prefix}.${key}` : key;
    // An empty object is a change in itself (a value cleared to {}), so it is kept as a leaf.
    if ( value && (typeof value === "object") && !Array.isArray(value) && Object.keys(value).length ) {
      paths.push(...changedPaths(value, path));
    }
    else paths.push(path);
  }
  return paths;
}

/** Whether a path is one of the ignored ones, or below one. */
function ignored(path) {
  return path === "_id" || IGNORED_ACTOR_PATHS.some(p => (path === p) || path.startsWith(`${p}.`));
}

/**
 * @param {object} options        The render options Foundry passed.
 * @param {string} [options.renderContext]  `updateActor`, `updateitems`, `createitems`, …
 * @param {*} [options.renderData]          The change: an object for the actor, an array for embedded documents.
 * @param {(id: string) => string|undefined} itemType  The type of one of the actor's items, by id.
 * @returns {boolean}  False only for a change known not to touch the loadout.
 */
export function affectsLoadout({ renderContext, renderData } = {}, itemType = () => undefined) {
  if ( renderContext === "updateActor" ) {
    if ( !renderData || (typeof renderData !== "object") ) return true;
    const paths = changedPaths(renderData);
    return !paths.length || !paths.every(ignored);
  }
  if ( renderContext === "updateitems" ) {
    if ( !Array.isArray(renderData) || !renderData.length ) return true;
    return renderData.some(change => !NON_PHYSICAL_ITEM_TYPES.includes(itemType(change?._id)));
  }
  return true;
}
