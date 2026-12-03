import { describe, expect, it } from "vitest";
import { affectsLoadout, changedPaths } from "../scripts/data/render-filter.mjs";

const types = { spell1: "spell", feat1: "feat", sword: "weapon", gem: "loot", potion: "consumable" };
const itemType = id => types[id];

describe("changedPaths", () => {
  it("flattens nested changes to leaf paths", () => {
    expect(changedPaths({ system: { attributes: { hp: { value: 3, temp: 0 } } }, _id: "a" }))
      .toEqual(["system.attributes.hp.value", "system.attributes.hp.temp", "_id"]);
  });

  it("keeps arrays and empty objects as leaves", () => {
    expect(changedPaths({ a: [1, 2], b: {} })).toEqual(["a", "b"]);
  });
});

describe("affectsLoadout: actor updates", () => {
  const actor = renderData => affectsLoadout({ renderContext: "updateActor", renderData }, itemType);

  it("skips hit points, death saves, spell slots and resources", () => {
    expect(actor({ _id: "x", system: { attributes: { hp: { value: 4 } } } })).toBe(false);
    expect(actor({ system: { attributes: { death: { failure: 1 } } } })).toBe(false);
    expect(actor({ system: { spells: { spell1: { value: 2 } } } })).toBe(false);
    expect(actor({ system: { resources: { primary: { value: 1 } } } })).toBe(false);
    expect(actor({ system: { details: { xp: { value: 900 } } }, _stats: { modifiedTime: 1 } })).toBe(false);
  });

  it("renders for anything the loadout reads, or might", () => {
    expect(actor({ flags: { "sogrom-simple-dnd5e-loadout": { slots: { head: "a" } } } })).toBe(true);
    expect(actor({ img: "hero.webp" })).toBe(true);
    expect(actor({ name: "Hero" })).toBe(true);
    expect(actor({ system: { abilities: { dex: { value: 14 } } } })).toBe(true);
    expect(actor({ system: { currency: { gp: 500 } } })).toBe(true);
    expect(actor({ system: { attributes: { ac: { flat: 15 } } } })).toBe(true);
  });

  it("renders when an ignored change comes with a relevant one", () => {
    expect(actor({ system: { attributes: { hp: { value: 4 }, ac: { flat: 15 } } } })).toBe(true);
  });

  it("renders when it cannot tell", () => {
    expect(actor(undefined)).toBe(true);
    expect(actor({})).toBe(true);
    expect(actor({ _id: "x" })).toBe(false);
  });
});

describe("affectsLoadout: item updates", () => {
  const items = renderData => affectsLoadout({ renderContext: "updateitems", renderData }, itemType);

  it("skips spells and features", () => {
    expect(items([{ _id: "spell1", "system.preparation.prepared": true }])).toBe(false);
    expect(items([{ _id: "feat1", system: { uses: { spent: 1 } } }])).toBe(false);
  });

  it("renders for any physical item, worn or not: its weight is in the footer", () => {
    expect(items([{ _id: "sword", system: { equipped: true } }])).toBe(true);
    expect(items([{ _id: "gem", system: { quantity: 3 } }])).toBe(true);
    expect(items([{ _id: "feat1" }, { _id: "potion" }])).toBe(true);
  });

  it("renders for an item it does not know", () => {
    expect(items([{ _id: "gone" }])).toBe(true);
    expect(items([])).toBe(true);
  });
});

describe("affectsLoadout: everything else", () => {
  it("renders for effects, created and deleted items, and plain renders", () => {
    expect(affectsLoadout({ renderContext: "updateeffects", renderData: [{ _id: "e" }] }, itemType)).toBe(true);
    expect(affectsLoadout({ renderContext: "createitems", renderData: [{}] }, itemType)).toBe(true);
    expect(affectsLoadout({ renderContext: "deleteitems", renderData: ["spell1"] }, itemType)).toBe(true);
    expect(affectsLoadout({}, itemType)).toBe(true);
    expect(affectsLoadout()).toBe(true);
  });
});
