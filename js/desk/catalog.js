// The desk's view of the catalog. The truth stays where it always was: releases/index.json lists
// the folders, each releases/<folder>/info.json describes one published song (js/data.js reads
// them). This turns each release into one Song, the shape the scene, the track index and the
// player all share. A song's id is its folder name: it is the song's link (/#folder) and never
// changes when titles are edited or the order moves.
import { loadAllReleases, PLATFORMS, safeUrl, formatDate } from "../data.js";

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
    coverUrl: rel.coverUrl,
    image: rel.image, // already decoded by data.js (a canvas placeholder when the cover is missing)
    hasCover: !!rel.image && !(rel.image instanceof HTMLCanvasElement),
    artists: rel.artists, // [{ name, url? }]
    artistCredit: rel.artist,
    credits: rel.credits.flatMap((c) => c.people.map((p) => ({ role: c.role, name: p.name, url: p.url }))),
    creditGroups: rel.credits,
    releaseId: rel.slug,
    type: rel.type,
    date: formatDate(rel),
    category: rel.category,
    description: rel.description,
    sources: rel.audio || [],
    destinations,
    canonicalPath: `#${rel.slug}`,
  };
}

// Newest first, the same order as the tunnel and its index.
export async function loadCatalog(onProgress) {
  const releases = await loadAllReleases(onProgress);
  const songs = releases.map(toSong);
  const seen = new Set();
  for (const s of songs) {
    if (seen.has(s.id)) throw new Error(`catalog: duplicate song id ${s.id}`);
    seen.add(s.id);
  }
  return songs;
}

// What the visitor can do to listen: play a recording R4N put on the site, or open one of the
// song's verified streaming pages. (Nothing is ever guessed.)
export function listening(song) {
  const audio = document.createElement("audio");
  const playable = song.sources.filter((s) => !s.type || audio.canPlayType(s.type) !== "");
  return { playable, destinations: song.destinations };
}
