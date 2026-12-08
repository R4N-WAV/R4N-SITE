// The things on R4N's desk, built in code at real size (metres, Y up, +Z toward the visitor; each
// object's origin is the centre of where it touches the desk, or its real pivot). Deterministic:
// the same geometry on every visit, no downloaded meshes. Every builder returns a THREE.Group and
// adds its own soft contact shadows through `ctx.contact(...)`.
//
// Sources and confidence, per object (see DESK-PLAN.md for the full table):
//   ADAM Audio D3V      115 W x 150 D x 200 H mm cabinet, 240 mm with stand: published. Stand
//                       pitch, recess sizes, control positions: estimated from the gallery photo.
//   SSL 2 MKII          234 x 159 x 70 mm incl. knobs: published. Top-plate layout traced from the
//                       user guide's top view; front/rear heights and slope: estimated.
//   Razer Huntsman Mini 293.6 x 103.5 x 36.8 mm (published, from memory: to be re-checked); 60 %
//                       ANSI layout at 19.05 mm pitch (standard); row profile: estimated.
//   RØDE PSA1+          940 mm horizontal / 860 mm vertical reach are limits, not link lengths;
//                       link lengths and this pose are estimates from the data-sheet side view.
//   Shure SM7dB         body proportions estimated from the product photo (no drawing to hand).
//   Audio-Technica M40x cup and band proportions estimated from the catalogue drawings; the
//                       40 mm driver size is internal and not used.
// Logos and printed legends are drawn into textures from the reference photos' layouts.
import * as THREE from "three";

const TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- helpers
export function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}
export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
// Several shapes as one geometry (one draw), each with its own colour (vertex colours).
export function merge(parts) {
  const geos = parts.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color(color ?? 0xffffff);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    return { g, col };
  });
  const total = geos.reduce((a, { g }) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2), col = new Float32Array(total * 3);
  let o = 0;
  for (const { g, col: c } of geos) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    col.set(c, o * 3);
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}
// a cylinder from a to b
export function rod(a, b, r, seg = 10, r2 = r) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r2, r, d.length(), seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
export function roundRect(w, d, r) {
  const s = new THREE.Shape();
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
  r = Math.min(r, w / 2, d / 2);
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0); s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r); s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}
// A rounded slab standing on y = 0 (outer size w x h x d, rounded vertical corners r, bevelled top
// and bottom edges b): a shape in the desk's plane pushed up. Top-face UVs span the footprint.
export function slab(w, h, d, r, b = 0.0015, curve = 6) {
  const g = new THREE.ExtrudeGeometry(roundRect(w - 2 * b, d - 2 * b, Math.max(0.0005, r - b)), {
    depth: h - 2 * b, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: curve,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, b, 0);
  topUV(g, -w / 2, w / 2, -d / 2, d / 2);
  return g;
}
// UVs for faces pointing up: the footprint, the image's top at the back (−z)
export function topUV(g, x0, x1, z0, z1, minNy = 0.5) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    if (n.getY(i) < minNy) continue;
    uv.setXY(i, (p.getX(i) - x0) / (x1 - x0), 1 - (p.getZ(i) - z0) / (z1 - z0));
  }
  uv.needsUpdate = true;
  return g;
}
// set every UV of a geometry to one point (a flat colour from a corner of the texture)
function flatUV(g, u, v) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  uv.needsUpdate = true;
  return g;
}
const SANS = "Helvetica, Arial, sans-serif";
function fitText(g, text, maxW, size, weight = 700, family = SANS) {
  let s = size;
  do { g.font = `${weight} ${s}px ${family}`; s -= 1; } while (g.measureText(text).width > maxW && s > 6);
  return s + 1;
}
export const HAND = '"Segoe Print", "Bradley Hand", "Marker Felt", "Comic Neue", "Chalkboard SE", "Patrick Hand", cursive';

