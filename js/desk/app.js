// R4N's desk: the page around the 3D scene. Everything a visitor needs works here in plain HTML
// first (the track index, a song's details and its listening links, the player); the 3D desk is
// loaded on top when the device can draw it, and if it can't, or stops, the light view (the same
// desk as a photograph, with the same list) takes over.
//
// Three things are tracked separately: which part of the desk is in view (zone), which CD is being
// looked at (inspectId, also the address: /#song-folder), and which recording is loaded in the
// player. Opening a CD is silent; only PLAY plays; closing it keeps the music going.
import { loadCatalog, listening } from "./catalog.js";
import { place, zonesFor } from "./placements.js";
import { createPlayer } from "./player.js";
import { richText, escapeHTML, safeUrl } from "../data.js";
import { initLang, t, onLang } from "../i18n.js";
import { initSound, play as sfx } from "../sound.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const POSTER = params.has("poster"); // (for scripts/desk-posters.mjs: the bare desk, nothing else)
const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
const VIEW_KEY = "r4n-desk-view";

initLang();
initSound();
if (POSTER) document.body.classList.add("is-poster");

const state = {
  songs: [], byId: new Map(), placements: null, zones: [],
  zoneId: "middle", inspectId: null, light: false,
  opener: null, fromIndex: false,
};
const player = createPlayer();
window.__player = player; // (for automated checks)
let desk = null;        // the 3D scene, once it's running
let deskFailed = false; // no WebGL, or it failed to start
let contextLost = false;

// ---------------------------------------------------------------- helpers
const isPortrait = () => window.innerWidth / window.innerHeight < 0.95;
const fmt = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "");
let noteTimer = 0;
function note(text, actions = []) {
  const el = $("note");
  clearTimeout(noteTimer);
  if (text && !actions.length) noteTimer = setTimeout(() => note(""), 7000); // a message alone fades on its own
  if (!text) { el.hidden = true; el.textContent = ""; return; }
  el.textContent = text + " ";
  for (const { label, run } of actions) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn note__btn"; b.textContent = label;
    b.addEventListener("click", run);
    el.append(b);
  }
  el.hidden = false;
}

// ---------------------------------------------------------------- the track index
function buildIndex() {
  const list = $("tracksList");
  list.innerHTML = "";
  for (const s of state.songs) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "track";
    b.dataset.song = s.id;
    b.innerHTML = `<img class="track__art" src="${escapeHTML(s.coverUrl || "")}" alt="" loading="lazy" decoding="async" />`
      + `<span class="track__text"><span class="track__title">${escapeHTML(s.title)}</span>`
      + `<span class="track__by">${escapeHTML(s.artistCredit)}${s.date ? ` · ${escapeHTML(s.date)}` : ""}</span></span>`
      + `<span class="track__now" aria-hidden="true"></span>`;
    b.addEventListener("click", () => openSong(s.id, { opener: b, fromIndex: true }));
    b.addEventListener("focus", () => desk?.highlight(s.id));
    b.addEventListener("mouseenter", () => desk?.highlight(s.id));
    b.addEventListener("blur", () => desk?.highlight(null));
    b.addEventListener("mouseleave", () => desk?.highlight(null));
    li.append(b);
    list.append(li);
  }
  markPlaying();
}
function setTracks(open, { focus = true } = {}) {
  const panel = $("tracks");
  if (state.light) open = true; // the light view always shows the list
  panel.hidden = !open;
  $("tracksBtn").setAttribute("aria-expanded", String(open && !state.light));
  document.body.classList.toggle("tracks-open", open && !state.light);
  if (open && !state.light && focus) (panel.querySelector(`[data-song="${state.inspectId}"]`) || panel.querySelector(".track"))?.focus();
  layout();
}
function markPlaying() {
  const ps = player.state();
  document.querySelectorAll(".track").forEach((b) => {
    const on = b.dataset.song === ps.songId && (ps.status === "playing" || ps.status === "loading");
    b.classList.toggle("is-playing", on);
    b.querySelector(".track__now").textContent = on ? "♪" : "";
  });
}

