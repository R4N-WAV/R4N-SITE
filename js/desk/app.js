// R4N's desk (v0.2.0): the page around the 3D scene. Everything a visitor needs works here in plain
// HTML first: the two groups at the top (R4N's releases / songs R4N worked on), the index, one
// release looked at closely with its listening links, the player. The 3D desk is loaded on top
// when the device can draw it; if it can't, or stops, the light view (the same desk as a
// photograph, with the same list and the same closed cases in HTML) takes over.
//
// One store, four independent parts: the catalog view (group + page), the view (3D or light),
// the detail (which release is open, and where it was opened from) and the player. Every surface
// (cases on the desk, their buttons, the index, Previous/Next, the light view) is drawn from the
// same derived list: the songs of the group on show. Opening a release is silent; only an explicit
// PLAY plays, and closing keeps the music going. The desk makes no other sound.
import { loadCatalog, listening, songsIn, GROUPS, DEFAULT_GROUP, isGroup, coverImage } from "./catalog.js";
import { pagesOf, placePage, pageOfSong, check } from "./placements.js";
import { createPlayer } from "./player.js";
import { readSlug, readGroup, overviewURL, songURL, detailState } from "./router.js";
import { caseHTML, indexHTML } from "./markup.js";
import { richText, escapeHTML, safeUrl } from "../data.js";
import { initLang, t, onLang, setLang, lang } from "../i18n.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const POSTER = params.has("poster"); // (scripts/desk-posters.mjs: the bare desk, nothing else)
const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
const wideMQ = window.matchMedia("(min-width: 900px) and (min-aspect-ratio: 95/100)");
const VIEW_KEY = "r4n-desk-view";
const TEST = window.__deskTest || {}; // (automated checks can force failures: { noWebGL: true })

initLang();
if (POSTER) document.body.classList.add("is-poster");

const state = {
  songs: [], byId: new Map(),
  group: DEFAULT_GROUP, page: 0,   // the catalog view
  light: false,                    // the view
  detailId: null, opener: null, fromIndex: false, // the detail
  tracksOpen: false, menuOpen: false,
};
let nav = 0; // navigation generation: late callbacks from an older one do nothing
const player = createPlayer();
window.__player = player; // (automated checks)
let desk = null;        // the 3D scene, once it's running
let deskFailed = false; // no WebGL, or it failed to start
let deskStarting = null;

// ---------------------------------------------------------------- derived lists
const visible = () => songsIn(state.songs, state.group);
const pageSongs = () => pagesOf(visible())[state.page] || [];
const groupLabel = (g) => t(g === "mine" ? "groupMine" : "groupWorked");
const fmt = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "");

// ---------------------------------------------------------------- notes and announcements
let noteTimer = 0;
function note(text, actions = []) {
  const el = $("note");
  clearTimeout(noteTimer);
  if (!text) { el.hidden = true; el.textContent = ""; return; }
  if (!actions.length) noteTimer = setTimeout(() => note(""), 7000);
  el.textContent = text + " ";
  for (const { label, run } of actions) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn note__btn"; b.textContent = label;
    b.addEventListener("click", run);
    el.append(b);
  }
  el.hidden = false;
}
function announce(text) {
  const el = $("announce");
  el.textContent = "";
  requestAnimationFrame(() => { el.textContent = text; });
}
function groupCountText(g) {
  const n = songsIn(state.songs, g).length;
  return t(n === 1 ? "groupCount1" : "groupCount").replace("{group}", groupLabel(g)).replace("{n}", String(n));
}