// ================================================================ ADAM Audio D3V
// One cabinet on its stand. `controls`: the primary (left, as the visitor sees the pair) carries
// the volume knob, the headphone socket and the power/logo button; its partner has none.
export function buildD3V(ctx, { controls = true } = {}) {
  const { keep, mats } = ctx;
  const W = 0.115, D = 0.15, H = 0.2, PITCH = (10 * Math.PI) / 180;
  const root = new THREE.Group();
  // the stand: a base plate, a tilted top plate and a post at the back, with air between them
  const stand = merge([
    { geo: slab(0.104, 0.006, 0.13, 0.012, 0.0012), color: 0x131314 },
    { geo: new THREE.BoxGeometry(0.06, 0.03, 0.016).translate(0, 0.02, -0.05), color: 0x0e0e0f },
    { geo: slab(0.096, 0.005, 0.12, 0.01, 0.001).rotateX(-PITCH).translate(0, 0.034, -0.004), color: 0x151516 },
    { geo: new THREE.CylinderGeometry(0.004, 0.004, 0.002, 12).translate(0, 0.0395, 0.03), color: 0xb08a3c }, // brass thread
  ]);
  const standM = new THREE.Mesh(keep(stand), mats.props);
  root.add(standM);
  // the cabinet, tilted back on the stand
  const cab = new THREE.Group();
  cab.position.set(0, 0.038, 0.004);
  cab.rotation.x = -PITCH;
  root.add(cab);
  const body = new THREE.Mesh(keep(slab(W, H, D, 0.022, 0.007, 8)), mats.cabinet);
  cab.add(body);
  // the front face: painted (grille, ribbon tweeter, name, controls) on a panel in its recess
  const [c, g] = canvas(512, 896);
  {
    const k = 512 / W; // px per metre
    g.fillStyle = "#101011"; g.fillRect(0, 0, 512, 896);
    const yAt = (y) => 896 - y * k; // y from the cabinet's bottom
    // AMT ribbon in its frame
    const tw = 0.036 * k, th = 0.027 * k, tx = 256 - tw / 2, ty = yAt(0.185);
    g.fillStyle = "#050505"; g.fillRect(tx - 10, ty - 8, tw + 20, th + 16);
    for (let i = 0; i < 12; i++) {
      const y = ty + (i / 12) * th;
      const grd = g.createLinearGradient(0, y, 0, y + th / 12);
      grd.addColorStop(0, "#f2c25a"); grd.addColorStop(0.5, "#8a5a16"); grd.addColorStop(1, "#3a2408");
      g.fillStyle = grd; g.fillRect(tx, y, tw, th / 12);
    }
    g.fillStyle = "rgba(0,0,0,.55)"; for (let i = 1; i < 9; i++) g.fillRect(tx + (i * tw) / 9, ty, 2, th);
    // woofer guard: a rounded square of perforated metal, the cone's shadow behind it
    const ww = 0.094 * k, wy = yAt(0.155);
    g.save();
    g.beginPath(); g.roundRect(256 - ww / 2, wy, ww, ww * 1.02, 30); g.clip();
    const cone = g.createRadialGradient(256, wy + ww / 2, 10, 256, wy + ww / 2, ww * 0.55);
    cone.addColorStop(0, "#2a2a2b"); cone.addColorStop(0.6, "#0f0f10"); cone.addColorStop(1, "#1b1b1c");
    g.fillStyle = cone; g.fillRect(0, 0, 512, 896);
    g.fillStyle = "rgba(0,0,0,.6)";
    for (let y = wy; y < wy + ww * 1.05; y += 6) for (let x = 256 - ww / 2 + ((y / 6) % 2) * 3; x < 256 + ww / 2; x += 6) g.fillRect(x, y, 2.4, 2.4);
    g.restore();
    g.strokeStyle = "#2c2c2d"; g.lineWidth = 6; g.beginPath(); g.roundRect(256 - ww / 2, wy, ww, ww * 1.02, 30); g.stroke();
    // the name
    g.fillStyle = "#e9e6df"; g.textAlign = "center"; g.textBaseline = "middle";
    fitText(g, "ADAM AUDIO", 230, 34, 500); g.fillText("ADAM AUDIO", 256, yAt(0.044));
    if (controls) {
      // power / logo button (left), headphone socket, volume knob's scale (right)
      g.fillStyle = "#1c1c1d"; g.beginPath(); g.arc(150, yAt(0.022), 30, 0, TAU); g.fill();
      g.fillStyle = "#d8d4cc"; for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; g.beginPath(); g.arc(150 + Math.cos(a) * 14, yAt(0.022) + Math.sin(a) * 14, 2.6, 0, TAU); g.fill(); }
      g.fillStyle = "#000"; g.beginPath(); g.arc(205, yAt(0.022), 9, 0, TAU); g.fill();
      g.strokeStyle = "#555"; g.lineWidth = 2; g.stroke();
      g.fillStyle = "#cfcac0"; for (let i = 0; i <= 8; i++) { const a = Math.PI * (0.75 + (i / 8) * 1.5); g.beginPath(); g.arc(372 + Math.cos(a) * 44, yAt(0.022) + Math.sin(a) * 44, 2.4, 0, TAU); g.fill(); }
    }
  }
  const frontTex = keep(ctx.tex(c, { aniso: 8 }));
  const front = new THREE.Mesh(keep(new THREE.PlaneGeometry(W - 0.012, H - 0.012)), keep(new THREE.MeshStandardMaterial({ map: frontTex, roughness: 0.5, metalness: 0.05 })));
  front.position.set(0, H / 2, D / 2 + 0.0004);
  cab.add(front);
  // the woofer guard's slight dome, the tweeter frame's lip, the passive radiators on both sides
  const dome = new THREE.Mesh(keep(new THREE.SphereGeometry(0.11, 24, 8, 0, TAU, 0, 0.42).rotateX(Math.PI / 2).translate(0, 0, -0.1055)), keep(new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.55, metalness: 0.4, transparent: true, opacity: 0.35, depthWrite: false })));
  dome.position.set(0, 0.155 - 0.047, D / 2 + 0.0004);
  cab.add(dome);
  const side = merge([-1, 1].flatMap((s) => [
    { geo: new THREE.CylinderGeometry(0.043, 0.045, 0.003, 36).rotateZ(Math.PI / 2).translate(s * (W / 2 + 0.0002), 0.105, -0.008), color: 0x0b0b0c },
    { geo: new THREE.TorusGeometry(0.044, 0.0022, 6, 36).rotateY(Math.PI / 2).translate(s * (W / 2 + 0.0008), 0.105, -0.008), color: 0x1d1d1e },
  ]));
  cab.add(new THREE.Mesh(keep(side), mats.props));
  if (controls) {
    const knob = merge([
      { geo: new THREE.CylinderGeometry(0.0085, 0.009, 0.01, 24).rotateX(Math.PI / 2).translate(0.0263, 0.022, D / 2 + 0.005), color: 0x161617 },
      { geo: new THREE.BoxGeometry(0.0012, 0.006, 0.0008).translate(0.0263 + 0.003, 0.022 + 0.002, D / 2 + 0.0102).rotateZ(0), color: 0xeeeeee },
    ]);
    cab.add(new THREE.Mesh(keep(knob), mats.props));
  }
  ctx.contact(root, "rect", 0, 0, 0, 0.13, 0.16, 0.8);
  return root;
}

