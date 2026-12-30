import { describe, expect, it } from "vitest";
import { buildSlots } from "../scripts/data/slots.mjs";
import {
  assignmentsToStore, candidateKinds, candidatesFor, checkPlacement, handPairs, planPlace, planRemove, resolveLayout, snapshot, suggestSlot
} from "../scripts/data/layout.mjs";
import {
  amulet, boots, chainMail, cloak, dagger, greatsword, handCrossbow, iounStone, javelin, leather, longbow, longsword, lute, make,
  potion, ring, shield, smallclothes, smithsTools, softShoes, thievesTools, torch, travelersClothes
} from "./helpers/items.mjs";

/** The default loadout with camp clothes switched on. */
const campSlots = () => buildSlots({ camp: true });

/** Resolve a layout from items and assignments on the default loadout. */
function layoutOf(items, assignments = {}, { strict = false, slots = buildSlots() } = {}) {
  return resolveLayout({ slots, assignments, items, strict });
}

const cell = (layout, key) => layout.cells.find(c => c.key === key);
const itemIn = (layout, key) => cell(layout, key)?.item?.id ?? null;

/** Apply a plan to a set of facts, as the controller would: flags and equipped state. */
function apply(items, plan) {
  const next = items.map(item => ({
    ...item,
    equipped: plan.equip.includes(item.id) ? true : plan.unequip.includes(item.id) ? false : item.equipped
  }));
  return { items: next, assignments: plan.assignments };
}

