/**
 * Performance measurements, run inside Foundry's page as the Gamemaster. Nothing here asserts: it
 * returns numbers for `perf.mjs` to print and keep, so a change can be compared with a baseline.
 *
 * The hero is made heavy for the run (120 spells, 60 features with uses, worn gear), then put back.
 *
 *   combat   HP, spell-slot and feature-use updates, as a fight produces them, with the sheet and the
 *            dock open: how often each loadout surface re-renders, and what a render costs. Run twice,
 *            with the Loadout tab hidden (sheet on Inventory) and shown.
 *   part     the loadout's own share of a render, timed directly: context, template, binding.
 *   drop     equip/unequip through the actions, until the dock shows the result.
 *   interact opening the dock, switching to the tab, lighting slots on drag start, opening the picker.
 *   drag     moving the sheet one step per frame, with and without a dock following it.
 *   glow     frame times while every slot is lit for a drag, against an idle baseline.
 */

import { GEAR, HERO, closeAll, resetGear } from "./provision.mjs";

const MODULE = "sogrom-simple-dnd5e-loadout";
const BASE = `/modules/${MODULE}/scripts`;
const TAB = "sogromLoadout";
const FILLER_FLAG = "perfFiller";

const frame = () => new Promise(r => requestAnimationFrame(() => r()));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Mean, median, p95 and max of a list of numbers, rounded to 0.01. */
function stats(values) {
  if ( !values.length ) return { n: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const r = v => Math.round(v * 100) / 100;
  return {
    n: values.length,
    mean: r(values.reduce((s, v) => s + v, 0) / values.length),
    p50: r(at(0.5)),
    p95: r(at(0.95)),
    max: r(sorted.at(-1))
  };
}

/** Poll every frame until `fn` is truthy; resolves with the elapsed ms, or null on timeout. */
async function untilFrame(fn, timeout = 5000) {
  const start = performance.now();
  for ( ;; ) {
    if ( fn() ) return performance.now() - start;
    if ( performance.now() - start > timeout ) return null;
    await frame();
  }
}

/**
 * Count and time renders of an application class through its pre-render and render hooks.
 * @param {string} className
 * @returns {{renders: number[], stop: Function}}
 */
function watchRenders(className) {
  const started = new Map();
  const renders = [];
  const pre = Hooks.on(`preRender${className}`, app => started.set(app.id, performance.now()));
  const post = Hooks.on(`render${className}`, app => {
    const t = started.get(app.id);
    if ( t !== undefined ) renders.push(performance.now() - t);
    started.delete(app.id);
  });
  return { renders, stop: () => { Hooks.off(`preRender${className}`, pre); Hooks.off(`render${className}`, post); } };
}

/** Make the hero a realistic mid-level character: lots of spells and features, gear worn. */
async function makeHeavy(hero) {
  const filler = [];
  for ( let i = 0; i < 120; i++ ) {
    filler.push({ name: `Perf Spell ${i}`, type: "spell", system: { level: i % 10 }, flags: { [MODULE]: { [FILLER_FLAG]: true } } });
  }
  for ( let i = 0; i < 60; i++ ) {
    filler.push({
      name: `Perf Feature ${i}`, type: "feat",
      system: { uses: { max: "3", spent: 0 } },
      flags: { [MODULE]: { [FILLER_FLAG]: true } }
    });
  }
  await hero.createEmbeddedDocuments("Item", filler);
  const wear = ["longsword", "shield", "chain", "boots", "cloak", "ringProtection", "ringWarmth", "ioun", "torch", "lute", "longbow"];
  const updates = wear.map(key => hero.items.getName(GEAR.find(g => g.key === key).name))
    .filter(Boolean).map(item => ({ _id: item.id, "system.equipped": true }));
  await hero.updateEmbeddedDocuments("Item", updates);
}

async function removeFiller(hero) {
  const ids = hero.items.filter(i => i.getFlag(MODULE, FILLER_FLAG)).map(i => i.id);
  if ( ids.length ) await hero.deleteEmbeddedDocuments("Item", ids);
}

/** Open the sheet on a tab, with the dock beside it. */
async function openSurfaces(hero, mod, tab) {
  const sheet = hero.sheet;
  await sheet.render({ force: true, tab });
  await untilFrame(() => sheet.rendered && sheet.element);
  sheet.changeTab(tab, "primary");
  sheet.setPosition({ left: 700, top: 60 });
  const dock = await mod.dock.LoadoutDock.open(sheet);
  await untilFrame(() => dock?.rendered && dock.element.querySelector(".sogrom-loadout"));
  await sleep(300);
  return { sheet, dock };
}

/**
 * The updates a round of combat makes, none of which changes what is worn.
 * @param {Actor} hero
 * @param {number} rounds
 */
async function combatUpdates(hero, rounds) {
  const features = hero.items.filter(i => i.getFlag(MODULE, FILLER_FLAG) && (i.type === "feat")).slice(0, rounds);
  const counts = { hp: 0, slots: 0, uses: 0 };
  for ( let i = 0; i < rounds; i++ ) {
    const hp = hero.system.attributes.hp;
    await hero.update({ "system.attributes.hp.value": Math.max(1, (hp.max || 20) - (i % 5)) });
    counts.hp++;
    await sleep(60);
    await hero.update({ "system.attributes.hp.temp": i % 3 });
    counts.hp++;
    await sleep(60);
    await hero.update({ "system.spells.spell1.value": i % 3 });
    counts.slots++;
    await sleep(60);
    const feature = features[i % features.length];
    if ( feature ) {
      await feature.update({ "system.uses.spent": (i % 3) });
      counts.uses++;
      await sleep(60);
    }
  }
  await sleep(300);
  return counts;
}

/** One combat scenario: count and time every loadout render the updates cause. */
async function combatScenario(hero, mod, tab, rounds) {
  await closeAll();
  const { sheet } = await openSurfaces(hero, mod, tab);
  const sheetWatch = watchRenders("CharacterActorSheet");
  const dockWatch = watchRenders("LoadoutDock");
  let tabParts = 0;
  const partHook = Hooks.on("dnd5e.prepareSheetContext", (_sheet, partId) => { if ( partId === TAB ) tabParts++; });
  const t0 = performance.now();
  const updates = await combatUpdates(hero, rounds);
  const elapsed = performance.now() - t0;
  sheetWatch.stop();
  dockWatch.stop();
  Hooks.off("dnd5e.prepareSheetContext", partHook);
  const result = {
    activeTab: sheet.tabGroups.primary,
    updates,
    totalUpdates: updates.hp + updates.slots + updates.uses,
    sheetRenders: sheetWatch.renders.length,
    sheetRenderMs: stats(sheetWatch.renders),
    loadoutTabRenders: tabParts,
    dockRenders: dockWatch.renders.length,
    dockRenderMs: stats(dockWatch.renders),
    elapsedMs: Math.round(elapsed)
  };
  await closeAll();
  return result;
}

/** The loadout's own share of a render: context, template and binding, timed directly. */
async function partScenario(hero, mod, iterations = 60) {
  const { renderTemplate } = foundry.applications.handlebars;
  const tpl = `modules/${MODULE}/templates/dock.hbs`;
  const context = [];
  const template = [];
  const bind = [];
  const host = document.createElement("div");
  host.style.cssText = "position: fixed; left: -5000px; top: 0; width: 360px;";
  document.body.append(host);
  for ( let i = 0; i < iterations; i++ ) {
    let t = performance.now();
    const ctx = mod.context.buildLoadoutContext(hero, { surface: "dock", editable: true });
    context.push(performance.now() - t);
    t = performance.now();
    const html = await renderTemplate(tpl, ctx);
    template.push(performance.now() - t);
    t = performance.now();
    host.innerHTML = html;
    mod.controller.bindLoadout(host.querySelector(".sogrom-loadout"), { actor: hero, editable: true, mode: () => "play" });
    host.getBoundingClientRect();
    bind.push(performance.now() - t);
  }
  host.remove();
  return {
    items: hero.items.size,
    contextMs: stats(context),
    templateMs: stats(template),
    domAndBindMs: stats(bind)
  };
}

/**
 * Drop an item on a dock slot and take it off again with Delete, as a player does, timing each until
 * the dock first shows the change (`feedback`) and until the server-confirmed render shows it.
 */
async function dropScenario(hero, mod, iterations = 8) {
  await closeAll();
  const { dock } = await openSurfaces(hero, mod, "inventory");
  const item = hero.items.getName(GEAR.find(g => g.key === "ringSwimming").name);
  const key = "trinket-1";
  const slot = () => dock.element?.querySelector(`.lo-slot[data-lo-slot="${key}"]`);
  const pending = () => slot()?.classList.contains("is-pending");
  const equip = [];
  const equipFeedback = [];
  const unequip = [];
  const unequipFeedback = [];
  const stages = {};
  const time = async (act, feedback, done, into, intoFeedback) => {
    const marks = markStages(hero);
    const t = performance.now();
    act();
    const seen = await untilFrame(feedback);
    if ( seen !== null ) intoFeedback.push(performance.now() - t);
    const confirmed = await untilFrame(done);
    if ( confirmed !== null ) into.push(performance.now() - t);
    await sleep(30);
    for ( const [name, at] of Object.entries(marks.stop()) ) (stages[name] ??= []).push(at - t);
  };
  for ( let i = 0; i < iterations; i++ ) {
    await time(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: item.uuid }));
      slot().dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    },
    () => (slot()?.dataset.loPendingItem === item.id) || (slot()?.dataset.loItem === item.id),
    () => (slot()?.dataset.loItem === item.id) && !pending(),
    equip, equipFeedback);
    await sleep(50);
    await time(() => slot().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })),
      () => (pending() && (slot()?.dataset.loPendingItem === "")) || (slot() && !slot().dataset.loItem),
      () => slot() && !slot().dataset.loItem && !pending(),
      unequip, unequipFeedback);
    await sleep(50);
  }
  await closeAll();
  return {
    equipToVisibleMs: stats(equip),
    equipFeedbackMs: stats(equipFeedback),
    unequipToVisibleMs: stats(unequip),
    unequipFeedbackMs: stats(unequipFeedback),
    stagesMs: Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, stats(v)]))
  };
}