// ================================================================ SSL 2 MKII
// A wedge: higher at the back, the printed top plate sloping toward the player, with black side
// cheeks. Knobs and buttons are geometry; the legends, scales and logo are one top texture.
export function buildSSL2(ctx) {
  const { keep, mats } = ctx;
  const W = 0.234, D = 0.159, CHEEK = 0.015, HF = 0.036, HB = 0.052;
  const root = new THREE.Group();
  const yTop = (z) => HF + ((D / 2 - z) / D) * (HB - HF); // the top plate's height at depth z
  const slope = Math.atan2(HB - HF, D);
  // side profile, extruded across
  const prof = (w, inset = 0, lift = 0) => {
    const s = new THREE.Shape();
    const r = 0.008;
    s.moveTo(-D / 2 + inset, 0);
    s.lineTo(D / 2 - inset - r, 0);
    s.quadraticCurveTo(D / 2 - inset, 0, D / 2 - inset, r);
    s.lineTo(D / 2 - inset, HF + lift - 0.003);
    s.lineTo(-D / 2 + inset + 0.004, HB + lift);
    s.quadraticCurveTo(-D / 2 + inset, HB + lift, -D / 2 + inset, HB + lift - 0.004);
    s.lineTo(-D / 2 + inset, 0);
    const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 4 });
    g.translate(0, 0, -w / 2);
    g.rotateY(-Math.PI / 2); // the profile's x (depth) becomes z, the extrusion runs across x
    return g;
  };
  // the chassis (metal), the top plate as its own textured face
  const chassis = new THREE.Mesh(keep(prof(W - 2 * CHEEK, 0.001)), keep(new THREE.MeshStandardMaterial({ color: 0x2b2c2f, roughness: 0.42, metalness: 0.55 })));
  root.add(chassis);
  const cheeks = merge([-1, 1].map((s) => ({ geo: prof(CHEEK, 0, 0.004).translate(s * (W / 2 - CHEEK / 2), 0, 0), color: 0x0f0f10 })));
  root.add(new THREE.Mesh(keep(cheeks), mats.rubber));
  // the top plate
  const TW = W - 2 * CHEEK - 0.002, TD = D / Math.cos(slope) - 0.004;
  const TEXW = 1536, TEXH = Math.round((TEXW * TD) / TW);
  const [c, g] = canvas(TEXW, TEXH);
  const k = TEXW / TW;
  const P = (u, v) => [u * TEXW, v * TEXH];
  {
    // brushed dark metal round a black inner panel
    g.fillStyle = "#3a3b3f"; g.fillRect(0, 0, TEXW, TEXH);
    const r = rng(5);
    for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(${r() < 0.5 ? "255,255,255" : "0,0,0"},${0.02 + r() * 0.03})`; g.fillRect(0, r() * TEXH, TEXW, 1); }
    g.fillStyle = "#0b0b0c"; g.beginPath(); g.roundRect(...P(0.035, 0.07), 0.93 * TEXW, 0.84 * TEXH, 14); g.fill();
    g.fillStyle = "#2b2c30"; g.fillRect(...P(0.27, 0.09), 3, 0.66 * TEXH); g.fillRect(...P(0.505, 0.09), 3, 0.8 * TEXH);
    // corner screws
    g.fillStyle = "#151515"; for (const [u, v] of [[0.018, 0.04], [0.982, 0.04], [0.018, 0.96], [0.982, 0.96]]) { g.beginPath(); g.arc(...P(u, v), 9, 0, TAU); g.fill(); }
    const label = (s, u, v, size = 20, w = 600, col = "#e6e3dc") => { g.fillStyle = col; g.font = `${w} ${size}px ${SANS}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s, ...P(u, v)); };
    for (const [ch, u] of [["CHANNEL 1", 0.155], ["CHANNEL 2", 0.39]]) {
      label(ch, u, 0.13, 22, 700);
      label("+48V", u - 0.07, 0.2, 14); label("LINE", u, 0.2, 14); label("⌒", u + 0.07, 0.2, 16);
      // LEDs under the buttons: +48V red, LINE and HPF green (unlit: dark)
      [["#5a1512", -0.07], ["#123a1a", 0], ["#123a1a", 0.07]].forEach(([col, du]) => { g.fillStyle = col; g.beginPath(); g.arc(...P(u + du, 0.355), 7, 0, TAU); g.fill(); });
      // meter: five LEDs with their scale
      ["0", "-10", "-20", "-30", "-40"].forEach((s, i) => {
        label(s, u - 0.05, 0.43 + i * 0.045, 13, 500, "#bdb9b0");
        g.fillStyle = i === 0 ? "#3a1010" : i === 1 ? "#3a3410" : "#0f3315";
        g.fillRect(P(u - 0.005, 0)[0], P(0, 0.418 + i * 0.045)[1], 26, 12);
      });
      label("GAIN", u, 0.67, 16, 700);
      g.strokeStyle = "#bdb9b0"; g.lineWidth = 2;
      for (let i = 0; i <= 10; i++) { const a = Math.PI * (0.75 + (i / 10) * 1.5); const [x, y] = P(u, 0.765); g.beginPath(); g.moveTo(x + Math.cos(a) * 40, y + Math.sin(a) * 40); g.lineTo(x + Math.cos(a) * 46, y + Math.sin(a) * 46); g.stroke(); }
      label("LEGACY", u, 0.855, 14, 700);
    }
    // the right section: name, format, mix, monitor, USB and phones
    g.fillStyle = "#f2efe8"; g.font = `800 62px ${SANS}`; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillText("SSL 2", ...P(0.54, 0.24));
    g.save(); g.translate(...P(0.705, 0.235)); g.rotate(-Math.PI / 2); g.font = `700 16px ${SANS}`; g.fillText("MKII", 0, 0); g.restore();
    label("USB AUDIO INTERFACE", 0.6, 0.29, 12, 600);
    g.strokeStyle = "#e6e3dc"; g.lineWidth = 2; g.strokeRect(...P(0.54, 0.315), 0.17 * TEXW, 0.06 * TEXH);
    label("32-BIT | 192 kHz", 0.625, 0.345, 13, 700);
    label("MIX", 0.88, 0.12, 16, 700); label("INPUT", 0.84, 0.36, 10, 500); label("USB", 0.93, 0.36, 10, 500);
    label("STEREO", 0.78, 0.2, 11, 600);
    g.fillStyle = "#123a1a"; g.beginPath(); g.arc(...P(0.78, 0.33), 7, 0, TAU); g.fill();
    label("MONITOR", 0.68, 0.45, 16, 700);
    for (let i = 0; i <= 11; i++) { const a = Math.PI * (0.75 + (i / 11) * 1.5); const [x, y] = P(0.68, 0.68); g.fillStyle = "#e6e3dc"; g.beginPath(); g.arc(x + Math.cos(a) * 120, y + Math.sin(a) * 120, 3.4, 0, TAU); g.fill(); }
    label("0", 0.6, 0.86, 13, 500); label("11", 0.765, 0.86, 13, 500);
    // USB symbol, phones symbol
    g.strokeStyle = "#e6e3dc"; g.lineWidth = 2.5; { const [x, y] = P(0.86, 0.53); g.beginPath(); g.moveTo(x - 18, y); g.lineTo(x + 18, y); g.moveTo(x + 8, y - 6); g.lineTo(x + 18, y); g.lineTo(x + 8, y + 6); g.stroke(); }
    { const [x, y] = P(0.92, 0.66); g.beginPath(); g.arc(x, y + 6, 12, Math.PI, 0); g.stroke(); g.fillStyle = "#e6e3dc"; g.fillRect(x - 14, y + 4, 6, 10); g.fillRect(x + 8, y + 4, 6, 10); }
    g.fillStyle = "#f2efe8"; g.font = `600 30px Georgia, "Times New Roman", serif`; g.textAlign = "center"; g.fillText("Solid State Logic", ...P(0.39, 0.95));
  }
  const topTex = keep(ctx.tex(c, { aniso: 8 }));
  const plate = new THREE.Mesh(keep(new THREE.PlaneGeometry(TW, TD)), keep(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.46, metalness: 0.35 })));
  plate.rotation.x = -Math.PI / 2 + slope; // the plate faces up and a little toward the player
  plate.position.set(0, (HF + HB) / 2 + 0.0013, 0);
  root.add(plate);
  // knobs and buttons at their printed places: (u, v) on the plate -> local position on the slope
  const at = (u, v, h = 0) => {
    const x = -TW / 2 + u * TW, zz = -D / 2 + 0.002 + v * (D - 0.004);
    return V(x, yTop(zz) + 0.0013 + h, zz);
  };
  const tiltQ = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), slope);
  const knob = (u, v, r, h, color, capColor) => {
    const p = at(u, v);
    const parts = [
      { geo: new THREE.CylinderGeometry(r, r * 1.06, h, 32).translate(0, h / 2, 0), color },
      { geo: new THREE.CylinderGeometry(r * 0.92, r * 0.92, 0.0006, 32).translate(0, h + 0.0003, 0), color: capColor ?? color },
      { geo: new THREE.BoxGeometry(0.0011, 0.0006, r * 0.75).translate(0, h + 0.0007, -r * 0.42), color: 0xf4f2ec },
    ];
    return parts.map(({ geo, color: col }) => ({ geo: geo.applyQuaternion(tiltQ).translate(p.x, p.y, p.z), color: col }));
  };
  const button = (u, v, s, color, capColor) => {
    const p = at(u, v);
    return [{ geo: new THREE.BoxGeometry(s, 0.0035, s).translate(0, 0.00175, 0).applyQuaternion(tiltQ).translate(p.x, p.y, p.z), color }, ...(capColor ? [{ geo: new THREE.BoxGeometry(s * 0.6, 0.0004, s * 0.3).translate(0, 0.0037, 0).applyQuaternion(tiltQ).translate(p.x, p.y, p.z), color: capColor }] : [])];
  };
  const parts = [
    ...knob(0.155, 0.765, 0.0085, 0.012, 0xb8231c, 0xc52a22), ...knob(0.39, 0.765, 0.0085, 0.012, 0xb8231c, 0xc52a22),
    ...knob(0.68, 0.68, 0.0175, 0.016, 0x121213, 0x1b1b1c),
    ...knob(0.88, 0.24, 0.0062, 0.011, 0xb9b6af),
    ...knob(0.92, 0.79, 0.0068, 0.011, 0x141415),
    ...[0.155, 0.39].flatMap((u) => [-0.07, 0, 0.07].flatMap((du) => button(u + du, 0.28, 0.0068, 0x2a2b2e))),
    ...[0.155, 0.39].flatMap((u) => button(u, 0.92, 0.0105, 0x161617, 0xb8231c)),
    ...button(0.78, 0.26, 0.0068, 0x2a2b2e),
  ];
  root.add(new THREE.Mesh(keep(merge(parts)), mats.knobs));
  // modest lights: USB green, the meters' lowest segments when music plays (set by the scene)
  const leds = new THREE.Mesh(keep(new THREE.CircleGeometry(0.0013, 10).rotateX(-Math.PI / 2 + slope)), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.18, 0.75, 0.3) })));
  leds.position.copy(at(0.86, 0.6, 0.0002));
  root.add(leds);
  // front panel: headphone socket at the right; rear: two combo inputs, outputs, USB-C (estimated)
  const sockets = merge([
    { geo: new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 18).rotateX(Math.PI / 2).translate(0.075, 0.018, D / 2 + 0.0008), color: 0x08080a },
    { geo: new THREE.TorusGeometry(0.0048, 0.0009, 6, 18).translate(0.075, 0.018, D / 2 + 0.001), color: 0x8c8c8c },
    ...[-0.06, -0.015].map((x) => ({ geo: new THREE.CylinderGeometry(0.011, 0.011, 0.002, 24).rotateX(Math.PI / 2).translate(x, 0.026, -D / 2 - 0.0008), color: 0x050506 })),
    { geo: new THREE.BoxGeometry(0.009, 0.003, 0.002).translate(0.075, 0.03, -D / 2 - 0.0008), color: 0x050506 },
  ]);
  root.add(new THREE.Mesh(keep(sockets), mats.props));
  root.userData.phonesOut = V(0.075, 0.018, D / 2 + 0.004);
  root.userData.input1 = V(-0.06, 0.026, -D / 2 - 0.004);
  root.userData.usb = V(0.075, 0.03, -D / 2 - 0.004);
  root.userData.leds = leds;
  ctx.contact(root, "rect", 0, 0, 0, W + 0.03, D + 0.03, 0.85);
  return root;
}

