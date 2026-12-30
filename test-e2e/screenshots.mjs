/**
 * Retake the README's pictures from a real, running Foundry.
 *
 *   node screenshots.mjs                       # every picture, from all three worlds
 *   node screenshots.mjs --only=loadout,sets   # just those
 *   HEADED=1 node screenshots.mjs --only=drag  # watch it
 *
 * Pictures go to `docs/screenshots/`, overwriting in place: look at them, then at the git diff, before
 * keeping them. The worlds are the harness's own, so provision them first. The character is built for
 * the run and deleted at the end (see in-world/shots.mjs).
 *
 * Needs two modules installed, though neither has to be active: the Player's Handbook, for the
 * portrait, and the maintainer's Baldur's Gate 3 compendium, for the gear. Foundry must not be
 * running: it locks its data directory.
 */

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.mjs";
import { startFoundry } from "./lib/server.mjs";
import { Session } from "./lib/session.mjs";
import { ensureWorld, worldInitialised } from "./lib/worlds.mjs";

const OUT = new URL("../docs/screenshots/", import.meta.url);
/** Just big enough for the sheet with the dock beside it: a software-rendered page at 2x is heavy. */
const VIEWPORT = { width: 1500, height: 1060 };
const SCALE = 2;
/** Pictures wider than this are scaled down: twice GitHub's column, so they stay sharp on any screen. */
const MAX_WIDTH = 1800;
const QUALITY = 0.9;
const PAD = 20;

const PHB = "modules/dnd-players-handbook/assets";
const PORTRAIT = `${PHB}/journal-art/champion.webp`;
const TOKEN = `${PHB}/subjects/champion-fighter.webp`;

const GEAR_MODULE = "sogrom-baldurs-gate-3-5e";
const GEAR = [
  "Helldusk Helmet", "Helldusk Armour", "Helldusk Boots", "Amulet of Greater Health", "Hr'a'cknir Bracers",
  "Gauntlets of Hill Giant Strength", "Balduran's Giantslayer", "Gontr Mael", "Crimson Mischief",
  "Abdel's Trusted Shield", "Adamantine Splint Armour", "Emblazoned Plate of the Marshal", "Chain Mail",
  "Alfira's Lute", "Thieves' Tools", "Anarchic Blue Outfit", "Human Underwear", "Acrobat Shoes",
  "Scarab of Protection", "Ring of Evasion"
];
/** Read only for their pictures; see `systemGear` in in-world/shots.mjs. */
const ART_ONLY = ["Cloak of Displacement", "Ring of Regeneration"];

const LOADOUT = ".sheet .sogrom-loadout, .app .sogrom-loadout, .application .sogrom-loadout";
const slot = key => `.sogrom-loadout [data-lo-slot="${key}"]`;

/**
 * One entry per picture. `scene` arranges the world, `clip` lists the elements the picture is cropped
 * around (their union, plus padding), `after` undoes anything the next picture must not inherit.
 */