describe("resolveLayout", () => {
  it("draws an empty loadout for a character with nothing equipped", () => {
    const layout = layoutOf([longsword(), chainMail()]);
    expect(layout.cells.every(c => !c.item)).toBe(true);
    expect(layout.unslotted).toEqual([]);
  });

  it("honours an assignment to a worn item", () => {
    const b = boots({ equipped: true });
    const layout = layoutOf([b], { "trinket-2": b.id });
    expect(itemIn(layout, "trinket-2")).toBe(b.id);
    expect(cell(layout, "trinket-2").pinned).toBe(true);
    expect(itemIn(layout, "feet")).toBeNull();
  });

  it("ignores an assignment to an item that is no longer equipped — system.equipped wins", () => {
    const c = cloak({ equipped: false });
    const layout = layoutOf([c], { back: c.id });
    expect(itemIn(layout, "back")).toBeNull();
  });

  it("ignores assignments to deleted items", () => {
    expect(itemIn(layoutOf([], { back: "gone" }), "back")).toBeNull();
  });

  it("ignores an assignment the slot would refuse, and auto-places the item instead", () => {
    const armour = chainMail({ equipped: true });
    const layout = layoutOf([armour], { head: armour.id });
    expect(itemIn(layout, "head")).toBeNull();
    expect(itemIn(layout, "body")).toBe(armour.id);
    expect(cell(layout, "body").pinned).toBe(false);
  });

  it("uses an item at most once even if two slots claim it", () => {
    const r = ring("Ring of Warmth", { equipped: true });
    const layout = layoutOf([r], { "ring-1": r.id, "ring-2": r.id });
    expect(itemIn(layout, "ring-1")).toBe(r.id);
    expect(itemIn(layout, "ring-2")).toBeNull();
  });

  it("auto-places worn items where they naturally belong", () => {
    const items = [
      chainMail({ equipped: true }), longsword({ equipped: true }), shield({ equipped: true }),
      boots({ equipped: true }), cloak({ equipped: true }), amulet({ equipped: true }), iounStone({ equipped: true })
    ];
    const layout = layoutOf(items);
    expect(itemIn(layout, "body")).toBe(items[0].id);
    expect(itemIn(layout, "mainHand")).toBe(items[1].id);
    expect(itemIn(layout, "offHand")).toBe(items[2].id);
    expect(itemIn(layout, "feet")).toBe(items[3].id);
    expect(itemIn(layout, "back")).toBe(items[4].id);
    expect(itemIn(layout, "neck")).toBe(items[5].id);
    expect(itemIn(layout, "trinket-1")).toBe(items[6].id);
  });

  it("fills repeated slots in order and overflows accessories to trinkets", () => {
    const amulets = [amulet({ equipped: true, sort: 1 }), amulet({ equipped: true, sort: 2 })];
    const layout = layoutOf(amulets);
    expect(itemIn(layout, "neck")).toBe(amulets[0].id);
    expect(itemIn(layout, "trinket-1")).toBe(amulets[1].id);
  });

  it("a second weapon goes to the off hand", () => {
    const a = longsword({ equipped: true, sort: 1 });
    const b = dagger({ equipped: true, sort: 2 });
    const layout = layoutOf([a, b]);
    expect(itemIn(layout, "mainHand")).toBe(a.id);
    expect(itemIn(layout, "offHand")).toBe(b.id);
  });

  it("lists worn items with no room as unslotted, rather than dropping them", () => {
    const rings = [1, 2, 3].map(n => ring(`Ring ${n}`, { equipped: true, sort: n }));
    const layout = layoutOf(rings);
    expect(itemIn(layout, "ring-1")).toBe(rings[0].id);
    expect(itemIn(layout, "ring-2")).toBe(rings[1].id);
    expect(layout.unslotted.map(i => i.id)).toEqual([rings[2].id]);
  });

  it("puts a worn item in a disabled slot's kind among the unslotted when nothing else fits", () => {
    const b = boots({ equipped: true });
    const layout = layoutOf([b], {}, { slots: buildSlots({ trinkets: 0, disabled: ["feet"] }) });
    expect(layout.unslotted.map(i => i.id)).toEqual([b.id]);
  });

  it("never shows unslottable items, even when equipped", () => {
    expect(layoutOf([potion({ equipped: true })]).unslotted).toEqual([]);
  });

  it("is deterministic: input order does not change the result", () => {
    const items = [1, 2, 3].map(n => ring(`Ring ${n}`, { equipped: true, sort: 0 }));
    const a = snapshot(layoutOf(items));
    const b = snapshot(layoutOf([...items].reverse()));
    expect(a).toEqual(b);
  });

  describe("ranged and kit slots", () => {
    it("auto-places ranged weapons into the ranged slots before the hands", () => {
      const bow = longbow({ equipped: true, sort: 1 });
      const layout = layoutOf([bow]);
      expect(itemIn(layout, "ranged-1")).toBe(bow.id);
      expect(itemIn(layout, "mainHand")).toBeNull();
    });

    it("a hand crossbow beside a slung longbow is held, since ranged-2 is blocked", () => {
      const bow = longbow({ equipped: true, sort: 1 });
      const xbow = handCrossbow({ equipped: true, sort: 2 });
      const layout = layoutOf([bow, xbow]);
      expect(itemIn(layout, "ranged-1")).toBe(bow.id);
      expect(itemIn(layout, "ranged-2")).toBeNull();
      expect(itemIn(layout, "mainHand")).toBe(xbow.id);
    });

    it("the ranged slots are a second hand pair: ranged-1 main, ranged-2 off", () => {
      const pairs = handPairs(buildSlots()).map(p => [p.main.key, p.off.key]);
      expect(pairs).toEqual([["mainHand", "offHand"], ["ranged-1", "ranged-2"]]);
      expect(handPairs(buildSlots({ ranged: 1 })).map(p => p.main.key)).toEqual(["mainHand"]);
    });

    it("a two-handed bow in ranged-1 blocks ranged-2 and shows as its ghost", () => {
      const bow = longbow({ equipped: true });
      const layout = layoutOf([bow], { "ranged-1": bow.id });
      expect(cell(layout, "ranged-2")).toMatchObject({ blocked: true, conflict: false });
      expect(cell(layout, "ranged-2").blockedBy.id).toBe(bow.id);
    });

    it("…refuses a hand crossbow into the blocked ranged-2, naming ranged-1", () => {
      const bow = longbow({ equipped: true });
      const xbow = handCrossbow();
      const layout = layoutOf([bow, xbow], { "ranged-1": bow.id });
      const refusal = planPlace(layout, { targetKey: "ranged-2", item: xbow });
      expect(refusal).toMatchObject({ error: "offHandBlocked" });
      expect(refusal.pairMain.key).toBe("ranged-1");
    });

    it("a two-handed ranged weapon never goes in ranged-2", () => {
      const bow = longbow();
      const refusal = planPlace(layoutOf([bow]), { targetKey: "ranged-2", item: bow });
      expect(refusal).toMatchObject({ error: "twoHandedOffHand" });
      expect(refusal.pairMain.key).toBe("ranged-1");
    });

    it("a longbow into ranged-1 clears a hand crossbow from ranged-2", () => {
      const xbows = [handCrossbow({ equipped: true, sort: 1 }), handCrossbow({ equipped: true, sort: 2 })];
      const bow = longbow();
      const layout = layoutOf([...xbows, bow]);
      expect(itemIn(layout, "ranged-2")).toBe(xbows[1].id);
      const plan = planPlace(layout, { targetKey: "ranged-1", item: bow });
      expect(plan.assignments["ranged-1"]).toBe(bow.id);
      expect(plan.assignments["ranged-2"]).toBeNull();
      expect(plan.unequip.sort()).toEqual([xbows[0].id, xbows[1].id].sort());
    });

    it("two one-handed ranged weapons fill both ranged slots", () => {
      const xbows = [handCrossbow({ equipped: true, sort: 1 }), handCrossbow({ equipped: true, sort: 2 })];
      const layout = layoutOf(xbows);
      expect([itemIn(layout, "ranged-1"), itemIn(layout, "ranged-2")]).toEqual(xbows.map(x => x.id));
      expect(cell(layout, "ranged-2").blocked).toBe(false);
    });

    it("auto-placement: a second longbow is held, never put in ranged-2", () => {
      const bows = [longbow({ equipped: true, sort: 1 }), longbow({ equipped: true, sort: 2 })];
      const layout = layoutOf(bows);
      expect(itemIn(layout, "ranged-1")).toBe(bows[0].id);
      expect(itemIn(layout, "ranged-2")).toBeNull();
      expect(itemIn(layout, "mainHand")).toBe(bows[1].id);
    });

    it("auto-placement never slings a longbow over a filled ranged-2", () => {
      const xbow = handCrossbow({ equipped: true, sort: 1 });
      const bow = longbow({ equipped: true, sort: 2 });
      const layout = layoutOf([xbow, bow], { "ranged-2": xbow.id });
      expect(itemIn(layout, "ranged-1")).toBeNull();
      expect(itemIn(layout, "mainHand")).toBe(bow.id);
    });

    it("swapping a hand crossbow from ranged-2 onto a longbow takes the longbow off rather than into ranged-2", () => {
      const bow = longbow({ equipped: true });
      const xbow = handCrossbow({ equipped: true });
      const layout = layoutOf([bow, xbow], { "ranged-1": bow.id, "ranged-2": xbow.id });
      expect(cell(layout, "ranged-2").conflict).toBe(true);
      const plan = planPlace(layout, { targetKey: "ranged-1", item: xbow, sourceKey: "ranged-2" });
      expect(plan.assignments["ranged-1"]).toBe(xbow.id);
      expect(plan.assignments["ranged-2"]).toBeNull();
      expect(plan.unequip).toEqual([bow.id]);
    });

    it("the picker and the drag preview agree with planning about a blocked ranged-2", () => {
      const bow = longbow({ equipped: true });
      const xbow = handCrossbow();
      const layout = layoutOf([bow, xbow], { "ranged-1": bow.id });
      expect(candidatesFor(layout, "ranged-2", [bow, xbow])).toEqual([]);
      expect(checkPlacement(layout, "ranged-2", xbow).ok).toBe(false);
      expect(checkPlacement(layout, "ranged-1", xbow).ok).toBe(true);
    });

    it("a longbow in ranged-1 leaves the melee off hand free", () => {
      const bow = longbow({ equipped: true });
      const s = shield();
      const layout = layoutOf([bow, s], { "ranged-1": bow.id });
      expect(cell(layout, "offHand").blocked).toBe(false);
      expect(planPlace(layout, { targetKey: "offHand", item: s }).error).toBeUndefined();
    });

    it("a slung two-handed bow does not block the off hand", () => {
      const bow = longbow({ equipped: true });
      const s = shield({ equipped: true });
      const layout = layoutOf([bow, s]);
      expect(itemIn(layout, "ranged-1")).toBe(bow.id);
      expect(itemIn(layout, "offHand")).toBe(s.id);
      expect(cell(layout, "offHand").blocked).toBe(false);
    });

    it("a third ranged weapon is held once the ranged slots are full", () => {
      const bows = [1, 2, 3].map(n => handCrossbow({ equipped: true, sort: n }));
      const layout = layoutOf(bows);
      expect(itemIn(layout, "mainHand")).toBe(bows[2].id);
    });

    it("a two-handed bow gripped in the main hand blocks the off hand like any two-hander", () => {
      const bow = longbow({ equipped: true });
      const layout = layoutOf([bow], { mainHand: bow.id });
      expect(itemIn(layout, "mainHand")).toBe(bow.id);
      expect(cell(layout, "offHand").blocked).toBe(true);
    });

    it("thieves' tools land in the tools slot", () => {
      const t = thievesTools({ equipped: true });
      expect(itemIn(layoutOf([t]), "tools")).toBe(t.id);
    });

    it("kit lands in its own slots and overflows to Also Worn, never to trinkets", () => {
      const items = [torch({ equipped: true, sort: 1 }), torch({ equipped: true, sort: 2 }), lute({ equipped: true }), smithsTools({ equipped: true })];
      const layout = layoutOf(items);
      expect(itemIn(layout, "light")).toBe(items[0].id);
      expect(itemIn(layout, "instrument")).toBe(items[2].id);
      expect(itemIn(layout, "tools")).toBe(items[3].id);
      expect(layout.unslotted.map(i => i.id)).toEqual([items[1].id]);
      expect(itemIn(layout, "trinket-1")).toBeNull();
    });

    it("a torch can be moved from its slot into the off hand", () => {
      const t = torch({ equipped: true });
      const plan = planPlace(layoutOf([t]), { targetKey: "offHand", item: t, sourceKey: "light" });
      expect(plan.assignments.offHand).toBe(t.id);
      expect(plan.assignments.light).toBeNull();
    });

    it("equipping a greatsword clears a torch from the off hand", () => {
      const t = torch({ equipped: true });
      const g = greatsword();
      const plan = planPlace(layoutOf([t, g], { offHand: t.id }), { targetKey: "mainHand", item: g });
      expect(plan.unequip).toEqual([t.id]);
    });

    it("the API's suggestion for a second one-handed ranged weapon is ranged-2", () => {
      const worn = handCrossbow({ equipped: true });
      const spare = handCrossbow();
      expect(suggestSlot(layoutOf([worn, spare]), spare)).toBe("ranged-2");
    });

    it("…but beside a slung longbow it is the hand, since ranged-2 is blocked", () => {
      const worn = longbow({ equipped: true });
      const spare = handCrossbow();
      expect(suggestSlot(layoutOf([worn, spare]), spare)).toBe("mainHand");
    });
  });

  describe("camp clothes", () => {
    it("shows an assigned item only while it is not equipped", () => {
      const clothes = travelersClothes();
      expect(itemIn(layoutOf([clothes], { campOutfit: clothes.id }, { slots: campSlots() }), "campOutfit")).toBe(clothes.id);
      const worn = travelersClothes({ equipped: true });
      const layout = layoutOf([worn], { campOutfit: worn.id }, { slots: campSlots() });
      expect(itemIn(layout, "campOutfit")).toBeNull();
      expect(itemIn(layout, "body")).toBe(worn.id);
    });

    it("never auto-places into camp", () => {
      const layout = layoutOf([softShoes(), smallclothes()], {}, { slots: campSlots() });
      expect(layout.cells.filter(c => c.group === "camp").every(c => !c.item)).toBe(true);
    });

    it("an item cannot sit in two camp slots", () => {
      const clothes = travelersClothes();
      const layout = layoutOf([clothes], { campOutfit: clothes.id, campUnderwear: clothes.id }, { slots: campSlots() });
      expect(itemIn(layout, "campOutfit")).toBe(clothes.id);
      expect(itemIn(layout, "campUnderwear")).toBeNull();
    });

    it("packing an unworn item into camp does not equip it", () => {
      const clothes = travelersClothes();
      const plan = planPlace(layoutOf([clothes], {}, { slots: campSlots() }), { targetKey: "campOutfit", item: clothes });
      expect(plan.assignments.campOutfit).toBe(clothes.id);
      expect(plan.equip).toEqual([]);
      expect(plan.unequip).toEqual([]);
    });

    it("dragging worn boots into camp unequips them and empties the feet slot", () => {
      const b = boots({ equipped: true });
      const plan = planPlace(layoutOf([b], {}, { slots: campSlots() }), { targetKey: "campFootwear", item: b, sourceKey: "feet" });
      expect(plan.assignments.feet).toBeNull();
      expect(plan.assignments.campFootwear).toBe(b.id);
      expect(plan.unequip).toEqual([b.id]);
      expect(plan.equip).toEqual([]);
    });

    it("dragging camp shoes onto the feet equips them", () => {
      const shoes = softShoes();
      const layout = layoutOf([shoes], { campFootwear: shoes.id }, { slots: campSlots() });
      const plan = planPlace(layout, { targetKey: "feet", item: shoes, sourceKey: "campFootwear" });
      expect(plan.assignments.campFootwear).toBeNull();
      expect(plan.assignments.feet).toBe(shoes.id);
      expect(plan.equip).toEqual([shoes.id]);
    });

    it("swapping camp shoes with worn boots swaps which pair is equipped", () => {
      const shoes = softShoes();
      const b = boots({ equipped: true });
      const layout = layoutOf([shoes, b], { campFootwear: shoes.id }, { slots: campSlots() });
      const plan = planPlace(layout, { targetKey: "feet", item: shoes, sourceKey: "campFootwear" });
      expect(plan.assignments.feet).toBe(shoes.id);
      expect(plan.assignments.campFootwear).toBe(b.id);
      expect(plan.equip).toEqual([shoes.id]);
      expect(plan.unequip).toEqual([b.id]);
    });

    it("replacing a packed outfit just unpacks the old one", () => {
      const old = travelersClothes();
      const neu = smallclothes();
      const layout = layoutOf([old, neu], { campOutfit: old.id }, { slots: campSlots() });
      const plan = planPlace(layout, { targetKey: "campOutfit", item: neu });
      expect(plan.assignments.campOutfit).toBe(neu.id);
      expect(plan.unequip).toEqual([]);
      expect(plan.removed.map(r => r.item.id)).toEqual([old.id]);
    });

    it("taking an item out of camp writes no equipped change", () => {
      const clothes = travelersClothes();
      const plan = planRemove(layoutOf([clothes], { campOutfit: clothes.id }, { slots: campSlots() }), "campOutfit");
      expect(plan.assignments.campOutfit).toBeNull();
      expect(plan.unequip).toEqual([]);
    });

    it("the camp picker lists worn and unworn clothes alike", () => {
      const worn = travelersClothes({ equipped: true });
      const spare = smallclothes();
      const layout = layoutOf([worn, spare], {}, { slots: campSlots() });
      const list = candidatesFor(layout, "campUnderwear", [worn, spare, chainMail()]);
      expect(list.map(c => c.item.name)).toEqual(["Smallclothes", "Traveler's Clothes"]);
      expect(list[1].wornIn).toBe("body");
    });

    it("turning camp on changes nothing about the other slots' contents", () => {
      const items = [chainMail({ equipped: true }), longsword({ equipped: true }), boots({ equipped: true })];
      const without = snapshot(layoutOf(items));
      const withCamp = snapshot(layoutOf(items, {}, { slots: campSlots() }));
      for ( const [key, id] of Object.entries(without) ) expect(withCamp[key]).toBe(id);
    });
  });

  describe("two-handed weapons", () => {
    it("block the off hand and show the weapon as a ghost there", () => {
      const g = greatsword({ equipped: true });
      const layout = layoutOf([g]);
      const off = cell(layout, "offHand");
      expect(itemIn(layout, "mainHand")).toBe(g.id);
      expect(off).toMatchObject({ blocked: true, conflict: false });
      expect(off.blockedBy.id).toBe(g.id);
    });

    it("auto-placement never creates a conflict", () => {
      const s = shield({ equipped: true, sort: 1 });
      const g = greatsword({ equipped: true, sort: 2 });
      const layout = layoutOf([s, g]);
      expect(itemIn(layout, "offHand")).toBe(s.id);
      expect(itemIn(layout, "mainHand")).toBeNull();
      expect(layout.unslotted.map(i => i.id)).toEqual([g.id]);
    });

    it("an off-hand item auto-placed after a two-hander goes unslotted", () => {
      const g = greatsword({ equipped: true, sort: 1 });
      const s = shield({ equipped: true, sort: 2 });
      const layout = layoutOf([g, s]);
      expect(itemIn(layout, "offHand")).toBeNull();
      expect(layout.unslotted.map(i => i.id)).toEqual([s.id]);
    });

    it("pinned assignments that disagree are shown as a conflict, not silently rearranged", () => {
      const g = greatsword({ equipped: true });
      const s = shield({ equipped: true });
      const layout = layoutOf([g, s], { mainHand: g.id, offHand: s.id });
      expect(cell(layout, "offHand")).toMatchObject({ blocked: true, conflict: true });
      expect(itemIn(layout, "offHand")).toBe(s.id);
    });
  });

  it("strict mode keeps an assignment to the wrong accessory slot from sticking", () => {
    const b = boots({ equipped: true });
    const lenient = layoutOf([b], { head: b.id });
    const strict = layoutOf([b], { head: b.id }, { strict: true });
    expect(itemIn(lenient, "head")).toBe(b.id);
    expect(itemIn(strict, "head")).toBeNull();
    expect(itemIn(strict, "feet")).toBe(b.id);
  });
});