// ================================================================ Razer Huntsman Mini (60 %, ANSI)
const KEY_ROWS = [
  [["Esc", 1], ["1", 1, "!"], ["2", 1, "@"], ["3", 1, "#"], ["4", 1, "$"], ["5", 1, "%"], ["6", 1, "^"], ["7", 1, "&"], ["8", 1, "*"], ["9", 1, "("], ["0", 1, ")"], ["-", 1, "_"], ["=", 1, "+"], ["⟵", 2]],
  [["Tab", 1.5], ["Q", 1], ["W", 1], ["E", 1], ["R", 1], ["T", 1], ["Y", 1], ["U", 1], ["I", 1], ["O", 1], ["P", 1], ["[", 1, "{"], ["]", 1, "}"], ["\\", 1.5, "|"]],
  [["Caps", 1.75], ["A", 1], ["S", 1], ["D", 1], ["F", 1], ["G", 1], ["H", 1], ["J", 1], ["K", 1], ["L", 1], [";", 1, ":"], ["'", 1, "\""], ["Enter", 2.25]],
  [["Shift", 2.25], ["Z", 1], ["X", 1], ["C", 1], ["V", 1], ["B", 1], ["N", 1], ["M", 1], [",", 1, "<"], [".", 1, ">"], ["/", 1, "?"], ["Shift", 2.75]],
  [["Ctrl", 1.25], ["⊞", 1.25], ["Alt", 1.25], ["", 6.25], ["Alt", 1.25], ["Fn", 1.25], ["≡", 1.25], ["Ctrl", 1.25]],
];
export function buildHuntsmanMini(ctx) {
  const { keep } = ctx;
  const U = 0.01905, W = 0.2936, D = 0.1035;
  const root = new THREE.Group();
  // the case: a thin black tray, a touch higher at the back
  const tray = slab(W, 0.017, D, 0.006, 0.0015);
  root.add(new THREE.Mesh(keep(tray), keep(new THREE.MeshStandardMaterial({ color: 0x0f0f10, roughness: 0.5, metalness: 0.15 }))));
  // legends atlas: the keyboard's top view, 128 px per key unit, 5 rows; one dark cell for the sides
  const PX = 96, AW = 15 * PX, AH = 6 * PX;
  const [c, g] = canvas(AW, AH);
  g.fillStyle = "#151517"; g.fillRect(0, 0, AW, AH);
  g.fillStyle = "#0c0c0d"; g.fillRect(0, 5 * PX, PX, PX); // the cap sides
  const caps = [];
  KEY_ROWS.forEach((row, r) => {
    let x = 0;
    for (const [main, w, shift] of row) {
      const cx = x + w / 2;
      // the cap's legend cell
      const x0 = x * PX, y0 = r * PX;
      g.fillStyle = "#1a1a1c"; g.fillRect(x0 + 3, y0 + 3, w * PX - 6, PX - 6);
      g.fillStyle = "#d9d6cf"; g.textAlign = main.length > 1 ? "left" : "center"; g.textBaseline = "top";
      const big = main.length === 1;
      g.font = `600 ${big ? 26 : 17}px ${SANS}`;
      if (shift) { g.font = `600 20px ${SANS}`; g.fillText(shift, x0 + PX * 0.3, y0 + 14); g.fillText(main, x0 + PX * 0.62, y0 + 14); }
      else if (main) g.fillText(main.toLowerCase() === main ? main : main, big ? x0 + (w * PX) / 2 : x0 + 14, y0 + (big ? 22 : 18));
      if (main === "") { g.fillStyle = "rgba(200,255,210,.35)"; g.fillRect(x0 + (w * PX) / 2 - 14, y0 + PX * 0.72, 28, 3); }
      caps.push({ r, cx, w, u0: x0 / AW, u1: (x0 + w * PX) / AW, v0: 1 - (y0 + PX) / AH, v1: 1 - y0 / AH });
      x += w;
    }
  });
  const atlas = keep(ctx.tex(c, { aniso: 8 }));
  const ROW_H = [0.0112, 0.0104, 0.0098, 0.0101, 0.0101];
  const ROW_TILT = [0.17, 0.08, 0.0, -0.07, -0.1];
  const geos = [];
  for (const k of caps) {
    const bw = k.w * U - 0.0012, bd = U - 0.0012, h = ROW_H[k.r];
    const b = new THREE.BoxGeometry(bw, h, bd);
    // taper the top (a sculpted cap), then UVs: the top face shows its legend cell, the rest the dark cell
    const p = b.attributes.position, uv = b.attributes.uv;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * ((bw - 0.0055) / bw)); p.setZ(i, p.getZ(i) * ((bd - 0.0055) / bd)); }
    for (let f = 0; f < 6; f++) for (let i = f * 4; i < f * 4 + 4; i++) {
      if (f === 2) uv.setXY(i, k.u0 + uv.getX(i) * (k.u1 - k.u0), k.v0 + uv.getY(i) * (k.v1 - k.v0));
      else uv.setXY(i, 0.5 / 15, 0.5 / 6);
    }
    b.computeVertexNormals();
    b.translate(0, h / 2, 0);
    b.rotateX(ROW_TILT[k.r]);
    b.translate(-W / 2 + 0.0043 + k.cx * U, 0.0158, -D / 2 + 0.0043 + (k.r + 0.5) * U);
    geos.push({ geo: b, color: 0xffffff });
  }
  const keys = new THREE.Mesh(keep(merge(geos)), keep(new THREE.MeshStandardMaterial({
    map: atlas, roughness: 0.58, metalness: 0, emissiveMap: atlas, emissive: new THREE.Color(0.14, 0.13, 0.12), emissiveIntensity: 0.6,
  })));
  root.add(keys);
  root.userData.port = V(-0.035, 0.009, -D / 2 - 0.002);
  ctx.contact(root, "rect", 0, 0, 0, W + 0.02, D + 0.02, 0.75);
  return root;
}

