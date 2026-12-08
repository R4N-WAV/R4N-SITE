// Where every CD lies on the desk. Desk coordinates are metres: x across (−0.675 … 0.675), z from
// the back (−0.375) to the visitor's edge (+0.375); yaw turns the object about its own centre.
//
// The songs that existed when the desk was built have their places written down here (ASSIGNED),
// so a familiar CD is always where it was. A new song takes the first free SLOT, in catalog order
// (newest first); when every slot is taken, another zone opens to the right ("spill" zones), so a
// song is never left off the desk. To move a song for good, write it into ASSIGNED.

// Zones run left to right across the desk; a phone looks at one at a time.
export const ZONES = [
  { id: "left", labelKey: "zoneLeft", x0: -0.62, x1: -0.15 },
  { id: "middle", labelKey: "zoneMiddle", x0: -0.24, x1: 0.24 },
  { id: "right", labelKey: "zoneRight", x0: 0.15, x1: 0.62 },
];

// Authored slots. presentation: "loose" (a bare disc), "open-case" (its lid propped open, the disc
// half out), "closed-case".
export const SLOTS = [
  { slot: "s1", zoneId: "middle", x: 0.02, z: 0.06, yawRad: -0.16, presentation: "open-case" },
  { slot: "s2", zoneId: "middle", x: -0.16, z: 0.16, yawRad: 0.5, presentation: "loose" },
  { slot: "s3", zoneId: "right", x: 0.26, z: 0.13, yawRad: 0.22, presentation: "closed-case" },
  { slot: "s4", zoneId: "left", x: -0.42, z: 0.12, yawRad: -0.3, presentation: "loose" },
  { slot: "s5", zoneId: "left", x: -0.33, z: -0.06, yawRad: 0.12, presentation: "closed-case" },
  { slot: "s6", zoneId: "right", x: 0.41, z: -0.02, yawRad: -1.0, presentation: "loose" },
  // free places for the next songs
  { slot: "s7", zoneId: "middle", x: 0.15, z: 0.24, yawRad: 0.9, presentation: "loose" },
  { slot: "s8", zoneId: "left", x: -0.55, z: -0.1, yawRad: 0.35, presentation: "closed-case" },
  { slot: "s9", zoneId: "right", x: 0.55, z: 0.2, yawRad: -0.4, presentation: "loose" },
];

// song id (its folder in releases/) -> slot
export const ASSIGNED = {
  "svikt": "s1",
  "aiyo-montana": "s2",
  "ti-kniver-i-hjertet": "s3",
  "flawless-fasade": "s4",
  "alt-ble-ingenting": "s5",
  "barnslig-freestyle": "s6",
};

// When every slot is taken, further songs go onto a fanned pile of loose discs at the front
// right, each a few millimetres higher and turned a little further, so every edge stays visible.
// Its own zone ("pile") opens on phones; the index reaches every disc too.
function spillPlacement(i) {
  return {
    slot: `pile-${i}`,
    zoneId: "pile",
    x: 0.47 + Math.sin(i * 1.3) * 0.02, z: 0.29 - Math.cos(i * 1.3) * 0.015,
    y: i * 0.0016,
    yawRad: -0.2 + i * 0.55,
    presentation: "loose",
  };
}

// Every song gets exactly one placement; no slot holds two songs.
export function place(songs) {
  const used = new Set();
  const bySlot = new Map(SLOTS.map((s) => [s.slot, s]));
  const out = new Map();
  for (const song of songs) {
    const slot = bySlot.get(ASSIGNED[song.id]);
    if (slot && !used.has(slot.slot)) { used.add(slot.slot); out.set(song.id, { songId: song.id, ...slot }); }
  }
  let spill = 0;
  for (const song of songs) {
    if (out.has(song.id)) continue;
    const free = SLOTS.find((s) => !used.has(s.slot) && !Object.values(ASSIGNED).includes(s.slot))
      || SLOTS.find((s) => !used.has(s.slot));
    const p = free || spillPlacement(spill++);
    used.add(p.slot);
    out.set(song.id, { songId: song.id, ...p });
  }
  check(songs, out);
  return out;
}

// catalog ids == placement ids, no duplicates on either side
export function check(songs, placements) {
  const ids = songs.map((s) => s.id);
  const pIds = [...placements.keys()];
  const slots = [...placements.values()].map((p) => p.slot);
  const problems = [];
  if (new Set(ids).size !== ids.length) problems.push("duplicate song ids");
  if (new Set(slots).size !== slots.length) problems.push("two songs share a slot");
  const a = new Set(ids), b = new Set(pIds);
  if (a.size !== b.size || [...a].some((id) => !b.has(id))) problems.push("songs and placements differ");
  if (problems.length) throw new Error(`placements: ${problems.join(", ")}`);
  return true;
}

// the zones that hold at least one song, left to right (the middle one always: it's the opening)
export function zonesFor(placements) {
  const ids = new Set([...placements.values()].map((p) => p.zoneId));
  const zones = ZONES.filter((z) => ids.has(z.id) || z.id === "middle");
  if (ids.has("pile")) zones.push({ id: "pile", labelKey: "zonePile", x0: 0.3, x1: 0.64 });
  return zones;
}