describe("candidateKinds", () => {
  it("one-handed weapons may go in either hand; two-handed only the main", () => {
    expect(candidateKinds(longsword())).toEqual(["mainHand", "offHand"]);
    expect(candidateKinds(greatsword())).toEqual(["mainHand"]);
  });

  it("ranged weapons try the ranged slots before the hands", () => {
    expect(candidateKinds(handCrossbow())).toEqual(["ranged", "mainHand", "offHand"]);
    expect(candidateKinds(longbow())).toEqual(["ranged", "mainHand"]);
  });

  it("kit only goes to its own slot", () => {
    expect(candidateKinds(torch())).toEqual(["light"]);
    expect(candidateKinds(lute())).toEqual(["instrument"]);
    expect(candidateKinds(smithsTools())).toEqual(["tools"]);
  });

  it("accessories fall back to trinket slots", () => {
    expect(candidateKinds(boots())).toEqual(["feet", "trinket"]);
    expect(candidateKinds(ring())).toEqual(["ring"]);
    expect(candidateKinds(potion())).toEqual([]);
  });
});

describe("planPlace", () => {
  it("equips an unworn item into an empty slot", () => {
    const b = boots();
    const layout = layoutOf([b]);
    const plan = planPlace(layout, { targetKey: "feet", item: b });
    expect(plan.equip).toEqual([b.id]);
    expect(plan.unequip).toEqual([]);
    expect(plan.assignments.feet).toBe(b.id);
    expect(plan.placed).toEqual([{ item: b, key: "feet" }]);
  });

  it("pins every auto-placed item so a later render cannot shuffle them", () => {
    const worn = [boots({ equipped: true }), cloak({ equipped: true })];
    const a = amulet();
    const plan = planPlace(layoutOf([...worn, a]), { targetKey: "neck", item: a });
    expect(plan.assignments.feet).toBe(worn[0].id);
    expect(plan.assignments.back).toBe(worn[1].id);
  });

  it("replaces an occupant, unequipping it", () => {
    const old = chainMail({ equipped: true });
    const neu = leather();
    const plan = planPlace(layoutOf([old, neu]), { targetKey: "body", item: neu });
    expect(plan.assignments.body).toBe(neu.id);
    expect(plan.unequip).toEqual([old.id]);
    expect(plan.removed).toEqual([{ item: old, key: "body" }]);
  });

  it("moves an item already worn elsewhere instead of duplicating it — and does not re-equip it", () => {
    const b = boots({ equipped: true });
    const layout = layoutOf([b]);
    const plan = planPlace(layout, { targetKey: "trinket-3", item: b, sourceKey: "feet" });
    expect(plan.assignments.feet).toBeNull();
    expect(plan.assignments["trinket-3"]).toBe(b.id);
    expect(plan.equip).toEqual([]);
    expect(plan.unequip).toEqual([]);
  });

  it("swaps two slotted items when dragged between slots that accept both", () => {
    const r1 = ring("Ring A", { equipped: true, sort: 1 });
    const r2 = ring("Ring B", { equipped: true, sort: 2 });
    const layout = layoutOf([r1, r2]);
    const plan = planPlace(layout, { targetKey: "ring-2", item: r1, sourceKey: "ring-1" });
    expect(plan.assignments["ring-1"]).toBe(r2.id);
    expect(plan.assignments["ring-2"]).toBe(r1.id);
    expect(plan.unequip).toEqual([]);
    expect(plan.placed.map(p => p.key)).toEqual(["ring-2", "ring-1"]);
  });

  it("does not swap into a slot the occupant would not fit; the occupant comes off instead", () => {
    const d = dagger({ equipped: true, sort: 1 });
    const s = shield({ equipped: true, sort: 2 });
    const layout = layoutOf([d, s]);
    expect(itemIn(layout, "mainHand")).toBe(d.id);
    expect(itemIn(layout, "offHand")).toBe(s.id);
    // Dagger dragged from the main hand onto the shield: a shield cannot go in the main hand.
    const plan = planPlace(layout, { targetKey: "offHand", item: d, sourceKey: "mainHand" });
    expect(plan.assignments.offHand).toBe(d.id);
    expect(plan.assignments.mainHand).toBeNull();
    expect(plan.unequip).toEqual([s.id]);
  });

  it("a two-handed weapon into the main hand clears the off hand", () => {
    const d = longsword({ equipped: true, sort: 1 });
    const s = shield({ equipped: true, sort: 2 });
    const g = greatsword();
    const plan = planPlace(layoutOf([d, s, g]), { targetKey: "mainHand", item: g });
    expect(plan.assignments.mainHand).toBe(g.id);
    expect(plan.assignments.offHand).toBeNull();
    expect(plan.unequip.sort()).toEqual([d.id, s.id].sort());
    expect(plan.equip).toEqual([g.id]);
  });

  it("refuses anything into an off hand blocked by a two-handed weapon", () => {
    const g = greatsword({ equipped: true });
    const s = shield();
    const refusal = planPlace(layoutOf([g, s]), { targetKey: "offHand", item: s });
    expect(refusal).toMatchObject({ error: "offHandBlocked" });
    expect(refusal.pairMain.key).toBe("mainHand");
  });

  it("refuses a two-handed weapon in the off hand with the specific reason", () => {
    const g = greatsword();
    expect(planPlace(layoutOf([g]), { targetKey: "offHand", item: g })).toMatchObject({ error: "twoHandedOffHand" });
  });

  it("refuses the wrong slot, unknown slots and unslottable items", () => {
    const armour = chainMail();
    const layout = layoutOf([armour, potion()]);
    expect(planPlace(layout, { targetKey: "head", item: armour })).toEqual({ error: "wrongSlot" });
    expect(planPlace(layout, { targetKey: "tail", item: armour })).toEqual({ error: "unknownSlot" });
    expect(planPlace(layout, { targetKey: "trinket-1", item: potion() })).toEqual({ error: "notSlottable" });
    expect(planPlace(layout, { targetKey: "body", item: null })).toEqual({ error: "notSlottable" });
  });

  it("dropping an item on its own slot changes nothing but pinning", () => {
    const b = boots({ equipped: true });
    const plan = planPlace(layoutOf([b]), { targetKey: "feet", item: b, sourceKey: "feet" });
    expect(plan.assignments.feet).toBe(b.id);
    expect(plan.equip).toEqual([]);
    expect(plan.unequip).toEqual([]);
  });

  it("round-trips: resolving the applied plan shows exactly what was planned", () => {
    let items = [chainMail({ equipped: true }), longsword({ equipped: true }), boots(), ring("Ring A"), ring("Ring B")];
    let assignments = {};
    const steps = [
      ["feet", items[2]],
      ["ring-2", items[3]],
      ["ring-1", items[4]],
      ["trinket-1", items[2]]
    ];
    for ( const [key, item] of steps ) {
      const layout = layoutOf(items, assignments);
      const current = items.find(i => i.id === item.id);
      const plan = planPlace(layout, { targetKey: key, item: current });
      expect(plan.error).toBeUndefined();
      ({ items, assignments } = apply(items, plan));
      expect(itemIn(layoutOf(items, assignments), key)).toBe(item.id);
    }
    const final = layoutOf(items, assignments);
    expect(itemIn(final, "feet")).toBeNull();
    expect(itemIn(final, "trinket-1")).toBe(items[2].id);
    expect(itemIn(final, "ring-1")).toBe(items[4].id);
    expect(itemIn(final, "ring-2")).toBe(items[3].id);
    expect(itemIn(final, "body")).toBe(items[0].id);
  });
});