// ================================================================ RØDE PSA1+ with Shure SM7dB
// The clamp on the desk's left edge, the swivel post, two fabric-covered links, the pivots, and the
// microphone hanging from the threaded end in its yoke. Positions are in desk coordinates (the
// group stays at the origin), so the pose reads directly from the numbers below.
export function buildArmAndMic(ctx, { clampAt = V(-0.675, 0, -0.13), elbow = V(-0.8, 0.4, -0.03), end = V(-0.41, 0.29, -0.07), micAim = V(0.42, -0.16, 1) } = {}) {
  const { keep, mats } = ctx;
  const root = new THREE.Group();
  const black = 0x121213;
  // ---- the clamp: a C round the desk's edge, its screw under the desk ----
  const cx = clampAt.x, cz = clampAt.z;
  const clamp = merge([
    { geo: new THREE.BoxGeometry(0.06, 0.008, 0.06).translate(cx + 0.01, 0.004, cz), color: black },     // top jaw on the desk
    { geo: new THREE.BoxGeometry(0.014, 0.075, 0.05).translate(cx - 0.017, -0.026, cz), color: black },  // the back of the C
    { geo: new THREE.BoxGeometry(0.05, 0.007, 0.05).translate(cx + 0.006, -0.058, cz), color: black },   // bottom jaw
    { geo: new THREE.CylinderGeometry(0.0035, 0.0035, 0.03, 10).translate(cx + 0.01, -0.07, cz), color: 0x6a6a6a },
    { geo: new THREE.CylinderGeometry(0.014, 0.014, 0.008, 20).translate(cx + 0.01, -0.088, cz), color: black },
    // the conical swivel base and the post
    { geo: new THREE.CylinderGeometry(0.017, 0.028, 0.03, 32).translate(cx + 0.01, 0.023, cz), color: black },
    { geo: new THREE.CylinderGeometry(0.0115, 0.0115, 0.07, 24).translate(cx + 0.01, 0.073, cz), color: 0x161617 },
  ]);
  root.add(new THREE.Mesh(keep(clamp), mats.powder));
  const base = V(cx + 0.01, 0.115, cz);
  // ---- pivots ----
  const hub = (p, r, axis) => {
    const g = new THREE.CylinderGeometry(r, r, 0.036, 28);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), axis));
    g.translate(p.x, p.y, p.z);
    return g;
  };
  // each link turns about an axis across the arm's plane
  const planeN = new THREE.Vector3().subVectors(elbow, base).cross(new THREE.Vector3().subVectors(end, elbow)).normalize();
  const hubs = merge([
    { geo: hub(base, 0.017, planeN), color: 0x1a1a1b },
    { geo: hub(elbow, 0.021, planeN), color: 0x1a1a1b },
    { geo: hub(end, 0.014, planeN), color: 0x1a1a1b },
    { geo: hub(elbow, 0.008, planeN).scale(1, 1, 1), color: 0x2c2c2d },
  ]);
  root.add(new THREE.Mesh(keep(hubs), mats.powder));
  // ---- the two links: a soft sleeve (rounded rectangle, 34 x 22 mm), seam on the underside ----
  const sleeve = (a, b) => {
    const len = a.distanceTo(b) - 0.03;
    const g = new THREE.ExtrudeGeometry(roundRect(0.022, 0.034, 0.009), { depth: len, bevelEnabled: false, curveSegments: 6 });
    g.translate(0, 0, -len / 2);
    // aim +z along the link, the wide side across the arm's plane
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const side = planeN.clone();
    const up = new THREE.Vector3().crossVectors(dir, side).normalize();
    const m = new THREE.Matrix4().makeBasis(up, side, dir);
    g.applyMatrix4(m);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    // UVs along the length (metres), for the weave
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const q = V(p.getX(i), p.getY(i), p.getZ(i)).sub(mid);
      uv.setXY(i, q.dot(dir) * 40, (q.dot(up) + q.dot(side)) * 40);
    }
    return g;
  };
  const sleeves = new THREE.Mesh(keep(merge([{ geo: sleeve(base, elbow), color: 0xffffff }, { geo: sleeve(elbow, end), color: 0xffffff }])), mats.fabric);
  root.add(sleeves);
  // the RØDE mark on the lower link's outer side
  {
    const [c, g] = canvas(256, 64);
    g.fillStyle = "#f3f1ec"; g.font = `800 44px ${SANS}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("RØDE", 128, 34);
    const t = keep(ctx.tex(c));
    const mark = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.05, 0.0125)), keep(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.8, depthWrite: false })));
    const a = base.clone().lerp(elbow, 0.55);
    const dir = new THREE.Vector3().subVectors(elbow, base).normalize();
    const up = new THREE.Vector3().crossVectors(dir, planeN).normalize();
    const out = up.clone().multiplyScalar(Math.sign(up.y || 1));
    mark.position.copy(a).addScaledVector(out, 0.0112);
    mark.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dir, new THREE.Vector3().crossVectors(out, dir).normalize(), out));
    root.add(mark);
  }
  // cable retainers (small clips) along the links
  const clips = merge([0.3, 0.7].flatMap((f) => [[base, elbow], [elbow, end]].map(([a, b]) => ({ geo: new THREE.TorusGeometry(0.019, 0.0022, 6, 16).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), new THREE.Vector3().subVectors(b, a).normalize())).translate(...a.clone().lerp(b, f).toArray()), color: 0x0b0b0c }))));
  root.add(new THREE.Mesh(keep(clips), mats.powder));

  // ---- the microphone ----
  // threaded mount: down from the arm's end into the yoke's top
  const yokeTop = end.clone().add(V(0, -0.03, 0.004));
  root.add(new THREE.Mesh(keep(merge([
    { geo: rod(end, yokeTop, 0.006, 16), color: 0xa98a4a },             // brass adaptor
    { geo: rod(yokeTop.clone().add(V(0, 0.004, 0)), yokeTop.clone().add(V(0, -0.004, 0)), 0.011, 20), color: 0x101011 },
  ])), mats.metal));
  const mic = new THREE.Group();
  const pivot = yokeTop.clone().add(V(0, -0.058, 0));
  mic.position.copy(pivot);
  // the body's axis toward the visitor and down; the yoke stays upright and turns to face it
  const aim = micAim.clone().normalize();
  const yaw = Math.atan2(aim.x, aim.z);
  mic.rotation.y = yaw;
  root.add(mic);
  const yoke = merge([
    ...[-1, 1].map((s) => ({ geo: new THREE.BoxGeometry(0.005, 0.062, 0.016).translate(s * 0.043, 0.028, 0), color: 0x0e0e0f })),
    { geo: new THREE.BoxGeometry(0.091, 0.006, 0.018).translate(0, 0.058, 0), color: 0x0e0e0f },
    ...[-1, 1].map((s) => ({ geo: new THREE.CylinderGeometry(0.0135, 0.0135, 0.009, 28).rotateZ(Math.PI / 2).translate(s * 0.05, 0, 0), color: 0x151516 })),
    ...[-1, 1].map((s) => ({ geo: new THREE.CylinderGeometry(0.006, 0.006, 0.0015, 20).rotateZ(Math.PI / 2).translate(s * 0.0553, 0, 0), color: 0x3a3a3c })),
  ]);
  mic.add(new THREE.Mesh(keep(yoke), mats.powder));
  // the body, pitched down about the pivots
  const body = new THREE.Group();
  body.rotation.x = Math.asin(Math.max(-1, Math.min(1, -aim.y))) ;
  mic.add(body);
  const BODY_R = 0.03, FOAM_R = 0.033; // ~ 205 mm overall with the windscreen (estimated)
  const shell = merge([
    { geo: new THREE.CylinderGeometry(BODY_R, BODY_R, 0.11, 40, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.03), color: 0x111112 },
    { geo: new THREE.SphereGeometry(BODY_R, 40, 10, 0, TAU, 0, Math.PI / 2).scale(1, 0.35, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.085), color: 0x111112 },
    { geo: new THREE.CylinderGeometry(BODY_R + 0.0012, BODY_R + 0.0012, 0.008, 40).rotateX(Math.PI / 2).translate(0, 0, 0.026), color: 0x1d1d1f }, // trim ring
    // rear panel: XLR and the switches (bypass / +18 / +28, flat / presence / bass cut)
    { geo: new THREE.CylinderGeometry(0.0095, 0.0095, 0.006, 20).rotateX(Math.PI / 2).translate(0, -0.012, -0.095), color: 0x050505 },
    ...[-0.012, 0.012].map((x) => ({ geo: new THREE.BoxGeometry(0.009, 0.004, 0.003).translate(x, 0.01, -0.094), color: 0x2a2a2a })),
  ]);
  body.add(new THREE.Mesh(keep(shell), mats.micBody));
  const foam = new THREE.Mesh(keep(new THREE.CapsuleGeometry(FOAM_R, 0.045, 8, 32).rotateX(Math.PI / 2).translate(0, 0, 0.062)), mats.foam);
  body.add(foam);
  // SHURE on the body's top side, SM7dB on the trim ring
  {
    const [c, g] = canvas(512, 128);
    g.clearRect(0, 0, 512, 128);
    g.fillStyle = "#050505"; g.font = `italic 900 92px ${SANS}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("SHURE", 256, 68);
    const t = keep(ctx.tex(c));
    t.center.set(0.5, 0.5); t.rotation = -Math.PI / 2; // the name runs along the body
    const logo = new THREE.Mesh(keep(new THREE.CylinderGeometry(BODY_R + 0.0003, BODY_R + 0.0003, 0.07, 24, 1, true, Math.PI - 0.5, 1.0).rotateX(Math.PI / 2).translate(0, 0, -0.035)),
      keep(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.25, metalness: 0.2, depthWrite: false })));
    body.add(logo);
    const [c2, g2] = canvas(256, 32);
    g2.fillStyle = "#88c13b"; g2.font = `700 22px ${SANS}`; g2.textAlign = "center"; g2.textBaseline = "middle"; g2.fillText("SM7dB", 128, 16);
    const ring = new THREE.Mesh(keep(new THREE.CylinderGeometry(BODY_R + 0.0014, BODY_R + 0.0014, 0.006, 24, 1, true, Math.PI - 0.3, 0.6).rotateX(Math.PI / 2).translate(0, 0, 0.026)),
      keep(new THREE.MeshBasicMaterial({ map: keep(ctx.tex(c2)), transparent: true, depthWrite: false })));
    body.add(ring);
  }
  // the XLR cable: out of the rear, a slack loop, then along the arm in its clips, down the post
  mic.updateMatrixWorld(true);
  const rear = body.localToWorld(V(0, -0.012, -0.1));
  const pts = [rear, rear.clone().add(V(-0.01, -0.03, -0.03)), end.clone().add(V(-0.02, -0.04, -0.04)),
    end.clone().lerp(elbow, 0.3).add(V(0, -0.028, 0)), end.clone().lerp(elbow, 0.7).add(V(0, -0.028, 0)), elbow.clone().add(V(0, -0.035, 0)),
    elbow.clone().lerp(base, 0.3).add(V(0, -0.026, 0)), elbow.clone().lerp(base, 0.75).add(V(0, -0.026, 0)), base.clone().add(V(0.022, -0.03, 0.01)),
    V(cx + 0.03, 0.006, cz + 0.02), V(cx + 0.06, 0.003, cz - 0.03)];
  root.userData.cableStart = pts;
  root.userData.mic = mic;
  root.userData.micCenter = pivot;
  ctx.contact(root, "rect", cx + 0.01, cz, 0, 0.07, 0.07, 0.8);
  return root;
}