const SHOTS = {
  loadout: [
    { name: "loadout", clip: [".sogrom-lo-dock", ".dnd5e2.sheet"],
      scene: s => s.shot("open", { tab: "inventory", dock: true }) },
    { name: "tab", clip: [".dnd5e2.sheet"], scene: s => s.shot("open") },
    { name: "drag", clip: [".sogrom-lo-dock", ".dnd5e2.sheet"],
      scene: async s => {
        await s.shot("open", { tab: "inventory", dock: true });
        // A real drag, mouse held down: from the inventory row to the slot, stopping short of the drop.
        await s.drag(".dnd5e2.sheet [data-item-id]:has-text('Emblazoned Plate') .item-name", `.sogrom-lo-dock ${slot("body")}`);
      },
      after: async s => { await s.page.keyboard.press("Escape"); await s.page.mouse.move(5, 5); await s.page.mouse.up(); } },
    { name: "picker", clip: [LOADOUT], pad: 0, scene: async s => { await s.shot("modest"); await s.shot("open"); await s.shot("picker", "body"); },
      after: s => s.shot("modest", false) },
    { name: "sets", clip: [LOADOUT], pad: 0, scene: async s => { await s.shot("open"); await s.shot("sets"); } },
    { name: "warning", clip: [LOADOUT, "#tooltip.active, .locked-tooltip"], pad: 0,
      scene: async s => {
        await s.shot("tooHeavy", true);
        await s.shot("open");
        await s.page.hover(slot("body"));
        await s.page.waitForTimeout(1500);
      },
      after: async s => { await s.page.mouse.move(5, 5); await s.shot("tooHeavy", false); } },
    { name: "portrait", clip: [".lo-shot"], scene: s => s.shot("portraitWindow") },
    { name: "slots", clip: [".lo-shot"], scene: s => s.shot("slotWindow") },
    { name: "camp", clip: [LOADOUT], pad: 0, scene: async s => { await s.shot("camp"); await s.shot("open"); } }
  ],
  "loadout-ember": [
    { name: "ember", clip: [".sogrom-lo-dock", ".dnd5e2.sheet"], scene: s => s.shot("open", { tab: "inventory", dock: true }) }
  ],
  "loadout-tidy": [
    { name: "tidy", clip: [".tidy5e-sheet.application, .application.tidy5e-sheet"], scene: s => s.shot("open", { tidy: true }) }
  ]
};

const only = process.argv.find(a => a.startsWith("--only="))?.split("=")[1].split(",") ?? null;
const known = Object.values(SHOTS).flat().map(s => s.name);
const unknown = only?.filter(n => !known.includes(n)) ?? [];
if ( unknown.length ) throw new Error(`No picture named ${unknown.join(", ")}. Known: ${known.join(", ")}`);

mkdirSync(OUT, { recursive: true });
const gear = readGear();
let failed = 0;
for ( const [worldId, shots] of Object.entries(SHOTS) ) {
  const wanted = shots.filter(s => !only || only.includes(s.name));
  if ( wanted.length ) await shoot(worldId, wanted);
}
process.exit(failed ? 1 : 0);