describe("planRemove", () => {
  it("empties the slot and unequips the item", () => {
    const c = cloak({ equipped: true });
    const plan = planRemove(layoutOf([c]), "back");
    expect(plan.assignments.back).toBeNull();
    expect(plan.unequip).toEqual([c.id]);
    expect(plan.removed).toEqual([{ item: c, key: "back" }]);
  });

  it("refuses an empty or unknown slot", () => {
    expect(planRemove(layoutOf([]), "back")).toEqual({ error: "emptySlot" });
    expect(planRemove(layoutOf([]), "tail")).toEqual({ error: "unknownSlot" });
  });

  it("removing a two-hander unblocks the off hand", () => {
    const g = greatsword({ equipped: true });
    const plan = planRemove(layoutOf([g]), "mainHand");
    const { items, assignments } = apply([g], plan);
    expect(cell(layoutOf(items, assignments), "offHand").blocked).toBe(false);
  });
});

describe("candidatesFor", () => {
  it("lists what the slot accepts, unworn first, excluding the occupant", () => {
    const wornRing = ring("Worn Ring", { equipped: true, sort: 1 });
    const spare = ring("Spare Ring", { sort: 2 });
    const layout = layoutOf([wornRing, spare, boots()]);
    const list = candidatesFor(layout, "ring-2", [wornRing, spare, boots()]);
    expect(list.map(c => c.item.name)).toEqual(["Spare Ring", "Worn Ring"]);
    expect(list[1].wornIn).toBe("ring-1");
    expect(candidatesFor(layout, "ring-1", [wornRing, spare]).map(c => c.item.name)).toEqual(["Spare Ring"]);
  });

  it("returns nothing for an unknown slot", () => {
    expect(candidatesFor(layoutOf([]), "tail", [ring()])).toEqual([]);
  });
});