// ================================================================ Audio-Technica ATH-M40x, put down on the desk
// The band lies flat, arching away from the visitor; the left cup is swivelled face-down (its
// silver ring and logo up), the right one turned so its cushion faces up (the void shows). The
// coiled cable leaves the left cup's port.
export function buildM40x(ctx) {
  const { keep, mats } = ctx;
  const root = new THREE.Group();
  const SPAN = 0.088; // centre of each cup from the middle
  // headband: an arc in the desk's plane, a padded section in the middle
  const arc = new THREE.CatmullRomCurve3([V(-SPAN, 0.014, -0.03), V(-0.085, 0.016, -0.085), V(-0.055, 0.017, -0.13), V(0, 0.018, -0.148), V(0.055, 0.017, -0.13), V(0.085, 0.016, -0.085), V(SPAN, 0.014, -0.03)]);
  const band = merge([
    { geo: new THREE.TubeGeometry(arc, 60, 0.0075, 8).scale(1, 0.6, 1), color: 0x111112 },
  ]);
  root.add(new THREE.Mesh(keep(band), mats.leather));
  const padCurve = new THREE.CatmullRomCurve3(arc.getPoints(40).slice(12, 29).map((p) => p.clone().add(V(0, 0.002, 0))));
  root.add(new THREE.Mesh(keep(new THREE.TubeGeometry(padCurve, 30, 0.012, 10).scale(1, 0.55, 1)), mats.leather));
  // sliders: brushed metal arms coming out of the band
  root.add(new THREE.Mesh(keep(merge([-1, 1].map((s) => ({ geo: rod(V(s * 0.088, 0.015, -0.07), V(s * SPAN, 0.015, -0.035), 0.0032, 8), color: 0x8e8c88 })))), mats.metal));
  // the cups
  const cup = (s, faceDown) => {
    const g = new THREE.Group();
    g.position.set(s * SPAN, 0, 0.022);
    g.rotation.y = s * 0.12;
    const shellGeo = new THREE.CylinderGeometry(0.036, 0.04, 0.028, 40).scale(0.82, 1, 1);
    const ringGeo = new THREE.TorusGeometry(0.019, 0.0016, 8, 40).rotateX(Math.PI / 2).scale(1, 1, 1);
    const padGeo = new THREE.TorusGeometry(0.031, 0.011, 12, 40).rotateX(Math.PI / 2).scale(0.82, 1, 1);
    if (faceDown) {
      // cushion on the desk, the shell above, the ring and logo on top
      const pad = new THREE.Mesh(keep(padGeo.clone().translate(0, 0.011, 0)), mats.leather);
      const shell = new THREE.Mesh(keep(shellGeo.clone().translate(0, 0.031, 0)), mats.cupShell);
      const ring = new THREE.Mesh(keep(ringGeo.clone().translate(0, 0.0455, 0)), mats.metal);
      g.add(pad, shell, ring);
      const [c, gg] = canvas(128, 128);
      gg.fillStyle = "#0d0d0e"; gg.beginPath(); gg.arc(64, 64, 62, 0, TAU); gg.fill();
      gg.strokeStyle = "#cfcfcf"; gg.lineWidth = 6; gg.beginPath(); gg.moveTo(64, 34); gg.lineTo(38, 88); gg.moveTo(64, 34); gg.lineTo(90, 88); gg.moveTo(64, 34); gg.lineTo(64, 96); gg.stroke();
      const logo = new THREE.Mesh(keep(new THREE.CircleGeometry(0.0178, 32).rotateX(-Math.PI / 2)), keep(new THREE.MeshStandardMaterial({ map: keep(ctx.tex(c)), roughness: 0.35, metalness: 0.2 })));
      logo.position.y = 0.0452;
      g.add(logo);
    } else {
      // turned up: the shell on the desk, the cushion on top with its void
      const shell = new THREE.Mesh(keep(shellGeo.clone().translate(0, 0.014, 0)), mats.cupShell);
      const pad = new THREE.Mesh(keep(padGeo.clone().translate(0, 0.036, 0)), mats.leather);
      const cloth = new THREE.Mesh(keep(new THREE.CircleGeometry(0.024, 28).rotateX(-Math.PI / 2).scale(0.82, 1, 1).translate(0, 0.0285, 0)), keep(new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.95 })));
      const lr = new THREE.Mesh(keep(new THREE.CircleGeometry(0.004, 12).rotateX(-Math.PI / 2).translate(0, 0.0288, -0.014)), keep(new THREE.MeshBasicMaterial({ color: 0x333333 })));
      g.add(shell, pad, cloth, lr);
    }
    // the fork round the cup (two arms from the slider to the cup's hinges)
    const fork = merge([
      { geo: new THREE.TorusGeometry(0.041, 0.0035, 6, 30, Math.PI).rotateX(-Math.PI / 2).scale(0.85, 1, 1).translate(0, faceDown ? 0.03 : 0.016, 0), color: 0x121213 },
      ...[-1, 1].map((q) => ({ geo: new THREE.CylinderGeometry(0.0045, 0.0045, 0.008, 12).rotateZ(Math.PI / 2).translate(q * 0.036, faceDown ? 0.03 : 0.016, 0), color: 0x1d1d1e })),
    ]);
    g.add(new THREE.Mesh(keep(fork), mats.cupShell)); // its arc behind the cup, toward the band
    root.add(g);
    return g;
  };
  const left = cup(-1, true);
  cup(1, false);
  left.updateMatrixWorld(true);
  root.userData.port = V(-SPAN - 0.006, 0.012, 0.022 + 0.04); // the detachable cable's socket, bottom of the left cup
  ctx.contact(root, "round", -SPAN, 0.022, 0, 0.1, 0.11, 0.7);
  ctx.contact(root, "round", SPAN, 0.022, 0, 0.1, 0.11, 0.7);
  ctx.contact(root, "rect", 0, -0.1, 0, 0.2, 0.08, 0.35);
  return root;
}

