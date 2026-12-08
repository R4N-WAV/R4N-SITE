// R4N's desk, in three.js. One scene, one renderer, drawn only when something changes.
//
// Everything is modelled in metres: the desk top is the plane y = 0, 1.35 m wide (x) and 0.75 m
// deep (z), +z toward the visitor. A warm desk lamp at the back left lights a bright patch where
// the CDs lie; the room around it falls away into the dark.
//
// The page (js/desk/app.js) owns the catalog, the track index, the player and the history; this
// module only draws, and reports what was clicked. If it fails, the page carries on without it.
import * as THREE from "three";

const DESK_W = 1.35, DESK_D = 0.75;
const CD_R = 0.06, CD_HOLE = 0.0075, CD_T = 0.0012;
const CASE_W = 0.142, CASE_D = 0.125, CASE_BASE = 0.0062, CASE_LID = 0.0028;
const LAMP_HEAD = new THREE.Vector3(-0.25, 0.335, -0.18);
const LAMP_AIM = new THREE.Vector3(0.0, 0, 0.07);
const FOV = 40;
// the direction the visitor looks: from about (0, 0.86, 0.94) toward (0, 0, -0.03)
const VIEW_DIR = new THREE.Vector3(0, -0.86, -0.97).normalize();

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- small helpers
function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}
function tex(c, { srgb = true, repeat = false, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// a seeded random, so the desk is dressed the same way on every visit
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
// Several shapes as one geometry (one draw), each with its own colour (vertex colours).
function merge(parts) {
  const geos = parts.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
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
  return out;
}
// a cylinder from a to b
function rod(a, b, r, seg = 10) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
// remap a box's per-face UVs into regions of one texture: { px, nx, py, ny, pz, nz: [u0, v0, u1, v1] }
function boxUV(g, regions, fallback = [0, 0, 0.02, 0.02]) {
  const uv = g.attributes.uv;
  ["px", "nx", "py", "ny", "pz", "nz"].forEach((face, f) => {
    const [u0, v0, u1, v1] = regions[face] || fallback;
    for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  });
  uv.needsUpdate = true;
  return g;
}
function fitText(g, text, maxW, size, weight = 700, family = "Helvetica, Arial, sans-serif") {
  let s = size;
  do { g.font = `${weight} ${s}px ${family}`; s -= 1; } while (g.measureText(text).width > maxW && s > 6);
  return s + 1;
}
const HAND = '"Segoe Print", "Bradley Hand", "Marker Felt", "Comic Neue", "Chalkboard SE", "Patrick Hand", cursive';

// ---------------------------------------------------------------- printed things
// A song's cover as a texture, at most `max` pixels across, original proportions kept (a non-square
// cover sits centred on the square insert with paper around it).
function coverTexture(img, max) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const size = Math.min(max, Math.max(w0, h0));
  const [c, g] = canvas(size, size);
  g.fillStyle = "#f1eee8";
  g.fillRect(0, 0, size, size);
  const k = size / Math.max(w0, h0);
  g.drawImage(img, (size - w0 * k) / 2, (size - h0 * k) / 2, w0 * k, h0 * k);
  const t = tex(c);
  t.generateMipmaps = true;
  return t;
}
// The top of a disc: silver hub ring, R4N's cover cropped into the printed ring, and a white title
// band. Metal and print are told apart by the shared mask below.
function discPrint(song, size) {
  const [c, g] = canvas(size, size);
  const m = size / 2, k = m / CD_R;
  const circle = (r) => { g.beginPath(); g.arc(m, m, r * k, 0, TAU); };
  g.fillStyle = "#d9dadd"; circle(CD_R); g.fill();
  g.fillStyle = "#8a8d93"; circle(0.0165); g.fill();
  g.save();
  g.beginPath(); g.arc(m, m, 0.0585 * k, 0, TAU); g.arc(m, m, 0.0215 * k, 0, TAU, true); g.clip();
  const img = song.image;
  if (img && song.hasCover) {
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    const s = (0.0585 * 2 * k * 1.18) / Math.min(w0, h0); // a little cropped: a colour motif, not the whole cover
    g.drawImage(img, m - (w0 * s) / 2, m - (h0 * s) / 2, w0 * s, h0 * s);
  } else {
    g.fillStyle = "#ece6da"; g.fillRect(0, 0, size, size);
  }
  // the title band
  const y0 = m + 0.027 * k, y1 = m + 0.044 * k;
  g.fillStyle = "rgba(246,244,239,0.96)";
  g.fillRect(0, y0, size, y1 - y0);
  g.fillStyle = "#151515";
  g.textAlign = "center"; g.textBaseline = "middle";
  const title = song.title.toUpperCase();
  fitText(g, title, 0.075 * k, (y1 - y0) * 0.5, 800);
  g.fillText(title, m, y0 + (y1 - y0) * 0.4);
  fitText(g, song.artistCredit || "R4N", 0.06 * k, (y1 - y0) * 0.24, 500);
  g.fillStyle = "#4a4a4a";
  g.fillText(song.artistCredit || "R4N", m, y0 + (y1 - y0) * 0.8);
  g.restore();
  return tex(c);
}
// shared by every disc: R = iridescence, G = roughness, B = metalness (three.js reads these channels)
function discMask(size) {
  const [c, g] = canvas(size, size);
  const m = size / 2, k = m / CD_R;
  const ring = (r0, r1, rgb) => { g.beginPath(); g.arc(m, m, r1 * k, 0, TAU); g.arc(m, m, r0 * k, 0, TAU, true); g.fillStyle = rgb; g.fill(); };
  ring(0, CD_R, "rgb(255,30,255)");
  ring(0.0075, 0.0165, "rgb(20,90,90)");  // clear plastic hub
  ring(0.0215, 0.0585, "rgb(0,150,0)");    // matte ink
  return tex(c, { srgb: false });
}
// the jewel case's tray card: spine with the title (top half), black plastic (bottom)
function spineTexture(song) {
  const [c, g] = canvas(1024, 128);
  g.fillStyle = "#0c0c0d"; g.fillRect(0, 0, 1024, 128);
  g.fillStyle = "#efece6"; g.fillRect(0, 0, 1024, 64);
  g.fillStyle = "#121212"; g.textBaseline = "middle"; g.textAlign = "left";
  const s = `${song.title.toUpperCase()}  ·  ${song.artistCredit || "R4N"}`;
  fitText(g, s, 900, 34, 800);
  g.fillText(s, 40, 33);
  return tex(c);
}

// ---------------------------------------------------------------- the scene
export function createDesk({ canvas: el, songs, placements, zones, onPick, onHover, onProp, onContext, lowPower = false, poster = false }) {
  const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: poster });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps R4N's cover colours true
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // static props: the shadow map is redrawn only when something moves
  const maxDpr = lowPower ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070605);
  scene.fog = new THREE.Fog(0x070605, 1.45, 2.6);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 8);
  scene.add(camera);

  const disposables = [];
  const keep = (x) => (disposables.push(x), x);

  // ---------- reflections: a dark room with one warm bright patch where the lamp is ----------
  {
    const pm = new THREE.PMREMGenerator(renderer);
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x050505);
    const warm = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 11, 7.5) }));
    warm.position.set(-0.9, 1.6, -0.9);
    const cool = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.22, 0.26, 0.34), side: THREE.DoubleSide }));
    cool.position.set(1.8, 1.0, 0.6); cool.lookAt(0, 0, 0);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 2.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.2, 2.0), side: THREE.DoubleSide }));
    strip.position.set(0.2, 1.4, 1.6); strip.lookAt(0, 0, 0);
    env.add(warm, cool, strip);
    const rt = pm.fromScene(env, 0.02);
    scene.environment = keep(rt.texture);
    pm.dispose();
    [warm, cool, strip].forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
  }

  // ---------- light ----------
  const lamp = new THREE.SpotLight(0xffe2c2, 1.55, 0, 0.85, 0.8, 2);
  lamp.position.copy(LAMP_HEAD).addScaledVector(LAMP_AIM.clone().sub(LAMP_HEAD).normalize(), 0.06);
  lamp.target.position.copy(LAMP_AIM);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(lowPower ? 512 : 1024, lowPower ? 512 : 1024);
  lamp.shadow.camera.near = 0.08; lamp.shadow.camera.far = 1.4;
  lamp.shadow.bias = -0.0004; lamp.shadow.normalBias = 0.004;
  lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  scene.add(new THREE.AmbientLight(0x6b7590, 0.09)); // the room, much weaker and a little cooler
  const rim = new THREE.DirectionalLight(0x9fb2d6, 0.32); // a faint cool edge on the speaker and the gear at the back
  rim.position.set(0.9, 0.9, -1.3);
  scene.add(rim);
  // the light a lifted CD turns into: neutral, from just above the visitor's eyes, only on the CD
  const inspectLight = new THREE.SpotLight(0xfff6ec, 0, 0, 0.22, 0.6, 2);
  scene.add(inspectLight, inspectLight.target);

  // ---------- materials ----------
  const M = {
    wood: null,
    black: keep(new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.34, metalness: 0 })),
    props: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 })),
    metal: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.85 })),
    cable: keep(new THREE.MeshStandardMaterial({ color: 0x111112, roughness: 0.48, metalness: 0 })),
    lid: keep(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.07, depthWrite: false, envMapIntensity: 1.0 })),
    rim: keep(new THREE.MeshStandardMaterial({ color: 0x6d737a, roughness: 0.16, metalness: 0.1, envMapIntensity: 1.4 })),
    edge: keep(new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.3, metalness: 0.6 })),
  };

  // ---------- the desk ----------
  {
    const [c, g] = canvas(2048, 1024);
    const r = rng(7);
    g.fillStyle = "#3a2618"; g.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 900; i++) { // grain along the boards
      const y = r() * 1024, a = 0.05 + r() * 0.12;
      g.strokeStyle = r() < 0.5 ? `rgba(18,9,4,${a})` : `rgba(120,80,48,${a * 0.6})`;
      g.lineWidth = 0.6 + r() * 2.4;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= 2048; x += 64) g.lineTo(x, y + Math.sin(x * 0.004 + i) * 6 + (r() - 0.5) * 3);
      g.stroke();
    }
    for (let b = 1; b < 4; b++) { g.fillStyle = "rgba(8,4,2,0.55)"; g.fillRect(0, b * 256 - 1, 2048, 2); } // board seams
    const grad = g.createRadialGradient(900, 560, 60, 900, 560, 1300); // years of hands at the front
    grad.addColorStop(0, "rgba(255,230,200,0.05)"); grad.addColorStop(1, "rgba(0,0,0,0.18)");
    g.fillStyle = grad; g.fillRect(0, 0, 2048, 1024);
    M.wood = keep(new THREE.MeshStandardMaterial({ map: keep(tex(c, { aniso: 8 })), roughness: 0.52, metalness: 0 }));
    const top = new THREE.Mesh(keep(new THREE.BoxGeometry(DESK_W + 0.4, 0.03, DESK_D + 0.4)), M.wood);
    top.position.set(0, -0.015, 0.0); // runs on under the visitor's arms, out of frame
    top.receiveShadow = true;
    scene.add(top);
    const wall = new THREE.Mesh(keep(new THREE.PlaneGeometry(4, 2)), keep(new THREE.MeshStandardMaterial({ color: 0x2b2622, roughness: 0.95 })));
    wall.position.set(0, 0.8, -0.56);
    wall.receiveShadow = true;
    scene.add(wall);
  }

  const occluders = []; // opaque props: a click on one never reaches a CD behind it
  const casts = (m, receive = true) => { m.castShadow = true; m.receiveShadow = receive; return m; };

  // ---------- the lamp (rear left) ----------
  {
    const base = new THREE.Vector3(-0.44, 0, -0.27);
    const elbow = new THREE.Vector3(-0.42, 0.31, -0.33);
    const dir = LAMP_AIM.clone().sub(LAMP_HEAD).normalize();
    const metal = merge([
      { geo: new THREE.CylinderGeometry(0.068, 0.074, 0.018, 40).translate(base.x, 0.009, base.z), color: 0x2a2826 },
      { geo: rod(base.clone().setY(0.018), elbow, 0.0065), color: 0x8a8378 },
      { geo: rod(elbow, LAMP_HEAD, 0.0058), color: 0x8a8378 },
      { geo: new THREE.SphereGeometry(0.013, 12, 8).translate(elbow.x, elbow.y, elbow.z), color: 0x3a3632 },
      { geo: new THREE.SphereGeometry(0.012, 12, 8).translate(LAMP_HEAD.x, LAMP_HEAD.y, LAMP_HEAD.z), color: 0x3a3632 },
      { geo: rod(elbow.clone().add(new THREE.Vector3(0.02, -0.02, 0)), base.clone().setY(0.12).add(new THREE.Vector3(0.03, 0, 0)), 0.0014, 6), color: 0x6d675e }, // spring
    ]);
    const arm = casts(new THREE.Mesh(keep(metal), M.metal));
    scene.add(arm);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    const shadeGeo = keep(new THREE.CylinderGeometry(0.022, 0.07, 0.1, 32, 1, true));
    const shadeAt = LAMP_HEAD.clone().addScaledVector(dir, 0.05);
    const shade = casts(new THREE.Mesh(shadeGeo, keep(new THREE.MeshStandardMaterial({ color: 0x2c2f2a, roughness: 0.4, metalness: 0.6, side: THREE.FrontSide }))));
    shade.position.copy(shadeAt); shade.quaternion.copy(q);
    const inner = new THREE.Mesh(shadeGeo, keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.25, 0.85), side: THREE.BackSide })));
    inner.position.copy(shadeAt); inner.quaternion.copy(q);
    const cap = casts(new THREE.Mesh(keep(new THREE.CircleGeometry(0.022, 24)), shade.material));
    cap.position.copy(LAMP_HEAD); cap.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().negate()));
    const bulb = new THREE.Mesh(keep(new THREE.SphereGeometry(0.02, 20, 12)), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.4, 2.5) })));
    bulb.position.copy(LAMP_HEAD).addScaledVector(dir, 0.062);
    scene.add(shade, inner, cap, bulb);
    occluders.push(arm, shade);
  }

  // ---------- a speaker in the dark (rear left) ----------
  {
    const g = merge([
      { geo: new THREE.BoxGeometry(0.17, 0.27, 0.19), color: 0x141414 },
      { geo: new THREE.CylinderGeometry(0.058, 0.06, 0.012, 32).rotateX(Math.PI / 2).translate(0, -0.04, 0.096), color: 0x1d1d1d },
      { geo: new THREE.TorusGeometry(0.06, 0.004, 8, 40).translate(0, -0.04, 0.1), color: 0x34342f },
      { geo: new THREE.CylinderGeometry(0.018, 0.018, 0.01, 20).rotateX(Math.PI / 2).translate(0, 0.07, 0.097), color: 0x2a2a2a },
    ]);
    const sp = casts(new THREE.Mesh(keep(g), M.props));
    sp.position.set(-0.6, 0.135, -0.36); sp.rotation.y = 0.32;
    const sp2 = casts(new THREE.Mesh(sp.geometry, M.props)); // its pair, far right in the dark
    sp2.position.set(0.66, 0.135, -0.37); sp2.rotation.y = -0.34;
    scene.add(sp, sp2);
    occluders.push(sp, sp2);
    // a mug, gone cold
    const mug = casts(new THREE.Mesh(keep(merge([
      { geo: new THREE.CylinderGeometry(0.042, 0.04, 0.095, 28, 1, true).translate(0, 0.0475, 0), color: 0x6e6a62 },
      { geo: new THREE.CylinderGeometry(0.04, 0.04, 0.004, 28).translate(0, 0.002, 0), color: 0x6e6a62 },
      { geo: new THREE.CircleGeometry(0.038, 28).rotateX(-Math.PI / 2).translate(0, 0.075, 0), color: 0x1d120b },
      { geo: new THREE.TorusGeometry(0.024, 0.006, 8, 20, Math.PI).rotateZ(-Math.PI / 2).translate(0.045, 0.05, 0), color: 0x6e6a62 },
    ])), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, envMapIntensity: 0.4, side: THREE.DoubleSide }))));
    mug.position.set(0.6, 0, -0.08); mug.rotation.y = 2.4;
    scene.add(mug);
    occluders.push(mug);
  }

  // ---------- a small MIDI keyboard at the back ----------
  {
    const kb = new THREE.Group();
    kb.position.set(-0.13, 0, -0.33); kb.rotation.y = 0.03;
    const body = casts(new THREE.Mesh(keep(merge([
      { geo: new THREE.BoxGeometry(0.4, 0.028, 0.15).translate(0, 0.014, 0), color: 0x1b1b1c },
      ...[0, 1, 2, 3].map((i) => ({ geo: new THREE.CylinderGeometry(0.007, 0.007, 0.01, 14).translate(-0.15 + i * 0.03, 0.033, -0.045), color: 0x77736b })),
    ])), M.props));
    kb.add(body);
    const n = 15, w = 0.024;
    const white = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(w - 0.0015, 0.008, 0.085)), keep(new THREE.MeshStandardMaterial({ color: 0xd8d3c8, roughness: 0.45 })), n);
    const black = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(0.013, 0.012, 0.05)), M.black, 10);
    const mx = new THREE.Matrix4();
    for (let i = 0; i < n; i++) white.setMatrixAt(i, mx.makeTranslation(-0.18 + i * w + w / 2, 0.032, 0.025));
    let b = 0;
    for (let i = 0; i < n - 1; i++) if (![2, 6, 9, 13].includes(i)) b < 10 && black.setMatrixAt(b++, mx.makeTranslation(-0.18 + (i + 1) * w, 0.038, 0.008));
    black.count = b;
    [white, black].forEach((m) => { m.castShadow = true; m.receiveShadow = true; kb.add(m); });
    scene.add(kb);
    occluders.push(body);
  }

  // ---------- the audio interface (rear right), with R4N's name on a strip of tape ----------
  let ledMat;
  const iface = new THREE.Group();
  {
    iface.position.set(0.38, 0, -0.24); iface.rotation.y = -0.2;
    const [c, g] = canvas(1024, 512);
    g.fillStyle = "#26272a"; g.fillRect(0, 0, 1024, 512);
    // top plate (y 0 … 300): knobs' legends
    g.fillStyle = "rgba(225,222,214,0.75)"; g.font = "600 22px Helvetica, Arial, sans-serif"; g.textAlign = "center";
    [["INPUT 1", 180], ["INPUT 2", 400], ["MONITOR", 760]].forEach(([s, x]) => g.fillText(s, x, 262));
    g.font = "600 17px Helvetica, Arial, sans-serif";
    [["48V", 590, 60], ["DIRECT", 590, 130]].forEach(([s, x, y]) => g.fillText(s, x, y));
    g.strokeStyle = "rgba(225,222,214,0.35)"; g.lineWidth = 2;
    [180, 400].forEach((x) => { g.beginPath(); g.arc(x, 140, 92, 0.75 * Math.PI, 2.25 * Math.PI); g.stroke(); });
    g.beginPath(); g.arc(760, 140, 118, 0.75 * Math.PI, 2.25 * Math.PI); g.stroke();
    // front panel (y 320 … 512): two combo inputs, a headphone out
    g.fillStyle = "#1e1f21"; g.fillRect(0, 320, 1024, 192);
    const jack = (x, r) => { g.fillStyle = "#0b0b0c"; g.beginPath(); g.arc(x, 416, r, 0, TAU); g.fill(); g.strokeStyle = "#55565a"; g.lineWidth = 4; g.stroke(); g.fillStyle = "#050505"; g.beginPath(); g.arc(x, 416, r * 0.38, 0, TAU); g.fill(); };
    jack(150, 62); jack(330, 62); jack(860, 30);
    g.fillStyle = "rgba(225,222,214,0.6)"; g.font = "600 18px Helvetica, Arial, sans-serif";
    g.fillText("1", 150, 500); g.fillText("2", 330, 500); g.fillText("PHONES", 860, 486);
    const atlas = keep(tex(c, { aniso: 8 }));
    const geo = boxUV(new THREE.BoxGeometry(0.2, 0.046, 0.13), { py: [0, 0.42, 1, 1], pz: [0, 0, 1, 0.37] });
    geo.translate(0, 0.023, 0);
    const body = casts(new THREE.Mesh(keep(geo), keep(new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.42, metalness: 0.35 }))));
    iface.add(body);
    // knobs: knurled metal with a fine bright ring catching the lamp
    const kx = (u) => -0.1 + u * 0.2, kz = (v) => -0.065 + (v / 300) * 0.13 * 0.75;
    const knobs = merge([
      ...[[180, 0.011], [400, 0.011], [760, 0.016]].flatMap(([u, r]) => {
        const x = kx(u / 1024), z = kz(140);
        return [
          { geo: new THREE.CylinderGeometry(r, r * 1.08, 0.014, 28).translate(x, 0.053, z), color: 0x9a968e },
          { geo: new THREE.BoxGeometry(0.0012, 0.0008, r * 0.8).translate(x, 0.0605, z - r * 0.45), color: 0xf4f0e6 },
        ];
      }),
    ]);
    iface.add(casts(new THREE.Mesh(keep(knobs), M.metal)));
    const ringGeo = merge([[180, 0.011], [400, 0.011], [760, 0.016]].map(([u, r]) => ({ geo: new THREE.TorusGeometry(r * 1.02, 0.0009, 6, 40).rotateX(Math.PI / 2).translate(kx(u / 1024), 0.0602, kz(140)), color: 0xffffff })));
    iface.add(new THREE.Mesh(keep(ringGeo), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 1, envMapIntensity: 2.5 }))));
    ledMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 0.35) }));
    const led = new THREE.Mesh(keep(new THREE.CircleGeometry(0.0022, 12).rotateX(-Math.PI / 2)), ledMat);
    led.position.set(kx(590 / 1024) + 0.012, 0.0463, kz(60) - 0.004);
    iface.add(led);
    // masking tape across the front edge, R4N written on it
    const [tc, tg] = canvas(512, 128);
    tg.fillStyle = "#dccfa9"; tg.fillRect(0, 0, 512, 128);
    const r = rng(3);
    for (let i = 0; i < 400; i++) { tg.fillStyle = `rgba(${r() < 0.5 ? "120,100,60" : "255,250,230"},${r() * 0.08})`; tg.fillRect(r() * 512, r() * 128, 2 + r() * 8, 1 + r() * 2); }
    tg.clearRect(0, 0, 6, 128); tg.clearRect(506, 0, 6, 128);
    const tapeTex = keep(tex(tc));
    const tape = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.075, 0.019).rotateX(-Math.PI / 2)), keep(new THREE.MeshStandardMaterial({ map: tapeTex, roughness: 0.8, transparent: true, alphaTest: 0.5 })));
    tape.position.set(-0.035, 0.0465, 0.047); tape.rotation.y = 0.035;
    tape.receiveShadow = true;
    iface.add(tape);
    tape.userData.paint = (logo) => { // the logo file is white: ink it dark onto the tape
      const [lc, lg] = canvas(logo.naturalWidth, logo.naturalHeight);
      lg.drawImage(logo, 0, 0); lg.globalCompositeOperation = "source-in"; lg.fillStyle = "#17130f"; lg.fillRect(0, 0, lc.width, lc.height);
      const h = 96, w = (h * lc.width) / lc.height;
      tg.save(); tg.translate(256, 64); tg.rotate(-0.04); tg.globalAlpha = 0.9; tg.drawImage(lc, -w / 2, -h / 2, w, h); tg.restore();
      tapeTex.needsUpdate = true;
      invalidate();
    };
    const logo = new Image();
    logo.onload = () => tape.userData.paint(logo);
    logo.src = new URL("../../assets/logo-white.png", import.meta.url).href;
    scene.add(iface);
    occluders.push(body);
  }

  // ---------- headphones, just taken off; their cable runs to the interface ----------
  const phones = new THREE.Group();
  {
    phones.position.set(0.16, 0, -0.18); phones.rotation.y = 0.55;
    const parts = [
      { geo: new THREE.TorusGeometry(0.085, 0.0085, 10, 40, Math.PI).rotateX(-Math.PI / 2 + 0.2).translate(0, 0.012, 0), color: 0x151515 },
      { geo: new THREE.TorusGeometry(0.079, 0.004, 6, 40, Math.PI).rotateX(-Math.PI / 2 + 0.2).translate(0, 0.02, 0), color: 0x55524c },
    ];
    for (const s of [-1, 1]) {
      parts.push({ geo: new THREE.CylinderGeometry(0.042, 0.04, 0.03, 28).translate(s * 0.085, 0.017, 0.006), color: 0x191919 });
      parts.push({ geo: new THREE.CylinderGeometry(0.03, 0.03, 0.002, 24).translate(s * 0.085, 0.033, 0.006), color: 0x2c2c2c });
    }
    const body = casts(new THREE.Mesh(keep(merge(parts)), M.props));
    phones.add(body);
    const pads = new THREE.InstancedMesh(keep(new THREE.TorusGeometry(0.031, 0.011, 8, 24).rotateX(Math.PI / 2)), keep(new THREE.MeshStandardMaterial({ color: 0x1f1d1b, roughness: 0.85 })), 2);
    const mx = new THREE.Matrix4();
    pads.setMatrixAt(0, mx.makeTranslation(-0.085, 0.004, 0.006));
    pads.setMatrixAt(1, mx.makeTranslation(0.085, 0.004, 0.006));
    phones.add(pads);
    scene.add(phones);
    occluders.push(body);
  }

  // ---------- paper: the notebook (front left) with the track list, a contact card (front right) ----------
  const notebook = new THREE.Group();
  const notebookPage = canvas(1024, 1024);
  {
    notebook.position.set(-0.56, 0, 0.25); notebook.rotation.y = 0.14;
    const [c, g] = notebookPage;
    const geo = boxUV(new THREE.BoxGeometry(0.21, 0.012, 0.27), { py: [0, 0, 1, 1] }, [0.99, 0.99, 1, 1]);
    geo.translate(0, 0.006, 0);
    const mat = keep(new THREE.MeshStandardMaterial({ map: keep(tex(c, { aniso: 8 })), roughness: 0.85 }));
    const book = casts(new THREE.Mesh(keep(geo), mat));
    book.userData.prop = "notebook";
    notebook.add(book);
    const rings = merge(Array.from({ length: 11 }, (_, i) => ({ geo: new THREE.TorusGeometry(0.007, 0.0012, 6, 14).rotateY(Math.PI / 2).translate(-0.106, 0.012, -0.12 + i * 0.024), color: 0x9a968f })));
    notebook.add(casts(new THREE.Mesh(keep(rings), M.metal)));
    scene.add(notebook);
    occluders.push(book);
  }
  function paintNotebook() {
    const [c, g] = notebookPage;
    g.fillStyle = "#e9e3d3"; g.fillRect(0, 0, 1024, 1024);
    g.fillStyle = "#cfc6b0"; g.fillRect(1014, 0, 10, 1024); g.fillRect(0, 1014, 1024, 10); // page edges, also the sides
    g.strokeStyle = "rgba(90,120,160,0.28)"; g.lineWidth = 2;
    for (let y = 120; y < 1000; y += 48) { g.beginPath(); g.moveTo(60, y); g.lineTo(1000, y); g.stroke(); }
    g.strokeStyle = "rgba(190,70,70,0.3)"; g.beginPath(); g.moveTo(150, 0); g.lineTo(150, 1024); g.stroke();
    g.fillStyle = "#1d2433"; g.textBaseline = "alphabetic";
    g.font = `700 54px ${HAND}`;
    g.fillText("tracks", 180, 102);
    const r = rng(11);
    songs.slice(0, 16).forEach((s, i) => {
      g.save(); g.translate(180 + r() * 10, 166 + i * 48); g.rotate((r() - 0.5) * 0.02);
      fitText(g, s.title.toLowerCase(), 760, 38, 400, HAND);
      g.fillText(s.title.toLowerCase(), 0, 0);
      g.restore();
    });
    // a few working notes in pencil
    g.fillStyle = "rgba(60,60,64,0.75)"; g.font = `400 34px ${HAND}`;
    const y0 = 166 + Math.min(16, songs.length) * 48 + 60;
    ["bounce stems", "vox — comp", "check low end ✓"].forEach((t, i) => { if (y0 + i * 48 < 990) g.fillText(t, 200, y0 + i * 48); });
    notebook.children[0].material.map.needsUpdate = true;
  }
  paintNotebook();

  const card = new THREE.Group();
  const cardCanvas = canvas(1024, 640);
  {
    card.position.set(0.52, 0.0005, 0.3); card.rotation.y = -0.24;
    const geo = boxUV(new THREE.BoxGeometry(0.089, 0.0008, 0.056), { py: [0, 0, 1, 1] }, [0.99, 0.99, 1, 1]);
    const m = casts(new THREE.Mesh(keep(geo), keep(new THREE.MeshStandardMaterial({ map: keep(tex(cardCanvas[0], { aniso: 8 })), roughness: 0.7 }))), true);
    m.userData.prop = "card";
    card.add(m);
    scene.add(card);
    occluders.push(m);
  }
  function paintCard(lines) {
    const [c, g] = cardCanvas;
    g.fillStyle = "#f2efe8"; g.fillRect(0, 0, 1024, 640);
    g.fillStyle = "#121212"; g.textAlign = "left"; g.textBaseline = "alphabetic";
    g.font = '700 150px "Cinzel", Georgia, serif'; g.fillText("R4N", 70, 220);
    g.font = "500 44px ui-monospace, Menlo, Consolas, monospace";
    lines.forEach((l, i) => g.fillText(l, 76, 380 + i * 70));
    card.children[0].material.map.needsUpdate = true;
    invalidate();
  }

  // ---------- small things: a pencil, a pick, the paper sleeve ----------
  {
    const pencil = merge([
      { geo: new THREE.CylinderGeometry(0.0038, 0.0038, 0.16, 6).rotateZ(Math.PI / 2), color: 0x2d4a3a },
      { geo: new THREE.CylinderGeometry(0.0038, 0.0012, 0.016, 6).rotateZ(-Math.PI / 2).translate(0.088, 0, 0), color: 0xd9b98c },
      { geo: new THREE.CylinderGeometry(0.0012, 0.0002, 0.005, 6).rotateZ(-Math.PI / 2).translate(0.0985, 0, 0), color: 0x2a2a2a },
      { geo: new THREE.CylinderGeometry(0.0041, 0.0041, 0.01, 10).rotateZ(Math.PI / 2).translate(-0.085, 0, 0), color: 0xa8a49a },
    ]);
    const p = casts(new THREE.Mesh(keep(pencil), M.props));
    p.position.set(-0.27, 0.0038, 0.31); p.rotation.y = 0.75;
    scene.add(p);
    const s = new THREE.Shape();
    s.moveTo(0, -0.016); s.quadraticCurveTo(0.017, 0.004, 0.011, 0.012); s.quadraticCurveTo(0, 0.019, -0.011, 0.012); s.quadraticCurveTo(-0.017, 0.004, 0, -0.016);
    const pickGeo = new THREE.ExtrudeGeometry(s, { depth: 0.0008, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2);
    const pk = casts(new THREE.Mesh(keep(pickGeo), keep(new THREE.MeshStandardMaterial({ color: 0x8c2a1c, roughness: 0.3 }))));
    pk.position.set(0.1, 0.0002, 0.3); pk.rotation.y = 2.2;
    scene.add(pk);
  }

  // ---------- cables: headphones to the interface; a coiled lead curling round the notebook ----------
  {
    const ifaceJack = new THREE.Vector3(0.43, 0, 0).applyEuler(new THREE.Euler(0, 0, 0)); // filled below
    iface.updateMatrixWorld(true); phones.updateMatrixWorld(true); notebook.updateMatrixWorld(true);
    const phonesOut = iface.localToWorld(new THREE.Vector3(-0.1 + (860 / 1024) * 0.2, 0.023, 0.08));
    ifaceJack.copy(iface.localToWorld(new THREE.Vector3(-0.1 + (860 / 1024) * 0.2, 0.023, 0.066)));
    const cup = phones.localToWorld(new THREE.Vector3(0.09, 0.006, 0.05));
    const lift = (v, y) => v.clone().setY(y);
    const hp = new THREE.CatmullRomCurve3([
      cup, lift(cup, 0.004).add(new THREE.Vector3(0.03, 0, 0.06)),
      new THREE.Vector3(0.33, 0.003, 0.0), new THREE.Vector3(0.5, 0.003, -0.02),
      new THREE.Vector3(0.53, 0.004, -0.11), lift(phonesOut, 0.01).add(new THREE.Vector3(0.0, 0, 0.03)), phonesOut,
    ]);
    const nbCorner = notebook.localToWorld(new THREE.Vector3(0.105, 0.0, -0.135));
    const coil = [];
    coil.push(new THREE.Vector3(-0.8, 0.003, 0.08));
    coil.push(new THREE.Vector3(-0.62, 0.003, 0.1));
    coil.push(nbCorner.clone().add(new THREE.Vector3(-0.03, 0.004, -0.03)));
    coil.push(nbCorner.clone().add(new THREE.Vector3(0.02, 0.006, -0.012)));
    coil.push(nbCorner.clone().add(new THREE.Vector3(0.028, 0.008, 0.04)));
    for (let i = 0; i < 9; i++) { // loose loops lying on the desk and the notebook's edge
      const a = i * 0.9;
      coil.push(new THREE.Vector3(-0.38 + Math.cos(a) * 0.05 - i * 0.006, 0.003 + (i % 3) * 0.003, 0.31 + Math.sin(a) * 0.035));
    }
    coil.push(new THREE.Vector3(-0.33, 0.003, 0.42), new THREE.Vector3(-0.3, 0.003, 0.6));
    const lead = new THREE.CatmullRomCurve3(coil);
    const plug = rod(phonesOut.clone().add(new THREE.Vector3(0, 0, 0.0)), phonesOut.clone().add(iface.localToWorld(new THREE.Vector3(0, 0, 1)).sub(iface.position).normalize().multiplyScalar(0.035)), 0.0045, 12);
    const g = merge([
      { geo: new THREE.TubeGeometry(hp, 160, 0.0022, 5), color: 0x121212 },
      { geo: new THREE.TubeGeometry(lead, 260, 0.003, 5), color: 0x161616 },
      { geo: plug, color: 0x8d8a82 },
    ]);
    const cables = casts(new THREE.Mesh(keep(g), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 }))));
    scene.add(cables);
  }

  // ---------- contact darkening: soft shadows right under things ----------
  const shadowTex = {
    round: keep(tex((() => { const [c, g] = canvas(128, 128); const gr = g.createRadialGradient(64, 64, 34, 64, 64, 64); gr.addColorStop(0, "rgba(0,0,0,0.62)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return c; })(), { srgb: false })),
    rect: keep(tex((() => { const [c, g] = canvas(128, 128); g.filter = "blur(9px)"; g.fillStyle = "rgba(0,0,0,0.7)"; g.fillRect(20, 20, 88, 88); return c; })(), { srgb: false })),
  };
  const contact = {};
  for (const kind of ["round", "rect"]) {
    const m = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), keep(new THREE.MeshBasicMaterial({ map: shadowTex[kind], transparent: true, depthWrite: false, color: 0x000000, opacity: 1, alphaMap: shadowTex[kind] })), 32);
    m.count = 0; m.renderOrder = 1; m.frustumCulled = false;
    scene.add(m);
    contact[kind] = m;
  }
  const addContact = (kind, x, z, yaw, sx, sz) => {
    const m = contact[kind], i = m.count++;
    const mx = new THREE.Matrix4().compose(new THREE.Vector3(x, 0.0003, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(sx, 1, sz));
    m.setMatrixAt(i, mx);
    m.instanceMatrix.needsUpdate = true;
    return { kind, i, mx };
  };
  addContact("rect", notebook.position.x, notebook.position.z, notebook.rotation.y, 0.25, 0.31);
  addContact("rect", iface.position.x, iface.position.z, iface.rotation.y, 0.24, 0.17);
  addContact("rect", -0.13, -0.33, 0.03, 0.45, 0.19);
  addContact("round", -0.44, -0.27, 0, 0.2, 0.2);
  addContact("rect", card.position.x, card.position.z, card.rotation.y, 0.1, 0.07);
  addContact("round", 0.6, -0.08, 0, 0.13, 0.13);

  // ---------- the CDs ----------
  const geo = {
    discTop: keep(new THREE.RingGeometry(CD_HOLE, CD_R, 72, 1).rotateX(-Math.PI / 2).translate(0, CD_T, 0)),
    discEdge: keep(new THREE.CylinderGeometry(CD_R, CD_R, CD_T, 72, 1, true).translate(0, CD_T / 2, 0)),
    caseBase: keep(boxUV(new THREE.BoxGeometry(CASE_W, CASE_BASE, CASE_D), { px: [0, 0.5, 1, 1], nx: [0, 0.5, 1, 1] }, [0.0, 0.0, 0.05, 0.3]).translate(0, CASE_BASE / 2, 0)),
    insert: keep(new THREE.PlaneGeometry(0.12, 0.12).rotateX(-Math.PI / 2)),
    lid: keep(new THREE.BoxGeometry(CASE_W, CASE_LID - 0.0008, CASE_D)),
    rim: null,
  };
  geo.rim = keep(merge([
    { geo: new THREE.BoxGeometry(CASE_W, CASE_LID, 0.0025).translate(0, 0, CASE_D / 2 - 0.00125) },
    { geo: new THREE.BoxGeometry(CASE_W, CASE_LID, 0.0025).translate(0, 0, -CASE_D / 2 + 0.00125) },
    { geo: new THREE.BoxGeometry(0.0035, CASE_LID, CASE_D).translate(CASE_W / 2 - 0.00175, 0, 0) },
    { geo: new THREE.BoxGeometry(0.006, CASE_LID + 0.001, CASE_D - 0.01).translate(-CASE_W / 2 + 0.003, 0, 0) }, // the hinge side
    { geo: new THREE.CylinderGeometry(0.0022, 0.0022, 0.016, 10).rotateX(Math.PI / 2).translate(-CASE_W / 2 + 0.001, -CASE_LID / 2, CASE_D / 2 - 0.012) },
    { geo: new THREE.CylinderGeometry(0.0022, 0.0022, 0.016, 10).rotateX(Math.PI / 2).translate(-CASE_W / 2 + 0.001, -CASE_LID / 2, -CASE_D / 2 + 0.012) },
  ]));
  const mask = keep(discMask(lowPower ? 512 : 1024));
  const items = new Map(); // songId -> { group, rest, lift, hover, ... }
  const pickables = [];

  function buildDisc(song) {
    const print = keep(discPrint(song, lowPower ? 512 : 1024));
    const mat = keep(new THREE.MeshPhysicalMaterial({
      map: print, metalness: 1, roughness: 1, roughnessMap: mask, metalnessMap: mask,
      iridescence: 0.45, iridescenceMap: mask, iridescenceIOR: 1.4, iridescenceThicknessRange: [260, 420],
      envMapIntensity: 1.0,
    }));
    const g = new THREE.Group();
    const top = new THREE.Mesh(geo.discTop, mat);
    const edge = new THREE.Mesh(geo.discEdge, M.edge);
    top.receiveShadow = true;
    g.add(top, edge);
    g.userData.textures = [print];
    return g;
  }
  function buildCase(song, presentation) {
    const g = new THREE.Group();
    const spine = keep(spineTexture(song));
    const base = new THREE.Mesh(geo.caseBase, keep(new THREE.MeshStandardMaterial({ map: spine, roughness: 0.32 })));
    casts(base);
    g.add(base);
    const hinge = new THREE.Group();
    hinge.position.set(-CASE_W / 2, CASE_BASE, 0);
    g.add(hinge);
    const cover = new THREE.Mesh(geo.insert, keep(new THREE.MeshStandardMaterial({ map: song.coverTex, color: 0xd6d6d6, roughness: 0.6, envMapIntensity: 0.5 })));
    cover.position.set(CASE_W / 2 + 0.008, 0.0007, 0);
    cover.receiveShadow = true;
    const lid = new THREE.Mesh(geo.lid, M.lid);
    lid.position.set(CASE_W / 2, CASE_LID / 2 + 0.0004, 0);
    lid.renderOrder = 2;
    const rimM = new THREE.Mesh(geo.rim, M.rim);
    rimM.position.set(CASE_W / 2, CASE_LID / 2 + 0.0002, 0);
    casts(rimM);
    hinge.add(cover, lid, rimM);
    let disc = null;
    if (presentation === "open-case") {
      hinge.rotation.z = 0.62;
      // the disc slides half out of the open case, its far side resting on the desk
      disc = buildDisc(song);
      disc.position.set(0.05, CASE_BASE - 0.0002, 0.006);
      disc.rotation.z = -0.07;
      g.add(disc);
    }
    g.userData = { hinge, cover, disc, base };
    return g;
  }

  // a texture per cover, small on the desk; a larger one only for the CD being looked at
  const coverSize = lowPower ? 512 : 768;
  for (const song of songs) song.coverTex = song.image ? keep(coverTexture(song.image, coverSize)) : null;

  for (const song of songs) {
    const p = placements.get(song.id);
    const isCase = p.presentation !== "loose";
    const obj = isCase ? buildCase(song, p.presentation) : buildDisc(song);
    const y = p.y || 0;
    obj.position.set(p.x, y, p.z);
    obj.rotation.y = p.yawRad;
    obj.traverse((o) => { if (o.isMesh) { o.userData.songId = song.id; pickables.push(o); } });
    scene.add(obj);
    if (p.presentation === "loose" && p.slot === "s2") { // a light paper sleeve under this one
      const [c, g2] = canvas(256, 256);
      g2.fillStyle = "#efebe2"; g2.fillRect(0, 0, 256, 256);
      g2.fillStyle = "rgba(255,255,255,0.5)"; g2.beginPath(); g2.arc(128, 128, 92, 0, TAU); g2.fill();
      g2.strokeStyle = "rgba(120,110,95,0.35)"; g2.lineWidth = 2; g2.beginPath(); g2.arc(128, 128, 92, 0, TAU); g2.stroke();
      const sl = new THREE.Mesh(keep(new THREE.BoxGeometry(0.126, 0.0006, 0.126)), keep(new THREE.MeshStandardMaterial({ map: keep(tex(c)), roughness: 0.9 })));
      sl.position.set(p.x + 0.035, 0.0003, p.z - 0.02); sl.rotation.y = p.yawRad + 0.42;
      sl.receiveShadow = true;
      scene.add(sl);
      obj.position.y = 0.0007;
      addContact("rect", sl.position.x, sl.position.z, sl.rotation.y, 0.14, 0.14);
    }
    const shadow = isCase
      ? addContact("rect", p.x, p.z, p.yawRad, CASE_W * 1.18, CASE_D * 1.2)
      : addContact("round", p.x, p.z, 0, CD_R * 2.5, CD_R * 2.5);
    items.set(song.id, {
      song, obj, placement: p, isCase, shadow,
      rest: { pos: obj.position.clone(), quat: obj.quaternion.clone() },
      lift: 0, liftFrom: 0, liftTo: 0, liftT0: 0, hover: 0, hoverTo: 0,
      hingeRest: isCase ? obj.userData.hinge.rotation.z : 0,
    });
  }
  renderer.shadowMap.needsUpdate = true;

  // ================================================================ camera and layout
  let W = 1, H = 1;
  // safe area in CSS px, set by the page: room taken by the header, the bottom bar, an open sheet
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let view = { kind: "overview", zoneId: null, inspectId: null };
  const cam = { pos: new THREE.Vector3(0, 0.86, 0.94), quat: new THREE.Quaternion(), off: { x: 0, y: 0 } };
  let camTween = null;
  let inspecting = null; // songId
  let reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function zoneBox(zoneId) {
    // the zone's CDs (their full footprint), with some of the desk around them
    const pts = [];
    for (const it of items.values()) {
      if (it.placement.zoneId !== zoneId) continue;
      const r = it.isCase ? 0.1 : 0.068;
      pts.push([it.placement.x - r, it.placement.z - r], [it.placement.x + r, it.placement.z + r]);
    }
    if (!pts.length) { const z = zones.find((q) => q.id === zoneId) || zones[0]; pts.push([z.x0, -0.1], [z.x1, 0.25]); }
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    return { x0: Math.min(...xs) - 0.03, x1: Math.max(...xs) + 0.03, z0: Math.min(Math.min(...zs) - 0.05, -0.3), z1: Math.max(Math.max(...zs) + 0.04, 0.34), y1: 0.02 };
  }
  const OVERVIEW_BOX = { x0: -0.46, x1: 0.46, z0: -0.27, z1: 0.3, y1: 0.05, extra: [LAMP_HEAD.clone().add(new THREE.Vector3(0, 0.04, 0))] };

  // How far back the camera must stand, looking along VIEW_DIR at the box's centre, for every
  // corner to fit in the usable part of the screen (fractions u, v), and where it then stands.
  function fitPose(box, u, v) {
    const target = new THREE.Vector3((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2);
    const back = VIEW_DIR.clone().negate();
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), back).normalize();
    const up = new THREE.Vector3().crossVectors(back, right);
    const aspect = W / H;
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tanH = aspect * tanV;
    let D = 0.2;
    const pts = [];
    for (const x of [box.x0, box.x1]) for (const y of [0, box.y1]) for (const z of [box.z0, box.z1]) pts.push(new THREE.Vector3(x, y, z));
    for (const e of box.extra || []) pts.push(e.clone());
    for (const p0 of pts) {
      const p = p0.sub(target);
      const xi = p.dot(right), yi = p.dot(up), zi = p.dot(back);
      D = Math.max(D, zi + Math.max(Math.abs(xi) / (u * tanH), Math.abs(yi) / (v * tanV)));
    }
    const pos = target.clone().addScaledVector(back, D);
    const m = new THREE.Matrix4().lookAt(pos, target, new THREE.Vector3(0, 1, 0));
    return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(m), target, D };
  }
  function usable() {
    const w = Math.max(1, W - insets.left - insets.right), h = Math.max(1, H - insets.top - insets.bottom);
    // projection centre moved into the middle of the free rectangle
    const off = { x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 };
    return { u: (w / W) * 0.94, v: (h / H) * 0.92, off };
  }
  function poseFor(v) {
    const { u, v: vv, off } = usable();
    if (v.kind === "zone") {
      const p = fitPose(zoneBox(v.zoneId), u, vv);
      return { ...p, off };
    }
    // the whole desk: stay at the authored seat when it already fits, never further than needed
    const p = fitPose(OVERVIEW_BOX, u, vv);
    return { ...p, off };
  }
  function applyCamera() {
    camera.position.copy(cam.pos);
    camera.quaternion.copy(cam.quat);
    camera.aspect = W / H;
    if (Math.abs(cam.off.x) > 0.5 || Math.abs(cam.off.y) > 0.5) camera.setViewOffset(W, H, cam.off.x, cam.off.y, W, H);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
  function goTo(v, instant = false) {
    view = { ...view, ...v };
    const to = poseFor(view);
    if (instant || reduced) {
      camTween = null;
      cam.pos.copy(to.pos); cam.quat.copy(to.quat); cam.off = { ...to.off };
    } else {
      // a newer move cancels the old one and starts from wherever the camera is now
      camTween = { t0: performance.now(), dur: 820, from: { pos: cam.pos.clone(), quat: cam.quat.clone(), off: { ...cam.off } }, to };
    }
    invalidate();
  }

  // ---------- where a lifted CD floats: in front of the camera, centred in the free rectangle ----------
  const tmpM = new THREE.Matrix4();
  function inspectPose(it, camPose) {
    const size = it.isCase ? Math.max(CASE_W, CASE_D) * 1.08 : CD_R * 2.1;
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const aspect = W / H;
    const freeW = Math.max(80, W - insets.left - insets.right), freeH = Math.max(80, H - insets.top - insets.bottom);
    const fracH = Math.min(0.7 * freeH / H, 0.5), fracW = Math.min(0.75 * freeW / W, 0.5);
    const d = Math.max(size / (fracH * 2 * tanV), size / (fracW * 2 * tanV * aspect), 0.12);
    // the centre of the free rectangle, as a direction from the camera (the view offset is already
    // centred there, so straight ahead is right)
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camPose.quat);
    const upv = new THREE.Vector3(0, 1, 0).applyQuaternion(camPose.quat);
    const rightv = new THREE.Vector3(1, 0, 0).applyQuaternion(camPose.quat);
    // Held close to the eye and scaled down to the same apparent size, so it's always in front of
    // whatever lies on the desk (and is the first thing a tap reaches).
    const near = 0.2, scale = Math.min(1, near / d);
    const pos = camPose.pos.clone().addScaledVector(fwd, d * scale);
    // the printed face toward the visitor, the art's top up, tilted back a little so the metal catches the lamp
    const back = fwd.clone().negate();
    tmpM.makeBasis(rightv, back, upv.clone().negate());
    const q = new THREE.Quaternion().setFromRotationMatrix(tmpM);
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(rightv, -0.2));
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(back, it.isCase ? 0 : -0.12));
    if (!it.isCase) { // keep the title band upright: undo the disc's own turn on the desk
    }
    return { pos, quat: q, scale };
  }

  function setInspect(id) {
    if (inspecting === id) return;
    const now = performance.now();
    for (const it of items.values()) {
      const want = it.song.id === id ? 1 : 0;
      if (it.liftTo === want) continue;
      it.liftFrom = it.lift; it.liftTo = want; it.liftT0 = now;
    }
    inspecting = id;
    if (reduced) for (const it of items.values()) { it.lift = it.liftTo; }
    invalidate();
  }

  // ================================================================ picking
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pickAt(clientX, clientY, { touch = false } = {}) {
    const rect = el.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    // the CD being held up is in front of everything: anywhere inside its outline (its spindle
    // hole too) is that CD
    if (inspecting) {
      const s = screenOf(inspecting);
      if (s && Math.hypot(clientX - rect.left - s.x, clientY - rect.top - s.y) <= s.r) return { songId: inspecting };
    }
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects([...pickables, ...occluders.flatMap((o) => (o.isMesh ? [o] : []))], false);
    const first = hits[0];
    if (first?.object.userData.songId) return { songId: first.object.userData.songId };
    if (first?.object.userData.prop) return { prop: first.object.userData.prop };
    if (first && occluders.includes(first.object)) return null; // never through something opaque
    // nothing hit directly: the nearest CD whose widened target (at least 44 CSS px) covers the point
    const minHalf = touch ? 22 : 10;
    let best = null;
    for (const it of items.values()) {
      const s = screenOf(it.song.id);
      if (!s) continue;
      const half = Math.max(minHalf, s.r);
      const dx = clientX - rect.left - s.x, dy = clientY - rect.top - s.y;
      const dist = Math.hypot(dx, dy);
      if (dist > half + 4) continue;
      if (!best || dist < best.dist - 0.5 || (Math.abs(dist - best.dist) <= 0.5 && s.depth < best.depth)) best = { id: it.song.id, dist, depth: s.depth };
    }
    return best ? { songId: best.id } : null;
  }
  // where a CD is on screen (CSS px, relative to the canvas), and roughly how big
  const tv = new THREE.Vector3();
  function screenOf(id) {
    const it = items.get(id);
    if (!it) return null;
    it.obj.updateMatrixWorld();
    const c = new THREE.Vector3(it.isCase ? 0.0 : 0, 0.004, 0).applyMatrix4(it.obj.matrixWorld);
    tv.copy(c).project(camera);
    if (tv.z > 1) return null;
    const edge = new THREE.Vector3(it.isCase ? CASE_W / 2 : CD_R, 0.004, 0).applyMatrix4(it.obj.matrixWorld).project(camera);
    const x = (tv.x + 1) / 2 * W, y = (1 - tv.y) / 2 * H;
    const r = Math.hypot((edge.x - tv.x) / 2 * W, (edge.y - tv.y) / 2 * H);
    return { x, y, r, depth: tv.z };
  }

  let down = null, hoverId = null;
  el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, id: e.pointerId, type: e.pointerType }; });
  el.addEventListener("pointermove", (e) => {
    if (down && down.id === e.pointerId && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 9) down = null; // a drag, not a tap
    if (e.pointerType !== "mouse") return;
    const hit = pickAt(e.clientX, e.clientY);
    const id = hit?.songId && hit.songId !== inspecting ? hit.songId : null;
    el.style.cursor = hit?.songId || hit?.prop ? "pointer" : "";
    if (id !== hoverId) setHover(id);
  });
  el.addEventListener("pointerleave", () => { setHover(null); el.style.cursor = ""; });
  el.addEventListener("pointercancel", () => { down = null; });
  el.addEventListener("pointerup", (e) => {
    if (!down || down.id !== e.pointerId) return;
    const type = down.type;
    down = null;
    const hit = pickAt(e.clientX, e.clientY, { touch: type !== "mouse" });
    if (hit?.songId) onPick?.(hit.songId, { pointerType: type, event: e });
    else if (hit?.prop) onProp?.(hit.prop, { pointerType: type, event: e });
    else onPick?.(null, { pointerType: type, event: e });
  });

  function setHover(id) {
    hoverId = id;
    for (const it of items.values()) it.hoverTo = it.song.id === id ? 1 : 0;
    onHover?.(id, id ? screenOf(id) : null);
    invalidate();
  }

  // ================================================================ drawing on demand
  let raf = 0, running = true, firstResolve;
  const firstFrame = new Promise((r) => (firstResolve = r));
  let shadowDirty = true, frames = 0;
  function invalidate() {
    if (!raf && running) raf = requestAnimationFrame(frame);
  }
  const lerpV = new THREE.Vector3(), lerpQ = new THREE.Quaternion();
  let lastNow = 0;
  function frame(now) {
    raf = 0;
    let busy = false;
    const dt = Math.min(0.1, Math.max(0.001, (now - (lastNow || now - 16)) / 1000));
    lastNow = now;
    // camera
    if (camTween) {
      const k = clamp((now - camTween.t0) / camTween.dur, 0, 1), e = ease(k);
      cam.pos.lerpVectors(camTween.from.pos, camTween.to.pos, e);
      cam.quat.slerpQuaternions(camTween.from.quat, camTween.to.quat, e);
      cam.off = { x: camTween.from.off.x + (camTween.to.off.x - camTween.from.off.x) * e, y: camTween.from.off.y + (camTween.to.off.y - camTween.from.off.y) * e };
      if (k >= 1) { cam.pos.copy(camTween.to.pos); cam.quat.copy(camTween.to.quat); cam.off = { ...camTween.to.off }; camTween = null; }
      else busy = true;
    }
    applyCamera();
    const finalCam = camTween ? camTween.to : { pos: cam.pos, quat: cam.quat };
    // CDs: lift / settle, hover
    let lit = 0, litScale = 1;
    for (const it of items.values()) {
      if (it.lift !== it.liftTo) {
        const k = reduced ? 1 : clamp((now - it.liftT0) / 760, 0, 1);
        it.lift = it.liftFrom + (it.liftTo - it.liftFrom) * ease(k);
        if (k >= 1) it.lift = it.liftTo; else busy = true;
        shadowDirty = true;
      }
      // hover eases by time, not by frame, and lands exactly (so a slow device settles just as soon)
      const dh = it.hoverTo - it.hover;
      if (Math.abs(dh) > 0.02 && !reduced) { it.hover += dh * (1 - Math.exp(-dt / 0.07)); busy = true; } else it.hover = it.hoverTo;
      const o = it.obj;
      if (it.lift > 0) {
        const to = inspectPose(it, finalCam);
        // rise straight up first, then glide toward the visitor
        const l = it.lift;
        const up = it.rest.pos.clone().setY(it.rest.pos.y + 0.08 * Math.sin(Math.min(1, l * 1.6) * Math.PI / 2));
        lerpV.lerpVectors(up, to.pos, ease(clamp((l - 0.12) / 0.88, 0, 1)));
        o.position.copy(l >= 1 ? to.pos : lerpV);
        lerpQ.slerpQuaternions(it.rest.quat, to.quat, ease(l));
        o.quaternion.copy(l >= 1 ? to.quat : lerpQ);
        o.scale.setScalar(1 + (to.scale - 1) * ease(clamp((l - 0.12) / 0.88, 0, 1)));
        if (it.isCase) o.userData.hinge.rotation.z = it.hingeRest + (0.18 - it.hingeRest) * ease(l) * (it.placement.presentation === "open-case" ? 0.6 : 1);
        lit = Math.max(lit, l);
        litScale = to.scale;
        inspectLight.position.copy(finalCam.pos).add(new THREE.Vector3(0, 0.12, 0).applyQuaternion(finalCam.quat));
        inspectLight.target.position.copy(o.position);
      } else {
        o.position.copy(it.rest.pos);
        o.scale.setScalar(1);
        o.position.y += 0.005 * it.hover;
        o.quaternion.copy(it.rest.quat);
        if (it.hover > 0) o.rotateX(-0.03 * it.hover);
        if (it.isCase) o.userData.hinge.rotation.z = it.hingeRest;
      }
      // its contact shadow fades as it leaves the desk
      const sh = contact[it.shadow.kind];
      const s = 1 - clamp(it.lift * 3, 0, 1);
      const mx = it.shadow.mx.clone().multiply(new THREE.Matrix4().makeScale(s || 1e-4, 1, s || 1e-4));
      sh.setMatrixAt(it.shadow.i, mx);
      sh.instanceMatrix.needsUpdate = true;
    }
    inspectLight.intensity = lit * 0.9 * litScale * litScale; // it's nearer the eye: inverse square
    inspectLight.target.updateMatrixWorld();
    if (shadowDirty) { renderer.shadowMap.needsUpdate = true; shadowDirty = busy; }
    renderer.render(scene, camera);
    frames++;
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    stats.frames = frames;
    if (frames === 2) firstResolve();
    if (busy) invalidate();
    else if (frames < 2) invalidate();
  }
  const stats = { calls: 0, triangles: 0, frames: 0 };

  // ---------- size ----------
  function resize() {
    const r = el.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    const lowNow = lowPower || Math.min(W, H) < 600;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowNow ? 1.5 : maxDpr));
    renderer.setSize(W, H, false);
    goTo({}, true);
  }
  const ro = new ResizeObserver(() => resize());
  ro.observe(el);
  resize();

  // ---------- losing the graphics (the browser can take them back at any time) ----------
  el.addEventListener("webglcontextlost", (e) => { e.preventDefault(); running = false; cancelAnimationFrame(raf); raf = 0; onContext?.("lost"); });
  el.addEventListener("webglcontextrestored", () => { running = true; renderer.shadowMap.needsUpdate = true; invalidate(); onContext?.("restored"); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) invalidate(); });

  // ---------- the larger cover for the CD being looked at (at most a few kept; others released) ----------
  const hiRes = new Map(); // id -> texture
  function upgradeCover(id) {
    const it = items.get(id);
    if (!it?.isCase || !it.song.image || !it.song.hasCover || lowPower) return;
    if (!hiRes.has(id)) {
      const t = coverTexture(it.song.image, 1024);
      hiRes.set(id, t);
      it.obj.userData.cover.material.map = t;
      it.obj.userData.cover.material.needsUpdate = true;
    } else { const t = hiRes.get(id); hiRes.delete(id); hiRes.set(id, t); }
    while (hiRes.size > 3) {
      const [oldId, t] = hiRes.entries().next().value;
      hiRes.delete(oldId);
      const o = items.get(oldId);
      o.obj.userData.cover.material.map = o.song.coverTex;
      o.obj.userData.cover.material.needsUpdate = true;
      t.dispose();
    }
  }

  return {
    firstFrame,
    invalidate,
    // what the camera looks at: { kind: "overview" } or { kind: "zone", zoneId }
    setView(v, instant = false) {
      if (v.kind === view.kind && (v.zoneId ?? null) === (view.zoneId ?? null)) return; // nothing new: draw nothing
      goTo(v, instant);
    },
    // which CD is lifted toward the visitor (null: all on the desk)
    inspect(id) { setInspect(id); if (id) upgradeCover(id); },
    // room the page's own panels take, in CSS px
    setInsets(next, instant = false) {
      if (["top", "right", "bottom", "left"].every((k) => (next[k] ?? 0) === insets[k])) return;
      insets = { top: 0, right: 0, bottom: 0, left: 0, ...next };
      goTo({}, instant);
    },
    highlight(id) { setHover(id && id !== inspecting ? id : null); },
    screenOf,
    ids: () => [...items.keys()],
    pickAt: (x, y, touch) => pickAt(x, y, { touch }),
    setReducedMotion(on) { reduced = on; },
    setCard(lines) { paintCard(lines); },
    setPlaying(on) { ledMat.color.setRGB(on ? 0.25 : 0.06, on ? 0.9 : 0.12, on ? 0.35 : 0.08); invalidate(); },
    stats() { return { ...stats, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, pixelRatio: renderer.getPixelRatio(), size: [W, H] }; },
    renderer,
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      hiRes.forEach((t) => t.dispose());
      disposables.forEach((d) => d.dispose?.());
      scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } });
      renderer.dispose();
    },
  };
}

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch { return false; }
}