describe("suggestSlot", () => {
  it("prefers an empty natural slot", () => {
    const worn = ring("A", { equipped: true });
    const spare = ring("B");
    expect(suggestSlot(layoutOf([worn, spare]), spare)).toBe("ring-2");
  });

  it("falls back to replacing the first natural slot when all are full", () => {
    const worn = [ring("A", { equipped: true, sort: 1 }), ring("B", { equipped: true, sort: 2 })];
    const spare = ring("C");
    expect(suggestSlot(layoutOf([...worn, spare]), spare)).toBe("ring-1");
  });

  it("overflows accessories to a trinket slot before replacing anything", () => {
    const worn = boots({ equipped: true });
    const second = boots();
    expect(suggestSlot(layoutOf([worn, second]), second)).toBe("trinket-1");
  });

  it("returns the item's current slot when it is already worn", () => {
    const c = cloak({ equipped: true });
    expect(suggestSlot(layoutOf([c]), c)).toBe("back");
  });

  it("never suggests a blocked off hand", () => {
    const g = greatsword({ equipped: true });
    const d = dagger();
    expect(suggestSlot(layoutOf([g, d]), d)).toBe("mainHand");
  });

  it("returns null when nothing could take it", () => {
    expect(suggestSlot(layoutOf([potion()]), potion())).toBeNull();
  });
});

