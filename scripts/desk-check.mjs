#!/usr/bin/env node
// Regression checks for the desk (v0.2.0): the two groups, routing and history, the detail
// column's alignment, cover fit and orientation, the fallbacks, the player, no sound effects and no
// links to the old pages. Runs in headless Chromium against a served copy of the site:
//
//   python3 -m http.server 8123            (in the repository root)
//   node scripts/desk-check.mjs [http://127.0.0.1:8123/] [--quick]
//
// Needs Playwright with Chromium (local or global: NODE_PATH=$(npm root -g)). WebGL here is
// SwiftShader (software): frame times are not measured; layout, routing and content are.
// Exit code 1 when any check fails. Results also go to desk-check.json in the working directory.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.argv.find((a) => /^https?:/.test(a)) || "http://127.0.0.1:8123/").replace(/\/?$/, "/");
const QUICK = process.argv.includes("--quick");

const results = [];
let failed = 0;
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

// ---- the truth: the release folders themselves ----
const folders = JSON.parse(fs.readFileSync(path.join(ROOT, "releases/index.json"), "utf8")).releases;
const infos = Object.fromEntries(folders.map((f) => [f, JSON.parse(fs.readFileSync(path.join(ROOT, "releases", f, "info.json"), "utf8"))]));
const published = folders.filter((f) => !infos[f].hidden);
const dateKey = (d) => { const m = String(d || "").match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : String(d || ""); };
const groupOf = (f) => (/^worked/i.test(String(infos[f].category || "")) ? "worked-on" : "mine");
const expected = {};
for (const g of ["mine", "worked-on"]) expected[g] = published.filter((f) => groupOf(f) === g).sort((a, b) => dateKey(infos[b].date).localeCompare(dateKey(infos[a].date)) || infos[a].title.localeCompare(infos[b].title));

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] });
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  small: { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

async function open(view, url, { init, light = false, lang = "en" } = {}) {
  const ctx = await browser.newContext({ ...VIEWS[view], locale: lang === "no" ? "nb-NO" : "en-US" });
  await ctx.addInitScript(([l, li]) => {
    try { localStorage.setItem("r4n-lang", l); if (li) localStorage.setItem("r4n-desk-view", "light"); } catch {}
    // count every attempt to make sound: there must be none outside an explicit Play
    window.__audioContexts = 0;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) window.AudioContext = window.webkitAudioContext = class extends AC { constructor(...a) { super(...a); window.__audioContexts++; } };
  }, [lang, light]);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const log = { errors: [], requests: [], failed: [] };
  page.on("pageerror", (e) => log.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) log.errors.push(m.text()); });
  page.on("request", (r) => log.requests.push(r.url()));
  page.on("response", (r) => { if (r.status() >= 400 && r.url().startsWith(base)) log.failed.push(`${r.status()} ${r.url()}`); });
  await page.goto(base + url, { waitUntil: "load" });
  await page.waitForFunction(() => document.body.classList.contains("is-loaded"), null, { timeout: 30000 });
  return { ctx, page, log };
}
const live = (page) => page.waitForFunction(() => document.body.classList.contains("is-live") || document.body.classList.contains("is-light"), null, { timeout: 90000 });
const settle = (page, ms = 500) => page.waitForTimeout(ms);
const state = (page) => page.evaluate(() => ({
  url: location.pathname + location.search + location.hash,
  group: document.querySelector(".groups__btn[aria-pressed=true]")?.dataset.group,
  detail: !document.getElementById("detail").hidden ? document.getElementById("sTitle").textContent : null,
  focus: document.activeElement?.dataset?.song || document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName,
  hist: history.length,
  hstate: history.state,
}));
// no link anywhere on the desk leads to the old pages
async function noLegacy(page, where) {
  const bad = await page.evaluate(() => [...document.querySelectorAll("a[href], [data-href]")].map((a) => a.getAttribute("href") || a.dataset.href).filter((h) => /(^|\/)(booking|tunnel|new|projects)(\/|$)/i.test(h)));
  check(`${where}: no link to /booking/, /tunnel/, /new/, /projects/`, bad.length === 0, bad.join(" "));
}
// the visible primary controls are really clickable where they are drawn, and at least 44 px
async function clickable(page, where) {
  const r = await page.evaluate(() => {
    const out = [];
    const sel = ".bar button, .bar a, .detail__top button, .dock button, .listen, .hot";
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest("[hidden]") || el.offsetParent === null) continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.bottom < 0 || b.top > innerHeight) continue;
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      const ok = hit === el || el.contains(hit);
      const small = (b.width < 43.5 || b.height < 43.5) && !el.closest(".socials, .menu__contact, .bar__logo");
      if (!ok || small) out.push(`${el.id || el.className || el.textContent.trim().slice(0, 12)}${!ok ? ` covered by ${hit?.id || hit?.className}` : ""}${small ? ` ${Math.round(b.width)}x${Math.round(b.height)}` : ""}`);
    }
    return out;
  });
  check(`${where}: controls clickable at their centre, ≥ 44 px`, r.length === 0, r.join("; "));
}
async function noOverflow(page, where) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, dsw: document.getElementById("detailScroll").scrollWidth, dcw: document.getElementById("detailScroll").clientWidth }));
  check(`${where}: no horizontal overflow`, o.sw <= o.cw + 1 && o.dsw <= o.dcw + 1, JSON.stringify(o));
}
// the hero (HTML slot and, live, the drawn case) sits right above its card, centred on it
async function aligned(page, where, { liveCase = true } = {}) {
  await page.waitForTimeout(450);
  const m = await page.evaluate(() => {
    const hero = document.getElementById("sHero").getBoundingClientRect();
    const card = document.getElementById("sCard").getBoundingClientRect();
    const drawn = window.__desk?.heroScreenRect?.();
    return { hero: { l: hero.left, r: hero.right, t: hero.top, b: hero.bottom, w: hero.width }, card: { l: card.left, r: card.right, t: card.top, w: card.width }, drawn };
  });
  const gap = m.card.t - m.hero.b;
  const dc = Math.abs((m.hero.l + m.hero.r) / 2 - (m.card.l + m.card.r) / 2);
  check(`${where}: hero slot above the card, gap 8–16 px, centres within 4 px`, gap >= 8 && gap <= 16 && dc <= 4, `gap ${gap.toFixed(1)}, Δcentre ${dc.toFixed(1)}, hero ${Math.round(m.hero.w)} px, card ${Math.round(m.card.w)} px`);
  if (liveCase) {
    const d = m.drawn;
    const ok = d && Math.abs((d.left + d.right) / 2 - (m.hero.l + m.hero.r) / 2) <= 4 && Math.abs(d.width - m.hero.w) <= m.hero.w * 0.06 && m.card.t - d.bottom >= 4 && m.card.t - d.bottom <= 20;
    check(`${where}: the drawn 3D case fills its slot above the card`, ok, d ? `case ${Math.round(d.width)}×${Math.round(d.height)} at x ${Math.round(d.left)}–${Math.round(d.right)}, gap to card ${(m.card.t - d.bottom).toFixed(1)}` : "no held case");
  }
}

