/**
 * Measure the loadout's performance in a real world (see in-world/perf.mjs) and keep the numbers.
 *
 *   node perf.mjs --label=baseline
 *   node perf.mjs --label=after-dock-filter --world=loadout-tidy
 *   node perf.mjs --compare=baseline,after-dock-filter
 *
 * Each run appends one line to `perf-<world>.jsonl` (gitignored); --compare prints two of them side by
 * side without starting Foundry. Foundry locks its data directory: close the desktop app first.
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WORLDS } from "./config.mjs";
import { startFoundry } from "./lib/server.mjs";
import { Session } from "./lib/session.mjs";
import { ensureWorld, worldInitialised } from "./lib/worlds.mjs";

const argv = process.argv.slice(2);
const flag = name => argv.find(a => a.startsWith(`--${name}=`))?.split("=")[1];

const worldId = flag("world") ?? "loadout";
const label = flag("label") ?? "run";
const rounds = Number(flag("rounds") ?? 10);
const file = fileURLToPath(new URL(`perf-${worldId}.jsonl`, import.meta.url));

if ( flag("compare") ) {
  const [a, b] = flag("compare").split(",");
  const runs = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
  const pick = name => runs.findLast(r => r.label === name);
  if ( !pick(a) || !pick(b) ) {
    console.error(`No runs labelled ${[a, b].filter(n => !pick(n)).join(" and ")} in ${file}`);
    process.exit(1);
  }
  printTable([pick(a), pick(b)]);
  process.exit(0);
}

if ( !WORLDS[worldId] || !worldInitialised(worldId) ) {
  console.error(`World "${worldId}" is unknown or not provisioned.`);
  process.exit(1);
}
ensureWorld(worldId);

const server = await startFoundry(worldId);
let gm = null;
let code = 0;
try {
  gm = await Session.open();
  await gm.inWorld("provision.mjs", "ensureWorld", []);
  const results = await gm.inWorld("perf.mjs", "measure", { rounds });
  const run = { label, world: worldId, ...results };
  appendFileSync(file, `${JSON.stringify(run)}\n`);
  printTable([run]);
  console.log(`\nSaved to test-e2e/perf-${worldId}.jsonl as "${label}".`);
  const errors = gm.errors();
  if ( errors.length ) {
    console.log(`\nThe client logged ${errors.length} error(s):`);
    for ( const line of errors.slice(0, 10) ) console.log(`  ${line.split("\n")[0]}`);
  }
} catch ( err ) {
  code = 1;
  console.error(`\nPERF RUN FAILED: ${err.message}`);
  if ( gm ) console.error(gm.tail(30));
} finally {
  if ( gm ) await gm.close({ returnToSetup: true }).catch(() => {});
  await server.stop();
}
process.exit(code);

/** Print the headline numbers of one or more runs, one column per run. */
function printTable(runs) {
  const rows = [
    ["items on the hero", r => r.part?.items],
    ["context build ms (mean)", r => r.part?.contextMs?.mean],
    ["template render ms (mean)", r => r.part?.templateMs?.mean],
    ["DOM + bind ms (mean)", r => r.part?.domAndBindMs?.mean],
    ["— combat, tab hidden —", () => ""],
    ["updates", r => r.combatTabHidden?.totalUpdates],
    ["sheet renders", r => r.combatTabHidden?.sheetRenders],
    ["sheet render ms (mean)", r => r.combatTabHidden?.sheetRenderMs?.mean],
    ["loadout tab renders", r => r.combatTabHidden?.loadoutTabRenders],
    ["dock renders", r => r.combatTabHidden?.dockRenders],
    ["dock render ms (mean)", r => r.combatTabHidden?.dockRenderMs?.mean],
    ["— combat, tab shown —", () => ""],
    ["sheet renders", r => r.combatTabShown?.sheetRenders],
    ["sheet render ms (mean)", r => r.combatTabShown?.sheetRenderMs?.mean],
    ["loadout tab renders", r => r.combatTabShown?.loadoutTabRenders],
    ["dock renders", r => r.combatTabShown?.dockRenders],
    ["dock render ms (mean)", r => r.combatTabShown?.dockRenderMs?.mean],
    ["— drop —", () => ""],
    ["equip → feedback ms (p50)", r => r.drop?.equipFeedbackMs?.p50],
    ["equip → visible ms (p50)", r => r.drop?.equipToVisibleMs?.p50],
    ["unequip → feedback ms (p50)", r => r.drop?.unequipFeedbackMs?.p50],
    ["unequip → visible ms (p50)", r => r.drop?.unequipToVisibleMs?.p50],
    ...["actor request", "actor saved", "items saved", "dock rendered", "sheet rendered", "chat created", "chat rendered"]
      .map(stage => [`  ${stage} (p50)`, r => r.drop?.stagesMs?.[stage]?.p50]),
    ["— interactions —", () => ""],
    ["switch to tab ms (p50)", r => r.interactions?.tabSwitchMs?.p50],
    ["open dock ms (p50)", r => r.interactions?.dockOpenMs?.p50],
    ["drag start ms (p50)", r => r.interactions?.dragStartMs?.p50],
    ["open picker ms (p50)", r => r.interactions?.pickerOpenMs?.p50],
    ["— sheet drag —", () => ""],
    ["move ms, no dock (mean)", r => r.drag?.sheetOnly?.moveMs?.mean],
    ["move ms, with dock (mean)", r => r.drag?.withDock?.moveMs?.mean],
    ["frame ms, with dock (p95)", r => r.drag?.withDock?.frameMs?.p95],
    ["— drag glow —", () => ""],
    ["lit slots", r => r.glow?.litSlots],
    ["idle frame ms (p95)", r => r.glow?.idleFrameMs?.p95],
    ["glowing frame ms (p95)", r => r.glow?.highlightedFrameMs?.p95],
    ["glowing frames > 20 ms", r => r.glow?.highlightedFrameMs?.over20ms]
  ];
  const width = 30;
  console.log(`\n${"".padEnd(width)}${runs.map(r => String(r.label).padStart(16)).join("")}`);
  for ( const [name, get] of rows ) {
    console.log(`${name.padEnd(width)}${runs.map(r => String(get(r) ?? "—").padStart(16)).join("")}`);
  }
}