describe("make helper sanity", () => {
  it("gives distinct ids", () => {
    expect(make({ name: "a" }).id).not.toBe(make({ name: "a" }).id);
  });
});

describe("a two-handed weapon and swaps", () => {
  const held = (...pairs) => layoutOf(pairs.map(([item]) => ({ ...item, equipped: true })),
    Object.fromEntries(pairs.map(([item, key]) => [key, item.id])));

  it("comes off rather than swapping into a main hand whose off hand is in use", () => {
    const jav = javelin();
    const guard = shield();
    const bow = longbow();
    const layout = held([jav, "mainHand"], [guard, "offHand"], [bow, "ranged-1"]);
    const plan = planPlace(layout, { targetKey: "ranged-1", item: { ...jav, equipped: true }, sourceKey: "mainHand" });
    expect(plan.assignments).toMatchObject({ "ranged-1": jav.id, mainHand: null, offHand: guard.id });
    expect(plan.unequip).toEqual([bow.id]);
    expect(plan.removed).toEqual([expect.objectContaining({ key: "ranged-1" })]);
  });

  it("still swaps when that off hand is free", () => {
    const jav = javelin();
    const bow = longbow();
    const layout = held([jav, "mainHand"], [bow, "ranged-1"]);
    const plan = planPlace(layout, { targetKey: "ranged-1", item: { ...jav, equipped: true }, sourceKey: "mainHand" });
    expect(plan.assignments).toMatchObject({ "ranged-1": jav.id, mainHand: bow.id });
    expect(plan.unequip).toEqual([]);
  });
});