// ---------------------------------------------------------------- one CD, close up
function fillSheet(song) {
  $("sCover").src = song.coverUrl || "";
  $("sCover").alt = song.hasCover ? `${song.title} — cover` : "";
  $("sCover").hidden = !song.coverUrl;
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
    b.type = "button"; b.className = "listen listen--play"; b.dataset.sound = "none";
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
    const p = document.createElement("p"); p.className = "sheet__none"; p.textContent = t("noListen"); box.append(p);
  }
  // credits
  $("sCredits").innerHTML = song.creditGroups.map((c) => `<div><dt>${escapeHTML(c.role)}</dt><dd>${c.people.map((p) => {
    const url = safeUrl(p.url);
    return url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(p.name)}</a>` : escapeHTML(p.name);
  }).join(", ")}</dd></div>`).join("");
  $("sAbout").hidden = !song.description;
  $("sAbout").open = false;
  $("sDesc").innerHTML = song.description ? richText(song.description) : "";
  renderListenState();
  $("sheetScroll").scrollTop = 0;
}
// the PLAY button and any problem follow the player, for the song on screen only
function renderListenState() {
  const song = state.byId.get(state.inspectId);
  if (!song) return;
  const ps = player.state();
  const mine = ps.songId === song.id;
  document.querySelectorAll("#sListen .listen--play").forEach((b) => {
    const src = listening(song).playable.find((s) => s.url === b.dataset.src);
    const playing = mine && (ps.status === "playing" || ps.status === "loading");
    const label = playing ? t("pause") : t("play");
    b.innerHTML = `<span>${playing ? "❚❚" : "▶"} ${escapeHTML(label)}</span>${src?.kind === "preview" ? `<span class="listen__tag">${escapeHTML(t("preview"))}</span>` : ""}`;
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

function openSong(id, { opener = null, fromIndex = false, push = true } = {}) {
  const song = state.byId.get(id);
  if (!song) return;
  const already = !!state.inspectId;
  if (state.inspectId !== id) sfx(already ? "click" : "open");
  if (!already) {
    state.opener = opener || document.activeElement;
    state.fromIndex = fromIndex;
  }
  state.inspectId = id;
  // the desk moves to the zone this CD lies in (phones)
  const p = state.placements.get(id);
  if (p && isPortrait()) state.zoneId = p.zoneId;
  if (push) {
    if (already) history.replaceState({ desk: "inspect", depth: history.state?.depth ?? 1 }, "", `#${id}`);
    else history.pushState({ desk: "inspect", depth: 1 }, "", `#${id}`);
  }
  if (!state.light) setTracks(false, { focus: false });
  fillSheet(song);
  $("sheet").hidden = false;
  document.body.classList.add("sheet-open");
  document.title = `${song.title} — R4N`;
  layout();
  desk?.inspect(id);
  $("sTitle").focus({ preventScroll: true });
}
// leave the close-up. From a CD opened on this visit, the browser's Back does it (so Back and CLOSE
// agree); opened straight from a link, it goes to the desk's own address.
function closeSong() {
  if (!state.inspectId) return;
  if (history.state?.desk === "inspect") { history.back(); return; }
  history.replaceState(null, "", location.pathname + location.search);
  shut();
}
function shut() {
  if (!state.inspectId) return;
  const id = state.inspectId;
  sfx("close");
  state.inspectId = null;
  $("sheet").hidden = true;
  document.body.classList.remove("sheet-open");
  document.title = "R4N";
  desk?.inspect(null);
  if (state.fromIndex && !state.light) {
    setTracks(true, { focus: false });
    document.querySelector(`.track[data-song="${CSS.escape(id)}"]`)?.focus();
  } else {
    const back = state.opener && document.contains(state.opener) && state.opener.offsetParent !== null ? state.opener : document.querySelector(`.track[data-song="${CSS.escape(id)}"]`);
    (back && back.offsetParent !== null ? back : $("desk"))?.focus?.({ preventScroll: true });
  }
  state.opener = null; state.fromIndex = false;
  layout();
}
function step(dir) {
  const i = state.songs.findIndex((s) => s.id === state.inspectId);
  const next = state.songs[(i + dir + state.songs.length) % state.songs.length];
  if (next) openSong(next.id);
}
// the second, deliberate tap on the CD already lifted: listen
function listenNow(song) {
  const { playable, destinations } = listening(song);
  if (playable.length) {
    const ps = player.state();
    if (ps.songId === song.id && player.isPlaying()) player.pause(); else player.play(song, playable[0]);
  } else if (destinations.length) {
    window.open(destinations[0].url, "_blank", "noopener");
  }
}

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
  $("tTitle").addEventListener("click", () => { const id = player.state().songId; if (id) openSong(id, { opener: $("tTitle") }); });
}

