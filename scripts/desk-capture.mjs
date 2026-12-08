// Screenshots of the desk for before/after comparison (v0.1.0 against v0.2.0, or any two builds).
//
//   python3 -m http.server 8123            (in the repository root)
//   node scripts/desk-capture.mjs http://localhost:8123/ out/after
//
// Every shot is taken in headless Chromium with SwiftShader (software WebGL): these are layout and
// composition captures, not GPU measurements. Phone sizes are touch emulation, not a real phone.
// Writes <out>/<name>.png and <out>/capture.json (viewport, DPR, mode, language, errors, timings).
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // local or global (NODE_PATH)
import fs from "node:fs";
import path from "node:path";

const base = process.argv[2] || "http://localhost:8123/";
const out = process.argv[3] || "capture";
fs.mkdirSync(out, { recursive: true });

const VIEWS = [
  { id: "desktop", width: 1440, height: 900, scale: 1, mobile: false },
  { id: "phone", width: 390, height: 844, scale: 2, mobile: true },
];
const SHOTS = [
  { id: "overview", path: "" },
  { id: "svikt", path: "#svikt" },
  { id: "aiyo", path: "#aiyo-montana" },
  { id: "worked", path: "?category=worked-on" },
  { id: "light", path: "?light" },
  { id: "light-aiyo", path: "?light#aiyo-montana" },
];
const LANGS = ["en", "no"];

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const log = { base, browser: browser.version(), when: new Date().toISOString(), shots: [] };
for (const v of VIEWS) {
  for (const lang of LANGS) {
    for (const s of SHOTS) {
      if (lang === "no" && !["overview", "aiyo", "light-aiyo"].includes(s.id)) continue;
      const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: v.scale, isMobile: v.mobile, hasTouch: v.mobile, locale: lang === "no" ? "nb-NO" : "en-US" });
      await ctx.addInitScript((l) => { try { localStorage.setItem("r4n-lang", l); } catch {} }, lang);
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e.message || e)));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      const t0 = Date.now();
      await page.goto(base + s.path, { waitUntil: "load" });
      // the live desk if it comes (or the light view), then let animation settle
      await page.waitForFunction(() => document.body.classList.contains("is-live") || document.body.classList.contains("is-light"), null, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1800);
      const name = `${v.id}-${lang}-${s.id}`;
      await page.screenshot({ path: path.join(out, `${name}.png`) });
      log.shots.push({ name, url: base + s.path, viewport: [v.width, v.height], dpr: v.scale, mobile: v.mobile, lang, ms: Date.now() - t0, errors });
      await ctx.close();
    }
  }
}
await browser.close();
fs.writeFileSync(path.join(out, "capture.json"), JSON.stringify(log, null, 2));
console.log(`${log.shots.length} shots in ${out}`);
