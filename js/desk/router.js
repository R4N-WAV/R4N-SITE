// The desk's address. A song's link is /#song-folder (as it always was, so saved links keep
// working); ?category=worked-on is an optional, shareable overview of the second group; ?light
// opens the light view. Any other query parameter is left alone.
//
// Each history entry the desk writes remembers where it came from:
//   { r4n: "detail", hasDeskParent, returnGroup }
// hasDeskParent: this detail was opened from the desk on this visit, so the browser's Back (and the
// desk's own BACK, Escape) return to the entry below it. A detail opened straight from a link has
// no desk parent: BACK replaces it with its group's overview and the visitor stays on the site,
// while the browser's own Back still leaves, as it should.
import { isGroup } from "./catalog.js";

// The song id in a hash, or "" (a malformed one such as "#%" is just no song).
export function readSlug(hash = location.hash) {
  const raw = String(hash || "").replace(/^#/, "");
  if (!raw) return "";
  try { return decodeURIComponent(raw); } catch { return ""; }
}

export function readGroup(search = location.search) {
  const g = new URLSearchParams(search).get("category");
  return isGroup(g) ? g : null;
}

// the overview's address for a group (default group: no parameter), other parameters kept
export function overviewURL(group, defaultGroup) {
  const q = new URLSearchParams(location.search);
  if (group && group !== defaultGroup) q.set("category", group); else q.delete("category");
  const s = q.toString();
  return location.pathname + (s ? `?${s}` : "");
}
// a song's address: its hash on the page's path, other parameters kept; the category is implied
export function songURL(id) {
  const q = new URLSearchParams(location.search);
  q.delete("category");
  const s = q.toString();
  return location.pathname + (s ? `?${s}` : "") + `#${encodeURIComponent(id)}`;
}

export const detailState = () => (history.state && history.state.r4n === "detail" ? history.state : null);