// ---------------------------------------------------------------- zones (phones)
function zoneLabel(z) { return z ? t(z.labelKey) : ""; }
function renderZones() {
  const nav = $("zones");
  const show = !!desk && !state.light && isPortrait() && state.zones.length > 1;
  nav.hidden = !show;
  document.body.classList.toggle("has-zones", show);
  if (!show) return;
  const i = Math.max(0, state.zones.findIndex((z) => z.id === state.zoneId));
  const prev = state.zones[i - 1], next = state.zones[i + 1];
  $("zPrev").disabled = !prev; $("zNext").disabled = !next;
  $("zPrevLabel").textContent = zoneLabel(prev);
  $("zNextLabel").textContent = zoneLabel(next);
  $("zPrev").setAttribute("aria-label", prev ? `${t("zoneGo")}: ${zoneLabel(prev)}` : zoneLabel(state.zones[i]));
  $("zNext").setAttribute("aria-label", next ? `${t("zoneGo")}: ${zoneLabel(next)}` : zoneLabel(state.zones[i]));
  $("zHere").textContent = `${zoneLabel(state.zones[i])} · ${i + 1}/${state.zones.length}`;
}
function moveZone(dir) {
  const i = state.zones.findIndex((z) => z.id === state.zoneId);
  const z = state.zones[i + dir];
  if (!z) return;
  state.zoneId = z.id;
  if (state.inspectId) closeSong();
  layout();
}

// ---------------------------------------------------------------- layout: what the camera sees and the room it has
function layout() {
  renderZones();
  const W = window.innerWidth, H = window.innerHeight;
  const dock = Math.max(0, H - $("dock").getBoundingClientRect().top);
  document.documentElement.style.setProperty("--dock-h", `${Math.round(dock)}px`);
  if (!desk) return;
  const bar = $("wordmark").closest(".bar").getBoundingClientRect().bottom;
  const insets = { top: bar, bottom: dock, left: 0, right: 0 };
  const sheet = $("sheet"), tracks = $("tracks");
  const panel = !sheet.hidden ? sheet : !tracks.hidden && !state.light ? tracks : null;
  if (panel) {
    // where it ends up (offsetTop/Left ignore its slide-in animation)
    const r = { top: panel.offsetTop, left: panel.offsetLeft };
    if (r.top < H * 0.3 && r.left > W * 0.2) insets.right = Math.max(0, W - r.left); // a panel at the side
    else insets.bottom = Math.max(insets.bottom, H - r.top);
  }
  desk.setInsets(insets);
  desk.setView(isPortrait() ? { kind: "zone", zoneId: state.zoneId } : { kind: "overview" });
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
  setTracks(on, { focus: false });
  if (!on && !desk && !deskFailed) startDesk();
  layout();
}

// ---------------------------------------------------------------- the 3D desk
async function startDesk() {
  if (desk || deskFailed) return;
  let createDesk, webglAvailable;
  try {
    ({ createDesk, webglAvailable } = await import("./scene.js"));
    if (!webglAvailable()) throw new Error("no WebGL");
    await document.fonts?.load?.('700 40px "Cinzel"').catch(() => {});
    desk = createDesk({
      canvas: $("desk"),
      songs: state.songs,
      placements: state.placements,
      zones: state.zones,
      lowPower: window.matchMedia("(pointer: coarse)").matches || Math.min(window.innerWidth, window.innerHeight) < 600,
      poster: POSTER,
      onPick(id, { pointerType }) {
        if (!id) { if (state.inspectId) closeSong(); return; }
        if (id === state.inspectId) { listenNow(state.byId.get(id)); return; }
        openSong(id, { opener: $("desk") });
        if (pointerType === "mouse") $("tag").hidden = true;
      },
      onProp(name) {
        if (name === "notebook") setTracks(true);
        if (name === "card") showContact();
      },
      onHover(id, s) {
        const tag = $("tag");
        if (!id || !s) { tag.hidden = true; return; }
        const song = state.byId.get(id);
        tag.textContent = song.title;
        const r = $("desk").getBoundingClientRect();
        tag.style.transform = `translate(${Math.round(r.left + s.x)}px, ${Math.round(r.top + s.y - s.r - 14)}px) translate(-50%, -100%)`;
        tag.hidden = false;
      },
      onContext(kind) {
        if (kind === "lost") {
          contextLost = true;
          state.light = false; setLight(true, { remember: false });
          note(t("lost3d"));
        } else {
          contextLost = false;
          note(t("restored3d"), [{ label: t("back3d"), run: () => { note(""); setLight(false, { remember: false }); } }]);
        }
      },
    });
    desk.setCard(["@r4n.wav", "r4nmusic@outlook.com"]);
    desk.setReducedMotion(reducedMQ.matches);
    window.__desk = desk; // (for automated checks)
    layout();
    if (state.inspectId) desk.inspect(state.inspectId);
    await desk.firstFrame;
    document.body.classList.add("is-live");
    if (POSTER) window.__posterReady = true;
  } catch (err) {
    console.error(err);
    deskFailed = true;
    desk = null;
    setLight(true, { remember: false });
    note(t("no3d"));
  }
}

