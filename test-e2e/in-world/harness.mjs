/**
 * The assertions only a real world can answer, run inside Foundry's own page as the Gamemaster.
 *
 * Imports the module under test directly — Foundry serves this directory because the repo is
 * junction-linked into `Data/modules` — so these call the shipped code against real documents,
 * real dnd5e sheets and real DOM.
 *
 * ## What belongs here rather than in vitest
 *
 * The rules (what fits where, swaps, two-handed grips) are covered by the unit suite and are not
 * repeated. What lives here is what a unit test cannot see: that dnd5e actually renders our tab;
 * that a drop event on a slot really equips the item rather than also sorting the inventory; that
 * the dock actually follows a sheet as it moves, minimises and closes; that an item equipped from
 * the inventory tab shows up on an open loadout.
 */

import { GEAR, HERO, STRANGER, closeAll, resetGear } from "./provision.mjs";

const MODULE = "sogrom-simple-dnd5e-loadout";
const BASE = `/modules/${MODULE}/scripts`;
const TAB = "sogromLoadout";

/* -------------------------------------------- */
/*  A very small test framework                 */
/* -------------------------------------------- */

export class Report {
  cases = [];

  check(name, condition, detail = "") {
    this.cases.push({ name, pass: !!condition, detail: condition ? "" : String(detail) });
    return !!condition;
  }