// ---------------------------------------------------------------- the index
function buildIndex() {
  $("tracksBody").innerHTML = indexHTML(GROUPS.map((id) => ({ id, songs: songsIn(state.songs, id) })), {
    labels: { mine: t("groupMine"), "worked-on": t("groupWorked") },
    empty: t("emptyGroup"),
    listenOn: t("listenOn"),
  });
  // ids belong to the server-rendered list only (no-script anchors); here the hash is the song's
  $("tracksBody").querySelectorAll(".track[id]").forEach((li) => li.removeAttribute("id"));
  $("tracksBody").querySelectorAll(".track__open").forEach((a) => {
    const id = a.dataset.song;
    a.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // a new tab: the link itself
      e.preventDefault();
      openSong(id, { opener: a, fromIndex: true });
    });
    a.addEventListener("focus", () => desk?.highlight(id));
    a.addEventListener("mouseenter", () => desk?.highlight(id));
    a.addEventListener("blur", () => desk?.highlight(null));
    a.addEventListener("mouseleave", () => desk?.highlight(null));
  });
  showGroupInIndex();
  markPlaying();
  wireCaseImages($("tracksBody"));
}
function showGroupInIndex() {
  $("tracksBody").querySelectorAll(".tracks__group").forEach((sec) => { sec.hidden = sec.dataset.group !== state.group; });
}
function setTracks(open, { focus = true } = {}) {
  state.tracksOpen = open;
  const show = open || state.light; // the light view always shows the list
  $("tracks").classList.toggle("is-open", show);
  $("tracksBtn").setAttribute("aria-expanded", String(open && !state.light));
  document.body.classList.toggle("tracks-open", open && !state.light);
  if (open && !state.light && focus) {
    const sec = $("tracksBody").querySelector(`.tracks__group[data-group="${state.group}"]`);
    (sec?.querySelector(`.track__open[data-song="${CSS.escape(state.detailId || "")}"]`) || sec?.querySelector(".track__open") || $("tracksClose")).focus();
  }
  renderHotspots();
}
function markPlaying() {
  const ps = player.state();
  document.querySelectorAll(".track").forEach((li) => {
    const on = li.dataset.song === ps.songId && (ps.status === "playing" || ps.status === "loading");
    li.classList.toggle("is-playing", on);
    const now = li.querySelector(".track__now");
    if (now) now.textContent = on ? "♪" : "";
  });
}
// a cover that fails shows its printed title on the same case (the CSS case)
function wireCaseImages(root) {
  root.querySelectorAll(".jcase img").forEach((img) => {
    const fail = () => img.closest(".jcase")?.classList.add("is-failed");
    if (img.complete && img.naturalWidth === 0 && img.src) fail();
    img.addEventListener("error", fail, { once: true });
  });
}

// ---------------------------------------------------------------- the two groups
function renderGroupButtons() {
  document.querySelectorAll(".groups__btn").forEach((b) => {
    const on = b.dataset.group === state.group;
    b.setAttribute("aria-pressed", String(on));
    b.dataset.count = String(songsIn(state.songs, b.dataset.group).length);
  });
  document.body.dataset.group = state.group;
  // the poster of this group (the light view, and until the 3D desk is drawn)
  const v = "?v=20261208230000";
  $("posterImg").src = `assets/desk/poster-wide-${state.group}.webp${v}`;
  $("posterTall").srcset = `assets/desk/poster-tall-${state.group}.webp${v}`;
}
// Switch the group on show. From a detail, the detail closes (its history entry becomes the new
// overview) and focus stays on the pressed button. Repeated quick presses simply end on the last.
function setGroup(g, { user = false, page = 0 } = {}) {
  if (!isGroup(g)) return;
  const changed = g !== state.group || page !== state.page;
  ++nav;
  if (state.detailId && user) {
    history.replaceState(null, "", overviewURL(g, DEFAULT_GROUP));
    shut({ restoreFocus: false });
  }
  state.group = g;
  state.page = page;
  renderGroupButtons();
  showGroupInIndex();
  renderPages();
  desk?.setCases(placePage(visible(), state.page));
  renderHotspots();
  if (user) {
    if (!state.detailId) history.replaceState(history.state, "", overviewURL(g, DEFAULT_GROUP));
    if (changed) announce(groupCountText(g));
  }
  if (!visible().length) note(t("emptyGroup"), [{ label: groupLabel(GROUPS.find((x) => x !== g)), run: () => { note(""); setGroup(GROUPS.find((x) => x !== g), { user: true }); } }]);
  else if ($("note").textContent.startsWith(t("emptyGroup"))) note("");
}