// ================================================================ the passport (from the booking page), closed, face up
// 88 x 125 mm, about 5.5 mm thick; the cover's own textures (assets/passport/). A prop only.
export function buildPassport(ctx, maps) {
  const { keep } = ctx;
  const W = 0.088, H = 0.125, T = 0.0055, R = 0.0032, COVER = 0.00045;
  const root = new THREE.Group();
  // panel outline as on the booking page: square at the spine (x = 0), rounded at the open edge
  const shape = new THREE.Shape();
  shape.moveTo(0, -H / 2);
  shape.lineTo(W - R, -H / 2); shape.quadraticCurveTo(W, -H / 2, W, -H / 2 + R);
  shape.lineTo(W, H / 2 - R); shape.quadraticCurveTo(W, H / 2, W - R, H / 2);
  shape.lineTo(0, H / 2);
  const panel = (depth) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8 });
    const uv = g.attributes.uv, p = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / W, p.getY(i) / H + 0.5);
    g.rotateX(-Math.PI / 2); // the cover's art faces up, its top toward the back
    g.translate(-W / 2, 0, 0);
    return g;
  };
  const red = new THREE.MeshPhysicalMaterial({ color: 0x7a1520, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4, sheen: 0.3, sheenRoughness: 0.55, sheenColor: new THREE.Color(0x8a2a32) });
  const front = keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, metalness: 1, clearcoat: 0.32, clearcoatRoughness: 0.4, sheen: 0.3, sheenRoughness: 0.55, sheenColor: new THREE.Color(0x8a2a32) }));
  keep(red);
  const top = new THREE.Mesh(keep(panel(COVER)), [front, red]);
  top.position.y = T - COVER;
  const bottom = new THREE.Mesh(keep(panel(COVER)), red);
  const pages = new THREE.Mesh(keep(new THREE.BoxGeometry(W - 0.0012, T - 2 * COVER, H - 0.0024).translate(-0.0006, T / 2, 0)), keep(new THREE.MeshStandardMaterial({ color: 0xece4d2, roughness: 0.9 })));
  const spine = new THREE.Mesh(keep(new THREE.CylinderGeometry(T / 2, T / 2, H, 16, 1, false, Math.PI, Math.PI).rotateX(Math.PI / 2).translate(-W / 2, T / 2, 0)), red);
  root.add(top, bottom, pages, spine);
  // the cover's maps when they arrive: colour, finish (roughness G, metalness B), relief
  root.userData.setMaps = ({ map, finish, normal }) => {
    if (map) { front.map = map; front.color.set(0xffffff); }
    if (finish) { front.roughnessMap = finish; front.metalnessMap = finish; front.roughness = 1; front.metalness = 1; }
    if (normal) { front.normalMap = normal; }
    front.needsUpdate = true;
  };
  front.roughness = 0.6; front.metalness = 0; front.color.set(0x7a1520);
  root.userData.front = front;
  ctx.contact(root, "rect", 0, 0, 0, W + 0.012, H + 0.012, 0.7);
  return root;
}

