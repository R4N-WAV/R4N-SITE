#!/usr/bin/env node
// Lab profile of the desk, after data pack §7: throttled cold/warm loads and a long interaction run.
//
//   node scripts/desk-profile.mjs <url> [out.json] [--cold 5 --warm 3] [--loads-only]
//
// Network 1.6 Mbps down / 750 kbps up / 150 ms latency, CPU 4x slower (Chrome DevTools Protocol).
// WebGL is SwiftShader (software) in this headless Chromium: load bytes, LCP, CLS and the order of
// events are meaningful; frame times and "first 3D frame" times are NOT GPU evidence. Phone rows are
// touch/viewport emulation, not a phone. Prints medians and ranges, writes everything to out.json.
import { createRequire } from "node:module";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] || "http://127.0.0.1:8123/";
const outFile = process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : "desk-profile.json";
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? +process.argv[i + 1] : d; };
const COLD = arg("--cold", 5), WARM = arg("--warm", 3);
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

const OBSERVE = () => {
  window.__m = { lcp: 0, lcpEl: "", cls: 0, live: null };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__m.lcp = e.startTime; window.__m.lcpEl = e.element ? (e.element.id || e.element.tagName + "." + e.element.className) : e.url; } }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  const mo = new MutationObserver(() => { if (document.body?.classList.contains("is-live") && window.__m.live == null) { window.__m.live = performance.now(); } });
  document.addEventListener("DOMContentLoaded", () => mo.observe(document.body, { attributes: true, attributeFilter: ["class"] }));
};
async function load(view, ctx) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  let bytes = 0, cached = 0, requests = 0;
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; requests++; });
  cdp.on("Network.requestServedFromCache", () => cached++);
  cdp.on("Network.responseReceived", (e) => { if (e.response.fromDiskCache || e.response.fromMemoryCache) cached++; });
  await page.goto(base, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => window.__m?.live != null || document.body.classList.contains("is-light"), null, { timeout: 240000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const m = await page.evaluate(() => ({ ...window.__m, catalogReady: performance.getEntriesByName("catalog-ready")[0]?.startTime ?? null, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null }));
  await page.close();
  return { kB: Math.round(bytes / 1024), requests, cached, ...m };
}
const stat = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); if (!v.length) return null; return { median: +v[Math.floor(v.length / 2)].toFixed(1), min: +v[0].toFixed(1), max: +v[v.length - 1].toFixed(1) }; };
const report = { base, when: new Date().toISOString(), profile: "1.6 Mbps / 750 kbps / 150 ms, CPU 4x, SwiftShader", loads: {}, interaction: {} };

for (const [view, opt] of Object.entries(VIEWS)) {
  const cold = [], warm = [];
  for (let i = 0; i < COLD; i++) { const ctx = await browser.newContext(opt); await ctx.addInitScript(OBSERVE); cold.push(await load(view, ctx)); await ctx.close(); }
  const ctx = await browser.newContext(opt); await ctx.addInitScript(OBSERVE);
  await load(view, ctx);
  for (let i = 0; i < WARM; i++) warm.push(await load(view, ctx));
  await ctx.close();
  for (const [kind, runs] of [["cold", cold], ["warm", warm]]) {
    report.loads[`${view} ${kind}`] = { runs, kB: stat(runs.map((r) => r.kB)), fcp: stat(runs.map((r) => r.fcp)), lcp: stat(runs.map((r) => r.lcp)), lcpElement: runs[0]?.lcpEl, cls: stat(runs.map((r) => r.cls)), catalogReady: stat(runs.map((r) => r.catalogReady)), first3D: stat(runs.map((r) => r.live)), cachedResponses: stat(runs.map((r) => r.cached)) };
    const r = report.loads[`${view} ${kind}`];
    console.log(`${view} ${kind}: ${r.kB?.median} kB, FCP ${r.fcp?.median}, LCP ${r.lcp?.median} (${r.lcpElement}), CLS ${r.cls?.median}, catalog ${r.catalogReady?.median}, 3D ${r.first3D?.median} ms`);
  }
}

// interaction: 30 open / close / switch cycles, textures before and after, rAF intervals while moving,
// idle frames over 15 s, after hide/show (--loads-only skips this, e.g. for an older build)
if (!process.argv.includes("--loads-only")) for (const [view, opt] of Object.entries(VIEWS)) {
  const ctx = await browser.newContext(opt);
  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForFunction(() => document.body.classList.contains("is-live"), null, { timeout: 120000 });
  await page.waitForTimeout(2000);
  const s0 = await page.evaluate(() => window.__desk.stats());
  await page.evaluate(() => { window.__raf = []; let last = performance.now(); const tick = (t) => { window.__raf.push(t - last); last = t; window.__rafId = requestAnimationFrame(tick); }; window.__rafId = requestAnimationFrame(tick); });
  const tResp = [];
  for (let i = 0; i < 30; i++) {
    const group = i % 2 ? "worked-on" : "mine";
    await page.click(`.groups__btn[data-group="${group}"]`);
    await page.waitForTimeout(250);
    const t0 = Date.now();
    await page.click(".hot:not([hidden])");
    await page.waitForFunction(() => !document.getElementById("detail").hidden);
    tResp.push(Date.now() - t0);
    await page.waitForTimeout(450);
    await page.click("#sBack");
    await page.waitForTimeout(450);
  }
  const raf = await page.evaluate(() => { cancelAnimationFrame(window.__rafId); return window.__raf.slice(1); });
  const s1 = await page.evaluate(() => window.__desk.stats());
  await page.waitForTimeout(2000);
  const f0 = (await page.evaluate(() => window.__desk.stats())).frames;
  await page.waitForTimeout(15000);
  const f1 = (await page.evaluate(() => window.__desk.stats())).frames;
  // hide / show
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await page.waitForTimeout(500);
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await page.waitForTimeout(2000);
  const f2 = (await page.evaluate(() => window.__desk.stats())).frames;
  await page.waitForTimeout(15000);
  const f3 = (await page.evaluate(() => window.__desk.stats())).frames;
  const q = (p) => { const v = [...raf].sort((a, b) => a - b); return +v[Math.floor(p * (v.length - 1))].toFixed(1); };
  report.interaction[view] = {
    stats: { calls: s0.calls, triangles: s0.triangles, shadowCalls: s0.shadowCalls, textureMiB: s0.textureMiB, pixelRatio: s0.pixelRatio },
    texturesBefore: s0.textures, texturesAfter30: s1.textures, geometriesBefore: s0.geometries, geometriesAfter30: s1.geometries,
    clickToDetailMs: stat(tResp),
    rafSoftware: { samples: raf.length, p50: q(0.5), p95: q(0.95), worst: +Math.max(...raf).toFixed(1), over50: raf.filter((x) => x > 50).length },
    idleFrames15s: f1 - f0, idleFrames15sAfterHideShow: f3 - f2,
  };
  console.log(view, JSON.stringify(report.interaction[view]));
  await ctx.close();
}
await browser.close();
fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`written ${outFile}`);