  equal(name, actual, expected) {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    return this.check(name, pass, pass ? "" : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }

  near(name, actual, expected, tolerance = 2) {
    const pass = Math.abs(actual - expected) <= tolerance;
    return this.check(name, pass, pass ? "" : `expected ${expected} ±${tolerance}, got ${actual}`);
  }

  fail(name, err) {
    this.cases.push({ name, pass: false, detail: `${err?.message ?? err}\n${err?.stack ?? ""}` });
  }

  get summary() {
    const failed = this.cases.filter(c => !c.pass);
    return { total: this.cases.length, failed: failed.length, cases: this.cases };
  }
}

/** Poll until `fn` returns truthy, or throw after `timeout` ms with `label` in the message. */
export async function waitFor(fn, label, timeout = 5000) {
  const start = performance.now();
  for ( ;; ) {
    const value = await fn();
    if ( value ) return value;
    if ( performance.now() - start > timeout ) throw new Error(`timed out waiting for ${label}`);
    await new Promise(r => setTimeout(r, 50));
  }
}

const frame = () => new Promise(r => requestAnimationFrame(() => r()));

/** Import the module's own code. */
export async function load() {
  const [context, actions, dock, tab, controller] = await Promise.all([
    import(`${BASE}/loadout/context.mjs`),
    import(`${BASE}/loadout/actions.mjs`),
    import(`${BASE}/sheet/dock.mjs`),
    import(`${BASE}/sheet/tab.mjs`),
    import(`${BASE}/loadout/controller.mjs`)
  ]);
  return { context, actions, dock, tab, controller };
}

/** The fixture item for a GEAR key. */
export function gear(actor, key) {
  const spec = GEAR.find(g => g.key === key);
  return actor.items.getName(spec.name);
}

/** Which item id the loadout resolves into a slot. */
function slotItem(mod, actor, key) {
  return mod.context.readLayout(actor).layout.cells.find(c => c.key === key)?.item?.id ?? null;
}

/** Open a character's sheet on the loadout tab and return the sheet and the loadout root. */
export async function openTab(actor) {
  const sheet = actor.sheet;
  await sheet.render({ force: true, tab: TAB });
  await waitFor(() => sheet.rendered && sheet.element?.querySelector(`[data-tab="${TAB}"] .sogrom-loadout`), "the loadout tab");
  sheet.changeTab(TAB, "primary");
  return { sheet, root: () => sheet.element.querySelector(`[data-tab="${TAB}"] .sogrom-loadout`) };
}

/** A real drop event carrying an Item payload, dispatched at a slot. */
function dropOn(slot, payload) {
  const dataTransfer = new DataTransfer();
  dataTransfer.setData("text/plain", JSON.stringify(payload));
  slot.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
}

/* -------------------------------------------- */
/*  Entry point                                 */
/* -------------------------------------------- */

/**
 * Run every GM-side suite.
 * @returns {Promise<Record<string, object>>}
 */
export async function all() {
  const mod = await load();
  const results = {};
  const suites = {
    tabSuite, equipSuite, kitSuite, campSuite, barSuite, domSuite, clickSuite, gearSuite, setsSuite, dockSuite,
    dragSuite, keySuite, drawerSuite, refusalSuite, windowSuite,
    otherSheetSuite, apiSuite, settingsSuite, chatSuite,
    configSuite
  };
  for ( const [name, suite] of Object.entries(suites) ) {
    const report = new Report();
    const hero = game.actors.getName(HERO);
    try {
      await closeAll();
      await resetGear(hero);
      await suite(report, mod, hero);
    } catch ( err ) {
      report.fail(`${name} threw`, err);
    }
    results[name] = report.summary;
  }
  await closeAll();
  return results;
}

/* -------------------------------------------- */
/*  Suites                                      */
/* -------------------------------------------- */

/** dnd5e renders our tab, with the loadout in it, and the tab switches like the system's own. */
async function tabSuite(report, mod, hero) {
  const Sheet = dnd5e.applications.actor.CharacterActorSheet;
  report.check("the tab is registered on CharacterActorSheet", Sheet.TABS.some(t => t.tab === TAB));
  report.check("the part sits inside the tab container", Sheet.PARTS[TAB]?.container?.id === "tabs");

  const { sheet, root } = await openTab(hero);
  report.check("the sheet is dnd5e's character sheet", sheet instanceof Sheet);
  report.check("the nav shows the tab button", !!sheet.element.querySelector(`nav.tabs [data-tab="${TAB}"]`));
  report.check("the loadout tab is active", sheet.element.querySelector(`section.tab[data-tab="${TAB}"]`)?.classList.contains("active"));
  report.equal("the default loadout draws 21 slots", root().querySelectorAll(".lo-slot").length, 21);
  report.equal("the hands row reads main, off, then ranged 1 and 2", [...root().querySelectorAll(".lo-hands .lo-slot")].map(s => s.dataset.loSlot), ["mainHand", "offHand", "ranged-1", "ranged-2"]);
  const hand = key => root().querySelector(`.lo-slot[data-lo-slot="${key}"]`).getBoundingClientRect();
  report.check("the weapons in hand are left of the ranged slots", (hand("offHand").right < hand("ranged-1").left) && (hand("mainHand").right <= hand("offHand").left));
  report.equal("the bar holds light, instrument, tools, then the trinkets", [...root().querySelectorAll(".lo-trinkets .lo-slot")].map(s => s.dataset.loSlot), ["light", "instrument", "tools", "trinket-1", "trinket-2", "trinket-3", "trinket-4"]);
  const sizes = [...root().querySelectorAll(".lo-trinkets .lo-slot")].map(s => Math.round(s.getBoundingClientRect().width));
  report.check("kit slots are the same size as trinkets", new Set(sizes).size === 1, sizes.join(", "));
  report.check("no slot uses dnd5e's data-item-id", !root().querySelector("[data-item-id]"));

  sheet.changeTab("inventory", "primary");
  await frame();
  report.check("switching away hides the loadout", !sheet.element.querySelector(`section.tab[data-tab="${TAB}"]`)?.classList.contains("active"));

  await mod.tab.showTab(hero);
  report.check("showTab switches an open sheet back", sheet.element.querySelector(`section.tab[data-tab="${TAB}"]`)?.classList.contains("active"));

  // An item equipped the ordinary way — the inventory tab's toggle — appears on the loadout.
  await gear(hero, "chain").update({ "system.equipped": true });
  await waitFor(() => root()?.querySelector(`.lo-slot[data-lo-slot="body"].is-filled`), "chain mail on the body slot");
  report.check("equipping from the inventory shows the item on the loadout", true);
  report.equal("AC readout follows dnd5e's computed AC", Number(root().querySelector(".lo-stat--ac .lo-stat-value")?.textContent), hero.system.attributes.ac.value);

  // A hidden tab sits out the sheet's renders, and catches up the moment it is shown again.
  sheet.changeTab("inventory", "primary");
  await frame();
  const hiddenRoot = root();
  await gear(hero, "chain").update({ "system.equipped": false });
  await new Promise(r => setTimeout(r, 300));
  report.check("a change while the tab is hidden leaves the hidden loadout alone", root() === hiddenRoot);
  sheet.changeTab(TAB, "primary");
  await waitFor(() => (root() !== hiddenRoot) && root()?.querySelector(`.lo-slot[data-lo-slot="body"].is-empty`), "the shown tab catching up");
  report.check("showing the tab again brings it up to date", true);
}

/** The write path against real documents. */
async function equipSuite(report, mod, hero) {
  const { equipToSlot, unequipSlot, toggleAttunement } = mod.actions;
  const longsword = gear(hero, "longsword");
  const shield = gear(hero, "shield");
  const greatsword = gear(hero, "greatsword");

  report.check("equip longsword to main hand", await equipToSlot(hero, longsword, "mainHand"));
  report.check("…marks it equipped", longsword.system.equipped === true);
  report.equal("…records the slot", hero.getFlag(MODULE, "slots")?.mainHand, longsword.id);

  await equipToSlot(hero, shield, "offHand");
  report.equal("shield in the off hand", slotItem(mod, hero, "offHand"), shield.id);

  await equipToSlot(hero, greatsword, "mainHand");
  report.check("a greatsword clears both hands", !longsword.system.equipped && !shield.system.equipped);
  report.check("…and is itself equipped in the main hand", greatsword.system.equipped && slotItem(mod, hero, "mainHand") === greatsword.id);
  report.check("…and the off hand is blocked", mod.context.readLayout(hero).layout.cells.find(c => c.key === "offHand").blocked);

  report.check("the blocked off hand refuses a shield", !(await equipToSlot(hero, shield, "offHand", { notify: false })));
  report.check("…without equipping it", !shield.system.equipped);

  // Rings: three into two slots, then a swap.
  const rings = ["ringProtection", "ringWarmth", "ringSwimming"].map(k => gear(hero, k));
  await equipToSlot(hero, rings[0], "ring-1");
  await equipToSlot(hero, rings[1], "ring-2");
  await equipToSlot(hero, rings[2], "ring-1");
  report.check("a third ring replaces the first, unequipping it", !rings[0].system.equipped && rings[2].system.equipped);
  await equipToSlot(hero, rings[2], "ring-2", { sourceKey: "ring-1" });
  report.equal("dragging between ring slots swaps them", [slotItem(mod, hero, "ring-1"), slotItem(mod, hero, "ring-2")], [rings[1].id, rings[2].id]);

  // Accessories: lenient placement, then back out.
  const boots = gear(hero, "boots");
  report.check("lenient mode lets boots go in a trinket slot", await equipToSlot(hero, boots, "trinket-2"));
  report.check("unequipSlot takes them off", await unequipSlot(hero, "trinket-2") && !boots.system.equipped);

  // Unequipping through the loadout forgets the slot, so equipping again lands in the natural one…
  await boots.update({ "system.equipped": true });
  report.equal("after a loadout unequip, re-equipping uses the natural slot", slotItem(mod, hero, "feet"), boots.id);

  // …but unequipping from the inventory tab leaves the loadout's memory alone, so the item comes back
  // to where the player last put it.
  await equipToSlot(hero, boots, "trinket-4");
  await boots.update({ "system.equipped": false });
  report.equal("an inventory-tab unequip empties the slot", slotItem(mod, hero, "trinket-4"), null);
  await boots.update({ "system.equipped": true });
  report.equal("…and re-equipping returns the item to it", slotItem(mod, hero, "trinket-4"), boots.id);

  // Attunement is real dnd5e attunement.
  const cloak = gear(hero, "cloak");
  await equipToSlot(hero, cloak, "back");
  const before = hero.system.attributes.attunement.value;
  await toggleAttunement(hero, cloak);
  report.check("attuning sets system.attuned", cloak.system.attuned === true);
  report.equal("…and dnd5e counts it", hero.system.attributes.attunement.value, before + 1);

  // Unslottable items are refused up front.
  report.check("a potion is refused", !(await equipToSlot(hero, gear(hero, "potion"), "trinket-1", { notify: false })));

  // Hooks fire with live documents.
  const seen = [];
  const on = Hooks.on("simpleLoadout.equipped", ({ item, slot }) => seen.push(`${item?.name}@${slot}`));
  const veto = Hooks.on("simpleLoadout.preEquip", ({ item }) => item.name !== "Dagger");
  await equipToSlot(hero, gear(hero, "leather"), "body");
  const vetoed = await equipToSlot(hero, gear(hero, "dagger"), "mainHand", { notify: false });
  Hooks.off("simpleLoadout.equipped", on);
  Hooks.off("simpleLoadout.preEquip", veto);
  report.check("equipped hook fires with the live item", seen.includes("Leather Armor@body"), seen.join(", "));
  report.check("preEquip can veto", vetoed === false && !gear(hero, "dagger").system.equipped);
}

/** The ranged and kit slots, against real dnd5e weapon, consumable and tool documents. */
async function kitSuite(report, mod, hero) {
  const { equipToSlot } = mod.actions;
  const { layout } = mod.context.readLayout(hero);
  const has = key => layout.cells.some(c => c.key === key);
  report.check("the default loadout has both ranged slots and the kit row", ["ranged-1", "ranged-2", "light", "instrument", "tools"].every(has));

  // Equipping the ordinary way lands each in its own slot.
  for ( const key of ["longbow", "torch", "lute", "smiths"] ) await gear(hero, key).update({ "system.equipped": true });
  report.equal("an equipped longbow is slung, not held", slotItem(mod, hero, "ranged-1"), gear(hero, "longbow").id);
  report.equal("an equipped torch goes to the light slot", slotItem(mod, hero, "light"), gear(hero, "torch").id);
  report.equal("a lute goes to the instrument slot", slotItem(mod, hero, "instrument"), gear(hero, "lute").id);
  report.equal("smith's tools go to the tools slot", slotItem(mod, hero, "tools"), gear(hero, "smiths").id);

  // A slung two-handed bow leaves both hands free.
  report.check("a shield still fits the off hand beside a slung longbow", await equipToSlot(hero, gear(hero, "shield"), "offHand", { notify: false }));
  report.check("…and the longbow stays equipped", gear(hero, "longbow").system.equipped);

  // A torch in the off hand.
  report.check("the torch moves into the off hand", await equipToSlot(hero, gear(hero, "torch"), "offHand", { sourceKey: "light", notify: false }));
  report.check("…replacing the shield", !gear(hero, "shield").system.equipped && slotItem(mod, hero, "light") === null);

  // Gripping the longbow blocks the off hand and drops the torch.
  report.check("the longbow moves into the main hand", await equipToSlot(hero, gear(hero, "longbow"), "mainHand", { sourceKey: "ranged-1", notify: false }));
  report.check("…which drops the torch from the off hand", !gear(hero, "torch").system.equipped);
  report.check("…and blocks it", mod.context.readLayout(hero).layout.cells.find(c => c.key === "offHand").blocked);

  // Refusals.
  report.check("a lute will not go on the head", !(await equipToSlot(hero, gear(hero, "lute"), "head", { notify: false })));
  report.check("a longsword will not go in a ranged slot", !(await equipToSlot(hero, gear(hero, "longsword"), "ranged-2", { notify: false })));
  report.check("a tinderbox is not a light source", !(await equipToSlot(hero, gear(hero, "tinderbox"), "light", { notify: false })));
  report.check("a hand crossbow fills the second ranged slot", await equipToSlot(hero, gear(hero, "handCrossbow"), "ranged-2", { notify: false }));

  // The ranged pair follows the two-handed rule, like the melee hands.
  report.check("the longbow back into ranged-1", await equipToSlot(hero, gear(hero, "longbow"), "ranged-1", { sourceKey: "mainHand", notify: false }));
  report.check("…clears the hand crossbow from ranged-2", !gear(hero, "handCrossbow").system.equipped && slotItem(mod, hero, "ranged-2") === null);
  report.check("…blocks ranged-2", mod.context.readLayout(hero).layout.cells.find(c => c.key === "ranged-2").blocked);
  report.check("…and refuses the hand crossbow there", !(await equipToSlot(hero, gear(hero, "handCrossbow"), "ranged-2", { notify: false })));
  report.check("…but not the melee off hand", !mod.context.readLayout(hero).layout.cells.find(c => c.key === "offHand").blocked);
  report.check("a longbow can never go in ranged-2", !(await equipToSlot(hero, gear(hero, "longbow"), "ranged-2", { sourceKey: "ranged-1", notify: false })));

  // The picker for a kit slot lists only that kind.
  const { root, sheet } = await openTab(hero);
  root().querySelector('.lo-slot[data-lo-slot="light"]').click();
  const picker = await waitFor(() => root()?.querySelector(".lo-picker"), "the light picker");
  report.equal("the light picker lists only light sources", [...picker.querySelectorAll(".lo-picker-name")].map(n => n.textContent.trim()), ["Torch"]);
  await sheet.close();
}

/** The fullest bar — five trinkets and the kit — fits the narrow dock on one line. */
async function barSuite(report, mod, hero) {
  const before = game.settings.get(MODULE, "slotLayout");
  try {
    await game.settings.set(MODULE, "slotLayout", { ...foundry.utils.deepClone(before), trinkets: 99 });
    report.equal("the trinket count clamps to five", game.modules.get(MODULE) && mod.context.readLayout(hero).counts.trinket, 5);
    const sheet = hero.sheet;
    await sheet.render({ force: true });
    await waitFor(() => sheet.rendered, "the sheet");
    sheet.setPosition({ left: 700, top: 40 });
    const dock = await mod.dock.LoadoutDock.open(sheet);
    const bar = await waitFor(() => dock?.rendered && dock.element.querySelector(".lo-trinkets"), "the dock's bar");
    await frame();
    const slots = [...bar.querySelectorAll(".lo-slot")];
    report.equal("the full bar has eight slots", slots.length, 8);
    const tops = new Set(slots.map(s => Math.round(s.getBoundingClientRect().top)));
    report.equal("…all on one line in the dock", tops.size, 1);
    const weapons = ["mainHand", "offHand", "ranged-1", "ranged-2"].map(key => dock.element.querySelector(`.lo-slot[data-lo-slot="${key}"]`).getBoundingClientRect());
    report.equal("all four weapon slots are the same size", new Set(weapons.map(r => `${Math.round(r.width)}x${Math.round(r.height)}`)).size, 1);
    report.equal("…and fit the dock on one line", new Set(weapons.map(r => Math.round(r.top))).size, 1);
    await sheet.close();
  } finally {
    await game.settings.set(MODULE, "slotLayout", before);
  }
}

/** Where every slot is drawn, by key, in viewport pixels. */
function slotRects(root) {
  return Object.fromEntries([...root.querySelectorAll(".lo-slot")].map(el => {
    const r = el.getBoundingClientRect();
    return [el.dataset.loSlot, [r.left, r.top, r.width, r.height].map(v => Math.round(v * 2) / 2)];
  }));
}

/** Keys whose position or size differs between two slot maps, ignoring slots only one has. */
function movedSlots(before, after) {
  return Object.keys(before).filter(key => (key in after) && (JSON.stringify(before[key]) !== JSON.stringify(after[key])));
}

/** Camp clothes: behind the GM option, grouped, moving nothing, and packed rather than worn. */
async function campSuite(report, mod, hero) {
  const before = game.settings.get(MODULE, "slotLayout");
  const layoutWith = camp => ({ ...foundry.utils.deepClone(before), camp });
  const { equipToSlot, unequipSlot } = mod.actions;
  try {
    await game.settings.set(MODULE, "slotLayout", layoutWith(false));

    // --- The tab: off, then on.
    const { sheet, root } = await openTab(hero);
    sheet.setPosition({ left: 560, top: 40, width: 800, height: 1000 });
    await frame();
    report.check("camp clothes are off by default: no camp group", !root().querySelector(".lo-camp"));
    const tabOff = slotRects(root());

    const dock = await mod.dock.LoadoutDock.open(sheet);
    await waitFor(() => dock?.rendered && dock.element.querySelector(".sogrom-loadout"), "the dock");
    const dockRoot = () => dock.element.querySelector(".sogrom-loadout");
    await frame();
    const dockOff = slotRects(dockRoot());

    await game.settings.set(MODULE, "slotLayout", layoutWith(true));
    await waitFor(() => root()?.querySelectorAll(".lo-camp .lo-slot").length === 3, "the camp group in the tab");
    await waitFor(() => dockRoot()?.querySelectorAll(".lo-camp .lo-slot").length === 3, "the camp group in the dock");
    await frame();

    const group = root().querySelector(".lo-camp");
    report.equal("the GM option adds exactly the three camp slots, in order",
      [...group.querySelectorAll(".lo-slot")].map(s => s.dataset.loSlot), ["campOutfit", "campUnderwear", "campFootwear"]);
    const style = getComputedStyle(group);
    report.check("the three are grouped inside one visible border",
      (parseFloat(style.borderTopWidth) >= 1) && (style.borderTopStyle !== "none"), `${style.borderTopWidth} ${style.borderTopStyle}`);
    report.check("the group sits inside the stage", !!group.closest(".lo-stage"));

    const tabMoved = movedSlots(tabOff, slotRects(root()));
    report.equal("turning camp on moves no existing slot in the sheet tab", tabMoved, []);
    const dockMoved = movedSlots(dockOff, slotRects(dockRoot()));
    report.equal("…or in the docked window", dockMoved, []);

    // The group must not sit on top of another slot.
    const g = group.getBoundingClientRect();
    const overlaps = [...root().querySelectorAll(".lo-slot:not(.lo-camp .lo-slot)")].filter(el => {
      const r = el.getBoundingClientRect();
      return (r.left < g.right) && (r.right > g.left) && (r.top < g.bottom) && (r.bottom > g.top);
    }).map(el => el.dataset.loSlot);
    report.equal("the camp group covers no other slot", overlaps, []);
    const d = dockRoot().querySelector(".lo-camp").getBoundingClientRect();
    const dockOverlaps = [...dockRoot().querySelectorAll(".lo-slot:not(.lo-camp .lo-slot)")].filter(el => {
      const r = el.getBoundingClientRect();
      return (r.left < d.right) && (r.right > d.left) && (r.top < d.bottom) && (r.bottom > d.top);
    }).map(el => el.dataset.loSlot);
    report.equal("…in the dock either", dockOverlaps, []);

    // --- Packed, not worn.
    const boots = gear(hero, "boots");
    await equipToSlot(hero, boots, "feet", { notify: false });
    report.check("boots of speed on the feet are equipped", boots.system.equipped);
    report.check("dragging them into camp footwear succeeds", await equipToSlot(hero, boots, "campFootwear", { sourceKey: "feet", notify: false }));
    report.check("…and unequips them, so their magic stops", !boots.system.equipped);

    const shoes = gear(hero, "shoes");
    await equipToSlot(hero, shoes, "feet", { notify: false });
    report.check("soft shoes go on the feet", shoes.system.equipped);
    report.check("the packed boots stay in camp meanwhile", slotItem(mod, hero, "campFootwear") === boots.id);

    report.check("swap: boots from camp onto the feet", await equipToSlot(hero, boots, "feet", { sourceKey: "campFootwear", notify: false }));
    report.check("…equips the boots", boots.system.equipped);
    report.check("…and packs the shoes into camp, unequipped", !shoes.system.equipped && slotItem(mod, hero, "campFootwear") === shoes.id);

    const clothes = gear(hero, "travelers");
    report.check("traveler's clothes pack as a camp outfit", await equipToSlot(hero, clothes, "campOutfit", { notify: false }));
    report.check("…without being equipped", !clothes.system.equipped);
    report.check("smallclothes pack as underwear", await equipToSlot(hero, gear(hero, "smallclothes"), "campUnderwear", { notify: false }));
    report.check("chain mail is refused as a camp outfit", !(await equipToSlot(hero, gear(hero, "chain"), "campOutfit", { notify: false })));

    // The menu on a camp slot unpacks rather than unequips.
    await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="campOutfit"].is-filled'), "the packed outfit drawn");
    const slot = root().querySelector('.lo-slot[data-lo-slot="campOutfit"]');
    const rect = slot.getBoundingClientRect();
    slot.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.x + 5, clientY: rect.y + 5 }));
    const menu = await waitFor(() => document.querySelector("#context-menu"), "the camp slot menu");
    const labels = [...menu.querySelectorAll(".context-item")].map(li => li.textContent.trim());
    report.check("a camp slot's menu offers Take Out of Camp, not Unequip", labels.includes("Take Out of Camp") && !labels.includes("Unequip"), labels.join(" | "));
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    report.check("taking the outfit out of camp works", await unequipSlot(hero, "campOutfit", { notify: false }));
    report.check("…and leaves it unequipped", !clothes.system.equipped && slotItem(mod, hero, "campOutfit") === null);

    // --- The GM switch: off again hides the group, and the packed items are simply in the pack.
    await game.settings.set(MODULE, "slotLayout", layoutWith(false));
    await waitFor(() => !root()?.querySelector(".lo-camp"), "the camp group to go");
    report.check("turning the option off removes the group", true);
    report.check("…and nothing packed became equipped", !shoes.system.equipped && !gear(hero, "smallclothes").system.equipped);

    await sheet.close();

    // --- The tools slot takes kits and gaming sets.
    report.check("thieves' tools go in the tools slot", await equipToSlot(hero, gear(hero, "thieves"), "tools", { notify: false }));
    report.check("dice go in the tools slot", await equipToSlot(hero, gear(hero, "dice"), "tools", { notify: false }));
    const tab = await openTab(hero);
    tab.root().querySelector('.lo-slot[data-lo-slot="instrument"]').click();
    const instrumentPicker = await waitFor(() => tab.root()?.querySelector(".lo-picker"), "the instrument picker");
    report.equal("the instrument picker still lists only instruments", [...instrumentPicker.querySelectorAll(".lo-picker-name")].map(n => n.textContent.trim()), ["Lute"]);
    await tab.sheet.close();
  } finally {
    await game.settings.set(MODULE, "slotLayout", before);
  }
}