// =============================================================== 1. catalog, groups, cold load
{
  const { ctx, page, log } = await open("desktop", "");
  const firstUseful = await page.evaluate(() => performance.getEntriesByName("catalog-ready")[0]?.startTime);
  const groups = await page.evaluate(() => [...document.querySelectorAll(".groups__btn")].map((b) => ({ g: b.dataset.group, pressed: b.getAttribute("aria-pressed"), text: b.textContent.trim() })));
  check("home: two group buttons, R4N releases pressed", groups.length === 2 && groups[0].pressed === "true" && groups[1].pressed === "false", JSON.stringify(groups));
  const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".tracks__group")].map((s) => [s.dataset.group, [...s.querySelectorAll(".track")].map((li) => li.dataset.song)])));
  for (const g of ["mine", "worked-on"]) check(`index: ${g} = ${expected[g].join(", ")}`, JSON.stringify(rows[g]) === JSON.stringify(expected[g]), JSON.stringify(rows[g]));
  // every listening link equals the release's own info.json
  const links = await page.evaluate(() => [...document.querySelectorAll(".track")].map((li) => ({ id: li.dataset.song, hrefs: [...li.querySelectorAll(".track__link")].map((a) => a.href) })));
  const linkOk = links.every(({ id, hrefs }) => JSON.stringify(hrefs) === JSON.stringify(Object.values(infos[id].links || {}).filter(Boolean).map((u) => new URL(u).href)));
  check("index: listening links match each info.json", linkOk);
  await live(page);
  await settle(page, 1200);
  const hot = await page.evaluate(() => [...document.querySelectorAll(".hot")].filter((b) => !b.hidden).map((b) => ({ id: b.dataset.song, w: b.offsetWidth, h: b.offsetHeight })));
  check("desk: one button over each of the three cases of the group on show", JSON.stringify(hot.map((h) => h.id)) === JSON.stringify(expected.mine.slice(0, 3)), JSON.stringify(hot));
  check("desk: case targets ≥ 44 px", hot.every((h) => h.w >= 44 && h.h >= 44));
  const st = await page.evaluate(() => window.__desk.stats());
  check("desk: render budget (≤ 100 calls, ≤ 220k triangles)", st.calls <= 100 && st.triangles <= 220000, `${st.calls} calls, ${st.triangles} triangles, ~${st.textureMiB} MiB textures`);
  results.push({ name: "stats desktop", detail: st, ok: true });
  // idle: nothing is drawn while nothing changes
  const f0 = st.frames;
  await page.waitForTimeout(3000);
  const f1 = await page.evaluate(() => window.__desk.stats().frames);
  check("desk: no frames drawn while idle (3 s)", f1 === f0, `${f1 - f0} frames`);
  await noLegacy(page, "home");
  await clickable(page, "home 1440");
  await noOverflow(page, "home 1440");
  check("home: catalog ready mark", Number.isFinite(firstUseful), `${Math.round(firstUseful)} ms after navigation start (local, uncached)`);
  check("home: no page errors, no failed requests", !log.errors.length && !log.failed.length, [...log.errors, ...log.failed].join(" | "));
  check("home: no sound module or effect files requested", !log.requests.some((u) => /sound\.js|assets\/sound\//.test(u)), log.requests.filter((u) => /sound/.test(u)).join(" "));
  await ctx.close();
}

// =============================================================== 2. the functional sequence (desktop and phone)
for (const view of QUICK ? ["desktop"] : ["desktop", "phone"]) {
  const { ctx, page, log } = await open(view, "");
  await live(page);
  await settle(page, 1000);
  const h0 = (await state(page)).hist;
  // open SVIKT from the desk, Next within R4N releases, Back
  await page.click(`.hot[data-song="${expected.mine[0]}"]`);
  await settle(page);
  let s = await state(page);
  check(`${view}: case → ${expected.mine[0]} opens, its own address`, s.detail === infos[expected.mine[0]].title && s.url.endsWith(`#${expected.mine[0]}`), s.url);
  await aligned(page, `${view} ${expected.mine[0]}`);
  await clickable(page, `${view} detail`);
  await noOverflow(page, `${view} detail`);
  await page.click("#sNext");
  await settle(page);
  s = await state(page);
  check(`${view}: Next stays in R4N releases (${expected.mine[1]}), history not grown`, s.url.endsWith(`#${expected.mine[1]}`) && s.hist === h0 + 1 && s.hstate?.hasDeskParent === true, `${s.url} hist ${s.hist}`);
  await page.click("#sBack");
  await settle(page);
  s = await state(page);
  check(`${view}: BACK returns to the desk at /, focus on the case's button`, !s.detail && s.url === "/" && s.hist === h0 + 1 && /svikt|flawless|ti-kniver/.test(String(s.focus)), `${s.url} focus ${s.focus}`);
  // index → open → Escape → focus back on the row
  await page.click("#tracksBtn");
  await page.click(`.tracks__group[data-group="mine"] .track__open[data-song="${expected.mine[0]}"]`);
  await settle(page);
  await page.keyboard.press("Escape");
  await settle(page);
  s = await state(page);
  check(`${view}: index → release → Escape: back to the index row`, !s.detail && s.focus === expected.mine[0], `focus ${s.focus}`);
  await page.keyboard.press("Escape");
  // Worked on → AIYO MONTANA → Next twice → wrap → back
  await page.click('.groups__btn[data-group="worked-on"]');
  await settle(page, 700);
  s = await state(page);
  const hot = await page.evaluate(() => [...document.querySelectorAll(".hot")].filter((b) => !b.hidden).map((b) => b.dataset.song));
  check(`${view}: Worked on pressed, its cases on the desk, ?category=worked-on`, s.group === "worked-on" && JSON.stringify(hot) === JSON.stringify(expected["worked-on"].slice(0, 3)) && s.url === "/?category=worked-on", `${s.url} ${hot}`);
  const ann = await page.evaluate(() => document.getElementById("announce").textContent);
  check(`${view}: group switch announced`, /Worked on: 3 releases/.test(ann), ann);
  await page.click(`.hot[data-song="${expected["worked-on"][0]}"]`);
  await settle(page);
  await aligned(page, `${view} ${expected["worked-on"][0]}`);
  const role = await page.evaluate(() => document.getElementById("sRole").textContent);
  check(`${view}: AIYO MONTANA leads with its artist and shows R4N's role`, /Aiyo Rasa/.test(await page.textContent("#sArtist")) && /R4N · Prod/i.test(role), role);
  await page.click("#sNext"); await settle(page, 300);
  await page.click("#sNext"); await settle(page, 300);
  s = await state(page);
  check(`${view}: Next twice → ${expected["worked-on"][2]}`, s.url.endsWith(`#${expected["worked-on"][2]}`), s.url);
  if (expected["worked-on"][2] === "alt-ble-ingenting") check(`${view}: ALT BLE INGENTING credits Prod and Arrangement`, /Prod, Arrangement/.test(await page.textContent("#sRole")));
  await page.click("#sNext"); await settle(page, 300);
  s = await state(page);
  check(`${view}: Next wraps within the group`, s.url.endsWith(`#${expected["worked-on"][0]}`), s.url);
  // browser Back from an in-site detail, then Forward
  await page.goBack(); await settle(page);
  s = await state(page);
  check(`${view}: browser Back closes the detail, stays on the site`, !s.detail && s.url === "/?category=worked-on" && s.group === "worked-on", s.url);
  await page.goForward(); await settle(page);
  s = await state(page);
  check(`${view}: browser Forward reopens it`, s.detail === infos[expected["worked-on"][0]].title, s.url);
  // switching group from a detail closes it; focus stays on the pressed button
  await page.click('.groups__btn[data-group="mine"]');
  await settle(page);
  s = await state(page);
  const focusPressed = await page.evaluate(() => document.activeElement?.dataset?.group);
  check(`${view}: group switch from a detail → that group's desk, focus on its button`, !s.detail && s.group === "mine" && s.url === "/" && focusPressed === "mine", `${s.url} focus ${focusPressed}`);
  // language
  if (view === "phone") { await page.click("#menuBtn"); await settle(page, 200); }
  await page.click('.lang__btn[data-lang="no"]');
  await settle(page, 1800); // the labels morph into the new language
  const no = await page.evaluate(() => ({ g: [...document.querySelectorAll(".groups__btn")].map((b) => b.textContent.trim()), lang: document.documentElement.lang, idx: document.getElementById("tracksBtn").textContent }));
  check(`${view}: Norwegian labels`, no.g[0] === "R4N-utgivelser" && no.g[1] === "Medvirket på" && no.lang === "nb" && no.idx === "INDEKS", JSON.stringify(no));
  if (view === "phone") { const open = await page.evaluate(() => document.getElementById("menu").classList.contains("is-open")); if (open) await page.click("#menuBtn"); }
  await page.click(`.hot[data-song="${expected.mine[0]}"]`);
  await settle(page);
  check(`${view}: Norwegian detail (back label, credits)`, /PULTEN/.test(await page.textContent("#sBack")) && (await page.textContent("#sCredits")).length > 0);
  await clickable(page, `${view} detail NO`);
  await noLegacy(page, `${view} after journey`);
  const ac = await page.evaluate(() => window.__audioContexts);
  check(`${view}: no sound made on the journey (no AudioContext, no effect files)`, ac === 0 && !log.requests.some((u) => /sound\.js|assets\/sound\/|\.(mp3|ogg|wav|m4a)(\?|$)/.test(u)), `AudioContexts ${ac}`);
  check(`${view}: no page errors, no failed requests`, !log.errors.length && !log.failed.length, [...log.errors, ...log.failed].join(" | "));
  await ctx.close();
}

// =============================================================== 3. links: direct, malformed, unknown, light
{
  // a song's link in a fresh tab: its group, Next, then Escape stays on the site at that group's desk
  const { ctx, page, log } = await open("desktop", "#aiyo-montana");
  await live(page);
  await settle(page, 900);
  let s = await state(page);
  check("cold /#aiyo-montana: opens it in Worked on", s.detail === "AIYO MONTANA" && s.group === "worked-on" && s.hstate?.hasDeskParent === false, JSON.stringify(s.hstate));
  await aligned(page, "cold /#aiyo-montana 1440");
  await page.click("#sNext"); await settle(page, 300);
  await page.keyboard.press("Escape"); await settle(page);
  s = await state(page);
  check("cold link → Next → Escape: Worked on desk, still on the site", !s.detail && s.group === "worked-on" && s.url === "/?category=worked-on" && page.url().startsWith(base), s.url);
  // a malformed and an unknown fragment, typed into this tab
  await page.evaluate(() => { location.hash = "%"; });
  await settle(page);
  s = await state(page);
  check("#% typed: no error, clean desk", !s.detail && !log.errors.length && !s.url.includes("#"), `${s.url} ${log.errors.join(" ")}`);
  await page.evaluate(() => { location.hash = "no-such-song"; });
  await settle(page);
  s = await state(page);
  check("unknown #slug typed: clean desk", !s.detail && !s.url.includes("#"), s.url);
  await ctx.close();
}
for (const url of ["#%", "#%E0%A4%A", "#no-such-song", "?category=nonsense"]) {
  const { ctx, page, log } = await open("phone", url);
  await settle(page, 600);
  const s = await state(page);
  check(`cold ${url}: boots into the catalog, no errors`, !s.detail && s.group === "mine" && !log.errors.length && (await page.$$eval(".track", (l) => l.length)) === published.length, `${s.url} ${log.errors.join(" ")}`);
  await ctx.close();
}
{
  const { ctx, page, log } = await open("phone", "?light#svikt");
  await settle(page, 800);
  let s = await state(page);
  check("cold ?light#svikt: light view with SVIKT, HTML case", s.detail === "SVIKT" && (await page.evaluate(() => document.body.classList.contains("is-light") && !!document.querySelector("#sHero .jcase img"))), s.url);
  await aligned(page, "light 390 SVIKT", { liveCase: false });
  for (let i = 0; i < 6; i++) { await page.click("#sNext"); await settle(page, 150); }
  s = await state(page);
  check("light: six Nexts stay in R4N releases", expected.mine.some((id) => s.url.endsWith(`#${id}`)), s.url);
  await page.keyboard.press("Escape"); await settle(page);
  s = await state(page);
  check("light: Escape from a cold link stays on the site", !s.detail && page.url().startsWith(base) && s.url.startsWith("/?light"), s.url);
  await clickable(page, "light 390");
  const langHit = await page.evaluate(() => { const b = document.getElementById("menuBtn").getBoundingClientRect(); const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return el?.id; });
  check("light 390: the menu button is not covered by the list", langHit === "menuBtn", langHit);
  check("light: no 3D loaded", !log.requests.some((u) => /scene\.js|three\.module/.test(u)));
  await ctx.close();
}

// =============================================================== 4. layout at the brief's sizes
if (!QUICK) for (const [view, url] of [["small", "#svikt"], ["landscape", "#aiyo-montana"], ["small", "?light#ti-kniver-i-hjertet"]]) {
  const { ctx, page } = await open(view, url);
  await live(page);
  await settle(page, 1200);
  const vp = VIEWS[view].viewport;
  await noOverflow(page, `${vp.width}×${vp.height} ${url}`);
  await aligned(page, `${vp.width}×${vp.height} ${url}`, { liveCase: !url.includes("light") });
  await clickable(page, `${vp.width}×${vp.height} ${url}`);
  const both = await page.evaluate(() => [...document.querySelectorAll(".groups__btn")].map((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && b.scrollWidth <= b.clientWidth + 1; }));
  check(`${vp.width}×${vp.height}: both group labels fully visible`, both.every(Boolean));
  // the card scrolls with long content and the hero follows
  await page.evaluate(() => document.getElementById("detailScroll").scrollTo(0, 120));
  await settle(page, 300);
  const follow = await page.evaluate(() => { const h = document.getElementById("sHero").getBoundingClientRect(); const d = window.__desk?.heroScreenRect?.(); return d ? Math.abs(d.top - h.top) : 0; });
  check(`${vp.width}×${vp.height}: the drawn case follows the column when it scrolls`, follow <= 6, `${follow.toFixed(1)} px`);
  await ctx.close();
}

// =============================================================== 5. cover fit and orientation
{
  const { ctx, page } = await open("desktop", "");
  const r = await page.evaluate(async () => {
    const { coverCanvas } = await import("./js/desk/gear.js");
    const make = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#808080"; g.fillRect(0, 0, w, h);
      const s = Math.min(w, h) * 0.2; g.fillStyle = "#ff0000"; g.fillRect(0, 0, s, s); g.fillStyle = "#00ff00"; g.fillRect(w - s, 0, s, s); g.fillStyle = "#0000ff"; g.fillRect(0, h - s, s, s); g.fillStyle = "#ffff00"; g.fillRect(w - s, h - s, s, s); return c; };
    const out = {};
    for (const [name, w, h] of [["square", 400, 400], ["landscape", 600, 300], ["portrait", 300, 600]]) {
      const c = coverCanvas(make(w, h), 512), S = c.width, g = c.getContext("2d");
      const k = Math.min(S / w, S / h), x0 = (S - k * w) / 2, y0 = (S - k * h) / 2, e = Math.min(w, h) * 0.2 * k / 2;
      const px = (x, y) => [...g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)];
      out[name] = { S, tl: px(x0 + e, y0 + e), tr: px(x0 + k * w - e, y0 + e), bl: px(x0 + e, y0 + k * h - e), br: px(x0 + k * w - e, y0 + k * h - e), paper: name === "square" ? null : px(name === "landscape" ? S / 2 : 2, name === "landscape" ? 2 : S / 2) };
    }
    return out;
  });
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 40);
  for (const [name, o] of Object.entries(r)) {
    const ok = near(o.tl, [255, 0, 0]) && near(o.tr, [0, 255, 0]) && near(o.bl, [0, 0, 255]) && near(o.br, [255, 255, 0]) && (!o.paper || near(o.paper, [244, 242, 238]));
    check(`cover fit (${name} corner-marker test): whole image, centred, not mirrored, paper round it`, ok, JSON.stringify(o));
  }
  await ctx.close();
}
// each real cover, as drawn on the held 3D case, against its own file (not mirrored or turned)
if (!QUICK) for (const id of published) {
  const { ctx, page } = await open("desktop", `#${id}`);
  await live(page);
  await settle(page, 1400);
  const rect = await page.evaluate(() => window.__desk.heroScreenRect());
  const shot = await page.screenshot({ clip: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } });
  const score = await page.evaluate(async ({ b64, src }) => {
    const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    const [s, c] = await Promise.all([load(`data:image/png;base64,${b64}`), load(src)]);
    const N = 24;
    const grid = (img, sx, sy, sw, sh, flip) => { const cv = document.createElement("canvas"); cv.width = cv.height = N; const g = cv.getContext("2d"); if (flip === "h") { g.translate(N, 0); g.scale(-1, 1); } if (flip === "v") { g.translate(0, N); g.scale(1, -1); } g.drawImage(img, sx, sy, sw, sh, 0, 0, N, N); const d = g.getImageData(0, 0, N, N).data; const v = []; for (let i = 0; i < d.length; i += 4) v.push(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); const m = v.reduce((a, b) => a + b) / v.length; return v.map((x) => x - m); };
    // the insert: right of the hinge band (22 of 142 mm), 120 x 120 mm
    const W = s.naturalWidth, H = s.naturalHeight;
    const ins = [W * (21.5 / 142), H * (2.5 / 125), W * (120 / 142), H * (120 / 125)];
    const corr = (a, b) => { let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; } return ab / Math.sqrt(aa * bb || 1); };
    const drawn = grid(s, ...ins);
    return Object.fromEntries(["none", "h", "v"].map((f) => [f, +corr(drawn, grid(c, 0, 0, c.naturalWidth, c.naturalHeight, f)).toFixed(3)]));
  }, { b64: shot.toString("base64"), src: new URL(`releases/${id}/${infos[id].cover || "cover.jpg"}`, base).href });
  check(`cover on the held case, ${id}: matches its file, not mirrored or flipped`, score.none > 0.75 && score.none > score.h && score.none > score.v, JSON.stringify(score));
  await ctx.close();
}

