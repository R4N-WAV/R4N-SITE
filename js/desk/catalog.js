// The desk's view of the catalog. The truth stays where it always was: releases/index.json lists
// the folders, each releases/<folder>/info.json describes one published song (js/data.js reads
// them; releases/catalog.json is the same data in one file, made by scripts/build-releases.mjs).
// This turns each release into one Song, the shape the scene, the index, the detail and the player
// all share. A song's id is its folder name: it is the song's link (/#folder) and never changes
// when titles are edited or the order moves.
//
// Nothing here decodes a picture: the list, the categories and every link work before any cover
// or any 3D has arrived.
import { loadReleaseList, PLATFORMS, safeUrl, formatDate, CATEGORIES } from "../data.js";

// The two groups at the top of the page, in this order. A song belongs to exactly one, from its
// own info.json ("category"); nothing is ever inferred from names or credits.
export const GROUPS = CATEGORIES; // ["mine", "worked-on"]
export const DEFAULT_GROUP = "mine";
export const isGroup = (g) => GROUPS.includes(g);

// Listening destinations in the order they're shown; any other name in "links" follows.
const ORDER = Object.keys(PLATFORMS);

export function toSong(rel) {
  const destinations = Object.entries(rel.links || {})
    .map(([key, raw]) => ({ key, url: safeUrl(raw) }))
    .filter((d) => d.url && /^https?:/i.test(d.url))
    .sort((a, b) => (ORDER.indexOf(a.key) + 1 || 99) - (ORDER.indexOf(b.key) + 1 || 99))
    .map(({ key, url }) => ({ key, label: PLATFORMS[key.toLowerCase()] || key, url }));
  return {
    id: rel.slug,
    title: rel.title,
    coverUrl: rel.coverUrl || null,
    thumbUrl: rel.thumbUrl || rel.coverUrl || null,
    coverSize: rel.coverSize || null,
    artists: rel.artists, // [{ name, url? }]
    artistCredit: rel.artist,
    credits: rel.credits.flatMap((c) => c.people.map((p) => ({ role: c.role, name: p.name, url: p.url }))),
    creditGroups: rel.credits,
    type: rel.type,
    date: formatDate(rel),
    category: rel.category,
    description: rel.description,
    sources: rel.audio || [],
    destinations,
  };
}

// Newest first within each group, the same order as the tunnel and its index.
export async function loadCatalog() {
  const songs = (await loadReleaseList()).map(toSong);
  const seen = new Set();
  for (const s of songs) {
    if (seen.has(s.id)) throw new Error(`catalog: duplicate song id ${s.id}`);
    seen.add(s.id);
  }
  return songs;
}

// one group's songs, in cycle order
export const songsIn = (songs, group) => songs.filter((s) => s.category === group);

// What the visitor can do to listen: play a recording R4N put on the site, or open one of the
// song's verified streaming pages. (Nothing is ever guessed.)
export function listening(song) {
  const audio = document.createElement("audio");
  const playable = song.sources.filter((s) => !s.type || audio.canPlayType(s.type) !== "");
  return { playable, destinations: song.destinations };
}

// The cover as one image, loaded only when something shows it; a failed cover stays failed (the
// case shows its printed title instead) until retry() is asked for.
const images = new Map(); // url -> Promise<HTMLImageElement>
export function coverImage(url) {
  if (!url) return Promise.reject(new Error("no cover"));
  if (!images.has(url)) {
    images.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => { images.delete(url); reject(new Error(`cover ${url}`)); };
      img.src = url;
    }));
  }
  return images.get(url);
}