/** Real events at the rendered loadout. */
async function domSuite(report, mod, hero) {
  const { sheet, root } = await openTab(hero);
  const dagger = gear(hero, "dagger");

  // Drop.
  let inventorySorts = 0;
  const sortHook = Hooks.on("preUpdateItem", (_item, changes) => { if ( "sort" in changes ) inventorySorts++; });
  dropOn(root().querySelector('.lo-slot[data-lo-slot="offHand"]'), { type: "Item", uuid: dagger.uuid });
  await waitFor(() => dagger.system.equipped, "the dropped dagger to equip");
  Hooks.off("preUpdateItem", sortHook);
  report.check("dropping an owned item on a slot equips it there", slotItem(mod, hero, "offHand") === dagger.id);
  report.equal("the sheet's own drop handler did not also sort the inventory", inventorySorts, 0);

  // Drag between slots carries the source slot.
  await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="offHand"].is-filled'), "re-render");
  dropOn(root().querySelector('.lo-slot[data-lo-slot="mainHand"]'), {
    type: "Item", uuid: dagger.uuid, [MODULE]: { actor: hero.uuid, slot: "offHand" }
  });
  await waitFor(() => slotItem(mod, hero, "mainHand") === dagger.id, "the dagger to move hands");
  report.check("dragging from one slot to another moves the item", slotItem(mod, hero, "offHand") === null);

  // A world item from the sidebar, as the GM (allowed by default).
  const worldBoots = await Item.create({ name: "[e2e] Sidebar Boots", type: "equipment", img: "icons/equipment/feet/boots-leather-green.webp", system: { type: { value: "wondrous" } } });
  try {
    await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="feet"]'), "re-render");
    dropOn(root().querySelector('.lo-slot[data-lo-slot="feet"]'), { type: "Item", uuid: worldBoots.uuid });
    const copy = await waitFor(() => hero.items.getName("[e2e] Sidebar Boots"), "a copy in the inventory");
    await waitFor(() => copy.system.equipped, "the copy to equip");
    report.check("a GM dropping a sidebar item copies it in and equips it", slotItem(mod, hero, "feet") === copy.id);
    await copy.delete();
  } finally {
    await worldBoots.delete();
  }

  // Picker.
  await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="neck"]'), "re-render");
  root().querySelector('.lo-slot[data-lo-slot="ring-1"]').click();
  const picker = await waitFor(() => root()?.querySelector(".lo-picker"), "the picker to open");
  const names = [...picker.querySelectorAll(".lo-picker-name")].map(n => n.textContent.trim());
  report.equal("the ring picker lists exactly the rings", names.sort(), ["Ring of Protection", "Ring of Swimming", "Ring of Warmth"]);
  const search = picker.querySelector(".lo-picker-search");
  search.value = "warm";
  search.dispatchEvent(new Event("input", { bubbles: true }));
  report.equal("search filters the list", [...picker.querySelectorAll("li:not([hidden]) .lo-picker-name")].map(n => n.textContent.trim()), ["Ring of Warmth"]);
  picker.querySelector(`[data-lo-choose="${gear(hero, "ringWarmth").id}"]`).click();
  await waitFor(() => gear(hero, "ringWarmth").system.equipped, "the picked ring to equip");
  report.check("choosing from the picker equips into that slot", slotItem(mod, hero, "ring-1") === gear(hero, "ringWarmth").id);

  // Escape closes the picker.
  await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="head"]'), "re-render");
  root().querySelector('.lo-slot[data-lo-slot="head"]').click();
  const headPicker = await waitFor(() => root()?.querySelector(".lo-picker"), "the head picker");
  headPicker.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  report.check("Escape closes the picker", !root().querySelector(".lo-picker"));

  // Context menu.
  const ring = root().querySelector('.lo-slot[data-lo-slot="ring-1"]');
  const rect = ring.getBoundingClientRect();
  ring.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.x + 5, clientY: rect.y + 5 }));
  const menu = await waitFor(() => document.querySelector("#context-menu"), "the context menu");
  const labels = [...menu.querySelectorAll(".context-item")].map(li => li.textContent.trim());
  report.check("the slot menu offers View, Attune and Unequip", ["View Item", "Attune", "Unequip"].every(l => labels.includes(l)), labels.join(" | "));
  [...menu.querySelectorAll(".context-item")].find(li => li.textContent.trim() === "Unequip")?.click();
  await waitFor(() => !gear(hero, "ringWarmth").system.equipped, "unequip from the menu");
  report.check("Unequip from the menu takes the ring off", true);

  // Keyboard.
  await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="mainHand"].is-filled'), "re-render");
  const main = root().querySelector('.lo-slot[data-lo-slot="mainHand"]');
  main.focus();
  main.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  await waitFor(() => !dagger.system.equipped, "Delete to unequip");
  report.check("Delete on a focused slot unequips", true);

  await sheet.close();
}