// =============================================================== 6. fallbacks: no WebGL, lost context
{
  const { ctx, page, log } = await open("phone", "", { init: () => { window.__deskTest = { noWebGL: true }; } });
  await settle(page, 1200);
  const light = await page.evaluate(() => document.body.classList.contains("is-light"));
  await page.click(`.track__open[data-song="${expected.mine[0]}"]`);
  await settle(page);
  const s = await state(page);
  const hrefs = await page.$$eval("#sListen a", (l) => l.map((a) => a.href));
  check("no WebGL: light view, a release opens with its real links", light && s.detail === infos[expected.mine[0]].title && hrefs.length === Object.values(infos[expected.mine[0]].links).filter(Boolean).length, hrefs.join(" "));
  await page.click("#sBack"); await settle(page);
  check("no WebGL: BACK works", !(await state(page)).detail);
  await ctx.close();
}
{
  const { ctx, page } = await open("desktop", "");
  await live(page); await settle(page, 1000);
  await page.click(`.hot[data-song="${expected.mine[1]}"]`); await settle(page);
  await page.evaluate(() => window.__desk.loseContext());
  await settle(page, 600);
  let s = await state(page);
  const lightNow = await page.evaluate(() => document.body.classList.contains("is-light"));
  check("context lost: light view at once, the open release kept", lightNow && s.detail === infos[expected.mine[1]].title);
  await page.evaluate(() => window.__desk.restoreContext());
  await settle(page, 800);
  const btn = await page.$("#note .note__btn");
  check("context restored: an explicit BACK TO 3D", !!btn);
  if (btn) { await btn.click(); await settle(page, 1000); }
  s = await state(page);
  const back3d = await page.evaluate(() => !document.body.classList.contains("is-light") && document.body.classList.contains("hero-live"));
  check("back to 3D: same release, drawn case", back3d && s.detail === infos[expected.mine[1]].title);
  await aligned(page, "after context restore");
  await ctx.close();
}

