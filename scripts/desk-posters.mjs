#!/usr/bin/env node
// Makes the desk's photographs (assets/desk/poster-{wide,tall}-{mine,worked-on}.webp) from the 3D
// desk itself: shown the moment the page opens, and as the light view. Run after changing the
// desk's look or its CDs:
//   python3 -m http.server 8123            (in the repository, in another terminal)
//   node scripts/desk-posters.mjs [http://127.0.0.1:8123/]
// Needs Playwright with Chromium (npm i -g playwright && npx playwright install chromium).
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// a local or global Playwright (require() honours NODE_PATH, e.g. NODE_PATH=$(npm root -g))
const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2] || "http://127.0.0.1:8123/";
// both orientations, both groups (the page shows the one for the group on show)
const shots = [];
for (const group of ["mine", "worked-on"]) {
  shots.push({ file: `poster-wide-${group}.webp`, group, viewport: { width: 1600, height: 1000 } });
  shots.push({ file: `poster-tall-${group}.webp`, group, viewport: { width: 390, height: 844 }, scale: 1.6, mobile: true });
}
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: s.viewport, deviceScaleFactor: s.scale || 1, isMobile: !!s.mobile, hasTouch: !!s.mobile });
  const page = await ctx.newPage();
  await page.goto(`${base}?poster&group=${s.group}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__posterReady, null, { timeout: 120000 });
  await page.waitForTimeout(2500); // covers and the passport's maps arrive after the first frame
  await page.evaluate(() => { window.__desk.invalidate(); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
  const url = await page.evaluate(() => document.getElementById("desk").toDataURL("image/webp", 0.8));
  const out = path.join(ROOT, "assets", "desk", s.file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(url.split(",")[1], "base64"));
  console.log(`${out}: ${fs.statSync(out).size} bytes`);
  await ctx.close();
}
await browser.close();