/**
 * Left-click follows the sheet's mode. In play mode an item with something to do is used and one with
 * nothing to do opens; in edit mode the slot's menu opens. The right-click menu is the same in both,
 * and the dock follows the sheet it is docked to.
 */
async function clickSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const boots = gear(hero, "boots");
  const sword = gear(hero, "longsword");
  await api.equip(hero, boots, "feet");
  await api.equip(hero, sword, "mainHand");
  const { sheet, root } = await openTab(hero);
  const { MODES } = sheet.constructor;
  const used = { boots: 0, sword: 0 };
  // Counted on the instances rather than really used, so no chat card or dialog gets in the way.
  boots.use = async () => { used.boots++; };
  sword.use = async () => { used.sword++; };
  const filled = (element, key) => element?.querySelector(`.lo-slot[data-lo-slot="${key}"].is-filled`);
  const portraitShown = element => {
    const button = element?.querySelector("[data-lo-action='portrait']");
    return !!button && (getComputedStyle(button).display !== "none");
  };
  const menuLabels = async label => {
    const menu = await waitFor(() => document.querySelector("#context-menu"), label);
    const labels = [...menu.querySelectorAll(".context-item")].map(li => li.textContent.trim());
    menu.remove();
    return labels;
  };
  try {
    report.check("a new weapon has something to do", mod.controller.hasSomethingToDo(sword), sword.system.activities?.size);
    report.check("boots have nothing to do", !mod.controller.hasSomethingToDo(boots));

    await sheet.render({ mode: MODES.PLAY });
    await waitFor(() => !sheet.isEditMode && filled(root(), "mainHand") && filled(root(), "feet"), "the sheet in play mode");
    filled(root(), "mainHand").click();
    await waitFor(() => used.sword === 1, "the sword to be used");
    report.check("in play mode, clicking a weapon uses it", !sword.sheet.rendered);
    filled(root(), "feet").click();
    await waitFor(() => boots.sheet.rendered, "the boots to open");
    report.check("in play mode, clicking boots opens them rather than posting a card", used.boots === 0);
    await boots.sheet.close();
    report.check("in play mode the portrait button is hidden", !portraitShown(root()));

    filled(root(), "feet").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const playMenu = await menuLabels("the slot menu in play mode");
    report.check("the right-click menu still offers Unequip and Choose Another in play mode",
      playMenu.includes("Unequip") && playMenu.some(l => l.startsWith("Choose Another")), playMenu.join(" | "));

    await sheet.render({ mode: MODES.EDIT });
    await waitFor(() => sheet.isEditMode && filled(root(), "mainHand"), "the sheet in edit mode");
    filled(root(), "mainHand").click();
    const editMenu = await menuLabels("the slot menu from a click in edit mode");
    report.check("in edit mode, clicking a worn item opens its menu", editMenu.includes("Unequip") && editMenu.some(l => l.startsWith("Choose Another")), editMenu.join(" | "));
    report.check("…without using or opening it", (used.sword === 1) && !sword.sheet.rendered);
    report.check("in edit mode the portrait button is available", portraitShown(root()));

    const dock = await mod.dock.LoadoutDock.open(sheet);
    (await waitFor(() => filled(dock.element, "mainHand"), "the sword in the dock")).click();
    const dockMenu = await menuLabels("the menu from the dock in edit mode");
    report.check("the dock opens the menu while its sheet is in edit mode", dockMenu.includes("Unequip") && (used.sword === 1), dockMenu.join(" | "));
    report.check("…and shows the portrait button", portraitShown(dock.element));
    await sheet.render({ mode: MODES.PLAY });
    await waitFor(() => !sheet.isEditMode && filled(dock.element, "mainHand") && !portraitShown(dock.element), "play mode with the dock open");
    filled(dock.element, "mainHand").click();
    await waitFor(() => used.sword === 2, "the sword to be used from the dock");
    report.check("…and uses the weapon once the sheet is back in play mode", used.sword === 2);
    report.check("…and hides the portrait button without being redrawn", !portraitShown(dock.element));
    await dock.close();

    await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="head"].is-empty'), "an empty head slot");
    root().querySelector('.lo-slot[data-lo-slot="head"]').click();
    report.check("in play mode an empty slot still opens the picker",
      !!(await waitFor(() => root()?.querySelector(".lo-picker"), "the head picker in play mode")));
  } finally {
    delete boots.use;
    delete sword.use;
    for ( const item of [boots, sword] ) if ( item.sheet.rendered ) await item.sheet.close();
    document.querySelector("#context-menu")?.remove();
    await sheet.render({ mode: MODES.PLAY });
    await sheet.close();
  }
}

/**
 * The docked loadout beside a character sheet this module has no code for: a bare ActorSheetV2
 * registered here, with no tabs and no play or edit mode. The header button, docking, following,
 * closing, and a click that opens the item because there is no mode to follow.
 */
