// R4N's desk, in three.js (v0.2.0). One scene, one renderer, drawn only when something changes.
//
// Metres throughout: the desk top is the plane y = 0, 1.35 m wide (x) and 0.75 m deep (z), +z toward
// the visitor. The visitor stands over the desk and looks down at it (78° above the desk top): the
// two ADAM D3V speakers at the back, the Huntsman Mini and the SSL 2 MKII between them, the Shure
// SM7dB on its RØDE PSA1+ arm clamped to the left edge, the ATH-M40x put down on the right, the red
// passport by the notebook, and in the middle, the closed CD cases of the group on show. One warm
// light from the upper left; the room is dark.
//
// The page (js/desk/app.js) owns the catalog, the index, the player and the history; this module
// only draws, and reports where the cases are on screen (the page puts a button over each).
import * as THREE from "three";
import { buildD3V, buildSSL2, buildHuntsmanMini, buildArmAndMic, buildM40x, buildPassport, caseGeometry, coverCanvas, titleCanvas, CASE, canvas, rng, merge, rod, slab, HAND } from "./gear.js";
import { coverImage } from "./catalog.js";

const DESK_W = 1.35, DESK_D = 0.75;
const FOV = 30;                                   // vertical field of view
const ELEV = THREE.MathUtils.degToRad(78);        // the view's angle above the desk top
const VIEW_DIR = new THREE.Vector3(0, -Math.sin(ELEV), -Math.cos(ELEV));
const KEY_POS = new THREE.Vector3(-0.8, 1.95, -0.42);   // the one warm light: upper left, behind
const KEY_AIM = new THREE.Vector3(0.02, 0, 0.06);
const HERO_DEPTH = 0.24; // how far in front of the eye the held case is drawn (scaled to its apparent size)
const LIFT_MS = 280;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function tex(c, { srgb = true, repeat = false, aniso = 4 } = {}) {
  const t = c instanceof HTMLImageElement ? new THREE.Texture(c) : new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------- the scene
export function createDesk({ canvas: el, songs, onProp, onLayout, onContext, lowPower = false, poster = false, reducedMotion = false }) {
  const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: poster });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps R4N's cover colours true
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = lowPower ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // nothing that casts a shadow ever moves: drawn once
  const gl = renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ""));
  const maxDpr = poster ? 2 : lowPower ? 1.25 : 1.75;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090807);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 6);
  scene.add(camera);

  const disposables = [];
  const keep = (x) => (disposables.push(x), x);
  const T = (c, o = {}) => tex(c, { aniso, ...o });

  // ---------- reflections: a dark room, a warm soft window up left, a long soft card for the edges ----------
  {
    const pm = new THREE.PMREMGenerator(renderer);
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x060606);
    const add = (geo, color, pos) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })); m.position.copy(pos); m.lookAt(0, 0, 0); env.add(m); return m; };
    const parts = [
      add(new THREE.PlaneGeometry(1.4, 0.9), new THREE.Color(9, 7, 4.8), new THREE.Vector3(-1.6, 1.9, -1.0)),   // the key's own soft source
      add(new THREE.PlaneGeometry(2.6, 1.2), new THREE.Color(0.16, 0.19, 0.25), new THREE.Vector3(2.0, 0.9, 0.4)), // cool room bounce, right
      add(new THREE.PlaneGeometry(0.22, 2.8), new THREE.Color(2.2, 2.0, 1.8), new THREE.Vector3(-1.1, 1.1, 1.5)),  // the long card: catches bevels and knobs
    ];
    scene.environment = keep(pm.fromScene(env, 0.03).texture);
    pm.dispose();
    parts.forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
  }

  // ---------- light ----------
  const key = new THREE.SpotLight(0xffd9b0, 2.3, 0, 0.5, 0.9, 0); // ~3400 K as art direction
  key.position.copy(KEY_POS);
  key.target.position.copy(KEY_AIM);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 1.2; key.shadow.camera.far = 3.0;
  key.shadow.bias = -0.0003; key.shadow.normalBias = 0.006;
  key.shadow.radius = 5;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xc7d3ea, 0.32); // weak, cool, from the right
  fill.position.set(1.4, 1.1, 0.6);
  scene.add(fill, new THREE.AmbientLight(0x8a8478, 0.22));
  // the light a held case turns into: soft, neutral, from above the visitor's eyes
  const heroKey = new THREE.DirectionalLight(0xfff4e8, 0);
  scene.add(heroKey, heroKey.target);

  // ---------- materials ----------
  const mats = {
    props: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 })),
    cabinet: keep(new THREE.MeshStandardMaterial({ color: 0x141415, roughness: 0.74, metalness: 0, envMapIntensity: 0.35 })),
    rubber: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 })),
    knobs: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.1 })),
    metal: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.9 })),
    powder: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 })),
    micBody: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.15 })),
    foam: keep(new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.93, metalness: 0 })),
    leather: keep(new THREE.MeshStandardMaterial({ color: 0x141415, roughness: 0.6, metalness: 0 })),
    cupShell: keep(new THREE.MeshStandardMaterial({ vertexColors: true, color: 0x1a1a1b, roughness: 0.38, metalness: 0.05 })),
    cable: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.05 })),
    fabric: null,
  };
  mats.cupShell.vertexColors = false;
  // the arm's sleeve: woven fabric (a fine tiling relief), wide soft highlight
  {
    const [c, g] = canvas(64, 64);
    const img = g.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4;
      const wx = Math.sin((x / 64) * Math.PI * 16) * (Math.floor(y / 4) % 2 ? 1 : -1), wy = Math.sin((y / 64) * Math.PI * 16) * (Math.floor(x / 4) % 2 ? 1 : -1);
      img.data[i] = 128 + wx * 42; img.data[i + 1] = 128 + wy * 42; img.data[i + 2] = 255; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const weave = keep(T(c, { srgb: false, repeat: true }));
    mats.fabric = keep(new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.88, metalness: 0, normalMap: lowPower ? null : weave, normalScale: new THREE.Vector2(0.5, 0.5) }));
  }

  // ---------- soft contact shadows (instanced: every object's own darkening, one draw per kind) ----------
  const blobTex = {
    round: keep(T((() => { const [c, g] = canvas(128, 128); const gr = g.createRadialGradient(64, 64, 30, 64, 64, 64); gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return c; })(), { srgb: false })),
    rect: keep(T((() => { const [c, g] = canvas(128, 128); g.filter = "blur(10px)"; g.fillStyle = "#000"; g.fillRect(22, 22, 84, 84); return c; })(), { srgb: false })),
  };
  const contactMesh = {};
  for (const kind of ["round", "rect"]) {
    const m = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), keep(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, alphaMap: blobTex[kind], opacity: 0.62 })), 48);
    m.count = 0; m.renderOrder = 1; m.frustumCulled = false;
    m.instanceColor = null;
    scene.add(m);
    contactMesh[kind] = m;
  }
  const blobs = [];
  // (obj, kind, local x, z, yaw, size x, size z, strength): placed under the object in world space
  const ctx = {
    keep, mats, lowPower,
    tex: (c, o) => T(c, o),
    contact(obj, kind, x, z, yaw, sx, sz, k = 0.7) { blobs.push({ obj, kind, x, z, yaw, sx, sz, k }); },
  };
  const placeBlobs = () => {
    contactMesh.round.count = 0; contactMesh.rect.count = 0;
    for (const b of blobs) {
      b.obj.updateMatrixWorld(true);
      const p = new THREE.Vector3(b.x, 0, b.z).applyMatrix4(b.obj.matrixWorld);
      const yaw = new THREE.Euler().setFromQuaternion(b.obj.getWorldQuaternion(new THREE.Quaternion()), "YXZ").y + b.yaw;
      const m = contactMesh[b.kind];
      const i = m.count++;
      b.slot = { m, i };
      // strength through scale-free alpha: darker blobs are drawn slightly larger and twice
      m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0.0004 + i * 0.00001, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(b.sx * (0.9 + b.k * 0.2), 1, b.sz * (0.9 + b.k * 0.2))));
    }
    contactMesh.round.instanceMatrix.needsUpdate = true;
    contactMesh.rect.instanceMatrix.needsUpdate = true;
  };

  // ---------- the desk ----------
  {
    const [c, g] = canvas(2048, 1024);
    const r = rng(7);
    g.fillStyle = "#5a3d27"; g.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 700; i++) { // grain along the boards, kept quiet
      const y = r() * 1024, a = 0.03 + r() * 0.07;
      g.strokeStyle = r() < 0.55 ? `rgba(40,22,10,${a})` : `rgba(150,110,72,${a * 0.6})`;
      g.lineWidth = 0.8 + r() * 2.6;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= 2048; x += 64) g.lineTo(x, y + Math.sin(x * 0.003 + i) * 5 + (r() - 0.5) * 2);
      g.stroke();
    }
    for (let b = 1; b < 4; b++) { g.fillStyle = "rgba(20,10,4,0.42)"; g.fillRect(0, b * 256 - 1, 2048, 2); } // board seams
    const wear = g.createRadialGradient(1024, 640, 80, 1024, 640, 1100); // years of hands at the front
    wear.addColorStop(0, "rgba(255,230,200,0.05)"); wear.addColorStop(1, "rgba(0,0,0,0.12)");
    g.fillStyle = wear; g.fillRect(0, 0, 2048, 1024);
    const wood = keep(new THREE.MeshStandardMaterial({ map: keep(T(c, { aniso: Math.min(8, aniso) })), roughness: 0.56, metalness: 0 }));
    const top = new THREE.Mesh(keep(slab(DESK_W, 0.03, DESK_D, 0.004, 0.002).translate(0, -0.03, 0)), wood);
    top.receiveShadow = true;
    scene.add(top);
    // the floor far below, a wall far behind: only so the dark has a little depth
    const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2)), keep(new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 1 })));
    floor.position.y = -0.74;
    scene.add(floor);
  }
  const casts = (o) => { o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };

  // ---------- the gear, at its places ----------
  const place = (obj, x, z, yawDeg = 0) => { obj.position.set(x, 0, z); obj.rotation.y = THREE.MathUtils.degToRad(yawDeg); scene.add(casts(obj)); return obj; };
  const spkL = place(buildD3V(ctx, { controls: true }), -0.52, -0.25, 10);   // toe-in ≈ 10°
  const spkR = place(buildD3V(ctx, { controls: false }), 0.52, -0.25, -10);
  const keyboard = place(buildHuntsmanMini(ctx), -0.1, -0.22, 1.5);
  const ssl = place(buildSSL2(ctx), 0.27, -0.21, 4);                         // turned a little toward the player
  const arm = casts(buildArmAndMic(ctx));
  scene.add(arm);
  const phones = place(buildM40x(ctx), 0.51, 0.13, -14);
  const passport = place(buildPassport(ctx), -0.535, 0.2, 8);

  // the notebook (partly off the front edge), pencil, pick, a strip of tape with R4N on it
  const notebook = new THREE.Group();
  {
    const [c, g] = canvas(1024, 1024);
    g.fillStyle = "#ebe5d6"; g.fillRect(0, 0, 1024, 1024);
    g.fillStyle = "#cfc6b0"; g.fillRect(1014, 0, 10, 1024); g.fillRect(0, 1014, 1024, 10);
    g.strokeStyle = "rgba(90,120,160,0.26)"; g.lineWidth = 2;
    for (let y = 120; y < 1000; y += 48) { g.beginPath(); g.moveTo(60, y); g.lineTo(1000, y); g.stroke(); }
    g.strokeStyle = "rgba(190,70,70,0.28)"; g.beginPath(); g.moveTo(150, 0); g.lineTo(150, 1024); g.stroke();
    g.fillStyle = "rgba(55,55,60,0.8)"; g.textBaseline = "alphabetic";
    g.font = `400 40px ${HAND}`;
    const notes = ["session — tue", "bounce stems", "vox comp: take 3 + 5", "check low end ✓", "sm7: gain +18", "ref on the D3Vs", "mix notes →"];
    const r = rng(11);
    notes.forEach((s, i) => { g.save(); g.translate(180 + r() * 10, 104 + i * 96); g.rotate((r() - 0.5) * 0.03); g.fillText(s, 0, 0); g.restore(); });
    const geo = slab(0.21, 0.011, 0.27, 0.004, 0.001);
    const book = new THREE.Mesh(keep(geo), keep(new THREE.MeshStandardMaterial({ map: keep(T(c)), roughness: 0.86 })));
    book.userData.prop = "notebook";
    notebook.add(book);
    notebook.add(new THREE.Mesh(keep(merge(Array.from({ length: 11 }, (_, i) => ({ geo: new THREE.TorusGeometry(0.007, 0.0012, 6, 14).rotateY(Math.PI / 2).translate(-0.106, 0.011, -0.12 + i * 0.024), color: 0x9a968f })))), mats.metal));
    place(notebook, -0.36, 0.33, -6);
    ctx.contact(notebook, "rect", 0, 0, 0, 0.23, 0.29, 0.6);
  }
  {
    const pencil = merge([
      { geo: new THREE.CylinderGeometry(0.0038, 0.0038, 0.16, 6).rotateZ(Math.PI / 2), color: 0x2d4a3a },
      { geo: new THREE.CylinderGeometry(0.0038, 0.0012, 0.016, 6).rotateZ(-Math.PI / 2).translate(0.088, 0, 0), color: 0xd9b98c },
      { geo: new THREE.CylinderGeometry(0.0012, 0.0002, 0.005, 6).rotateZ(-Math.PI / 2).translate(0.0985, 0, 0), color: 0x2a2a2a },
      { geo: new THREE.CylinderGeometry(0.0041, 0.0041, 0.01, 10).rotateZ(Math.PI / 2).translate(-0.085, 0, 0), color: 0xa8a49a },
    ]);
    const p = new THREE.Mesh(keep(pencil), mats.props);
    p.position.set(-0.17, 0.0038, 0.33); p.rotation.y = 0.5;
    scene.add(casts(p));
    const s = new THREE.Shape();
    s.moveTo(0, -0.016); s.quadraticCurveTo(0.017, 0.004, 0.011, 0.012); s.quadraticCurveTo(0, 0.019, -0.011, 0.012); s.quadraticCurveTo(-0.017, 0.004, 0, -0.016);
    const pk = new THREE.Mesh(keep(new THREE.ExtrudeGeometry(s, { depth: 0.0008, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2)), keep(new THREE.MeshStandardMaterial({ color: 0x8c2a1c, roughness: 0.3 })));
    pk.position.set(0.37, 0.0002, 0.3); pk.rotation.y = 2.2;
    scene.add(casts(pk));
    // masking tape on the desk's front edge, R4N written on it
    const [tc, tg] = canvas(512, 128);
    tg.fillStyle = "#dccfa9"; tg.fillRect(0, 0, 512, 128);
    const r = rng(3);
    for (let i = 0; i < 400; i++) { tg.fillStyle = `rgba(${r() < 0.5 ? "120,100,60" : "255,250,230"},${r() * 0.08})`; tg.fillRect(r() * 512, r() * 128, 2 + r() * 8, 1 + r() * 2); }
    tg.clearRect(0, 0, 5, 128); tg.clearRect(507, 0, 5, 128);
    const tapeTex = keep(T(tc));
    const tape = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.1, 0.024).rotateX(-Math.PI / 2)), keep(new THREE.MeshStandardMaterial({ map: tapeTex, roughness: 0.8, transparent: true, alphaTest: 0.5 })));
    tape.position.set(0.13, 0.0003, 0.335); tape.rotation.y = -0.05;
    tape.receiveShadow = true;
    scene.add(tape);
    const logo = new Image();
    logo.onload = () => {
      const [lc, lg] = canvas(logo.naturalWidth, logo.naturalHeight);
      lg.drawImage(logo, 0, 0); lg.globalCompositeOperation = "source-in"; lg.fillStyle = "#17130f"; lg.fillRect(0, 0, lc.width, lc.height);
      const h = 92, w = (h * lc.width) / lc.height;
      tg.save(); tg.translate(256, 64); tg.rotate(-0.04); tg.globalAlpha = 0.9; tg.drawImage(lc, -w / 2, -h / 2, w, h); tg.restore();
      tapeTex.needsUpdate = true;
      invalidate();
    };
    logo.src = new URL("../../assets/logo-white.png", import.meta.url).href;
  }

  // ---------- cables: the mic's XLR to input 1, the headphones' coil to the phones socket, USB leads off the back ----------
  {
    [ssl, phones, keyboard, arm, spkL, spkR].forEach((o) => o.updateMatrixWorld(true));
    const w = (o, v) => o.localToWorld(v.clone());
    const xlrEnd = w(ssl, ssl.userData.input1);
    const xlr = new THREE.CatmullRomCurve3([...arm.userData.cableStart, new THREE.Vector3(-0.45, 0.003, -0.34), new THREE.Vector3(0.0, 0.003, -0.35), xlrEnd.clone().add(new THREE.Vector3(-0.02, -0.02, -0.04)), xlrEnd]);
    // the coiled lead: a helix along a lazy path from the left cup's port to the SSL's front
    const port = w(phones, phones.userData.port), jack = w(ssl, ssl.userData.phonesOut);
    const path = new THREE.CatmullRomCurve3([port, port.clone().add(new THREE.Vector3(-0.04, 0, 0.04)), new THREE.Vector3(0.36, 0.006, 0.02), new THREE.Vector3(0.33, 0.006, -0.08), jack.clone().add(new THREE.Vector3(0, -0.01, 0.05)), jack]);
    const coil = [];
    const N = 900, turns = 60;
    const frames = path.computeFrenetFrames(N, false);
    for (let i = 0; i <= N; i++) {
      const t = i / N, p = path.getPointAt(t);
      const dense = t > 0.25 && t < 0.7 ? 1 : 0.15; // the coiled stretch in the middle
      const a = t * turns * Math.PI * 2;
      const n = frames.normals[Math.min(i, N - 1)], b = frames.binormals[Math.min(i, N - 1)];
      coil.push(p.clone().addScaledVector(n, Math.cos(a) * 0.0045 * dense).addScaledVector(b, Math.sin(a) * 0.0045 * dense));
    }
    const kbPort = w(keyboard, keyboard.userData.port);
    const usb = w(ssl, ssl.userData.usb);
    const g = merge([
      { geo: new THREE.TubeGeometry(xlr, 220, 0.0032, 6), color: 0x131314 },
      { geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 1800, 0.0016, 4), color: 0x101011 },
      { geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3([kbPort, kbPort.clone().add(new THREE.Vector3(0, -0.006, -0.04)), new THREE.Vector3(-0.16, 0.002, -0.33), new THREE.Vector3(-0.2, 0.002, -0.42)]), 40, 0.0022, 6), color: 0x1a1a1b },
      { geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3([usb, usb.clone().add(new THREE.Vector3(0, -0.02, -0.03)), new THREE.Vector3(0.3, 0.002, -0.34), new THREE.Vector3(0.36, 0.002, -0.42)]), 40, 0.002, 6), color: 0x1a1a1b },
      ...[spkL, spkR].map((s) => ({ geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3([w(s, new THREE.Vector3(0, 0.08, -0.12)), w(s, new THREE.Vector3(0, 0.03, -0.16)), w(s, new THREE.Vector3(0.02, 0.002, -0.2))]), 20, 0.0025, 6), color: 0x121212 })),
      { geo: rod(jack, jack.clone().add(new THREE.Vector3(0, 0, 0.03)).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0), 0.0035, 12), color: 0x8d8a82 },
    ]);
    scene.add(casts(new THREE.Mesh(keep(g), mats.cable)));
  }

  // the passport's own maps (the booking page's), after the first frame
  const passportMaps = () => {
    const names = lowPower ? ["map", "finish"] : ["map", "finish", "normal"];
    Promise.all(names.map((n) => new Promise((res) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => res(img); img.onerror = () => res(null);
      img.src = new URL(`../../assets/passport/cover-${n}.webp?v=1`, import.meta.url).href;
    }))).then((imgs) => {
      if (disposed) return;
      const m = {};
      names.forEach((n, i) => { if (imgs[i]) m[n] = keep(T(imgs[i], { srgb: n === "map" })); });
      passport.userData.setMaps(m);
      invalidate();
    });
  };

  // ================================================================ the cases
  const cg = caseGeometry(keep);
  const trayMat = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0 }));
  const latchMat = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.2 }));
  const coverMax = lowPower ? 512 : 1024;
  const items = new Map(); // songId -> { song, obj, insertMat, lidMat, rest, lift, hover, ... }
  for (const song of songs) {
    const obj = new THREE.Group();
    const tray = new THREE.Mesh(cg.tray, trayMat);
    tray.receiveShadow = true;
    const insertMat = keep(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0, envMapIntensity: 0.4 }));
    const insert = new THREE.Mesh(cg.insert, insertMat);
    insert.receiveShadow = true;
    const lidMat = keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.1, clearcoat: 1, clearcoatRoughness: 0.05 }));
    const lid = new THREE.Mesh(cg.lid, lidMat);
    lid.renderOrder = 2;
    const latches = new THREE.Mesh(cg.latches, latchMat);
    obj.add(tray, insert, latches, lid);
    obj.visible = false;
    scene.add(obj);
    items.set(song.id, { song, obj, insertMat, lidMat, placement: null, rest: null, lift: 0, liftFrom: 0, liftTo: 0, liftT0: 0, hover: 0, hoverTo: 0, coverState: "none", blob: null });
  }
  // a case's contact shadow: its own instance, faded as it's lifted
  const caseBlobs = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), keep(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, alphaMap: blobTex.rect, opacity: 0.72 })), Math.max(1, songs.length));
  caseBlobs.count = 0; caseBlobs.renderOrder = 1; caseBlobs.frustumCulled = false;
  scene.add(caseBlobs);

  // the cover onto the insert: a small one for the desk, the full size for the case being held
  function loadCover(it, big = false) {
    const want = big ? "big" : "small";
    if (it.coverState === want || it.coverState === "big" || (it.coverState === "loading" && !big)) return;
    if (!it.song.coverUrl) { if (it.coverState !== "title") { setInsert(it, T(titleCanvas(it.song, 256))); it.coverState = "title"; } return; }
    const was = it.coverState;
    it.coverState = "loading";
    coverImage(it.song.coverUrl).then((img) => {
      if (disposed) return;
      setInsert(it, T(coverCanvas(img, big ? coverMax : lowPower ? 256 : 512)));
      it.coverState = want;
      invalidate();
    }).catch(() => {
      if (disposed) return;
      setInsert(it, T(titleCanvas(it.song, 256)));
      it.coverState = "failed";
      invalidate();
    });
    if (was === "none") setInsert(it, null);
  }
  function setInsert(it, t) {
    const old = it.insertMat.map;
    if (t) { t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
    it.insertMat.map = t;
    it.insertMat.color.set(t ? 0xffffff : 0xe9e5dc);
    it.insertMat.needsUpdate = true;
    if (old && old !== t) old.dispose();
  }

  // which cases are on the desk, and where (the page's group and page)
  let shown = new Map();
  function setCases(placements) {
    shown = placements;
    caseBlobs.count = 0;
    for (const it of items.values()) {
      const p = placements.get(it.song.id);
      it.placement = p || null;
      const isHero = heroId === it.song.id;
      it.obj.visible = !!p || isHero;
      if (!p) { it.hover = it.hoverTo = 0; continue; }
      it.rest = {
        pos: new THREE.Vector3(p.x, 0.0002, p.z),
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yawRad, 0)),
      };
      it.blob = caseBlobs.count++;
      loadCover(it);
    }
    layoutDirty = true;
    invalidate();
  }

  // ================================================================ camera
  let W = 1, H = 1;
  let insets = { top: 0, bottom: 0 };
  const cam = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), off: { x: 0, y: 0 } };
  let reduced = reducedMotion;
  // What must be in view: the whole desk on wide screens (the gear's tops, the speakers'
  // fronts); on tall ones the cases' field with the gear cropping at the edges.
  const LANDSCAPE = { x0: -0.69, x1: 0.69, z0: -0.39, z1: 0.38, extra: [new THREE.Vector3(-0.52, 0.24, -0.32), new THREE.Vector3(0.52, 0.24, -0.32), new THREE.Vector3(-0.39, 0.27, -0.06)] };
  const PORTRAIT = { x0: -0.315, x1: 0.335, z0: -0.3, z1: 0.3, extra: [] };
  function fitPose(box, u, v) {
    const target = new THREE.Vector3((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2);
    const back = VIEW_DIR.clone().negate();
    const right = new THREE.Vector3(1, 0, 0);
    const up = new THREE.Vector3().crossVectors(back, right);
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2)), tanH = (W / H) * tanV;
    let D = 0.3;
    const pts = [];
    for (const x of [box.x0, box.x1]) for (const z of [box.z0, box.z1]) pts.push(new THREE.Vector3(x, 0, z));
    pts.push(...box.extra.map((e) => e.clone()));
    for (const p0 of pts) {
      const p = p0.sub(target);
      const xi = p.dot(right), yi = p.dot(up), zi = p.dot(back);
      D = Math.max(D, zi + Math.max(Math.abs(xi) / (u * tanH), Math.abs(yi) / (v * tanV)));
    }
    const pos = target.clone().addScaledVector(back, D);
    const m = new THREE.Matrix4().lookAt(pos, target, new THREE.Vector3(0, 1, 0));
    return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(m) };
  }
  function placeCamera() {
    const freeH = Math.max(1, H - insets.top - insets.bottom);
    const portrait = W / H < 0.95;
    const u = portrait ? 0.98 : 0.98, v = (freeH / H) * (portrait ? 0.98 : 0.97);
    const p = fitPose(portrait ? PORTRAIT : LANDSCAPE, u, v);
    cam.pos.copy(p.pos); cam.quat.copy(p.quat);
    cam.off = { x: 0, y: (insets.bottom - insets.top) / 2 };
    camera.position.copy(cam.pos);
    camera.quaternion.copy(cam.quat);
    camera.aspect = W / H;
    if (Math.abs(cam.off.y) > 0.5) camera.setViewOffset(W, H, 0, cam.off.y, W, H); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    layoutDirty = true;
  }

  // ================================================================ the held case (the detail's hero)
  let heroId = null, heroRect = null;
  const dim = new THREE.Mesh(keep(new THREE.PlaneGeometry(1, 1)), keep(new THREE.MeshBasicMaterial({ color: 0x060505, transparent: true, opacity: 0, depthWrite: false })));
  dim.renderOrder = 5;
  camera.add(dim);
  const ray = new THREE.Raycaster();
  // where the case must be for its outline to fill the hero slot (CSS px rect): along the ray through
  // the slot's centre, scaled down to sit HERO_DEPTH in front of the eye (in front of everything)
  function heroPose() {
    const r = heroRect;
    const rect = el.getBoundingClientRect();
    const cx = r.left + r.width / 2 - rect.left, cy = r.top + r.height / 2 - rect.top;
    ray.setFromCamera(new THREE.Vector2((cx / W) * 2 - 1, -(cy / H) * 2 + 1), camera);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const upv = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const rightv = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const zFull = (CASE.W * H) / (2 * tanV * Math.max(40, r.width)); // depth at which it's that wide at full size
    const scale = HERO_DEPTH / zFull;
    const along = HERO_DEPTH / ray.ray.direction.dot(fwd);
    // the case's face toward the eye, the art upright, tipped a touch so the lid's bevel catches light
    const back = fwd.clone().negate();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(rightv, back, upv.clone().negate()));
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(rightv, -0.06));
    // centre of the case's outline (its underside origin is T/2 behind the face's middle)
    const pos = ray.ray.origin.clone().addScaledVector(ray.ray.direction, along).addScaledVector(back, -(CASE.T / 2) * scale);
    return { pos, quat: q, scale };
  }
  function setInspect(id, rect, instant) {
    if (rect) heroRect = rect;
    if (heroId === id) { invalidate(); return; }
    const now = performance.now();
    for (const it of items.values()) {
      const want = it.song.id === id ? 1 : 0;
      if (it.liftTo === want) continue;
      it.liftFrom = it.lift; it.liftTo = want; it.liftT0 = now;
      if (instant || reduced) it.lift = want;
    }
    heroId = id;
    if (id) { const it = items.get(id); if (it) { it.obj.visible = true; loadCover(it, true); } }
    invalidate();
  }

  // ================================================================ the page's buttons over the cases
  let layoutDirty = true, lastLayout = "";
  const corners = [];
  for (const x of [-CASE.W / 2, CASE.W / 2]) for (const y of [0, CASE.T]) for (const z of [-CASE.D / 2, CASE.D / 2]) corners.push(new THREE.Vector3(x, y, z));
  function reportLayout() {
    const rects = [];
    const v = new THREE.Vector3();
    for (const it of items.values()) {
      if (!it.placement || it.lift > 0) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const m = new THREE.Matrix4().compose(it.rest.pos, it.rest.quat, new THREE.Vector3(1, 1, 1));
      for (const c of corners) {
        v.copy(c).applyMatrix4(m).project(camera);
        const x = ((v.x + 1) / 2) * W, y = ((1 - v.y) / 2) * H;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      rects.push({ id: it.song.id, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 });
    }
    const key = JSON.stringify(rects.map((r) => [r.id, Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]));
    if (key !== lastLayout) { lastLayout = key; onLayout?.(rects); }
  }

  // ================================================================ the notebook (opens the index)
  const pointer = new THREE.Vector2();
  let down = null;
  const propAt = (e) => {
    const r = el.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    return ray.intersectObject(notebook, true)[0] ? "notebook" : null;
  };
  el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
  el.addEventListener("pointermove", (e) => {
    if (down && down.id === e.pointerId && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 9) down = null; // a drag, not a tap
    if (e.pointerType === "mouse" && !heroId) el.style.cursor = propAt(e) ? "pointer" : "";
  });
  el.addEventListener("pointercancel", () => { down = null; });
  el.addEventListener("pointerup", (e) => {
    if (!down || down.id !== e.pointerId) return;
    down = null;
    if (heroId) return;
    const p = propAt(e);
    if (p) onProp?.(p);
  });

  // ================================================================ drawing on demand
  let loseExt = null;
  let raf = 0, running = true, active = true, disposed = false, firstResolve, frames = 0;
  const firstFrame = new Promise((r) => (firstResolve = r));
  const stats = { calls: 0, triangles: 0, frames: 0, shadowCalls: 0 };
  function invalidate() {
    if (!raf && running && active && !disposed && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const lerpV = new THREE.Vector3(), lerpQ = new THREE.Quaternion(), mtx = new THREE.Matrix4();
  let lastNow = 0;
  function frame(now) {
    raf = 0;
    let busy = false;
    const dt = Math.min(0.1, Math.max(0.001, (now - (lastNow || now - 16)) / 1000));
    lastNow = now;
    let held = 0, hero = null;
    for (const it of items.values()) {
      if (it.lift !== it.liftTo) {
        const k = reduced ? 1 : clamp((now - it.liftT0) / LIFT_MS, 0, 1);
        it.lift = it.liftFrom + (it.liftTo - it.liftFrom) * ease(k);
        if (k >= 1) it.lift = it.liftTo; else busy = true;
        layoutDirty = true;
      }
      const dh = it.hoverTo - it.hover;
      if (Math.abs(dh) > 0.02 && !reduced) { it.hover += dh * (1 - Math.exp(-dt / 0.06)); busy = true; } else it.hover = it.hoverTo;
      const o = it.obj;
      if (!it.placement && it.liftTo === 0) it.lift = 0; // left the group on show: gone, not flown back
      if (!it.placement && it.lift <= 0) { o.visible = false; continue; }
      o.visible = true;
      if (it.lift > 0 && heroRect) {
        const to = heroPose();
        const from = it.rest || { pos: to.pos, quat: to.quat };
        const l = ease(it.lift);
        lerpV.lerpVectors(from.pos, to.pos, l);
        // rise first, then come to the eye
        lerpV.y += Math.sin(Math.PI * it.lift) * 0.06 * (1 - l);
        o.position.copy(lerpV);
        lerpQ.slerpQuaternions(from.quat, to.quat, l);
        o.quaternion.copy(lerpQ);
        o.scale.setScalar(1 + (to.scale - 1) * l);
        held = Math.max(held, it.lift);
        hero = o;
      } else if (it.rest) {
        o.position.copy(it.rest.pos);
        o.position.y += 0.004 * it.hover;
        o.quaternion.copy(it.rest.quat);
        o.scale.setScalar(1);
      }
      it.lidMat.envMapIntensity = 1.1 + it.hover * 1.4;
      if (it.placement && it.blob != null) {
        const s = 1 - clamp(it.lift * 4, 0, 1);
        mtx.compose(new THREE.Vector3(it.rest.pos.x, 0.0006, it.rest.pos.z), it.rest.quat, new THREE.Vector3(CASE.W * 1.22 * (s || 1e-4), 1, CASE.D * 1.24 * (s || 1e-4)));
        caseBlobs.setMatrixAt(it.blob, mtx);
      }
    }
    caseBlobs.instanceMatrix.needsUpdate = true;
    // the room dims behind a held case; the case gets its own soft light
    dim.material.opacity = 0.62 * held;
    dim.visible = held > 0;
    if (held > 0) {
      const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      dim.position.set(0, 0, -0.5);
      dim.scale.set(0.5 * tanV * 2 * (W / H) * 3, 0.5 * tanV * 2 * 3, 1);
      heroKey.intensity = 1.6 * held;
      heroKey.position.copy(camera.position).add(new THREE.Vector3(-0.25, 0.3, 0.1).applyQuaternion(camera.quaternion));
      heroKey.target.position.copy(hero.position);
      heroKey.target.updateMatrixWorld();
    } else heroKey.intensity = 0;
    renderer.render(scene, camera);
    if (frames === 0) { stats.shadowCalls = renderer.info.render.calls; }
    frames++;
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    stats.frames = frames;
    if (layoutDirty) { layoutDirty = false; reportLayout(); }
    if (frames === 2) { firstResolve(); passportMaps(); }
    if (busy || frames < 2) invalidate();
  }

  // ---------- size ----------
  function resize() {
    const r = el.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, software ? 1 : maxDpr));
    renderer.setSize(W, H, false);
    placeCamera();
    invalidate();
  }
  const ro = new ResizeObserver(() => resize());
  ro.observe(el);
  resize();
  placeBlobs();
  renderer.shadowMap.needsUpdate = true;

  // ---------- losing the graphics (the browser can take them back at any time) ----------
  const onLost = (e) => { e.preventDefault(); running = false; cancelAnimationFrame(raf); raf = 0; onContext?.("lost"); };
  const onRestored = () => { running = true; renderer.shadowMap.needsUpdate = true; invalidate(); onContext?.("restored"); };
  el.addEventListener("webglcontextlost", onLost);
  el.addEventListener("webglcontextrestored", onRestored);
  const onVis = () => { if (!document.hidden) invalidate(); };
  document.addEventListener("visibilitychange", onVis);

  return {
    firstFrame,
    invalidate,
    setCases,
    // which case is held up to the eye, and the page's slot for it (CSS px rect); null: all on the desk
    inspect(id, rect, { instant = false } = {}) { setInspect(id, rect, instant); },
    setHero(rect) { heroRect = rect; if (heroId) invalidate(); },
    setInsets(next) {
      const n = { top: Math.round(next.top || 0), bottom: Math.round(next.bottom || 0) };
      if (n.top === insets.top && n.bottom === insets.bottom) return;
      insets = n;
      placeCamera();
      invalidate();
    },
    highlight(id) {
      for (const it of items.values()) it.hoverTo = it.song.id === id && id !== heroId ? 1 : 0;
      invalidate();
    },
    retryCover(id) { const it = items.get(id); if (it) { it.coverState = "none"; loadCover(it, id === heroId); } },
    setActive(on) { active = on; if (on) invalidate(); else { cancelAnimationFrame(raf); raf = 0; } },
    setReducedMotion(on) { reduced = on; },
    setPlaying(on) { ssl.userData.leds.material.color.setRGB(on ? 0.3 : 0.18, on ? 1.0 : 0.75, on ? 0.42 : 0.3); invalidate(); },
    stats() {
      let textureBytes = 0;
      const seen = new Set();
      scene.traverse((o) => {
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of ms) for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "alphaMap"]) {
          const t = m[k];
          if (!t || seen.has(t) || !t.image) continue;
          seen.add(t);
          const w = t.image.width || t.image.naturalWidth || 0, h = t.image.height || t.image.naturalHeight || 0;
          textureBytes += w * h * 4 * (t.generateMipmaps === false ? 1 : 4 / 3);
        }
      });
      return { ...stats, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, textureMiB: +(textureBytes / 1048576).toFixed(1), pixelRatio: renderer.getPixelRatio(), size: [W, H], software, view: { elevationDeg: 78, fovDeg: FOV, camera: camera.position.toArray().map((v) => +v.toFixed(3)) } };
    },
    // where the held case's outline is on screen now (CSS px), for checks
    heroScreenRect() {
      const it = heroId && items.get(heroId);
      if (!it || it.lift <= 0) return null;
      it.obj.updateMatrixWorld(true);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const v = new THREE.Vector3(), r = el.getBoundingClientRect();
      for (const c of corners) {
        v.copy(c).applyMatrix4(it.obj.matrixWorld).project(camera);
        const x = ((v.x + 1) / 2) * W + r.left, y = ((1 - v.y) / 2) * H + r.top;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      return { left: x0, top: y0, right: x1, bottom: y1, width: x1 - x0, height: y1 - y0, lift: it.lift };
    },
    renderer,
    // (checks) the extension object must be kept: a lost context no longer hands it out
    loseContext() { loseExt = renderer.getContext().getExtension("WEBGL_lose_context"); loseExt?.loseContext(); },
    restoreContext() { loseExt?.restoreContext(); },
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("webglcontextlost", onLost);
      el.removeEventListener("webglcontextrestored", onRestored);
      document.removeEventListener("visibilitychange", onVis);
      for (const it of items.values()) it.insertMat.map?.dispose();
      disposables.forEach((d) => d.dispose?.());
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