// =============================================================== 7. fixtures: player, failing cover, 0 / 1 / overflow groups, non-square cover
const fixture = (mutate) => async (route) => {
  const res = await route.fetch();
  const json = await res.json();
  mutate(json.releases);
  await route.fulfill({ response: res, json });
};
function wav(seconds = 2) {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  return b;
}
{
  const ctx = await browser.newContext({ ...VIEWS.desktop });
  await ctx.route("**/releases/catalog.json*", fixture((list) => {
    const s = list.find((e) => e.slug === expected.mine[0]); s.info.audio = [{ file: "test-fixture.wav", kind: "preview" }];
    const w = list.find((e) => e.slug === expected["worked-on"][0]); w.info.audio = "missing-fixture.wav";
  }));
  await ctx.route("**/test-fixture.wav", (r) => r.fulfill({ body: wav(), contentType: "audio/wav" }));
  await ctx.route("**/missing-fixture.wav", (r) => r.fulfill({ status: 404, body: "" }));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}#${expected.mine[0]}`);
  await page.waitForFunction(() => document.body.classList.contains("is-loaded"));
  await settle(page, 800);
  const tagged = await page.textContent("#sListen .listen--play");
  await page.click("#sListen .listen--play");
  await page.waitForFunction(() => window.__player.state().status === "playing", null, { timeout: 8000 }).catch(() => {});
  let ps = await page.evaluate(() => window.__player.state().status);
  check("player fixture: explicit PLAY plays, labelled as a preview", ps === "playing" && /PREVIEW/.test(tagged), `${ps} / ${tagged}`);
  await page.click('.groups__btn[data-group="worked-on"]');
  await settle(page, 400);
  ps = await page.evaluate(() => ({ s: window.__player.state().status, bar: !document.getElementById("transport").hidden }));
  check("player: switching group keeps the music and the transport", ps.s === "playing" && ps.bar, JSON.stringify(ps));
  await page.click("#tTitle");
  await settle(page, 400);
  check("player: the transport's title reopens the playing song in its own group", (await state(page)).detail === infos[expected.mine[0]].title && (await state(page)).group === "mine");
  await page.click("#sBack"); await settle(page, 300);
  await page.click('.groups__btn[data-group="worked-on"]'); await settle(page, 300);
  await page.click("#tracksBtn");
  await page.click(`.track__open[data-song="${expected["worked-on"][0]}"]`);
  await settle(page, 400);
  await page.click("#sListen .listen--play");
  await page.waitForFunction(() => window.__player.state().status === "error", null, { timeout: 8000 }).catch(() => {});
  const prob = await page.evaluate(() => ({ shown: !document.getElementById("sProblem").hidden, retry: !!document.querySelector("#sProblem button"), links: document.querySelectorAll("#sListen a").length }));
  check("player: a broken recording shows its problem and TRY AGAIN; the links stay", prob.shown && prob.retry && prob.links > 0, JSON.stringify(prob));
  check("player fixtures: no page errors", !errors.length, errors.join(" | "));
  await ctx.close();
}
{
  // a failing cover: the case keeps its printed title, the card works, a retry is offered
  const ctx = await browser.newContext({ ...VIEWS.phone });
  await ctx.route(`**/releases/${expected.mine[0]}/cover.*`, (r) => r.fulfill({ status: 404, body: "" }));
  await ctx.route(`**/releases/${expected.mine[0]}/thumb.*`, (r) => r.fulfill({ status: 404, body: "" }));
  const page = await ctx.newPage();
  await page.goto(`${base}?light#${expected.mine[0]}`);
  await page.waitForFunction(() => document.body.classList.contains("is-loaded"));
  await settle(page, 800);
  const r = await page.evaluate(() => ({ failed: !!document.querySelector("#sHero .jcase.is-failed"), retry: !!document.querySelector("#sProblem button"), links: document.querySelectorAll("#sListen a").length }));
  check("failed cover: printed title on the case, retry offered, links work", r.failed && r.retry && r.links > 0, JSON.stringify(r));
  await ctx.close();
}
for (const [name, mutate, checkFn] of [
  ["overflow (7 R4N releases), one Worked on, a non-square cover", (list) => {
    const src = list.find((e) => e.slug === expected.mine[0]);
    for (let i = 1; i <= 4; i++) list.push({ slug: `fixture-${i}`, info: { ...src.info, title: `FIXTURE ${i} A LONGER TITLE THAT WRAPS`, date: `0${i}.01.2020`, cover: "../../assets/logo-white.png" }, cover: { file: "../../assets/logo-white.png", w: 800, h: 364 } });
    for (const g of expected["worked-on"].slice(1)) list.splice(list.findIndex((e) => e.slug === g), 1);
  }, async (page) => {
    await live(page); await settle(page, 1200);
    const pages = await page.evaluate(() => ({ shown: !document.getElementById("pages").hidden, here: document.getElementById("pHere").textContent, hot: [...document.querySelectorAll(".hot")].filter((b) => !b.hidden).length }));
    check("overflow: a second page of cases, same three places", pages.shown && pages.here === "1/3" && pages.hot === 3, JSON.stringify(pages));
    await page.click("#pNext"); await settle(page, 600);
    const p2 = await page.evaluate(() => [...document.querySelectorAll(".hot")].filter((b) => !b.hidden).map((b) => b.dataset.song));
    check("overflow: page 2 shows the next three", p2.length === 3 && p2.every((id) => /fixture/.test(id)), p2.join(","));
    await page.click(`.hot[data-song="${p2[0]}"]`); await settle(page);
    await aligned(page, "non-square cover on a case");
    await page.click("#sBack"); await settle(page);
    await page.click('.groups__btn[data-group="worked-on"]'); await settle(page, 500);
    await page.click(".hot"); await settle(page);
    const one = await page.evaluate(() => document.getElementById("sStep").hidden);
    check("one-song group: no Previous/Next", one);
  }],
  ["empty Worked on", (list) => { for (const g of expected["worked-on"]) list.splice(list.findIndex((e) => e.slug === g), 1); }, async (page) => {
    await page.click('.groups__btn[data-group="worked-on"]'); await settle(page, 400);
    const n = await page.evaluate(() => ({ note: document.getElementById("note").textContent, btn: !!document.querySelector("#note .note__btn") }));
    check("empty group: plain localized empty state with a switch back", /Nothing here yet/.test(n.note) && n.btn, JSON.stringify(n));
    await page.click("#note .note__btn"); await settle(page, 300);
    check("empty group: the switch back works", (await state(page)).group === "mine");
  }],
]) {
  if (QUICK) break;
  const ctx = await browser.newContext({ ...VIEWS.desktop });
  await ctx.route("**/releases/catalog.json*", fixture(mutate));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => document.body.classList.contains("is-loaded"));
  await checkFn(page);
  check(`fixture "${name}": no page errors`, !errors.length, errors.join(" | "));
  await ctx.close();
}

// =============================================================== 8. without scripts: the index is in the page
{
  const ctx = await browser.newContext({ ...VIEWS.phone, javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto(base);
  const r = await page.evaluate(() => ({ groups: [...document.querySelectorAll(".tracks__groupTitle")].map((h) => h.textContent), rows: document.querySelectorAll(".track").length, links: document.querySelectorAll(".track__link").length, visible: document.getElementById("tracks").getBoundingClientRect().height > 100 }));
  check("no JavaScript: both headings, every song and its links are on the page", r.groups.length === 2 && r.rows === published.length && r.links >= published.length && r.visible, JSON.stringify(r));
  await ctx.close();
}

// =============================================================== 9. the old pages still answer (kept for old bookmarks)
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (const p of ["tunnel/", "booking/", "new/", "projects/"]) {
    const res = await page.request.get(base + p);
    check(`/${p} still answers (old bookmarks)`, res.status() === 200, String(res.status()));
  }
  await ctx.close();
}

await browser.close();
fs.writeFileSync("desk-check.json", JSON.stringify({ base, when: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed, results }, null, 2));
console.log(`\n${results.filter((r) => r.ok).length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