async function otherSheetSuite(report, mod, hero) {
  const SheetConfig = foundry.applications.apps.DocumentSheetConfig;
  const sheetId = "e2e-loadout.PlainCharacterSheet";
  if ( !CONFIG.Actor.sheetClasses.character?.[sheetId] ) {
    class PlainCharacterSheet extends foundry.applications.sheets.ActorSheetV2 {
      static DEFAULT_OPTIONS = { classes: ["e2e-plain-sheet"], position: { width: 460, height: 620 } };
      async _renderHTML() {
        const body = document.createElement("div");
        body.textContent = `${this.document.name}: a plain sheet`;
        return body;
      }
      _replaceHTML(result, content) { content.replaceChildren(result); }
    }
    SheetConfig.registerSheet(Actor, "e2e-loadout", PlainCharacterSheet, { types: ["character"], label: "E2E Plain Sheet" });
  }
  const previous = hero.getFlag("core", "sheetClass");
  await api().equip(hero, gear(hero, "boots"), "feet");
  try {
    await hero.setFlag("core", "sheetClass", sheetId);
    hero._sheet = null;
    const sheet = hero.sheet;
    await sheet.render({ force: true });
    await waitFor(() => sheet.rendered, "the plain sheet");
    sheet.setPosition({ left: 640, top: 60 });
    report.check("the plain sheet is neither dnd5e's nor Tidy's", sheet.element.classList.contains("e2e-plain-sheet"));
    const controls = [...sheet._headerControlButtons()].map(c => c.action);
    report.check("its header offers the Loadout control", controls.includes("sogromLoadout"), controls.join(", "));
    report.check("the loadout can dock to it", mod.dock.canDock(sheet));

    const dock = await mod.dock.LoadoutDock.open(sheet);
    await waitFor(() => dock?.rendered && dock.element.querySelector(".sogrom-loadout"), "the dock beside the plain sheet");
    const gap = () => sheet.element.getBoundingClientRect().left - dock.element.getBoundingClientRect().right;
    report.check("the dock docks beside it", Math.abs(gap()) <= 2, `gap ${gap()}`);
    sheet.setPosition({ left: 760 });
    await new Promise(r => requestAnimationFrame(r));
    report.check("…and follows it", Math.abs(gap()) <= 2, `gap ${gap()}`);

    const root = dock.element.querySelector(".sogrom-loadout");
    report.check("with no mode to follow, the loadout carries none", !root.dataset.loMode);
    const portrait = root.querySelector("[data-lo-action='portrait']");
    report.check("…and keeps the portrait button", !!portrait && getComputedStyle(portrait).display !== "none");
    const boots = gear(hero, "boots");
    let used = 0;
    boots.use = async () => { used++; };
    try {
      (await waitFor(() => dock.element.querySelector('.lo-slot[data-lo-slot="feet"].is-filled'), "the boots in the dock")).click();
      await waitFor(() => boots.sheet.rendered, "the boots to open from the dock");
      report.check("clicking a worn item opens it", used === 0);
      await boots.sheet.close();
    } finally {
      delete boots.use;
    }

    await sheet.close();
    await waitFor(() => !mod.dock.LoadoutDock.for(sheet), "the dock to close with the plain sheet");
    report.check("closing the plain sheet closes the dock", true);
  } finally {
    await closeAll();
    if ( previous ) await hero.setFlag("core", "sheetClass", previous);
    else await hero.unsetFlag("core", "sheetClass");
    hero._sheet = null;
  }
}

/** The module's API. */
function api() {
  return game.modules.get(MODULE).api;
}

/**
 * What the loadout says about gear, read from real dnd5e data: proficiency and Strength warnings,
 * charges, the picker's numbers, unidentified items, and taking an Also Worn item off from its menu.
 */
async function gearSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const created = await hero.createEmbeddedDocuments("Item", [
    { name: "[e2e] Plate Armor", type: "equipment", img: "icons/equipment/chest/breastplate-banded-steel.webp",
      system: { type: { value: "heavy" }, armor: { value: 18 }, strength: 18 } },
    { name: "[e2e] Wand of Web", type: "consumable", img: "icons/weapons/wands/wand-gem-violet.webp",
      system: { type: { value: "wand" }, uses: { max: "7", spent: 3 } } },
    { name: "[e2e] Broadsword", type: "weapon", img: "icons/weapons/swords/sword-guard-steel-green.webp",
      system: { type: { value: "martialM" }, properties: ["ver"], damage: { base: { number: 1, denomination: 8, types: ["slashing"] } } } },
    { name: "[e2e] Cloak of Elvenkind", type: "equipment", img: "icons/commodities/gems/gem-rough-cushion-blue.webp",
      system: { type: { value: "wondrous" }, rarity: "rare", properties: ["mgc"], attunement: "required",
        identified: false, unidentified: { name: "[e2e] Strange Garment" } } }
  ]);
  // By source name: the created documents are not guaranteed to come back in the order they were sent
  // (a shuffled order once equipped the broadsword as the "wand"), and an unidentified item's prepared name
  // is its unidentified one.
  const named = name => created.find(i => i._source.name === name);
  const [plate, wand, broadsword, mystery] = ["[e2e] Plate Armor", "[e2e] Wand of Web", "[e2e] Broadsword", "[e2e] Cloak of Elvenkind"].map(named);
  const priorProf = [...(hero.system.traits.armorProf.value ?? [])];
  const { sheet, root } = await openTab(hero);
  const slotEl = key => root()?.querySelector(`.lo-slot[data-lo-slot="${key}"]`);
  const menuItem = async (target, label) => {
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const menu = await waitFor(() => document.querySelector("#context-menu"), `the menu for ${label}`);
    [...menu.querySelectorAll(".context-item")].find(li => li.textContent.trim().startsWith(label))?.click();
  };
  try {
    // Proficiency and Strength, from dnd5e's own proficiency multiplier and the item's requirement.
    await hero.update({ "system.traits.armorProf.value": [] });
    await api.equip(hero, gear(hero, "chain"), "body");
    const warned = await waitFor(() => slotEl("body")?.classList.contains("is-warned") && slotEl("body"), "the chain mail warning");
    report.check("armour without proficiency is marked on its slot", !!warned.querySelector(".lo-badge--warning"));
    report.check("…and the warning is in the item's tooltip", (warned.dataset.tooltipExtras ?? "").includes("Not proficient with this armor"), warned.dataset.tooltipExtras);
    report.check("…and in the slot's accessible name", warned.getAttribute("aria-label").includes("Not proficient"), warned.getAttribute("aria-label"));
    await hero.update({ "system.traits.armorProf.value": ["hvy"] });
    await waitFor(() => slotEl("body") && !slotEl("body").classList.contains("is-warned"), "the warning to clear with proficiency");
    report.check("gaining the proficiency clears the warning", true);

    await api.equip(hero, plate, "body");
    const heavy = await waitFor(() => slotEl("body")?.classList.contains("is-warned") && slotEl("body"), "the Strength warning");
    report.check("armour needing more Strength than the character has warns", (heavy.dataset.tooltipExtras ?? "").includes("Needs Strength 18"), heavy.dataset.tooltipExtras);

    // Charges.
    await api.equip(hero, wand, "mainHand");
    const count = await waitFor(() => slotEl("mainHand")?.querySelector(".lo-count"), "the charge counter");
    report.equal("a wand shows the charges it has left", count.textContent.trim(), "4/7");

    // The picker's numbers: armour class against what is worn, and a versatile weapon's damage.
    await api.equip(hero, gear(hero, "leather"), "body");
    await waitFor(() => slotEl("body")?.dataset.loItem === gear(hero, "leather").id, "leather on the body");
    await menuItem(slotEl("body"), "Choose Another");
    const bodyPicker = await waitFor(() => root()?.querySelector(".lo-picker"), "the body picker");
    const chainRow = bodyPicker.querySelector(`[data-lo-choose="${gear(hero, "chain").id}"]`);
    report.check("the picker shows armour class", chainRow?.querySelector(".lo-picker-stat")?.textContent.includes("AC 16"), chainRow?.textContent);
    report.equal("…and how it compares with the armour worn now", chainRow?.querySelector(".lo-delta [aria-hidden]")?.textContent.trim(), "+5");
    bodyPicker.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    await api.unequip(hero, "mainHand");
    await waitFor(() => slotEl("mainHand")?.classList.contains("is-empty"), "an empty main hand");
    slotEl("mainHand").click();
    const handPicker = await waitFor(() => root()?.querySelector(".lo-picker"), "the main hand picker");
    const damage = handPicker.querySelector(`[data-lo-choose="${broadsword.id}"] .lo-picker-stat`)?.textContent ?? "";
    report.check("the picker shows a versatile weapon's damage both ways", damage.includes("1d8") && damage.includes("1d10"), damage);
    handPicker.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    // Unidentified: placed by its real name, and it stays put when identified.
    await api.equip(hero, mystery);
    report.equal("an unidentified cloak goes on the back by its real name", api.layout(hero).slots.find(s => s.key === "back").itemId, mystery.id);
    report.equal("…while everyone sees its unidentified name", mystery.name, "[e2e] Strange Garment");
    await waitFor(() => slotEl("back")?.dataset.loItem === mystery.id, "the cloak on the back");
    report.check("the Gamemaster still sees its rarity", slotEl("back").classList.contains("rarity-rare"));
    await mystery.update({ "system.identified": true });
    report.equal("identifying it moves nothing", api.layout(hero).slots.find(s => s.key === "back").itemId, mystery.id);

    // Also Worn: the chip's Unequip goes through the loadout, so the hook fires with no slot.
    await hero.updateEmbeddedDocuments("Item", ["ringProtection", "ringWarmth", "ringSwimming"]
      .map(k => ({ _id: gear(hero, k).id, "system.equipped": true })));
    const chip = await waitFor(() => root()?.querySelector(".lo-chip"), "an Also Worn chip");
    const chipItem = hero.items.get(chip.dataset.loUnslotted);
    let hookSlot;
    const hook = Hooks.on("simpleLoadout.unequipped", p => { if ( p.item?.id === chipItem.id ) hookSlot = p.slot; });
    await menuItem(chip, "Unequip");
    await waitFor(() => !chipItem.system.equipped, "the Also Worn ring to come off");
    Hooks.off("simpleLoadout.unequipped", hook);
    report.equal("Unequip on an Also Worn item fires unequipped with no slot", hookSlot, null);
  } finally {
    await sheet.close();
    await hero.update({ "system.traits.armorProf.value": priorProf });
  }
}

