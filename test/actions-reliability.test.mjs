/**
 * The write path when things don't go to plan: another module cancels a write, a click arrives twice, an
 * item is where it was asked to go already.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { FLAGS, HOOKS, MODULE_ID } from "../scripts/config.mjs";
import { loadoutEditable, portraitFor, readLayout, readSets } from "../scripts/loadout/context.mjs";
import {
  applySet, dropItemOnSlot, equipToSlot, saveSet, unequipItem, unequipSlot
} from "../scripts/loadout/actions.mjs";
import { installFoundryShims } from "./helpers/foundry-shims.mjs";
import { fakeActor, worldItem } from "./helpers/actor.mjs";

const itemNamed = (actor, name) => actor.items.find(i => i.name === name);
const inSlot = (actor, key) => readLayout(actor).layout.cells.find(c => c.key === key)?.item?.name ?? null;

/** Record the equipped and unequipped hooks. */
function record() {
  const events = [];
  Hooks.on(HOOKS.equipped, p => events.push(["on", p.item?.name, p.slot]));
  Hooks.on(HOOKS.unequipped, p => events.push(["off", p.item?.name, p.slot]));
  return events;
}

beforeEach(() => {
  installFoundryShims();
  game.user.isGM = true;
});

describe("a change another module cancels", () => {
  const bootsOnly = equipped => fakeActor({ items: [{ name: "Boots of Speed", subtype: "wondrous", equipped }] });

  it("equip is false and fires nothing when the item update is cancelled", async () => {
    const actor = bootsOnly(false);
    actor.updateEmbeddedDocuments = async () => [];
    const events = record();
    expect(await equipToSlot(actor, itemNamed(actor, "Boots of Speed"), "feet")).toBe(false);
    expect(events).toEqual([]);
  });

  it("unequip is false and fires nothing when the item update is cancelled", async () => {
    const actor = bootsOnly(true);
    actor.updateEmbeddedDocuments = async () => [];
    const events = record();
    expect(await unequipSlot(actor, "feet")).toBe(false);
    expect(events).toEqual([]);
  });

  it("a cancelled move is undone on screen, since the update draws nothing", async () => {
    const actor = fakeActor({ items: [{ name: "Ring A", subtype: "ring", equipped: true }] });
    actor.update = async () => undefined;
    expect(await equipToSlot(actor, itemNamed(actor, "Ring A"), "ring-2", { sourceKey: "ring-1" })).toBe(false);
    expect(actor.renders).toBe(1);
  });

  it("a cancelled unequip from Also Worn is false", async () => {
    const actor = fakeActor({ items: ["A", "B", "C"].map(n => ({ name: `Ring ${n}`, subtype: "ring", equipped: true })) });
    const extra = itemNamed(actor, "Ring C");
    extra.update = async () => undefined;
    const events = record();
    expect(await unequipItem(actor, extra)).toBe(false);
    expect(events).toEqual([]);
  });

  it("a set whose changes are all cancelled is not reported as applied", async () => {
    const actor = bootsOnly(true);
    await saveSet(actor, "Boots");
    await unequipSlot(actor, "feet");
    actor.update = async () => undefined;
    actor.updateEmbeddedDocuments = async () => [];
    const applied = [];
    Hooks.on(HOOKS.setApplied, p => applied.push(p.set.name));
    expect(await applySet(actor, "Boots")).toBe(false);
    expect(applied).toEqual([]);
  });
});

describe("an item already in the slot", () => {
  it("changes nothing, asks nobody and fires nothing, but stays there from now on", async () => {
    const actor = fakeActor({ items: [{ name: "Boots of Speed", subtype: "wondrous", equipped: true }] });
    const boots = itemNamed(actor, "Boots of Speed");
    const events = record();
    let asked = 0;
    Hooks.on(HOOKS.preEquip, () => { asked++; });
    expect(await equipToSlot(actor, boots, "feet")).toBe(false);
    expect([events, asked]).toEqual([[], 0]);
    expect(actor.flags[MODULE_ID][FLAGS.slots].feet).toBe(boots.id);
    actor.writes.length = 0;
    expect(await equipToSlot(actor, boots, "feet")).toBe(false);
    expect(actor.writes).toEqual([]);
  });
});

