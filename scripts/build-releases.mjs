// Scans releases/ and writes what the site loads:
//   releases/index.json    the list of folders (the tunnel and older pages read this)
//   releases/catalog.json  every published info.json in one file, with each cover's size, so the
//                          desk can show its list before a single picture is decoded
//   index.html             the desk's index (both groups, every listening link) between the
//                          <!-- catalog:start --> and <!-- catalog:end --> marks, so the songs are
//                          there before any script runs, and without scripts at all
// It also checks each release: a missing or unknown "category", a missing cover, a broken
// info.json are reported with the folder's name (as warnings in the GitHub Actions log); the
// valid releases still go live.
//
// Run locally with: node scripts/build-releases.mjs
// On GitHub this runs automatically (.github/workflows/releases.yml).
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeRelease, sortReleases, CATEGORIES } from "../js/data.js";
import { toSong, songsIn } from "../js/desk/catalog.js";
import { indexHTML } from "../js/desk/markup.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(ROOT, "releases");
const folders = [];
const entries = [];
const problems = [];

// width and height from the file's own header (PNG, JPEG, WebP), whatever its extension says
function imageSize(file) {
  const b = readFileSync(file);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: "png" };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), type: "jpeg" };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const kind = b.toString("ascii", 12, 16);
    if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), type: "webp" };
    if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, type: "webp" };
    if (kind === "VP8L") { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff), type: "webp" }; }
  }
  return null;
}

// A small copy of a large cover for the index (made only where ImageMagick is installed; without
// it the index simply uses the cover itself).
const THUMB_OVER = 120 * 1024;
function ensureThumb(folder, coverFile) {
  const existing = ["thumb.jpg", "thumb.webp", "thumb.png"].find((f) => existsSync(join(dir, folder, f)));
  if (existing) return existing;
  const src = join(dir, folder, coverFile);
  if (statSync(src).size <= THUMB_OVER) return null;
  try {
    execFileSync("convert", [src, "-resize", "256x256>", "-strip", "-quality", "82", join(dir, folder, "thumb.jpg")], { stdio: "ignore" });
    return "thumb.jpg";
  } catch { return null; }
}

for (const name of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
  if (!name.isDirectory() || name.name.startsWith("_") || name.name.startsWith(".")) continue;
  const infoPath = join(dir, name.name, "info.json");
  if (!existsSync(infoPath)) { problems.push(`${name.name}: missing info.json`); continue; }
  let info;
  try {
    info = JSON.parse(readFileSync(infoPath, "utf8"));
  } catch (e) {
    problems.push(`${name.name}: info.json is not valid JSON (${e.message})`);
    continue;
  }
  folders.push(name.name);
  if (info.hidden) continue;
  // which group: only ever what the info.json says
  if (info.category == null || info.category === "") problems.push(`${name.name}: no "category" (counted as "mine"; write "mine" or "worked-on")`);
  else if (!CATEGORIES.includes(info.category)) problems.push(`${name.name}: unknown "category": ${JSON.stringify(info.category)} (counted as "${normalizeRelease(name.name, info).category}"; write "mine" or "worked-on")`);
  const entry = { slug: name.name, info };
  const coverFile = (info.cover ? [info.cover] : ["cover.jpg", "cover.png", "cover.jpeg", "cover.webp"]).find((f) => existsSync(join(dir, name.name, f)));
  if (!coverFile) problems.push(`${name.name}: cover not found (${info.cover || "cover.jpg"}); a printed title is shown instead`);
  else {
    const size = imageSize(join(dir, name.name, coverFile));
    entry.cover = { file: coverFile, w: size?.w || 0, h: size?.h || 0 };
    if (!size) problems.push(`${name.name}: ${coverFile} is not a PNG, JPEG or WebP image`);
    const thumb = ensureThumb(name.name, coverFile);
    if (thumb) entry.thumb = { file: thumb };
  }
  for (const [k, v] of Object.entries(info.links || {})) {
    if (v && !/^https:\/\//i.test(String(v))) problems.push(`${name.name}: link "${k}" is not an https:// address`);
  }
  entries.push(entry);
}

folders.sort();
writeFileSync(join(dir, "index.json"), JSON.stringify({ releases: folders }, null, 2) + "\n");

// newest first, as the site shows them
const rels = sortReleases(entries.map((e) => {
  const r = normalizeRelease(e.slug, e.info);
  const base = `releases/${encodeURIComponent(e.slug)}/`;
  if (e.cover) { r.coverUrl = base + e.cover.file; r.coverSize = [e.cover.w, e.cover.h]; }
  r.thumbUrl = e.thumb ? base + e.thumb.file : r.coverUrl;
  r._entry = e;
  return r;
}));
writeFileSync(join(dir, "catalog.json"), JSON.stringify({ releases: rels.map((r) => r._entry) }) + "\n");

// the index inside index.html
const songs = rels.map(toSong);
const html = indexHTML(CATEGORIES.map((id) => ({ id, songs: songsIn(songs, id) })), {
  labels: { mine: "R4N releases", "worked-on": "Worked on" },
  empty: "Nothing here yet.",
  listenOn: "Listen on",
});
const page = join(ROOT, "index.html");
if (existsSync(page)) {
  const src = readFileSync(page, "utf8");
  const re = /(<!-- catalog:start[^>]*-->)[\s\S]*?(<!-- catalog:end -->)/;
  if (re.test(src)) {
    const next = src.replace(re, `$1\n      ${html}\n      $2`);
    if (next !== src) writeFileSync(page, next);
  } else problems.push("index.html: no <!-- catalog:start --> / <!-- catalog:end --> marks; the index there was not updated");
}

const count = (g) => songsIn(songs, g).length;
console.log(`releases: ${folders.length} folder(s), ${songs.length} published (${CATEGORIES.map((g) => `${g}: ${count(g)}`).join(", ")})`);
for (const p of problems) console.log(`::warning::${p}`);