/** Saved sets through the real drawer: save, switch, put back on, delete; and nothing moves. */
async function setsSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  await api.equip(hero, gear(hero, "chain"), "body");
  await api.equip(hero, gear(hero, "longsword"), "mainHand");
  await api.equip(hero, gear(hero, "shield"), "offHand");
  const { sheet, root } = await openTab(hero);
  const setsButton = () => root()?.querySelector("[data-lo-action='sets']");
  try {
    await waitFor(() => root()?.querySelector('.lo-slot[data-lo-slot="offHand"].is-filled'), "the kit on");
    const before = slotRects(root());
    report.check("the loadout has a saved-sets button", !!setsButton());

    // Save.
    setsButton().click();
    const drawer = await waitFor(() => root()?.querySelector(".lo-sets"), "the sets drawer");
    report.check("with no sets, the drawer says how to make one", !!drawer.querySelector(".lo-picker-empty"));
    const nameField = drawer.querySelector(".lo-sets-name");
    nameField.value = "Battle";
    let sheetSubmits = 0;
    const submitHook = Hooks.on("preUpdateActor", actor => { if ( actor === hero ) sheetSubmits++; });
    nameField.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    Hooks.off("preUpdateActor", submitHook);
    report.equal("typing a set name does not submit the character sheet", sheetSubmits, 0);
    report.check("…and the drawer stays open", !!root()?.querySelector(".lo-sets"));
    drawer.querySelector("[data-lo-action='save-set']").click();
    await waitFor(() => api.sets(hero).length === 1, "the set to save");
    const named = await waitFor(() => root()?.querySelector(".lo-sets-button.is-current"), "the button to name the set");
    report.equal("the button names the set being worn", named.textContent.trim(), "Battle");
    report.equal("naming the set moved no slot", movedSlots(before, slotRects(root())), []);

    // Change clothes, then put the set back on from the drawer.
    await api.equip(hero, gear(hero, "leather"), "body");
    await api.equip(hero, gear(hero, "greatsword"), "mainHand");
    const greatswordId = gear(hero, "greatsword").id;
    await waitFor(() => (root()?.querySelector('.lo-slot[data-lo-slot="mainHand"]')?.dataset.loItem === greatswordId)
      && root().querySelector(".lo-sets-button:not(.is-current)"), "the new gear to render and the button to stop naming the set");
    report.check("changing gear clears the name", true);
    setsButton().click();
    const drawer2 = await waitFor(() => root()?.querySelector(".lo-sets"), "the sets drawer again");
    drawer2.querySelector("[data-lo-apply-set]").click();
    await waitFor(() => gear(hero, "chain").system.equipped && gear(hero, "shield").system.equipped, "the set to go back on");
    report.check("putting the set on takes the rest off", !gear(hero, "leather").system.equipped && !gear(hero, "greatsword").system.equipped);
    report.equal("…and puts the shield back in the off hand", api.layout(hero).slots.find(s => s.key === "offHand").itemId, gear(hero, "shield").id);

    // The dock has the same button.
    const dock = await mod.dock.LoadoutDock.open(sheet);
    const dockButton = await waitFor(() => dock.element?.querySelector(".lo-sets-button.is-current"), "the dock's set button");
    report.equal("the dock names the set too", dockButton.textContent.trim(), "Battle");
    await dock.close();

    // Delete, confirming in the dialog.
    await waitFor(() => root()?.querySelector(".lo-sets-button.is-current"), "re-render");
    setsButton().click();
    const drawer3 = await waitFor(() => root()?.querySelector(".lo-sets"), "the sets drawer to delete from");
    drawer3.querySelector(".lo-sets-delete").click();
    const yes = await waitFor(() => document.querySelector(".application.dialog [data-action='yes']"), "the delete confirmation");
    yes.click();
    await waitFor(() => api.sets(hero).length === 0, "the set to delete");
    report.check("deleting a set leaves the gear on", gear(hero, "chain").system.equipped);
  } finally {
    await sheet.close();
  }
}

/** The dock follows the sheet without wrapping it. */
async function dockSuite(report, mod, hero) {
  const { LoadoutDock, canDock } = mod.dock;
  const sheet = hero.sheet;
  await sheet.render({ force: true });
  await waitFor(() => sheet.rendered, "the sheet");
  sheet.setPosition({ left: 700, top: 60 });

  report.check("a character sheet can be docked to", canDock(sheet));
  report.check("an unpositioned sheet (like Ember's creation sheet) cannot", !canDock({ document: hero, options: { window: { positioned: false } } }));

  const dock = await LoadoutDock.open(sheet);
  await waitFor(() => dock?.rendered && dock.element.querySelector(".sogrom-loadout"), "the dock");
  report.check("the header toggle finds the open dock", LoadoutDock.for(sheet) === dock);
  report.check("the dock registers in actor.apps", hero.apps[dock.id] === dock);

  const sheetRect = () => sheet.element.getBoundingClientRect();
  const dockRect = () => dock.element.getBoundingClientRect();
  report.check("docked on the left", dock.element.classList.contains("is-docked") && dock.element.dataset.dockSide === "left");
  report.near("its right edge meets the sheet's left edge", dockRect().right, sheetRect().left);
  report.near("its top matches the sheet", dockRect().top, sheetRect().top);

  sheet.setPosition({ left: 900, top: 120 });
  await frame();
  report.near("moving the sheet moves the dock", dockRect().right, sheetRect().left);
  report.near("…vertically too", dockRect().top, sheetRect().top);

  sheet.setPosition({ left: 10 });
  await frame();
  report.equal("no room on the left: it docks on the right", dock.element.dataset.dockSide, "right");
  report.near("…against the sheet's right edge", dockRect().left, sheetRect().right);

  // Keeps up with document changes without listening for them.
  await gear(hero, "cloak").update({ "system.equipped": true });
  await waitFor(() => dock.element.querySelector('.lo-slot[data-lo-slot="back"].is-filled'), "the dock to show the cloak");
  report.check("an item update re-renders the dock", true);

  await sheet.minimize();
  await waitFor(() => dock.element.hidden, "the dock to hide");
  report.check("minimising the sheet hides the dock", true);
  await sheet.maximize();
  await waitFor(() => !dock.element.hidden, "the dock to reappear");
  report.check("restoring the sheet shows it again", true);

  await sheet.close();
  // `rendered` goes false as soon as closing *starts*; the registry is cleared when it finishes.
  await waitFor(() => !LoadoutDock.for(sheet), "the dock to finish closing");
  report.check("closing the sheet closes the dock", !LoadoutDock.for(sheet));
  report.check("…and unregisters it from actor.apps", !hero.apps[dock.id]);

  // The header control is present on the sheet frame.
  await sheet.render({ force: true });
  await waitFor(() => sheet.rendered, "the sheet again");
  const controls = [...sheet._headerControlButtons()].map(c => c.action);
  report.check("the sheet header offers the Loadout control", controls.includes("sogromLoadout"), controls.join(", "));
  await sheet.close();
}

/** Start a drag on an element, as the browser would, and return the transfer to drop it with. */
export async function startDrag(element) {
  const dataTransfer = new DataTransfer();
  element.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
  // dnd5e records the drag a moment after it starts.
  await new Promise(r => setTimeout(r, 50));
  return dataTransfer;
}

/** Drop on an element and end the drag. */
export async function finishDrag(source, target, dataTransfer) {
  for ( const type of ["dragenter", "dragover", "drop"] ) {
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  }
  source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
  // Long enough for a wrong copy to have been created.
  await new Promise(r => setTimeout(r, 600));
}

/** Dragging something off a slot and letting go anywhere but on another slot never duplicates it. */
async function dragSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const sword = gear(hero, "longsword");
  await api.equip(hero, sword, "mainHand");
  const { sheet, root } = await openTab(hero);
  const swords = () => hero.items.filter(i => i.name === sword.name).length;
  const slot = () => root()?.querySelector('.lo-slot[data-lo-slot="mainHand"].is-filled');
  try {
    await waitFor(slot, "the sword in hand");
    const before = hero.items.size;
    let source = slot();
    await finishDrag(source, root(), await startDrag(source));
    report.equal("letting go between the slots duplicates nothing", [swords(), hero.items.size], [1, before]);
    report.check("…and leaves the item where it was", slotItem(mod, hero, "mainHand") === sword.id);
    report.check("…and the slots stop glowing", !root().querySelector(".is-drop-ok, .is-drop-bad, .is-dragging"));

    source = slot();
    const inventory = sheet.element.querySelector('section.tab[data-tab="inventory"]');
    await finishDrag(source, inventory, await startDrag(source));
    report.equal("dropping it on the sheet's inventory moves rather than copies", [swords(), hero.items.size], [1, before]);
    report.check("the drag is over for dnd5e's own sheets too", !CONFIG.ux.DragDrop.getPayload?.({}));
  } finally {
    await sheet.close();
  }
}