describe("planPlace, an item already in the slot", () => {
  it("places nothing", () => {
    const worn = boots({ equipped: true });
    const plan = planPlace(layoutOf([worn]), { targetKey: "feet", item: worn });
    expect([plan.placed, plan.removed, plan.equip, plan.unequip]).toEqual([[], [], [], []]);
  });
});

describe("changing how many slots a kind has", () => {
  it("keeps the first slot's item where it is", () => {
    const a = ring("Ring A", { equipped: true, sort: 2 });
    const b = ring("Ring B", { equipped: true, sort: 1 });
    // B sorts first, so only the stored entry keeps A in the first slot.
    const grown = layoutOf([a, b], { ring: a.id }, { slots: buildSlots({ rings: 2 }) });
    expect(snapshot(grown)).toMatchObject({ "ring-1": a.id, "ring-2": b.id });
    const shrunk = layoutOf([a, b], { "ring-1": a.id, "ring-2": b.id }, { slots: buildSlots({ rings: 1 }) });
    expect(snapshot(shrunk).ring).toBe(a.id);
  });
});

describe("assignmentsToStore", () => {
  it("keeps what an empty slot remembers, unless the plan uses that item", () => {
    const mantle = cloak();
    const shoes = boots();
    const items = [mantle, shoes];
    const stored = { back: mantle.id };
    const layout = layoutOf(items, stored);
    const wearShoes = planPlace(layout, { targetKey: "feet", item: shoes });
    expect(assignmentsToStore(layout, stored, wearShoes)).toMatchObject({ back: mantle.id, feet: shoes.id });
    const cloakElsewhere = planPlace(layout, { targetKey: "trinket-1", item: mantle });
    expect(assignmentsToStore(layout, stored, cloakElsewhere)).toMatchObject({ back: null, "trinket-1": mantle.id });
  });

  it("forgets a slot the player empties", () => {
    const mantle = cloak({ equipped: true });
    const stored = { back: mantle.id };
    const layout = layoutOf([mantle], stored);
    expect(assignmentsToStore(layout, stored, planRemove(layout, "back")).back).toBeNull();
  });

  it("stores the first slot of a counted kind under both its names", () => {
    const a = ring("Ring A");
    const layout = layoutOf([a]);
    const plan = planPlace(layout, { targetKey: "ring-1", item: a });
    expect(assignmentsToStore(layout, { ring: "older" }, plan)).toMatchObject({ "ring-1": a.id, ring: a.id });
  });
});