/**
 * When each stage of an equip lands, as absolute times: the actor's update, the items' update, the
 * dock's and sheet's renders, the chat card. Only the first of each is kept.
 * @param {Actor} hero
 */
function markStages(hero) {
  const at = {};
  const mark = name => { at[name] ??= performance.now(); };
  const ids = [
    ["preUpdateActor", a => a === hero && mark("actor request")],
    ["updateActor", a => a === hero && mark("actor saved")],
    ["updateItem", i => i.parent === hero && mark("items saved")],
    ["renderLoadoutDock", () => mark("dock rendered")],
    ["renderActorSheetV2", app => app.document === hero && mark("sheet rendered")],
    ["createChatMessage", () => mark("chat created")],
    ["renderChatMessageHTML", () => mark("chat rendered")]
  ].map(([hook, fn]) => [hook, Hooks.on(hook, fn)]);
  return { stop: () => { for ( const [hook, id] of ids ) Hooks.off(hook, id); return at; } };
}

/**
 * The one-off interactions: opening the dock, switching to the Loadout tab, lighting slots at the start
 * of a drag, opening the picker. Each is timed until the result is on screen.
 */
async function interactionScenario(hero, mod, iterations = 6) {
  const dockOpen = [];
  const tabSwitch = [];
  const dragStart = [];
  const pickerOpen = [];
  for ( let i = 0; i < iterations; i++ ) {
    await closeAll();
    const sheet = hero.sheet;
    await sheet.render({ force: true, tab: "inventory" });
    await untilFrame(() => sheet.rendered && sheet.element);
    sheet.changeTab("inventory", "primary");
    await sleep(150);

    let t = performance.now();
    sheet.changeTab(TAB, "primary");
    if ( await untilFrame(() => sheet.element.querySelector(`.tab[data-tab="${TAB}"].active .lo-slot`)) !== null ) {
      tabSwitch.push(performance.now() - t);
    }
    sheet.changeTab("inventory", "primary");

    t = performance.now();
    const dock = await mod.dock.LoadoutDock.open(sheet);
    if ( await untilFrame(() => dock?.element?.querySelector(".lo-slot")) !== null ) dockOpen.push(performance.now() - t);
    await sleep(100);

    const filled = dock.element.querySelector(".lo-slot.is-filled[data-lo-uuid]");
    if ( filled ) {
      t = performance.now();
      filled.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
      dragStart.push(performance.now() - t);
      filled.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
      await sleep(50);
    }

    const empty = dock.element.querySelector(".lo-slot.is-empty:not(.is-blocked)");
    if ( empty ) {
      t = performance.now();
      empty.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      if ( await untilFrame(() => dock.element.querySelector(".lo-picker")) !== null ) pickerOpen.push(performance.now() - t);
    }
    await sleep(100);
  }
  await closeAll();
  return {
    tabSwitchMs: stats(tabSwitch),
    dockOpenMs: stats(dockOpen),
    dragStartMs: stats(dragStart),
    pickerOpenMs: stats(pickerOpen)
  };
}

