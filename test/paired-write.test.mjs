import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODULE_ID } from "../scripts/config.mjs";
import { installPairedRender } from "../scripts/loadout/paired-write.mjs";
import { installFoundryShims } from "./helpers/foundry-shims.mjs";

/** What another client sees: the halves of a pair arriving as update hooks, in any order. */
function remoteClient() {
  const actor = { renders: 0, render() { this.renders++; } };
  const item = id => ({ id, parent: actor, renders: 0, render() { this.renders++; } });
  const options = (id, parts) => ({ render: false, [MODULE_ID]: { pair: { id, parts } } });
  return { actor, item, options };
}

describe("paired render, on a client that did not write", () => {
  beforeEach(() => {
    installFoundryShims();
    installPairedRender();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("renders once, after the last half, whichever arrives first", () => {
    const { actor, item, options } = remoteClient();
    const boots = item("boots");
    Hooks.callAll("updateItem", boots, {}, options("p1", 2));
    expect(actor.renders).toBe(0);
    Hooks.callAll("updateActor", actor, {}, options("p1", 2));
    expect(actor.renders).toBe(1);
    expect(boots.renders).toBe(1);
    vi.runAllTimers();
    expect(actor.renders).toBe(1);
  });

  it("waits for every item in the pair", () => {
    const { actor, item, options } = remoteClient();
    Hooks.callAll("updateActor", actor, {}, options("p2", 3));
    Hooks.callAll("updateItem", item("a"), {}, options("p2", 3));
    expect(actor.renders).toBe(0);
    Hooks.callAll("updateItem", item("b"), {}, options("p2", 3));
    expect(actor.renders).toBe(1);
  });

  it("renders anyway when a half never arrives", () => {
    const { actor, options } = remoteClient();
    Hooks.callAll("updateActor", actor, {}, options("p3", 2));
    expect(actor.renders).toBe(0);
    vi.runAllTimers();
    expect(actor.renders).toBe(1);
  });

  it("ignores updates that are not part of a pair", () => {
    const { actor } = remoteClient();
    Hooks.callAll("updateActor", actor, {}, { render: true });
    vi.runAllTimers();
    expect(actor.renders).toBe(0);
  });
});