// ================================================================ the closed jewel case (one for every release)
// 142 x 125 mm, 10 mm thick. The dark tray below; the hinge band on the left with its two end
// pivots; the 120 mm printed insert; the clear lid with bevelled edges, the seam between lid and
// tray and the latches at the right corners. Geometry is shared by every case; only the insert's
// texture differs. Origin: the centre of the case's underside.
export const CASE = { W: 0.142, D: 0.125, T: 0.01, INSERT: 0.12, HINGE: 0.0215 };
export function caseGeometry(keep) {
  const { W, D, T, INSERT, HINGE } = CASE;
  const TRAY = 0.0056, LID = T - TRAY;
  const tray = merge([
    { geo: slab(W, TRAY, D, 0.0012, 0.0006, 2), color: 0x0a0a0b },
    // the hinge band: ribbed clear plastic over the dark tray, two pivots at its ends
    { geo: new THREE.BoxGeometry(HINGE - 0.002, 0.0012, D - 0.006).translate(-W / 2 + HINGE / 2, TRAY + 0.0006, 0), color: 0x1b1c1e },
    ...[-1, 1].map((s) => ({ geo: new THREE.CylinderGeometry(0.0024, 0.0024, 0.012, 12).rotateX(Math.PI / 2).translate(-W / 2 + 0.0026, TRAY + 0.0008, s * (D / 2 - 0.009)), color: 0x3a3c40 })),
    ...Array.from({ length: 9 }, (_, i) => ({ geo: new THREE.BoxGeometry(0.0009, 0.0004, D - 0.03).translate(-W / 2 + 0.005 + i * 0.0016, TRAY + 0.0013, 0), color: 0x2a2c30 })),
  ]);
  const insert = new THREE.PlaneGeometry(INSERT, INSERT).rotateX(-Math.PI / 2).translate(W / 2 - INSERT / 2 - 0.0005, TRAY + 0.0016, 0);
  // the lid: bevelled clear slab; the latches; the seam
  const lid = slab(W, LID, D, 0.0016, 0.0013, 3).translate(0, TRAY, 0);
  const latches = merge([
    ...[-1, 1].map((s) => ({ geo: new THREE.BoxGeometry(0.006, 0.0014, 0.004).translate(W / 2 - 0.004, TRAY + 0.0007, s * (D / 2 - 0.004)), color: 0x9aa0a8 })),
    { geo: new THREE.BoxGeometry(W + 0.0002, 0.0005, D + 0.0002).translate(0, TRAY, 0), color: 0x050506 },
  ]);
  return { tray: keep(tray), insert: keep(insert), lid: keep(lid), latches: keep(latches), TRAY };
}
// the insert's print: the whole cover, contained and centred on square paper (never cropped)
export function coverCanvas(img, max) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const size = Math.max(64, Math.min(max, 2 ** Math.round(Math.log2(Math.max(w0, h0)))));
  const [c, g] = canvas(size, size);
  g.fillStyle = "#f4f2ee";
  g.fillRect(0, 0, size, size);
  const k = Math.min(size / w0, size / h0);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, (size - k * w0) / 2, (size - k * h0) / 2, k * w0, k * h0);
  return c;
}
// a missing cover: the title printed on the same paper
export function titleCanvas(song, size = 256) {
  const [c, g] = canvas(size, size);
  g.fillStyle = "#f1eee8"; g.fillRect(0, 0, size, size);
  g.fillStyle = "#1a1a1a"; g.textAlign = "center"; g.textBaseline = "middle";
  fitText(g, song.title.toUpperCase(), size * 0.84, size * 0.1, 800);
  g.fillText(song.title.toUpperCase(), size / 2, size * 0.46);
  fitText(g, song.artistCredit || "R4N", size * 0.7, size * 0.06, 500);
  g.fillStyle = "#555"; g.fillText(song.artistCredit || "R4N", size / 2, size * 0.58);
  return c;
}