/** Delete on the loadout is the loadout's alone: Foundry would delete the selected tokens. */
async function keySuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const boots = gear(hero, "boots");
  await api.equip(hero, boots, "feet");
  const { sheet, root } = await openTab(hero);
  const slot = key => root()?.querySelector(`.lo-slot[data-lo-slot="${key}"]`);
  let reached = 0;
  const listener = event => { if ( ["Delete", "Backspace"].includes(event.key) ) reached++; };
  window.addEventListener("keydown", listener);
  const press = (target, key, options = {}) => {
    target.focus();
    target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...options }));
  };
  try {
    await waitFor(() => slot("feet")?.classList.contains("is-filled"), "the boots on");
    press(slot("head"), "Delete");
    press(slot("head"), "Backspace");
    press(slot("feet"), "Delete", { repeat: true });
    await new Promise(r => setTimeout(r, 300));
    report.check("a held Delete does not unequip", boots.system.equipped);
    const filled = slot("feet");
    press(filled, "Delete");
    press(filled, "Delete");
    await waitFor(() => !boots.system.equipped, "Delete to unequip");
    report.equal("Delete and Backspace on any slot never reach Foundry's own keys", reached, 0);

    slot("head").click();
    const search = await waitFor(() => root()?.querySelector(".lo-picker-search"), "the picker");
    const event = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
    search.dispatchEvent(event);
    report.check("Backspace still works in the picker's search", !event.defaultPrevented);
  } finally {
    window.removeEventListener("keydown", listener);
    await sheet.close();
  }
}

/** A drawer survives the loadout being redrawn under it, and changes it doesn't show don't redraw it. */
async function drawerSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const hp = hero.system._source?.attributes?.hp?.value ?? hero._source.system.attributes.hp.value;
  const { sheet, root } = await openTab(hero);
  let dock = null;
  try {
    const shown = root();
    await hero.update({ "system.attributes.hp.value": (hp || 0) + 1 });
    await new Promise(r => setTimeout(r, 300));
    report.check("a hit point change leaves the shown Loadout tab alone", root() === shown);

    const survives = async (label, current) => {
      current().querySelector("[data-lo-action='sets']").click();
      const drawer = await waitFor(() => current()?.querySelector(".lo-sets"), `the sets drawer in ${label}`);
      const field = drawer.querySelector(".lo-sets-name");
      field.focus();
      field.value = "Half typed";
      const old = current();
      const boots = gear(hero, "boots");
      await boots.update({ "system.equipped": !boots.system.equipped });
      await waitFor(() => (current() !== old) && current()?.querySelector(".lo-sets"), `${label} to redraw with its drawer`);
      const input = current().querySelector(".lo-sets-name");
      report.equal(`in ${label}, a redraw keeps the drawer and what was typed`, input.value, "Half typed");
      report.check("…and the focus", document.activeElement === input);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await boots.update({ "system.equipped": !boots.system.equipped });
      await new Promise(r => setTimeout(r, 400));
      report.check("…and a closed drawer stays closed", !current().querySelector(".lo-picker"));
    };
    await survives("the tab", root);
    dock = await mod.dock.LoadoutDock.open(sheet);
    await survives("the dock", () => dock.element?.querySelector(".sogrom-loadout"));
    await dock.close();
    dock = null;

    // The picker, with a search; then a double click on a choice.
    root().querySelector('.lo-slot[data-lo-slot="ring-1"]').click();
    const picker = await waitFor(() => root()?.querySelector(".lo-picker"), "the ring picker");
    const search = picker.querySelector(".lo-picker-search");
    search.value = "warm";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const old = root();
    await gear(hero, "boots").update({ "system.equipped": true });
    await waitFor(() => (root() !== old) && root()?.querySelector(".lo-picker-search")?.value === "warm", "the picker after a redraw");
    report.equal("a redraw keeps the picker's search filtering",
      [...root().querySelectorAll(".lo-picker li:not([hidden]) .lo-picker-name")].map(n => n.textContent.trim()), ["Ring of Warmth"]);
    const equipped = [];
    const hook = Hooks.on(api.HOOKS.equipped, p => equipped.push(p.slot));
    const choice = root().querySelector(`[data-lo-choose="${gear(hero, "ringWarmth").id}"]`);
    choice.click();
    choice.click();
    await waitFor(() => gear(hero, "ringWarmth").system.equipped && !root()?.querySelector(".lo-picker"), "the ring on and the picker gone");
    await new Promise(r => setTimeout(r, 400));
    Hooks.off(api.HOOKS.equipped, hook);
    report.equal("a double click on a choice equips once", equipped, ["ring-1"]);
    report.check("…and the picker does not come back", !root().querySelector(".lo-picker"));
  } finally {
    await dock?.close();
    await hero.update({ "system.attributes.hp.value": hp });
    await sheet.close();
  }
}

/** Another module cancelling a write: nothing is claimed, and nothing false stays on screen. */
async function refusalSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const { sheet, root } = await openTab(hero);
  const fired = [];
  const hooks = [[api.HOOKS.equipped, Hooks.on(api.HOOKS.equipped, () => fired.push("equipped"))]];
  const blockWrites = Hooks.on("preUpdateItem", (item, changes) => (item.parent === hero) && ("equipped" in (changes.system ?? {})) ? false : undefined);
  hooks.push(["preUpdateItem", blockWrites]);
  let world = null;
  try {
    const slot = root().querySelector('.lo-slot[data-lo-slot="feet"]');
    dropOn(slot, { type: "Item", uuid: gear(hero, "boots").uuid });
    await new Promise(r => setTimeout(r, 800));
    report.check("a cancelled equip leaves the slot empty on screen",
      !!root().querySelector('.lo-slot[data-lo-slot="feet"].is-empty:not(.is-pending)'));
    report.equal("…api.equip says nothing changed", await api.equip(hero, gear(hero, "boots"), "feet"), false);
    report.equal("…and no equipped hook fires", fired, []);
    Hooks.off("preUpdateItem", blockWrites);

    world = await Item.create({ name: "[e2e] Vetoed Boots", type: "equipment", img: "icons/equipment/feet/boots-leather-green.webp",
      system: { type: { value: "wondrous" } } });
    const veto = Hooks.on(api.HOOKS.preEquip, () => false);
    hooks.push([api.HOOKS.preEquip, veto]);
    const before = hero.items.size;
    dropOn(root().querySelector('.lo-slot[data-lo-slot="feet"]'), { type: "Item", uuid: world.uuid });
    await new Promise(r => setTimeout(r, 1000));
    report.equal("a vetoed drop from the sidebar leaves no copy in the inventory", hero.items.size, before);
  } finally {
    for ( const [name, id] of hooks ) Hooks.off(name, id);
    await world?.delete();
    await sheet.close();
  }
}

/** The windows around the loadout: a missing tab, unsaved portrait choices, a locked actor, a detached sheet. */
async function windowSuite(report, mod, hero) {
  const api = game.modules.get(MODULE).api;
  const { LoadoutDock, canDock } = mod.dock;
  const { sheet } = await openTab(hero);
  const Sheet = sheet.constructor;
  try {
    // openTab on a sheet that has no Loadout tab, as when the GM switched it off.
    sheet.changeTab("features", "primary");
    const own = Object.getOwnPropertyDescriptor(Sheet, "PARTS");
    const parts = Object.fromEntries(Object.entries(Sheet.PARTS).filter(([id]) => id !== TAB));
    Object.defineProperty(Sheet, "PARTS", { value: parts, configurable: true, writable: true });
    try {
      await api.openTab(hero);
    } finally {
      if ( own ) Object.defineProperty(Sheet, "PARTS", own);
      else delete Sheet.PARTS;
    }
    report.equal("openTab leaves a sheet without the tab on the tab it shows", sheet.tabGroups.primary, "features");

    // Portrait choices not saved yet.
    const { PortraitConfig } = await import(`${BASE}/app/portrait-config.mjs`);
    const portrait = new PortraitConfig({ document: hero });
    await portrait.render({ force: true });
    const select = () => portrait.element.querySelector("select");
    const first = await waitFor(select, "the portrait form");
    first.value = "contain";
    first.dispatchEvent(new Event("change", { bubbles: true }));
    await portrait.render();
    await waitFor(() => select() !== first, "the portrait form to redraw");
    report.equal("a redraw keeps an unsaved portrait choice", select().value, "contain");
    report.equal("…in the preview too", portrait.element.querySelector(".lo-portrait-preview img").style.objectFit, "contain");
    await portrait.close();
    report.check("…and saves nothing by itself", !hero.getFlag(MODULE, "portrait")?.fit);

    // An actor in a locked compendium can be looked at, not changed.
    let stored = null;
    for ( const pack of game.packs.filter(p => (p.documentName === "Actor") && p.locked) ) {
      const entry = [...(await pack.getIndex())].find(i => i.type === "character");
      if ( entry ) stored = await pack.getDocument(entry._id);
      if ( stored ) break;
    }
    report.check("there is a character in a locked compendium to look at", stored?.isOwner);
    if ( stored ) {
      await stored.sheet.render({ force: true });
      const readOnly = await LoadoutDock.open(stored.sheet);
      report.check("the dock is read-only for it", !!readOnly.element.querySelector(".lo-slot")
        && !readOnly.element.querySelector("[data-lo-action='sets']") && !readOnly.element.querySelector(".lo-slot[draggable='true']"));
      await stored.sheet.close();
    }

    // Foundry can move the sheet to a browser window of its own.
    const dock = await LoadoutDock.open(sheet);
    await waitFor(() => dock.rendered, "the dock");
    await sheet.detachWindow();
    await waitFor(() => sheet.element.ownerDocument !== document, "the sheet to detach");
    await waitFor(() => !LoadoutDock.for(sheet), "the dock to close");
    report.check("detaching the sheet closes its dock", !dock.rendered);
    report.check("a detached sheet offers no dock", !canDock(sheet) && (await LoadoutDock.open(sheet)) === null);
  } finally {
    await sheet.close();
  }
}

