/**
 * Make the module's cover, `assets/cover.webp`: what Foundry's setup screen and package listing show.
 *
 *   node cover.mjs
 *
 * The loadout in it is the real one, cut from `docs/screenshots/loadout.webp`, so retake that picture
 * first (`node screenshots.mjs --only=loadout`) when the loadout's look has changed. Needs no Foundry.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const SIZE = { width: 1200, height: 675 };
/** Where the docked loadout is in the screenshot, in its own pixels. */
const DOCK = { x: 31, y: 31, width: 558, height: 1345 };
const SHOWN_WIDTH = 540;

const read = path => readFileSync(new URL(path, import.meta.url)).toString("base64");
const shot = `data:image/webp;base64,${read("../docs/screenshots/loadout.webp")}`;
const font = name => `url(data:font/woff2;base64,${read(`../fonts/${name}.woff2`)}) format("woff2")`;
const scale = SHOWN_WIDTH / DOCK.width;

const html = `<!DOCTYPE html><style>
  @font-face { font-family: Cinzel; font-weight: 400 900; src: ${font("cinzel-latin")}; }
  @font-face { font-family: Spectral; font-style: italic; src: ${font("spectral-400-italic-latin")}; }
  * { box-sizing: border-box; margin: 0; }
  body { width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; position: relative; background: #0d0b10; }
  .cut { background-image: url(${shot}); background-repeat: no-repeat; }
  /* The same portrait, out of focus, for the light behind everything. */
  .glow { position: absolute; inset: -80px; filter: blur(46px) saturate(1.25) brightness(.62);
    background-size: 3900px auto; background-position: -60px -500px; }
  .shade { position: absolute; inset: 0;
    background: linear-gradient(90deg, rgb(10 8 13 / .9) 0%, rgb(10 8 13 / .72) 42%, rgb(10 8 13 / .1) 78%, rgb(10 8 13 / .35) 100%); }
  .dock { position: absolute; left: 612px; top: -172px; width: ${SHOWN_WIDTH}px; height: ${DOCK.height * scale}px;
    background-size: ${1800 * scale}px auto; background-position: ${-DOCK.x * scale}px ${-DOCK.y * scale}px;
    border-radius: 10px; transform: rotate(4deg);
    box-shadow: 0 0 0 1px rgb(214 178 106 / .55), 0 30px 80px rgb(0 0 0 / .75), 0 0 90px rgb(233 140 52 / .25); }
  .text { position: absolute; left: 72px; top: 0; height: 100%; width: 540px; display: flex; flex-direction: column; justify-content: center; }
  h1 { font: 700 84px/1.02 Cinzel; color: #f3e3bd; text-shadow: 0 4px 26px rgb(0 0 0 / .8); }
  h1 small { display: block; font-size: 45px; font-weight: 500; color: #d6b26a; margin-bottom: 8px; }
  hr { width: 150px; border: 0; height: 2px; margin: 26px 0 22px; background: linear-gradient(90deg, #d6b26a, transparent); }
  p { font: italic 33px/1.3 Spectral; color: #e9e1d2; text-shadow: 0 2px 14px rgb(0 0 0 / .9); }
</style>
<div class="glow cut"></div><div class="shade"></div>
<div class="dock cut"></div>
<div class="text"><h1><small>Simple D&amp;D</small>Loadout</h1><hr><p>Your gear, on your character.</p></div>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: SIZE });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const png = (await page.screenshot()).toString("base64");
  const webp = await page.evaluate(async png => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    return canvas.toDataURL("image/webp", 0.88).split(",")[1];
  }, png);
  mkdirSync(new URL("../assets/", import.meta.url), { recursive: true });
  const data = Buffer.from(webp, "base64");
  writeFileSync(new URL("../assets/cover.webp", import.meta.url), data);
  console.log(`assets/cover.webp  ${SIZE.width}x${SIZE.height}  ${Math.round(data.length / 1024)} KB`);
} finally {
  await browser.close();
}
