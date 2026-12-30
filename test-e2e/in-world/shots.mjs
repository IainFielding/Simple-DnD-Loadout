/**
 * The scenes behind the README's pictures (see ../screenshots.mjs), built inside Foundry.
 *
 * The suites' hero is a grey silhouette in bare fixtures, which is right for assertions and wrong for
 * a shop window. This builds a separate character: the SRD's level 11 human fighter, renamed, with
 * a full-body portrait and a loadout of magic items. {@link strike} deletes the character and puts
 * back every setting it touched, so the suites never see any of it.
 */

import { load, openTab, waitFor } from "./harness.mjs";
import { closeAll } from "./provision.mjs";

const MODULE = "sogrom-simple-dnd5e-loadout";
const TAB = "sogromLoadout";
const NAME = "Kestra Vane";
const GEAR_TYPES = ["weapon", "equipment", "consumable", "tool", "container", "loot"];

/** What each slot wears in every picture unless a scene says otherwise: `[slot, item name]`. */
const BATTLE = [
  ["head", "Helldusk Helmet"], ["neck", "Amulet of Greater Health"], ["back", "Cloak of Protection"],
  ["body", "Helldusk Armour"], ["wrists", "Hr'a'cknir Bracers"], ["hands", "Gauntlets of Hill Giant Strength"],
  ["feet", "Helldusk Boots"], ["ring-1", "Ring of Protection"], ["ring-2", "Ring of Evasion"],
  ["mainHand", "Balduran's Giantslayer"], ["ranged-1", "Gontr Mael"],
  ["light", "Torch"], ["instrument", "Alfira's Lute"], ["tools", "Thieves' Tools"],
  ["trinket-1", "Scarab of Protection"], ["trinket-2", "Ioun Stone of Protection"]
];

/** The same character with sword and shield, saved as a second set. */
const SHIELD_WALL = { mainHand: "Crimson Mischief", offHand: "Abdel's Trusted Shield", body: "Adamantine Splint Armour" };

/** Everything off but the finery, for a third. */
const COURT = [["body", "Anarchic Blue Outfit"], ["feet", "Acrobat Shoes"], ["back", "Cloak of Protection"], ["ring-1", "Ring of Protection"]];

const hero = () => game.actors.getName(NAME);
const item = name => {
  const found = hero().items.getName(name);
  if ( !found ) throw new Error(`the screenshot character has no "${name}"`);
  return found;
};

let mod;
let savedLayout;

/**
 * Build and dress the character.
 * @param {{gear: object[], portrait: string, token: string}} options  `gear` is item source data;
 *   see `readGear` in ../screenshots.mjs. `artOnly` names the entries wanted only for their picture.
 */
export async function build({ gear, artOnly = [], portrait, token }) {
  mod = await load();
  await closeAll();
  await hero()?.delete();
  savedLayout = game.settings.get(MODULE, "slotLayout");

  const source = (await (game.packs.get("dnd5e.actors24")).getDocument("RandalLv11000000")).toObject();
  delete source._id;
  source.name = NAME;
  source.img = token;
  source.prototypeToken.name = NAME;
  source.items = source.items.filter(i => !GEAR_TYPES.includes(i.type));
  // Ember gives a new character its creation sheet unless it is marked finished; see provision.mjs.
  if ( game.modules.get("ember")?.active ) foundry.utils.setProperty(source, "flags.ember.characterCreation", true);
  const actor = await Actor.create(source);
  if ( actor.getFlag("core", "sheetClass") ) await actor.unsetFlag("core", "sheetClass");
  actor._sheet = null;

  await actor.createEmbeddedDocuments("Item", [...gear.filter(g => !artOnly.includes(g.name)), ...await systemGear(gear)].map(data => {
    const copy = foundry.utils.deepClone(data);
    delete copy._id;
    delete copy.folder;
    foundry.utils.setProperty(copy, "system.equipped", false);
    return copy;
  }));
  await actor.setFlag(MODULE, "portrait", { src: portrait, fit: "cover", focus: 30 });

  const { saveSet, toggleAttunement } = mod.actions;
  await wear(COURT);
  await saveSet(actor, "Court", { notify: false });
  await wear([...BATTLE.filter(([slot]) => !(slot in SHIELD_WALL)), ...Object.entries(SHIELD_WALL)]);
  await saveSet(actor, "Shield Wall", { notify: false });
  await wear(BATTLE);
  // Two of three attuned; the Ioun Stone is worn without, for the hollow badge.
  for ( const name of ["Cloak of Protection", "Ring of Protection"] ) await toggleAttunement(actor, item(name));
  await saveSet(actor, "Battle", { notify: false });
  await actor.update({ "system.attributes.hp.value": actor.system.attributes.hp.max });
  return actor.items.map(i => i.name);
}

/**
 * Items from the system's own SRD pack: the ones whose attunement the pictures show, and the torch.
 * Where the gear includes an item of the same name, its picture is used so the set looks of a piece.
 */
async function systemGear(gear) {
  const pack = game.packs.get("dnd5e.equipment24");
  const art = name => gear.find(g => g.name === name)?.img;
  const wanted = {
    "Cloak of Protection": { img: art("Cloak of Displacement") },
    "Ring of Protection": { img: art("Ring of Regeneration") },
    "Ioun Stone of Protection": {},
    Torch: { "system.quantity": 5 },
    "Potion of Healing": { "system.quantity": 3 },
    "Javelin of Lightning": {}
  };
  const out = [];
  for ( const [name, changes] of Object.entries(wanted) ) {
    const entry = pack.index.find(i => i.name === name);
    if ( !entry ) throw new Error(`the SRD pack has no "${name}"`);
    const data = (await pack.getDocument(entry._id)).toObject();
    for ( const [path, value] of Object.entries(changes) ) if ( value !== undefined ) foundry.utils.setProperty(data, path, value);
    out.push(data);
  }
  return out;
}