/** Move the sheet one step per frame, timing each move, with and without a dock following. */
async function dragScenario(hero, mod, steps = 120) {
  const run = async withDock => {
    await closeAll();
    const sheet = hero.sheet;
    await sheet.render({ force: true, tab: "inventory" });
    await untilFrame(() => sheet.rendered && sheet.element);
    sheet.setPosition({ left: 500, top: 60 });
    if ( withDock ) {
      const dock = await mod.dock.LoadoutDock.open(sheet);
      await untilFrame(() => dock?.rendered);
    }
    await sleep(200);
    const moves = [];
    const frames = [];
    let last = performance.now();
    for ( let i = 0; i < steps; i++ ) {
      const t = performance.now();
      sheet.setPosition({ left: 500 + ((i % 60) * 4), top: 60 + (i % 20) });
      moves.push(performance.now() - t);
      await frame();
      const now = performance.now();
      frames.push(now - last);
      last = now;
    }
    await closeAll();
    return { moveMs: stats(moves), frameMs: stats(frames) };
  };
  return { sheetOnly: await run(false), withDock: await run(true) };
}

/** Frame times while every slot is lit for a drag, against the same loadout idle. */
async function glowScenario(hero, mod, ms = 2000) {
  await closeAll();
  const { dock } = await openSurfaces(hero, mod, "inventory");
  const root = () => dock.element.querySelector(".sogrom-loadout");
  const sample = async () => {
    const frames = [];
    let last = performance.now();
    const end = last + ms;
    while ( performance.now() < end ) {
      await frame();
      const now = performance.now();
      frames.push(now - last);
      last = now;
    }
    return { ...stats(frames), over20ms: frames.filter(f => f > 20).length };
  };
  const idle = await sample();
  // A real dragstart from a worn ring lights every slot, as a player's drag does.
  const source = root().querySelector(".lo-slot.is-filled[draggable='true']");
  source?.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  const lit = root().querySelectorAll(".lo-slot.is-drop-ok").length;
  const highlighted = await sample();
  source?.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
  await closeAll();
  return { litSlots: lit, idleFrameMs: idle, highlightedFrameMs: highlighted };
}

/**
 * Run every measurement.
 * @param {{rounds?: number}} [options]
 * @returns {Promise<object>}
 */
export async function measure({ rounds = 10 } = {}) {
  const mod = {
    context: await import(`${BASE}/loadout/context.mjs`),
    actions: await import(`${BASE}/loadout/actions.mjs`),
    dock: await import(`${BASE}/sheet/dock.mjs`),
    controller: await import(`${BASE}/loadout/controller.mjs`)
  };
  const hero = game.actors.getName(HERO);
  const results = { userAgent: navigator.userAgent, at: new Date().toISOString() };
  try {
    await closeAll();
    await resetGear(hero);
    await makeHeavy(hero);
    results.part = await partScenario(hero, mod);
    results.combatTabHidden = await combatScenario(hero, mod, "inventory", rounds);
    results.combatTabShown = await combatScenario(hero, mod, TAB, rounds);
    results.drop = await dropScenario(hero, mod);
    results.interactions = await interactionScenario(hero, mod);
    results.drag = await dragScenario(hero, mod);
    results.glow = await glowScenario(hero, mod);
  } finally {
    await closeAll();
    await removeFiller(hero);
    await resetGear(hero);
  }
  return results;
}