// ---------------------------------------------------------------- the contact card
function showContact() {
  let box = $("contact");
  if (!box) {
    box = document.createElement("section");
    box.id = "contact"; box.className = "contact"; box.setAttribute("role", "dialog"); box.setAttribute("aria-labelledby", "contactTitle");
    box.innerHTML = `<h2 id="contactTitle" tabindex="-1">R4N</h2>
      <ul>
        <li><a href="https://www.instagram.com/r4n.wav/" target="_blank" rel="noopener">instagram · @r4n.wav</a></li>
        <li><a href="https://open.spotify.com/artist/2RhtCG7SVNhfYCBHkpFvFr" target="_blank" rel="noopener">spotify</a></li>
        <li><a href="mailto:r4nmusic@outlook.com">r4nmusic@outlook.com</a></li>
        <li><a href="booking/" data-i18n="booking">${escapeHTML(t("booking"))}</a></li>
      </ul>
      <button class="btn" type="button" data-i18n="close">${escapeHTML(t("close"))}</button>`;
    box.querySelector("button").addEventListener("click", () => { box.hidden = true; $("desk").focus(); });
    document.body.append(box);
  }
  box.hidden = false;
  box.querySelector("h2").focus();
}

// ---------------------------------------------------------------- go
async function main() {
  // the list first: the index works while the desk is still being built
  $("tracksBtn").addEventListener("click", () => setTracks($("tracks").hidden));
  $("tracksClose").addEventListener("click", () => { setTracks(false); $("tracksBtn").focus(); });
  $("sheetClose").addEventListener("click", closeSong);
  $("sPrev").addEventListener("click", () => step(-1));
  $("sNext").addEventListener("click", () => step(1));
  $("zPrev").addEventListener("click", () => moveZone(-1));
  $("zNext").addEventListener("click", () => moveZone(1));
  $("viewBtn").addEventListener("click", () => setLight(!state.light));
  $("desk").tabIndex = -1;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($("contact") && !$("contact").hidden) { $("contact").hidden = true; return; }
    if (state.inspectId) { closeSong(); return; }
    if (!$("tracks").hidden && !state.light) { setTracks(false); $("tracksBtn").focus(); }
  });
  window.addEventListener("popstate", () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && state.byId.has(id)) openSong(id, { push: false });
    else shut();
  });
  window.addEventListener("hashchange", () => { // a typed or pasted #song
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && state.byId.has(id) && id !== state.inspectId) openSong(id, { push: false });
    else if (id && !state.byId.has(id)) { history.replaceState(null, "", location.pathname + location.search); shut(); }
  });
  let resizeRaf = 0;
  window.addEventListener("resize", () => { cancelAnimationFrame(resizeRaf); resizeRaf = requestAnimationFrame(layout); });
  reducedMQ.addEventListener?.("change", () => desk?.setReducedMotion(reducedMQ.matches));
  onLang(() => {
    renderZones();
    if (state.inspectId) fillSheet(state.byId.get(state.inspectId));
    $("viewBtn").textContent = t($("viewBtn").dataset.i18n);
  });
  wireTransport();

  state.songs = await loadCatalog();
  state.byId = new Map(state.songs.map((s) => [s.id, s]));
  state.placements = place(state.songs);
  state.zones = zonesFor(state.placements);
  buildIndex();
  document.body.classList.add("is-loaded");

  const wantLight = (() => { try { return localStorage.getItem(VIEW_KEY) === "light"; } catch { return false; } })() || params.has("light");
  const slug = decodeURIComponent(location.hash.slice(1));
  if (wantLight && !POSTER) setLight(true, { remember: false });
  else startDesk();
  if (slug && state.byId.has(slug)) openSong(slug, { push: false });
  else if (slug) history.replaceState(null, "", location.pathname + location.search); // an old or mistyped link: just the desk
}

main().catch((err) => {
  console.error(err);
  note(t("lost"));
});
