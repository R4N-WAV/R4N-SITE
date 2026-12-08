// Where the release cases lie on the desk. Desk coordinates are metres, origin at the centre of
// the desk top: x across (−0.675 … 0.675), z from the back edge (−0.375) to the visitor's edge
// (+0.375); yaw turns a case about its own centre (radians, positive = anticlockwise from above).
//
// One readable field in the middle of the desk holds the cases of the group on show, newest
// first, always closed, always the same size. Both groups use the same three places; a group with
// more songs than places continues on a second page of the same field ("PAGE 2/2" in the dock and
// the index reach every song). Nothing is ever stacked or hidden under another case.

export const SLOTS = [
  { slot: "a", x: -0.23, z: 0.06, yawRad: (-9 * Math.PI) / 180 },
  { slot: "b", x: 0.02, z: 0.13, yawRad: (5 * Math.PI) / 180 },
  { slot: "c", x: 0.25, z: 0.04, yawRad: (11 * Math.PI) / 180 },
];
export const PER_PAGE = SLOTS.length;

// The pages of one group: [[song, song, song], [song, …], …]. Every song exactly once.
export function pagesOf(songs) {
  const pages = [];
  for (let i = 0; i < songs.length; i += PER_PAGE) pages.push(songs.slice(i, i + PER_PAGE));
  return pages;
}

// The cases on one page: song id -> { slot, x, z, yawRad, page, index }.
export function placePage(songs, page) {
  const out = new Map();
  pagesOf(songs)[page]?.forEach((song, i) => {
    out.set(song.id, { songId: song.id, page, index: i, ...SLOTS[i] });
  });
  return out;
}

// which page of its group a song is on
export function pageOfSong(songs, id) {
  const i = songs.findIndex((s) => s.id === id);
  return i < 0 ? 0 : Math.floor(i / PER_PAGE);
}

// every song of the group placed exactly once across its pages, no slot used twice on a page
export function check(songs) {
  const ids = songs.map((s) => s.id);
  if (new Set(ids).size !== ids.length) throw new Error("placements: duplicate song ids");
  const placed = pagesOf(songs).flatMap((p, i) => [...placePage(songs, i).keys()]);
  if (placed.length !== ids.length || placed.some((id, i) => id !== ids[i])) throw new Error("placements: songs and cases differ");
  return true;
}