describe("changes asked for at the same time", () => {
  it("run in order, each from what the last one left", async () => {
    const actor = fakeActor({ items: ["A", "B"].map(n => ({ name: `Ring ${n}`, subtype: "ring" })) });
    const results = await Promise.all([
      equipToSlot(actor, itemNamed(actor, "Ring A"), null),
      equipToSlot(actor, itemNamed(actor, "Ring B"), null)
    ]);
    expect(results).toEqual([true, true]);
    expect([inSlot(actor, "ring-1"), inSlot(actor, "ring-2")]).toEqual(["Ring A", "Ring B"]);
  });

  it("the same equip twice happens once", async () => {
    const actor = fakeActor({ items: [{ name: "Boots of Speed", subtype: "wondrous" }] });
    const boots = itemNamed(actor, "Boots of Speed");
    const events = record();
    expect(await Promise.all([equipToSlot(actor, boots, "feet"), equipToSlot(actor, boots, "feet")])).toEqual([true, false]);
    expect(events).toHaveLength(1);
  });

  it("previews in the same tick when nothing else is under way", async () => {
    const actor = fakeActor({ items: [{ name: "Boots of Speed", subtype: "wondrous" }] });
    let previewed = false;
    const equipping = equipToSlot(actor, itemNamed(actor, "Boots of Speed"), "feet", { preview: () => { previewed = true; } });
    expect(previewed).toBe(true);
    await equipping;
  });

  it("one that fails does not hold up the next", async () => {
    const actor = fakeActor({ items: [{ name: "Boots of Speed", subtype: "wondrous" }] });
    const boots = itemNamed(actor, "Boots of Speed");
    const write = actor.updateEmbeddedDocuments;
    actor.updateEmbeddedDocuments = async () => {
      actor.updateEmbeddedDocuments = write;
      throw new Error("offline");
    };
    const failing = equipToSlot(actor, boots, "feet");
    const next = equipToSlot(actor, boots, "feet");
    await expect(failing).rejects.toThrow("offline");
    expect(await next).toBe(true);
    expect(inSlot(actor, "feet")).toBe("Boots of Speed");
  });
});

describe("dropping an item from elsewhere", () => {
  it("brings neither attunement nor a container along", async () => {
    const actor = fakeActor();
    const dropped = worldItem({ name: "Cloak of Protection", subtype: "wondrous", attunement: "required", attuned: true,
      system: { container: "someoneElsesBag" } });
    expect(await dropItemOnSlot(actor, dropped, "back")).toBe(true);
    expect(itemNamed(actor, "Cloak of Protection").system).toMatchObject({ attuned: false, container: null, equipped: true });
  });

  it("leaves no copy behind when the equip is vetoed", async () => {
    const actor = fakeActor();
    Hooks.on(HOOKS.preEquip, () => false);
    expect(await dropItemOnSlot(actor, worldItem({ name: "Boots of Elvenkind", subtype: "wondrous" }), "feet")).toBe(false);
    expect([...actor.items]).toEqual([]);
    expect(ui.notifications.shown.map(n => n.type)).toEqual(["warn"]);
  });
});

describe("remembered slots", () => {
  it("an item taken off from the inventory returns to its slot after other changes", async () => {
    const actor = fakeActor({ items: [
      { name: "Ring A", subtype: "ring" }, { name: "Boots of Speed", subtype: "wondrous" }
    ] });
    const ringA = itemNamed(actor, "Ring A");
    await equipToSlot(actor, ringA, "ring-2");
    ringA.system.equipped = false;
    await equipToSlot(actor, itemNamed(actor, "Boots of Speed"), "feet");
    ringA.system.equipped = true;
    expect([inSlot(actor, "ring-1"), inSlot(actor, "ring-2")]).toEqual([null, "Ring A"]);
  });
});

describe("loadoutEditable", () => {
  it("is for owners, and not in a locked compendium", () => {
    game.packs = new Map([["world.heroes", { locked: true }], ["world.open", { locked: false }]]);
    expect(loadoutEditable({ isOwner: true })).toBe(true);
    expect(loadoutEditable({ isOwner: false })).toBe(false);
    expect(loadoutEditable({ isOwner: true, pack: "world.heroes" })).toBe(false);
    expect(loadoutEditable({ isOwner: true, pack: "world.open" })).toBe(true);
  });
});

describe("portraitFor with unsaved settings", () => {
  it("shows them instead of the saved ones", () => {
    const actor = fakeActor({ portrait: { src: "saved.webp", fit: "cover", focus: 10 } });
    expect(portraitFor(actor, { src: "", fit: "contain", focus: 70 })).toMatchObject({ src: "hero.webp", fit: "contain", focus: 70 });
  });
});

describe("saved sets, cancelled", () => {
  it("saveSet is null when the actor update is cancelled", async () => {
    const actor = fakeActor();
    actor.update = async () => undefined;
    expect(await saveSet(actor, "Battle")).toBeNull();
    expect(readSets(actor)).toEqual([]);
  });
});