// ---------------------------------------------------------------- pages (more cases than places)
function renderPages() {
  const pages = pagesOf(visible());
  const show = pages.length > 1 && !state.light;
  $("pages").hidden = !show;
  document.body.classList.toggle("has-pages", show);
  if (!show) return;
  const i = state.page, n = pages.length;
  const label = (k) => `${t("page")} ${k + 1}`;
  $("pPrev").disabled = i === 0; $("pNext").disabled = i === n - 1;
  $("pPrevLabel").textContent = i > 0 ? label(i - 1) : "";
  $("pNextLabel").textContent = i < n - 1 ? label(i + 1) : "";
  $("pPrev").setAttribute("aria-label", i > 0 ? `${label(i - 1)}: ${pages[i - 1].map((s) => s.title).join(", ")}` : label(i));
  $("pNext").setAttribute("aria-label", i < n - 1 ? `${label(i + 1)}: ${pages[i + 1].map((s) => s.title).join(", ")}` : label(i));
  $("pHere").textContent = `${i + 1}/${n}`;
}
function movePage(dir) {
  const n = pagesOf(visible()).length;
  const p = Math.max(0, Math.min(n - 1, state.page + dir));
  if (p === state.page) return;
  if (state.detailId) closeSong();
  setGroup(state.group, { page: p });
  announce(`${t("page")} ${p + 1}/${n}`);
}

// ---------------------------------------------------------------- the buttons over the cases
let hotRects = [];
function renderHotspots() {
  const box = $("hotspots");
  const show = !!desk && !state.light && !state.detailId && !POSTER;
  box.hidden = !show;
  if (!show) return;
  const ids = pageSongs().map((s) => s.id);
  // reuse buttons (focus survives a resize)
  const have = new Map([...box.children].map((b) => [b.dataset.song, b]));
  for (const [id, b] of have) if (!ids.includes(id)) b.remove();
  ids.forEach((id, i) => {
    const song = state.byId.get(id);
    let b = have.get(id);
    if (!b) {
      b = document.createElement("button");
      b.type = "button"; b.className = "hot"; b.dataset.song = id;
      b.addEventListener("click", () => openSong(id, { opener: b }));
      b.addEventListener("mouseenter", () => { desk?.highlight(id); showTag(id); });
      b.addEventListener("mouseleave", () => { desk?.highlight(null); showTag(null); });
      b.addEventListener("focus", () => { desk?.highlight(id); showTag(id); });
      b.addEventListener("blur", () => { desk?.highlight(null); showTag(null); });
    }
    b.setAttribute("aria-label", `${song.title}, ${song.artistCredit}`);
    if (box.children[i] !== b) box.insertBefore(b, box.children[i] || null);
    const r = hotRects.find((q) => q.id === id);
    b.hidden = !r;
    if (r) {
      const w = Math.max(44, r.w), h = Math.max(44, r.h);
      Object.assign(b.style, { left: `${Math.round(r.x - w / 2)}px`, top: `${Math.round(r.y - h / 2)}px`, width: `${Math.round(w)}px`, height: `${Math.round(h)}px` });
    }
  });
}
function showTag(id) {
  const tag = $("tag");
  const r = id && hotRects.find((q) => q.id === id);
  if (!r) { tag.hidden = true; return; }
  const song = state.byId.get(id);
  tag.textContent = song.title;
  tag.style.transform = `translate(${Math.round(r.x)}px, ${Math.round(r.y - r.h / 2 - 8)}px) translate(-50%, -100%)`;
  tag.hidden = false;
}