async function shoot(worldId, shots) {
  if ( !worldInitialised(worldId) ) throw new Error(`World "${worldId}" is not provisioned. Run: node provision.mjs ${worldId}`);
  ensureWorld(worldId);
  const started = Date.now();
  console.log(`\n=== ${worldId} ===`);
  const server = await startFoundry(worldId);
  let gm = null;
  try {
    gm = await Session.open({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
    gm.shot = (fn, arg) => withTimeout(gm.inWorld("shots.mjs", fn, arg), fn);
    gm.drag = (from, to) => drag(gm.page, from, to);
    // Only the windows are wanted: no sidebar, no player list, no toasts, and no ground behind them, so
    // the pictures sit as well on GitHub's dark theme as on its light one.
    await gm.page.addStyleTag({ content: `
      #interface, #notifications, #pause, #game-details { visibility: hidden !important; }
      html, body, body.game { background: transparent !important; }` });
    gm.page.setDefaultTimeout(10_000);
    let crashed = false;
    gm.page.on("crash", () => { crashed = true; });
    try {
      await gm.shot("build", { gear, artOnly: ART_ONLY, portrait: PORTRAIT, token: TOKEN });
    } catch ( err ) {
      await gm.page.screenshot({ path: "failure.png" }).catch(() => {});
      throw new Error(`${err.message}\n--- console tail ---\n${gm.tail(25)}`, { cause: err });
    }
    for ( const shot of shots ) {
      try {
        await shot.scene(gm);
        await capture(gm.page, shot);
      } catch ( err ) {
        failed++;
        if ( crashed ) throw new Error(`the page crashed on "${shot.name}"`, { cause: err });
        console.log(`  FAIL  ${shot.name}: ${err.message.split("\n").slice(0, 3).join(" ")}`);
        await gm.page.screenshot({ path: "failure.png" }).catch(() => {});
      }
      await shot.after?.(gm);
    }
    const errors = gm.errors();
    for ( const line of errors.slice(0, 5) ) console.log(`  console: ${line.split("\n").slice(0, 3).join(" ")}`);
  } finally {
    if ( gm ) {
      await gm.shot("strike").catch(err => console.log(`  could not clean up: ${err.message}`));
      await gm.close({ returnToSetup: true });
    }
    await server.stop();
    console.log(`  ${Math.round((Date.now() - started) / 1000)}s`);
  }
}

/** An in-world call waiting on a dialog nobody will answer would otherwise wait for ever. */
function withTimeout(promise, label, ms = 30_000) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`"${label}" did not finish in ${ms / 1000}s`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Crop to the shot's elements and save as WebP. */
async function capture(page, { name, clip, pad = PAD }) {
  await page.waitForFunction(() => [...document.images].every(i => i.complete || !i.getClientRects().length));
  const box = await page.evaluate(({ clip, pad }) => {
    const rects = clip.map(selector => {
      const el = [...document.querySelectorAll(selector)].find(e => e.getClientRects().length);
      if ( !el ) throw new Error(`nothing on screen matches ${selector}`);
      return el.getBoundingClientRect();
    });
    // dnd5e's tab strip hangs outside the sheet's own box.
    const strip = clip.some(s => s.includes(".dnd5e2")) && document.querySelector(".dnd5e2.sheet nav.tabs-right, .dnd5e2.sheet nav.tabs");
    if ( strip ) rects.push(strip.getBoundingClientRect());
    const left = Math.max(0, Math.min(...rects.map(r => r.left)) - pad);
    const top = Math.max(0, Math.min(...rects.map(r => r.top)) - pad);
    return {
      x: left, y: top,
      width: Math.min(innerWidth, Math.max(...rects.map(r => r.right)) + pad) - left,
      height: Math.min(innerHeight, Math.max(...rects.map(r => r.bottom)) + pad) - top
    };
  }, { clip, pad });
  const png = await page.screenshot({ clip: box, omitBackground: true });
  // The browser that took the picture encodes it too, which saves this harness an image library. In a
  // blank page of its own: a picture this size on top of a loaded world crashes Foundry's.
  const encoder = await page.context().newPage();
  const webp = await encoder.evaluate(async ({ png, max, quality }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const scale = Math.min(1, max / bitmap.width);
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality })).arrayBuffer());
    let text = "";
    for ( let i = 0; i < bytes.length; i += 0x8000 ) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }, { png: png.toString("base64"), max: MAX_WIDTH, quality: QUALITY }).finally(() => encoder.close());
  const data = Buffer.from(webp, "base64");
  writeFileSync(new URL(`${name}.webp`, OUT), data);
  console.log(`  ${name}.webp  ${Math.round(box.width)}x${Math.round(box.height)}  ${Math.round(data.length / 1024)} KB`);
}

/** Press on one element and carry it over another, without letting go. */
async function drag(page, from, to) {
  const source = page.locator(from).first();
  await source.scrollIntoViewIfNeeded();
  const a = await source.boundingBox();
  const b = await page.locator(to).first().boundingBox();
  await page.mouse.move(a.x + 20, a.y + (a.height / 2));
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + (a.height / 2), { steps: 4 });
  await page.mouse.move(b.x + (b.width / 2), b.y + (b.height / 2), { steps: 12 });
  await page.waitForTimeout(500);
}

/** The gear, read from the compendium's source files, so its module never has to be switched on. */
function readGear() {
  const root = path.join(DATA_DIR, "modules", GEAR_MODULE, "src/packs/items");
  const wanted = new Set([...GEAR, ...ART_ONLY]);
  const found = new Map();
  for ( const file of readdirSync(root, { recursive: true }) ) {
    if ( !file.endsWith(".json") ) continue;
    const data = JSON.parse(readFileSync(path.join(root, file), "utf8"));
    if ( wanted.has(data.name) && !found.has(data.name) ) found.set(data.name, data);
  }
  const missing = [...wanted].filter(n => !found.has(n));
  if ( missing.length ) throw new Error(`Not in the gear compendium: ${missing.join(", ")}`);
  return [...found.values()];
}