/** The public API, as another module would use it. */
async function apiSuite(report, _mod, hero) {
  const api = game.modules.get(MODULE)?.api;
  report.check("the API is published", !!api);
  report.equal("classify", api.classify(gear(hero, "boots")), { kind: "feet", source: "name" });
  report.check("equip without a slot picks the natural one", await api.equip(hero, gear(hero, "boots")));
  report.equal("…feet", api.layout(hero).slots.find(s => s.key === "feet").itemId, gear(hero, "boots").id);
  report.check("unequip by item", await api.unequip(hero, gear(hero, "boots")));
  report.check("…is unequipped", !gear(hero, "boots").system.equipped);
  report.check("equip into an explicit slot", await api.equip(hero, gear(hero, "ioun"), "trinket-3"));
  report.equal("layout reports unslotted ids", api.layout(hero).unslotted, []);
  report.check("equip refuses quietly", (await api.equip(hero, gear(hero, "potion"))) === false);

  const dock = await api.openDock(hero);
  report.check("openDock opens the sheet and the dock", hero.sheet.rendered && dock?.rendered);
  await hero.sheet.close();
}

/** World settings reshape open loadouts. */
async function settingsSuite(report, mod, hero) {
  const { root } = await openTab(hero);
  const before = game.settings.get(MODULE, "slotLayout");
  try {
    await game.settings.set(MODULE, "slotLayout", { rings: 4, trinkets: 0, disabled: ["wrists"] });
    await waitFor(() => root()?.querySelectorAll('.lo-slot[data-lo-kind="ring"]').length === 4, "four ring slots");
    report.check("more rings appear on an open sheet", true);
    report.check("disabled slots disappear", !root().querySelector('.lo-slot[data-lo-kind="wrists"]'));
    report.check("zero trinkets leaves the kit on the bar and no trinket slots", !root().querySelector(".lo-slot--trinket") && root().querySelectorAll(".lo-trinkets .lo-slot").length === 3);

    // Something worn in a slot that is switched off stays equipped and is listed.
    await game.settings.set(MODULE, "slotLayout", { rings: 1, trinkets: 0, disabled: [] });
    await gear(hero, "ringProtection").update({ "system.equipped": true });
    await gear(hero, "ringWarmth").update({ "system.equipped": true });
    await waitFor(() => root()?.querySelector(".lo-unslotted .lo-chip"), "the Also Worn list");
    report.check("a worn item with no room is listed under Also Worn", true);
    report.check("…and stays equipped", gear(hero, "ringWarmth").system.equipped || gear(hero, "ringProtection").system.equipped);
  } finally {
    await game.settings.set(MODULE, "slotLayout", before);
  }
  await game.settings.set(MODULE, "strictSlots", true);
  try {
    const refused = !(await mod.actions.equipToSlot(hero, gear(hero, "boots"), "head", { notify: false }));
    report.check("strict mode refuses boots on the head", refused);
  } finally {
    await game.settings.set(MODULE, "strictSlots", false);
  }
  const stranger = game.actors.getName(STRANGER);
  report.check("the stranger exists for the player suite", !!stranger);
}

/** The GM's chat card setting: real ChatMessage documents, rendered by Foundry's own chat code. */
async function chatSuite(report, mod, hero) {
  const { applySet, equipToSlot, saveSet, unequipSlot } = mod.actions;
  const before = game.settings.get(MODULE, "chatCards");
  const posted = [];
  const hook = Hooks.on("createChatMessage", message => {
    if ( message.speaker?.actor === hero.id ) posted.push(message);
  });
  /** Run a change and return the cards it posted. */
  const cardsFrom = async fn => {
    posted.length = 0;
    await fn();
    return [...posted];
  };
  const linesOf = async message => {
    const html = await message.renderHTML();
    return [...html.querySelectorAll(".sogrom-lo-chat .lo-chat-change")].map(li => ({
      change: li.dataset.change, text: li.querySelector(".lo-chat-text")?.textContent.trim(), img: !!li.querySelector("img")
    }));
  };
  try {
    await game.settings.set(MODULE, "chatCards", "none");
    let cards = await cardsFrom(() => equipToSlot(hero, gear(hero, "longsword"), "mainHand"));
    report.equal("off: an equip posts nothing", cards.length, 0);

    await game.settings.set(MODULE, "chatCards", "public");
    cards = await cardsFrom(() => equipToSlot(hero, gear(hero, "shield"), "offHand"));
    report.equal("public: an equip posts one card", cards.length, 1);
    report.equal("…visible to everyone", cards[0]?.whisper ?? null, []);
    const [equipLine] = cards[0] ? await linesOf(cards[0]) : [];
    report.equal("…whose line is an equip", equipLine?.change, "equip");
    report.check("…naming the item and the slot", /Shield/.test(equipLine?.text) && /Off Hand/.test(equipLine?.text), equipLine?.text);
    report.check("…with the item's picture", equipLine?.img);

    const [ringA, ringB] = ["ringProtection", "ringWarmth"].map(k => gear(hero, k));
    await equipToSlot(hero, ringA, "ring-1");
    await equipToSlot(hero, ringB, "ring-2");
    cards = await cardsFrom(() => equipToSlot(hero, ringA, "ring-2", { sourceKey: "ring-1" }));
    const swapLines = cards[0] ? await linesOf(cards[0]) : [];
    report.equal("a swap is one card with one swap line", swapLines.map(l => l.change), ["swap"]);

    cards = await cardsFrom(() => equipToSlot(hero, gear(hero, "greatsword"), "mainHand"));
    const gripLines = cards[0] ? await linesOf(cards[0]) : [];
    report.equal("a greatsword reports the replaced sword and the freed off hand", gripLines.map(l => l.change), ["replace", "unequip"]);

    const battle = await saveSet(hero, "Battle", { notify: false });
    await unequipSlot(hero, "mainHand");
    cards = await cardsFrom(() => applySet(hero, battle.id, { notify: false }));
    report.equal("putting on a set posts one card", cards.length, 1);
    report.check("…flavoured with the set's name", /Battle/.test(cards[0]?.flavor ?? ""), cards[0]?.flavor);

    await game.settings.set(MODULE, "chatCards", "gm");
    cards = await cardsFrom(() => unequipSlot(hero, "ring-1"));
    const gmIds = game.users.filter(u => u.isGM).map(u => u.id).sort();
    report.equal("gm: the card is whispered to the GMs", [...(cards[0]?.whisper ?? [])].sort(), gmIds);
  } finally {
    Hooks.off("createChatMessage", hook);
    await game.settings.set(MODULE, "chatCards", before);
    const ours = game.messages.filter(m => (m.speaker?.actor === hero.id) && m.content.includes("sogrom-lo-chat"));
    if ( ours.length ) await ChatMessage.deleteDocuments(ours.map(m => m.id));
  }
}

/** The two small windows: they render, and what they save is what the loadout then reads. */
async function configSuite(report, mod, hero) {
  const { SlotConfigApp } = await import(`${BASE}/app/slot-config.mjs`);
  const { PortraitConfig } = await import(`${BASE}/app/portrait-config.mjs`);
  const before = game.settings.get(MODULE, "slotLayout");

  // Configure Slots.
  const slots = new SlotConfigApp();
  await slots.render({ force: true });
  await waitFor(() => slots.rendered && slots.element.querySelector("range-picker[name=rings]"), "the slot config form");
  report.equal("the slot form offers every toggleable slot", slots.element.querySelectorAll('input[name^="enabled."]').length, 10);
  report.check("…and the camp clothes switch", !!slots.element.querySelector('input[name="camp"]'));
  report.check("…and a ranged slot count", !!slots.element.querySelector("range-picker[name=ranged]"));
  try {
    slots.element.querySelector("range-picker[name=rings]").value = 3;
    slots.element.querySelector("range-picker[name=trinkets]").value = 2;
    slots.element.querySelector("range-picker[name=ranged]").value = 1;
    slots.element.querySelector('input[name="enabled.waist"]').checked = false;
    slots.element.querySelector('input[name="enabled.instrument"]').checked = false;
    await slots.submit();
    report.equal("submitting saves the layout", game.settings.get(MODULE, "slotLayout"), { rings: 3, trinkets: 2, ranged: 1, camp: false, disabled: ["waist", "instrument"] });
    report.equal("…which the loadout reads", mod.context.readLayout(hero).layout.cells.filter(c => c.kind === "ring").length, 3);
  } finally {
    await game.settings.set(MODULE, "slotLayout", before);
    await slots.close();
  }

  // Portrait.
  const portrait = new PortraitConfig({ document: hero });
  await portrait.render({ force: true });
  await waitFor(() => portrait.rendered && portrait.element.querySelector("file-picker"), "the portrait form");
  report.check("the portrait form has a live preview", !!portrait.element.querySelector(".lo-portrait-preview img"));
  portrait.element.querySelector("file-picker").value = "icons/svg/cowled.svg";
  portrait.element.querySelector("select").value = "contain";
  portrait.element.querySelector("range-picker").value = 40;
  await portrait.submit();
  await waitFor(() => hero.getFlag(MODULE, "portrait")?.src, "the portrait flag");
  report.equal("submitting saves the portrait", mod.context.portraitFor(hero), { src: "icons/svg/cowled.svg", fit: "contain", focus: 40, placeholder: true });
  await hero.unsetFlag(MODULE, "portrait");
}