/** Take everything off, then put these on. */
async function wear(pairs) {
  const actor = hero();
  for ( const worn of actor.items.filter(i => i.system.equipped) ) await mod.actions.unequipItem(actor, worn, { notify: false });
  for ( const [slot, name] of pairs ) {
    if ( !await mod.actions.equipToSlot(actor, item(name), slot, { notify: false }) ) throw new Error(`could not put ${name} in ${slot}`);
  }
}

/* -------------------------------------------- */
/*  Scenes                                      */
/* -------------------------------------------- */

const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));

/**
 * Open the character's sheet.
 * @param {object} [options]
 * @param {string} [options.tab]       The sheet tab to show. Default: the Loadout tab.
 * @param {boolean} [options.dock]     With the docked loadout beside it.
 * @param {boolean} [options.edit]     In edit mode.
 * @param {number} [options.height]
 * @param {boolean} [options.tidy]     On Tidy 5e's sheet.
 */
export async function open({ tab = TAB, dock = false, edit = false, height = 960, tidy = false } = {}) {
  await closeAll();
  ui.notifications.clear?.();
  const actor = hero();
  if ( tidy ) {
    const id = Object.values(CONFIG.Actor.sheetClasses.character).find(s => /\.Tidy5e/.test(s.id))?.id;
    if ( !id ) throw new Error("Tidy 5e's character sheet is not registered");
    await actor.setFlag("core", "sheetClass", id);
    actor._sheet = null;
    await actor.sheet.render({ force: true });
    await waitFor(() => actor.sheet.rendered, "Tidy's sheet");
    actor.sheet.selectTab(tab);
  } else {
    await openTab(actor);
    const { PLAY, EDIT } = actor.sheet.constructor.MODES;
    await actor.sheet.render({ force: true, mode: edit ? EDIT : PLAY });
    actor.sheet.changeTab(tab, "primary");
  }
  const sheet = actor.sheet;
  sheet.setPosition({ left: 440, top: 40, height });
  if ( dock ) {
    const opened = await mod.dock.LoadoutDock.open(sheet);
    await waitFor(() => opened?.rendered, "the dock");
  }
  await settle();
}

/** The loadout inside the open sheet's tab. */
const tabRoot = () => waitFor(() => hero().sheet.element?.querySelector(".sogrom-loadout"), "the tab's loadout");

/** Open the picker for a slot. */
export async function picker(key) {
  await mod.controller.openPicker({ root: await tabRoot(), actor: hero(), editable: true }, key);
  document.activeElement?.blur();
  await settle(300);
}

/** Open the saved-sets drawer. */
export async function sets() {
  await mod.controller.openSets({ root: await tabRoot(), actor: hero(), editable: true });
  document.activeElement?.blur();
  await settle(300);
}

/** Turn the camp clothes on and pack some. */
export async function camp() {
  await game.settings.set(MODULE, "slotLayout", { ...savedLayout, camp: true });
  for ( const [slot, name] of [["campOutfit", "Anarchic Blue Outfit"], ["campUnderwear", "Human Underwear"], ["campFootwear", "Acrobat Shoes"]] ) {
    await mod.actions.equipToSlot(hero(), item(name), slot, { notify: false });
  }
}

/** Wear plain chain mail, so the picker has better armour to offer. `false` puts things back. */
export async function modest(on = true) {
  await wear(on ? BATTLE.map(([slot, name]) => [slot, slot === "body" ? "Chain Mail" : name]) : BATTLE);
}

/** Put on armour that is too heavy, for the warning badge. `false` puts things back. */
export async function tooHeavy(on = true) {
  await wear(on ? [...BATTLE.filter(([s]) => !["body", "hands"].includes(s)), ["body", "Adamantine Splint Armour"]] : BATTLE);
  await hero().update({ "system.abilities.str.value": on ? 12 : 20 });
}

/** Open the Portrait window. */
export async function portraitWindow() {
  await closeAll();
  const { PortraitConfig } = await import(`/modules/${MODULE}/scripts/app/portrait-config.mjs`);
  const app = await new PortraitConfig({ document: hero() }).render({ force: true });
  app.element.classList.add("lo-shot");
  await settle();
}

/** Open the GM's Configure Slots window. */
export async function slotWindow() {
  for ( const el of document.querySelectorAll(".lo-shot") ) await foundry.applications.instances.get(el.id)?.close({ animate: false });
  const { SlotConfigApp } = await import(`/modules/${MODULE}/scripts/app/slot-config.mjs`);
  const app = new SlotConfigApp();
  await app.render({ force: true });
  app.element.classList.add("lo-shot");
  await settle();
}

/** Delete the character and restore the settings. */
export async function strike() {
  for ( const el of document.querySelectorAll(".lo-shot") ) await foundry.applications.instances.get(el.id)?.close({ animate: false });
  await closeAll();
  if ( savedLayout ) await game.settings.set(MODULE, "slotLayout", savedLayout);
  await hero()?.delete();
}
