// The desk's HTML for a song, written in one place: the page builds its index with it, and
// scripts/build-releases.mjs uses the same functions to write the index into index.html, so the
// list (with every listening link) is there before any script runs, and without scripts at all.
// Pure functions of their arguments: no DOM, no browser globals.
import { escapeHTML } from "../data.js";

const e = escapeHTML;

// A closed jewel case in HTML (the light view, the index, the detail until the 3D case is drawn):
// a dark hinge band on the left, the square insert behind a clear lid. Proportions are the real
// case's: 142 x 125 mm, a 120 mm insert. The cover is contained, never cropped.
export function caseHTML(song, { size = "sm", lazy = true, alt = "" } = {}) {
  const src = size === "lg" ? song.coverUrl : song.thumbUrl;
  const img = src
    ? `<img src="${e(src)}" alt="${e(alt)}" width="120" height="120"${lazy ? ' loading="lazy"' : ""} decoding="async" />`
    : "";
  return `<span class="jcase jcase--${size}" data-song="${e(song.id)}"><span class="jcase__hinge" aria-hidden="true"></span>`
    + `<span class="jcase__insert">${img}<span class="jcase__print" aria-hidden="true">${e(song.title)}</span></span>`
    + `<span class="jcase__lid" aria-hidden="true"></span></span>`;
}

// One row of the index: open it (the same as choosing its case on the desk), plus its verified
// listening links, so a visitor without the desk (or without scripts) can still listen.
export function rowHTML(song, { lazy = true, listenOn = "Listen on" } = {}) {
  const links = song.destinations.map((d) => `<a class="track__link" href="${e(d.url)}" target="_blank" rel="noopener noreferrer" aria-label="${e(`${listenOn} ${d.label}: ${song.title}`)}">${e(d.label)}<span aria-hidden="true"> ↗</span></a>`).join("");
  return `<li class="track" id="${e(song.id)}" data-song="${e(song.id)}">`
    + `<a class="track__open" href="#${e(song.id)}" data-song="${e(song.id)}">${caseHTML(song, { lazy })}`
    + `<span class="track__text"><span class="track__title">${e(song.title)}</span>`
    + `<span class="track__by">${e(song.artistCredit)}${song.date ? ` · ${e(song.date)}` : ""}</span></span>`
    + `<span class="track__now" aria-hidden="true"></span></a>`
    + (links ? `<span class="track__links">${links}</span>` : "")
    + `</li>`;
}

// Both groups, each under its own heading (the page shows one at a time once scripts run).
export function indexHTML(groups, { labels, empty = "Nothing here yet.", listenOn } = {}) {
  return groups.map(({ id, songs }) => `<section class="tracks__group" data-group="${e(id)}" aria-labelledby="g-${e(id)}">`
    + `<h3 class="tracks__groupTitle" id="g-${e(id)}" data-i18n="${id === "mine" ? "groupMine" : "groupWorked"}">${e(labels[id])}</h3>`
    + (songs.length
      ? `<ol class="tracks__list">${songs.map((s, i) => rowHTML(s, { lazy: i > 2, listenOn })).join("")}</ol>`
      : `<p class="tracks__empty" data-i18n="emptyGroup">${e(empty)}</p>`)
    + `</section>`).join("");
}