// ---------------------------------------------------------------- one release, close up
function fillDetail(song) {
  // the hero: the closed case in HTML (shown in the light view and until the 3D case is drawn)
  $("sHero").innerHTML = caseHTML(song, { size: "lg", lazy: false, alt: `${song.title} — cover` });
  wireCaseImages($("sHero"));
  $("sMeta").textContent = [song.type, song.date].filter(Boolean).join(" · ");
  $("sTitle").textContent = song.title;
  $("sArtist").innerHTML = song.artists.map((a) => {
    const url = safeUrl(a.url);
    return url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(a.name)}</a>` : escapeHTML(a.name);
  }).join(", ");
  // listening: R4N's own recordings first (PLAY), then the song's verified streaming pages
  const box = $("sListen");
  box.innerHTML = "";
  const { playable, destinations } = listening(song);
  for (const src of playable) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "listen listen--play";
    b.dataset.src = src.url;
    b.addEventListener("click", () => {
      const ps = player.state();
      if (ps.songId === song.id && player.isPlaying()) player.pause();
      else player.play(song, src); // straight from the click: no awaiting anything first
    });
    box.append(b);
  }
  for (const d of destinations) {
    const a = document.createElement("a");
    a.className = "listen"; a.href = d.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.innerHTML = `<span>${escapeHTML(d.label)}</span><span aria-hidden="true">↗</span>`;
    a.setAttribute("aria-label", `${t("listenOn")} ${d.label}`);
    box.append(a);
  }
  if (!playable.length && !destinations.length) {
    const p = document.createElement("p"); p.className = "detail__none"; p.textContent = t("noListen"); box.append(p);
  }
  // R4N's own part in a song by someone else, straight from its credits
  const roles = song.creditGroups.filter((c) => c.people.some((p) => /^r4n$/i.test(p.name))).map((c) => c.role);
  $("sRole").hidden = !(song.category === "worked-on" && roles.length);
  $("sRole").textContent = roles.length ? `${t("r4nRole")} · ${roles.join(", ")}` : "";
  $("sCredits").innerHTML = song.creditGroups.map((c) => `<div><dt>${escapeHTML(c.role)}</dt><dd>${c.people.map((p) => {
    const url = safeUrl(p.url);
    return url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(p.name)}</a>` : escapeHTML(p.name);
  }).join(", ")}</dd></div>`).join("");
  $("sAbout").hidden = !song.description;
  $("sAbout").open = false;
  $("sDesc").innerHTML = song.description ? richText(song.description) : "";
  // previous / next: within this group only
  const list = visible(), i = list.findIndex((s) => s.id === song.id);
  $("sStep").hidden = list.length < 2;
  $("sPos").textContent = `${i + 1} ${t("of")} ${list.length}`;
  renderListenState();
}
// the PLAY button and any problem follow the player, for the song on screen only
function renderListenState() {
  const song = state.byId.get(state.detailId);
  if (!song) return;
  const ps = player.state();
  const mine = ps.songId === song.id;
  document.querySelectorAll("#sListen .listen--play").forEach((b) => {
    const src = listening(song).playable.find((s) => s.url === b.dataset.src);
    const playing = mine && (ps.status === "playing" || ps.status === "loading");
    b.innerHTML = `<span>${playing ? "❚❚" : "▶"} ${escapeHTML(playing ? t("pause") : t("play"))}</span>${src?.kind === "preview" ? `<span class="listen__tag">${escapeHTML(t("preview"))}</span>` : ""}`;
    b.setAttribute("aria-pressed", String(playing));
  });
  const prob = $("sProblem");
  if (mine && ps.problem) {
    prob.textContent = (ps.problem.name === "NotAllowedError" ? t("needTap") : t("playFailed")) + " ";
    const again = document.createElement("button");
    again.type = "button"; again.className = "btn"; again.textContent = t("tryAgain");
    again.addEventListener("click", () => { const src = listening(song).playable[0]; if (src) player.play(song, src); });
    prob.append(again);
    prob.hidden = false;
  } else prob.hidden = true;
}

// Open a release. From the desk or the index: a new history entry (Back closes it). From a link
// or from Previous/Next: the current entry is replaced, keeping where it came from.
function openSong(id, { opener = null, fromIndex = false, mode = "push" } = {}) {
  const song = state.byId.get(id);
  if (!song) return;
  const gen = ++nav;
  const wasOpen = !!state.detailId;
  if (!wasOpen) {
    state.opener = opener || document.activeElement;
    state.fromIndex = fromIndex;
  }
  // a song always shows inside its own group, on its own page
  if (song.category !== state.group || pageOfSong(visible(), id) !== state.page || !wasOpen) {
    const g = song.category;
    const page = pageOfSong(songsIn(state.songs, g), id);
    if (g !== state.group || page !== state.page) setGroup(g, { page });
  }
  state.detailId = id;
  const prev = detailState();
  if (mode === "push") history.pushState({ r4n: "detail", hasDeskParent: true, returnGroup: song.category }, "", songURL(id));
  else if (mode === "replace") history.replaceState({ r4n: "detail", hasDeskParent: !!prev?.hasDeskParent, returnGroup: song.category }, "", songURL(id));
  else if (mode === "cold") history.replaceState({ r4n: "detail", hasDeskParent: false, returnGroup: song.category }, "", songURL(id));
  if (state.tracksOpen && !state.light) setTracks(false, { focus: false });
  setMenu(false);
  fillDetail(song);
  $("detail").hidden = false;
  document.body.classList.add("detail-open");
  document.title = `${song.title} — R4N`;
  $("detailScroll").scrollTop = 0;
  renderHotspots();
  layout();
  if (desk && !state.light) {
    document.body.classList.add("hero-live"); // the 3D case is the hero: the HTML case steps aside
    desk.inspect(id, heroRect());
  }
  // the hero's art: load it now (the card doesn't wait for it)
  coverImage(song.coverUrl).catch(() => { if (gen === nav && state.detailId === id) coverProblem(song); });
  $("sTitle").focus({ preventScroll: true });
}
function coverProblem(song) {
  const p = $("sProblem");
  p.textContent = t("coverFailed") + " ";
  const b = document.createElement("button");
  b.type = "button"; b.className = "btn"; b.textContent = t("retry");
  b.addEventListener("click", () => {
    p.hidden = true;
    const img = $("sHero").querySelector("img");
    if (img) { img.closest(".jcase")?.classList.remove("is-failed"); img.src = `${song.coverUrl}${song.coverUrl.includes("?") ? "&" : "?"}r=${Date.now()}`; }
    coverImage(song.coverUrl).then(() => desk?.retryCover(song.id)).catch(() => coverProblem(song));
  });
  p.append(b);
  p.hidden = false;
}
// Leave the close-up: Back from an entry opened on this visit; otherwise this entry becomes the
// overview of the song's group, and the visitor stays on the site.
function closeSong() {
  if (!state.detailId) return;
  const st = detailState();
  if (st?.hasDeskParent) { history.back(); return; }
  history.replaceState(null, "", overviewURL(st?.returnGroup || state.group, DEFAULT_GROUP));
  shut();
}
function shut({ restoreFocus = true } = {}) {
  if (!state.detailId) return;
  const id = state.detailId;
  ++nav;
  state.detailId = null;
  $("detail").hidden = true;
  document.body.classList.remove("detail-open", "hero-live");
  document.title = "R4N";
  desk?.inspect(null);
  renderHotspots();
  layout();
  if (restoreFocus) {
    if (state.fromIndex && !state.light) {
      setTracks(true, { focus: false });
      $("tracksBody").querySelector(`.track__open[data-song="${CSS.escape(id)}"]`)?.focus();
    } else {
      const hot = $("hotspots").querySelector(`[data-song="${CSS.escape(id)}"]`);
      const row = $("tracksBody").querySelector(`.track__open[data-song="${CSS.escape(id)}"]`);
      const back = [state.opener, hot, row, $("tracksBtn")].find((el) => el && document.contains(el) && el.offsetParent !== null && !el.closest("[hidden]"));
      back?.focus({ preventScroll: true });
    }
  }
  state.opener = null; state.fromIndex = false;
}
function step(dir) {
  const list = visible();
  const i = list.findIndex((s) => s.id === state.detailId);
  if (list.length < 2 || i < 0) return;
  openSong(list[(i + dir + list.length) % list.length].id, { mode: "replace" });
}
const heroRect = () => $("sHero").getBoundingClientRect();

// ---------------------------------------------------------------- the player's bar
let lastPlaying = false;
function wireTransport() {
  const bar = $("transport");
  player.subscribe((ps) => {
    const appeared = bar.hidden === !!ps.songId;
    bar.hidden = !ps.songId;
    document.body.classList.toggle("has-transport", !!ps.songId);
    if (!ps.songId) return;
    const playing = ps.status === "playing" || ps.status === "loading";
    $("tIcon").textContent = playing ? "❚❚" : "▶";
    $("tToggle").setAttribute("aria-label", `${playing ? t("pause") : t("play")}: ${ps.song.title}`);
    $("tTitle").textContent = ps.song.title;
    $("tTitle").setAttribute("aria-label", `${t("showDisc")}: ${ps.song.title}`);
    $("tTime").textContent = ps.duration ? `${fmt(ps.currentTime)} / ${fmt(ps.duration)}` : fmt(ps.currentTime);
    const status = { loading: t("loading"), playing: t("playing"), paused: t("paused"), ended: t("ended"), error: t("playFailed") }[ps.status] || "";
    if ($("tStatus").textContent !== status) $("tStatus").textContent = status;
    renderListenState();
    markPlaying();
    if (playing !== lastPlaying) { lastPlaying = playing; desk?.setPlaying(playing); }
    if (appeared) layout(); // only when the bar comes or goes: playing alone never redraws the desk
  });
  $("tToggle").addEventListener("click", () => (player.isPlaying() ? player.pause() : player.resume()));
  $("tTitle").addEventListener("click", () => { const id = player.state().songId; if (id) openSong(id, { opener: $("tTitle"), mode: state.detailId ? "replace" : "push" }); });
}

// ---------------------------------------------------------------- the menu (narrow screens: a small panel)
function setMenu(open) {
  if (wideMQ.matches) open = false; // wide screens show it inline
  state.menuOpen = open;
  $("menu").classList.toggle("is-open", open);
  $("menuBtn").setAttribute("aria-expanded", String(open));
  if (open) $("menu").querySelector("button, a")?.focus();
}
function renderLangButtons() {
  document.querySelectorAll(".lang__btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang())));
}

// ---------------------------------------------------------------- layout: the room the header and the dock take
let lastDock = 0;
function layout() {
  const H = window.innerHeight;
  const bar = $("bar").getBoundingClientRect().bottom;
  const dockTop = $("dock").getBoundingClientRect().top;
  const dock = Math.max(0, H - dockTop);
  const root = document.documentElement.style;
  root.setProperty("--bar-h", `${Math.round(bar)}px`);
  root.setProperty("--dock-h", `${Math.round(dock)}px`);
  if (!state.detailId) lastDock = dock; // the desk doesn't move when a release opens
  if (!desk) return;
  desk.setInsets({ top: bar, bottom: lastDock });
  if (state.detailId) desk.setHero(heroRect());
}

// ---------------------------------------------------------------- light view
function setLight(on, { remember = true } = {}) {
  state.light = on;
  document.body.classList.toggle("is-light", on);
  $("viewBtn").setAttribute("aria-pressed", String(on));
  $("viewBtn").dataset.i18n = on ? "view3d" : "lightView";
  $("viewBtn").textContent = t($("viewBtn").dataset.i18n);
  $("viewBtn").hidden = deskFailed && on;
  if (remember) try { localStorage.setItem(VIEW_KEY, on ? "light" : "3d"); } catch {}
  setTracks(state.tracksOpen, { focus: false });
  renderPages();
  desk?.setActive(!on);
  if (on) document.body.classList.remove("hero-live");
  else if (state.detailId && desk) { document.body.classList.add("hero-live"); desk.inspect(state.detailId, heroRect()); }
  if (!on && !desk && !deskFailed) startDesk();
  renderHotspots();
  layout();
}

// ---------------------------------------------------------------- the 3D desk
function startDesk() {
  if (desk || deskFailed) return Promise.resolve();
  if (deskStarting) return deskStarting;
  deskStarting = (async () => {
    try {
      const { createDesk, webglAvailable } = await import("./scene.js");
      if (TEST.noWebGL || !webglAvailable()) throw new Error("no WebGL");
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      desk = createDesk({
        canvas: $("desk"),
        songs: state.songs,
        lowPower: coarse || Math.min(window.innerWidth, window.innerHeight) < 600 || navigator.connection?.saveData === true,
        poster: POSTER,
        reducedMotion: reducedMQ.matches,
        onProp(name) { if (name === "notebook") setTracks(true); },
        onLayout(rects) { hotRects = rects; renderHotspots(); },
        onContext(kind) {
          if (kind === "lost") {
            const was = state.light;
            setLight(true, { remember: false });
            if (!was) note(t("lost3d"));
          } else {
            note(t("restored3d"), [{ label: t("back3d"), run: () => { note(""); setLight(false, { remember: false }); } }]);
          }
        },
      });
      window.__desk = desk; // (automated checks)
      desk.setCases(placePage(visible(), state.page));
      layout();
      if (state.detailId && !state.light) { document.body.classList.add("hero-live"); desk.inspect(state.detailId, heroRect(), { instant: true }); }
      desk.setActive(!state.light);
      await desk.firstFrame;
      document.body.classList.add("is-live");
      if (POSTER) window.__posterReady = true;
    } catch (err) {
      console.error(err);
      deskFailed = true;
      desk?.dispose?.();
      desk = null;
      document.body.classList.remove("hero-live");
      setLight(true, { remember: false });
      note(t("no3d"));
    }
  })();
  return deskStarting;
}

// ---------------------------------------------------------------- the address
// parse once, reconcile idempotently; never pushes
function reconcile() {
  const slug = readSlug();
  const song = slug && state.byId.get(slug);
  if (song) {
    if (state.detailId !== slug) openSong(slug, { mode: detailState() ? "none" : "cold" });
    return;
  }
  if (location.hash) history.replaceState(null, "", overviewURL(readGroup() || state.group, DEFAULT_GROUP)); // an old, mistyped or malformed link: just the desk
  if (state.detailId) shut();
  const g = readGroup() || (history.state?.r4n ? state.group : null);
  if (g && g !== state.group) setGroup(g);
}

// ---------------------------------------------------------------- go
async function main() {
  // the controls first: they work before the catalog, the covers or the desk arrive
  $("tracksBtn").addEventListener("click", () => setTracks(!state.tracksOpen));
  $("tracksClose").addEventListener("click", () => { setTracks(false); $("tracksBtn").focus(); });
  $("sBack").addEventListener("click", closeSong);
  $("sPrev").addEventListener("click", () => step(-1));
  $("sNext").addEventListener("click", () => step(1));
  $("pPrev").addEventListener("click", () => movePage(-1));
  $("pNext").addEventListener("click", () => movePage(1));
  $("viewBtn").addEventListener("click", () => setLight(!state.light));
  $("menuBtn").addEventListener("click", (e) => { e.stopPropagation(); setMenu(!state.menuOpen); });
  document.addEventListener("click", (e) => { if (state.menuOpen && !$("menu").contains(e.target) && e.target !== $("menuBtn")) setMenu(false); });
  wideMQ.addEventListener?.("change", () => setMenu(false));
  document.querySelectorAll(".groups__btn").forEach((b) => b.addEventListener("click", () => setGroup(b.dataset.group, { user: true })));
  document.querySelectorAll(".lang__btn").forEach((b) => b.addEventListener("click", () => { setLang(b.dataset.lang); renderLangButtons(); }));
  // a click on the empty space around the open release closes it (a scroll never does: no click)
  $("detailScroll").addEventListener("click", (e) => { if (e.target === $("detailScroll")) closeSong(); });
  $("detailScroll").addEventListener("scroll", () => { if (desk && state.detailId) desk.setHero(heroRect()); }, { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (state.menuOpen) { setMenu(false); $("menuBtn").focus(); return; }
    if (state.detailId) { closeSong(); return; }
    if (state.tracksOpen && !state.light) { setTracks(false); $("tracksBtn").focus(); }
  });
  window.addEventListener("popstate", reconcile);
  window.addEventListener("hashchange", reconcile);
  let resizeRaf = 0;
  window.addEventListener("resize", () => { cancelAnimationFrame(resizeRaf); resizeRaf = requestAnimationFrame(() => { layout(); renderHotspots(); }); });
  reducedMQ.addEventListener?.("change", () => desk?.setReducedMotion(reducedMQ.matches));
  onLang(() => {
    renderLangButtons();
    buildIndex();
    renderPages();
    if (state.detailId) fillDetail(state.byId.get(state.detailId));
    $("viewBtn").textContent = t($("viewBtn").dataset.i18n);
    renderHotspots();
  });
  renderLangButtons();
  wireTransport();

  state.songs = await loadCatalog();
  state.byId = new Map(state.songs.map((s) => [s.id, s]));
  GROUPS.forEach((g) => check(songsIn(state.songs, g)));
  window.__songs = state.songs; // (automated checks)

  // where to start: a song's link selects its own group; else ?category=; else R4N's releases
  const slug = readSlug();
  if (location.hash && !state.byId.has(slug)) history.replaceState(null, "", overviewURL(readGroup() || DEFAULT_GROUP, DEFAULT_GROUP));
  const first = state.byId.get(slug);
  const g = first ? first.category : readGroup() || (POSTER && isGroup(params.get("group")) ? params.get("group") : DEFAULT_GROUP);
  state.group = g;
  state.page = first ? pageOfSong(songsIn(state.songs, g), first.id) : 0;
  buildIndex();
  renderGroupButtons();
  renderPages();
  document.body.classList.add("is-loaded");
  performance.mark?.("catalog-ready");

  const wantLight = !POSTER && ((() => { try { return localStorage.getItem(VIEW_KEY) === "light"; } catch { return false; } })() || params.has("light"));
  if (wantLight) setLight(true, { remember: false });
  if (first) openSong(first.id, { mode: detailState()?.r4n ? "none" : "cold" });
  if (!wantLight) {
    // the 3D desk only after the list is usable
    const go = () => startDesk();
    if (POSTER) go(); else if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 600 }); else setTimeout(go, 60);
  }
  layout();
}

main().catch((err) => {
  console.error(err);
  note(t("lost"));
});
