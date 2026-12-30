/**
 * Make the module's cover, `assets/cover.webp`: what Foundry's setup screen and package listing show.
 *
 *   node cover.mjs
 *
 * It is `docs/screenshots/loadout.webp`, the loadout docked beside its sheet, enlarged and tilted to fill
 * the frame. It carries no words: Foundry draws the module's title over it. Retake the picture first
 * (`node screenshots.mjs --only=loadout`) when the loadout's look has changed. Needs no Foundry.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const SIZE = { width: 1200, height: 675 };
const read = path => readFileSync(new URL(path, import.meta.url)).toString("base64");
const shot = `data:image/webp;base64,${read("../docs/screenshots/loadout.webp")}`;

const html = `<!DOCTYPE html><style>
  body { margin: 0; width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; position: relative; background: #0d0b10; }
  img { position: absolute; left: -20px; top: -228px; width: 1800px; transform: rotate(-6deg); transform-origin: 300px 560px; }
  /* Darker towards the sheet, so the eye goes to the loadout. */
  div { position: absolute; inset: 0; background: linear-gradient(96deg, transparent 52%, rgb(8 6 11 / .55) 100%); }
</style>
<img src="${shot}"><div></div>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: SIZE });
  await page.setContent(html);
  await page.evaluate(() => document.querySelector("img").decode());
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
