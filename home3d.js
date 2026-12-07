// The 3D home on the Lights tab: a sample home built from the rooms your lights are in, with
// furniture and each light glowing in its real colour. Tap a light to switch it; in Edit layout,
// drag lights and rooms to where they really are (and a room's corner to resize it).
//
// Everything is in metres: x to the right, z towards the viewer (the front of the home), y up.
// A room is a rectangle { x, z, w, d } (its back-left corner, width and depth); its furniture and
// lights are placed relative to that corner, so moving a room carries them along.
// The layout people make is saved per home: { v: 1, rooms: { name: {x,z,w,d} }, lights: { id: {room,x,z} } }.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildItem, footprint } from './furniture3d.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const snap = (v, s = 0.05) => Math.round(v / s) * s;
const norm = (s) => String(s || '').toLowerCase();

// ---------------------------------------------------------------------------
// rooms: what kind each one is (from its name), and how big it starts out
// ---------------------------------------------------------------------------
const KINDS = [
  [/closet|pantry|storage|wardrobe|walk-in|mech/, 'closet'],
  [/out|porch|patio|yard|garden|deck|balcon|terrace|driveway|front door|backyard/, 'outside'],
  [/kitchen/, 'kitchen'], [/dining/, 'dining'], [/bath|toilet|powder|restroom|shower|wc\b/, 'bath'],
  [/bed|guest|nursery|kid|master|primary|sleep/, 'bedroom'], [/office|study|den|work/, 'office'],
  [/living|family|lounge|tv|great|sitting|front room/, 'living'], [/hall|entry|foyer|stair|landing|mud/, 'hall'],
  [/laundry|utility/, 'laundry'], [/garage|shed/, 'garage'],
];
const kindOf = (name) => (KINDS.find(([re]) => re.test(norm(name))) || [0, 'room'])[1];
const SIZE = { bedroom: [3.7, 3.5], living: [5, 4.2], kitchen: [3.8, 3.2], dining: [3.4, 3.2], bath: [2.6, 2.3], office: [3.1, 3],
  hall: [3, 1.8], laundry: [2.3, 2], garage: [5.4, 5.4], room: [3.6, 3.4], outside: [4, 2.2], closet: [1.6, 1.4] };
const ORDER = ['living', 'kitchen', 'dining', 'room', 'office', 'bedroom', 'bath', 'closet', 'hall', 'laundry', 'garage'];
const OTHER = 'Other';

/** A starting plan: indoor rooms packed into a tidy rectangle, outdoor ones along the front. */
export function autoRooms(names) {
  const inside = names.filter((n) => kindOf(n) !== 'outside')
    .sort((a, b) => ORDER.indexOf(kindOf(a)) - ORDER.indexOf(kindOf(b)));
  const outside = names.filter((n) => kindOf(n) === 'outside');
  const area = inside.reduce((s, n) => s + SIZE[kindOf(n)][0] * SIZE[kindOf(n)][1], 0);
  const target = clamp(Math.sqrt(area) * 1.3, 5.5, 13);
  const rows = [];
  let row = [];
  let rw = 0;
  for (const n of inside) {
    const [w] = SIZE[kindOf(n)];
    if (row.length && rw + w > target * 1.08) { rows.push(row); row = []; rw = 0; }
    row.push(n); rw += w;
  }
  if (row.length) rows.push(row);
  const width = rows.length ? Math.max(...rows.map((r) => r.reduce((s, n) => s + SIZE[kindOf(n)][0], 0))) : 5;
  const out = {};
  let z = 0;
  for (const r of rows) {
    const sum = r.reduce((s, n) => s + SIZE[kindOf(n)][0], 0);
    const d = Math.max(...r.map((n) => SIZE[kindOf(n)][1]));
    let x = 0;
    for (const n of r) {
      const w = snap((SIZE[kindOf(n)][0] * width) / sum, 0.05);
      out[n] = { x: snap(x), z: snap(z), w, d };
      x += w;
    }
    z += d;
  }
  if (outside.length) {
    const w = Math.max(width, outside.length * 3) / outside.length;
    outside.forEach((n, i) => { out[n] = { x: snap(i * w), z: snap(z), w: snap(w), d: 2.2 }; });
  }
  // centre the plan on the origin
  const all = Object.values(out);
  const cx = (Math.min(...all.map((r) => r.x)) + Math.max(...all.map((r) => r.x + r.w))) / 2;
  const cz = (Math.min(...all.map((r) => r.z)) + Math.max(...all.map((r) => r.z + r.d))) / 2;
  for (const r of all) { r.x = snap(r.x - cx); r.z = snap(r.z - cz); }
  return out;
}

// ---------------------------------------------------------------------------
// furniture for each kind of room, and the spots where lights go
// ---------------------------------------------------------------------------
// Items are in the room's frame: x across from its left wall, z forward from its back wall.
// rot as in furniture3d.js: 0 faces the front (+z), 180 faces the back wall, 90 faces left, 270 right.
function furnish(kind, w, d) {
  const I = [];
  const S = { lamp: [], floor: [], ceiling: [{ x: w / 2, z: d / 2 }], pendant: [], strip: [], sconce: [] };
  if (kind === 'closet' || w < 1.8 || d < 1.5) return { items: I, spots: S };   // too small for furniture
  const add = (type, x, z, rot = 0, extra = {}) => I.push({ type, x, z, rot, ...extra });
  if (kind === 'bedroom') {
    const [bw, bd] = w < 3 ? [1.37, 1.9] : [1.52, 2.03];
    add('rug', w / 2, 0.1 + bd * 0.7, 0, { w: Math.min(w - 0.4, 2.4), d: 1.7 });
    add('bed', w / 2, 0.08 + bd / 2, 0, { w: bw, d: bd, color: '#8ea6c2' });
    for (const sx of [-1, 1]) {
      const x = w / 2 + sx * (bw / 2 + 0.3);
      if (x > 0.25 && x < w - 0.25) { add('nightstand', x, 0.26); S.lamp.push({ x, z: 0.26 }); }
    }
    if (d > bd + 1.3) add('dresser', w / 2, d - 0.26, 180, { w: Math.min(1.4, w - 1) });
    S.floor.push({ x: 0.3, z: d - 0.3 }, { x: w - 0.3, z: d - 0.3 });
    S.strip.push({ x: w / 2, z: 0.02, len: Math.min(bw + 0.3, w - 0.4), y: 1.0 });
  } else if (kind === 'living') {
    add('rug', w / 2, d * 0.52, 0, { w: Math.min(w - 0.8, 2.6), d: Math.min(d - 1.4, 1.8) });
    add('tv-stand', w / 2, 0.24, 0, { w: 1.6 });
    add('tv', w / 2, 0.16, 0, { lift: 0.5 });
    add('coffee-table', w / 2, d * 0.52, 0);
    add('sofa', w / 2, d - 0.5, 180, { w: Math.min(2.2, w - 1.4) });
    const end = Math.min(2.2, w - 1.4) / 2 + 0.35;
    add('round-table', w / 2 + end, d - 0.45, 0, { w: 0.45 });
    S.lamp.push({ x: w / 2 + end, z: d - 0.45 });
    S.floor.push({ x: w / 2 - end, z: d - 0.42 }, { x: 0.35, z: 0.35 });
    if (w > 4.4) add('armchair', 0.65, d * 0.52, 270);
    add('plant', w - 0.4, 0.4, 0);
    S.strip.push({ x: w / 2, z: 0.03, len: 1.35, y: 0.88, tv: true });
    S.pendant.push({ x: w / 2, z: d * 0.52 });
  } else if (kind === 'kitchen') {
    add('fridge', 0.5, 0.42, 0);
    const run = [['counter', 0.9], ['sink-counter', 0.9], ['range', 0.76], ['counter', 0.9], ['counter', 0.9]];
    let x = 0.98;
    for (const [t, cw] of run) { if (x + cw > w - 0.05) break; add(t, x + cw / 2, 0.33, 0); x += cw; }
    if (d >= 3 && w >= 3.2) {
      add('island', w / 2, d * 0.64, 0, { w: Math.min(1.8, w - 1.6) });
      for (const sx of [-0.4, 0.4]) add('stool', w / 2 + sx, d * 0.64 + 0.75, 0);
      S.pendant.push({ x: w / 2, z: d * 0.64 });
    }
    S.lamp.push({ x: w - 0.4, z: 0.33 });
    S.strip.push({ x: (0.98 + Math.min(x, w)) / 2, z: 0.02, len: Math.max(0.8, Math.min(x, w) - 1.1), y: 1.0 });
  } else if (kind === 'dining') {
    add('rug', w / 2, d / 2, 0, { w: Math.min(w - 0.6, 2.6), d: Math.min(d - 0.6, 2) });
    add('dining-table', w / 2, d / 2, 0);
    add('plant', 0.4, 0.4, 0);
    S.pendant.push({ x: w / 2, z: d / 2 });
    S.floor.push({ x: w - 0.35, z: 0.35 });
  } else if (kind === 'bath') {
    add('vanity', 0.7, 0.3, 0, { w: 1.0 });
    if (w > 2.1) add('toilet', 1.55, 0.38, 0);
    add('tub', w / 2, d - 0.4, 180, { w: Math.min(1.52, w - 0.3) });
    S.lamp.push({ x: 0.35, z: 0.3 });
  } else if (kind === 'office') {
    add('desk', w / 2, 0.32, 0);
    add('chair', w / 2, 0.85, 180);
    add('bookshelf', 0.55, d - 0.18, 180);
    add('rug', w / 2, d * 0.55, 0, { w: Math.min(w - 0.6, 2), d: 1.4 });
    S.lamp.push({ x: w / 2 + 0.42, z: 0.3 });
    S.floor.push({ x: w - 0.35, z: d - 0.35 });
  } else if (kind === 'laundry') {
    add('washer', 0.45, 0.36, 0); add('dryer', 1.16, 0.36, 0);
  } else if (kind === 'hall') {
    add('plant', w - 0.35, 0.35, 0);
    S.floor.push({ x: 0.35, z: 0.35 });
  } else if (kind === 'garage') {
    add('box', 0.5, 0.4, 0, { w: 1.6, d: 0.5, h: 1.8, color: '#8d8f93' });
  } else if (kind === 'outside') {
    S.ceiling = [];
    add('round-table', w / 2, d * 0.55, 0, { w: 0.7, h: 0.72 });
    for (const sx of [-0.65, 0.65]) add('chair', w / 2 + sx, d * 0.55, sx < 0 ? 270 : 90);
    add('plant', 0.45, d - 0.45, 0, { w: 0.6, h: 0.9 });
    add('plant', w - 0.45, d - 0.45, 0, { w: 0.6, h: 0.9 });
    S.sconce.push({ x: w / 2 - 0.9, z: 0.04 }, { x: w / 2 + 0.9, z: 0.04 });
    S.strip.push({ x: w / 2, z: d - 0.05, len: w - 0.6, y: 1.9, string: true });
  } else {
    add('rug', w / 2, d / 2, 0, { w: Math.min(w - 0.6, 2.2), d: Math.min(d - 0.6, 1.6) });
    add('armchair', w / 2 - 0.6, d / 2, 0);
    add('round-table', w / 2 + 0.25, d / 2 + 0.1, 0, { w: 0.45 });
    add('bookshelf', w / 2, 0.18, 0);
    S.lamp.push({ x: w / 2 + 0.25, z: d / 2 + 0.1 });
    S.floor.push({ x: w - 0.35, z: 0.35 });
  }
  return { items: I, spots: S };
}

/** What a light looks like, from its name. */
function fixtureKind(name, roomKind) {
  const n = norm(name);
  if (/strip|led|tv|backlight|under ?cab|string|fairy|neon|rope/.test(n)) return 'strip';
  if (/pendant|island|chandelier|over the table|dining light/.test(n)) return 'pendant';
  if (/floor|standing|torch|arc lamp|corner/.test(n)) return 'floor';
  if (/ceiling|overhead|recessed|downlight|can light|flush|fan|main light|spot/.test(n)) return 'ceiling';
  if (/porch|outdoor|flood|sconce|wall|garden|patio|path|lantern|security/.test(n) || roomKind === 'outside') return 'sconce';
  if (/lamp|bedside|nightstand|table|desk|reading|bulb|light bar|bar/.test(n)) return 'lamp';
  return 'lamp';
}
const FALLBACK = { lamp: ['lamp', 'floor', 'ceiling'], floor: ['floor', 'lamp', 'ceiling'], ceiling: ['ceiling', 'pendant', 'floor'],
  pendant: ['pendant', 'ceiling', 'floor'], strip: ['strip', 'floor', 'ceiling'], sconce: ['sconce', 'floor', 'ceiling'] };
const DEFAULT_COLOR = '#ffd39a';
// a white shade ("2700K") as the colour it looks like
function shadeHex(c) {
  const m = /^(\d{4})K$/i.exec(String(c || '')); if (!m) return c;
  const t = Math.max(1000, Math.min(40000, Number(m[1]))) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return '#' + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// the view
// ---------------------------------------------------------------------------
export function mount3d(host, opts) {
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const isDark = () => String(getComputedStyle(document.documentElement).colorScheme).includes('dark');

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !!opts.capture });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  host.appendChild(renderer.domElement);
  const canvas = renderer.domElement;
  const labels = new CSS2DRenderer();
  Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
  host.appendChild(labels.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 120);     // a near limit of 0.5 m keeps depth sharp (the view never gets closer than 3 m)
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.maxPolarAngle = 1.15;      // never down at floor level
  controls.minPolarAngle = 0;
  controls.minDistance = 3;
  controls.maxDistance = 40;
  let dirty = true;
  const invalidate = () => { dirty = true; kick(); };
  controls.addEventListener('change', invalidate);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  const sun = new THREE.DirectionalLight(0xfff1df, 0);
  sun.position.set(-6, 14, 9);
  scene.add(hemi, sun);
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x12161c, roughness: 1 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.16;
  scene.add(ground);

  // ---------- materials ----------
  function canvasTex(size, draw, metres) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    t.repeat.set(1 / metres, 1 / metres);
    return t;
  }
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const woodTex = canvasTex(512, (g, n) => {
    const w = n / 5;
    for (let i = 0; i < 5; i++) {
      const l = 0.86 + rnd() * 0.24;
      g.fillStyle = `rgb(${190 * l | 0}, ${150 * l | 0}, ${112 * l | 0})`;
      g.fillRect(i * w, 0, w, n);
      g.globalAlpha = 0.07;
      for (let j = 0; j < 14; j++) { g.fillStyle = rnd() > 0.5 ? '#4a2f1b' : '#f3d9b8'; g.fillRect(i * w + rnd() * w, 0, 1 + rnd() * 2, n); }
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(55,35,20,0.5)';
      g.fillRect(i * w, 0, 2, n);
      g.fillRect(i * w, rnd() * n, w, 2);
    }
  }, 1.0);
  const tileTex = canvasTex(128, (g, n) => {
    g.fillStyle = '#dcdfe1'; g.fillRect(0, 0, n, n);
    g.fillStyle = '#b9bec2'; g.fillRect(0, 0, n, 3); g.fillRect(0, 0, 3, n);
  }, 0.3);
  const floorMats = {
    wood: new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.72 }),
    tile: new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.45 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x9a9d9f, roughness: 0.95 }),
    deck: new THREE.MeshStandardMaterial({ map: woodTex, color: 0xb9a48c, roughness: 0.85 }),
  };
  const floorFor = (kind) => (kind === 'bath' || kind === 'laundry' || kind === 'kitchen' ? 'tile' : kind === 'garage' ? 'concrete' : kind === 'outside' ? 'deck' : 'wood');
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 1 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xece8e1, roughness: 0.92 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.9 });
  const boxMats = [wallMat, wallMat, capMat, wallMat, wallMat, wallMat];
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fd0ee, transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false });
  const matCache = new Map();
  const matFor = (c) => {
    if (!matCache.has(c)) matCache.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
    return matCache.get(c);
  };
  const haloTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();

  // Always evening in here, so the lights glow: the app's own dark background in a dark theme,
  // a deep blue-grey tinted with the theme's accent in a light one.
  function applyTheme() {
    const dark = isDark();
    const bg = dark ? new THREE.Color(cssVar('--bg') || '#0b0f14') : new THREE.Color('#2a3546').lerp(new THREE.Color(cssVar('--accent') || '#0E7469'), 0.15);
    scene.background = bg;
    host.style.background = '#' + bg.getHexString();
    groundMat.color.copy(bg).lerp(new THREE.Color(0xffffff), 0.06);
    hemi.color.set(0x8aa0d0);
    hemi.groundColor.set(0x1c1a18);
    hemi.intensity = 0.8;
    sun.intensity = 0;
    invalidate();
  }

  // ---------- the home ----------
  let data = opts.data || { lights: [] };
  let layout = { v: 1, rooms: {}, lights: {}, items: {} };
  const roomsGroup = new THREE.Group();
  const wallGroup = new THREE.Group();
  scene.add(roomsGroup, wallGroup);
  const R = new Map();      // room name -> { name, kind, rect, group, floor, items, spots, label, handle }
  const F = new Map();      // light id -> fixture
  let hits = [];
  let itemObjs = [];        // furniture meshes, to pick up and move in Edit layout

  const roomNameOf = (l) => l.room || OTHER;
  function roomNames() {
    const names = [];
    for (const l of data.lights || []) { const n = roomNameOf(l); if (!names.includes(n)) names.push(n); }
    return names;
  }

  function setLayout(raw) {
    const names = roomNames();
    const saved = raw && raw.rooms && typeof raw.rooms === 'object' ? raw.rooms : {};
    const auto = autoRooms(names);
    const rooms = {};
    const known = [...names.filter((n) => saved[n] && Number.isFinite(saved[n].x)),
      ...Object.keys(saved).filter((n) => !names.includes(n) && saved[n] && saved[n].extra && Number.isFinite(saved[n].x))];
    for (const n of known) rooms[n] = { ...saved[n] };
    // rooms that are new since the layout was saved go to the right of the home
    if (known.length && names.some((n) => !rooms[n])) {
      let x = Math.max(...known.map((n) => rooms[n].x + rooms[n].w));
      let z = Math.min(...known.map((n) => rooms[n].z));
      for (const n of names.filter((m) => !rooms[m])) {
        const [w, d] = SIZE[kindOf(n)];
        rooms[n] = { x, z, w, d };
        z += d;
      }
    } else if (!known.length) Object.assign(rooms, auto);
    layout = { v: 1, rooms, lights: raw && raw.lights && typeof raw.lights === 'object' ? { ...raw.lights } : {},
      items: raw && raw.items && typeof raw.items === 'object' ? JSON.parse(JSON.stringify(raw.items)) : {},
      plan: raw && raw.plan && Number.isFinite(raw.plan.w) ? { ...raw.plan } : null };
  }

  function disposeTree(o) {
    o.traverse((c) => {
      if (c.geometry) c.geometry.dispose();
      if (c.element) c.element.remove();
    });
  }

  function surfaceAt(room, x, z) {
    let top = 0;
    for (const it of room.items) {
      if (it.type === 'rug' || it.type === 'tv') continue;
      const fp = footprint(it);
      const turned = it.rot % 180 !== 0;
      const hw = (turned ? fp.d : fp.w) / 2;
      const hd = (turned ? fp.w : fp.d) / 2;
      if (Math.abs(x - it.x) <= hw && Math.abs(z - it.z) <= hd) top = Math.max(top, (it.lift || 0) + fp.h);
    }
    return top;
  }

  function buildRoom(name) {
    itemObjs = itemObjs.filter((o) => o.userData.item && o.userData.item.room !== name);
    const old = R.get(name);
    if (old) { disposeTree(old.group); roomsGroup.remove(old.group); }
    const rect = layout.rooms[name];
    const kind = rect.kind || kindOf(name);
    const group = new THREE.Group();
    group.position.set(rect.x, 0, rect.z);
    const { items, spots } = furnish(kind, rect.w, rect.d);
    // furniture people moved or turned (Edit layout): { room: { "bed-1": { x, z, rot } } }
    const moved = (layout.items && layout.items[name]) || {};
    items.forEach((it, i) => {
      it.id = `${it.type}-${i}`;
      const m = moved[it.id];
      if (m && Number.isFinite(m.x) && Number.isFinite(m.z)) {
        const was = { x: it.x, z: it.z };
        it.x = clamp(m.x, 0.05, rect.w - 0.05); it.z = clamp(m.z, 0.05, rect.d - 0.05);
        if (Number.isFinite(m.rot)) it.rot = ((m.rot % 360) + 360) % 360;
        // a lamp spot on a nightstand moves with it
        for (const sp of spots.lamp) if (Math.abs(sp.x - was.x) < 0.01 && Math.abs(sp.z - was.z) < 0.01) { sp.x = it.x; sp.z = it.z; }
      }
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(rect.w, rect.d), floorMats[floorFor(kind)]);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(rect.w / 2, 0.001, rect.d / 2);
    floor.userData.room = name;
    // the slab's top sits a little under the floor: 1 mm apart, the two flickered in dark stripes as the view moved
    const slab = new THREE.Mesh(new THREE.BoxGeometry(rect.w, 0.13, rect.d), slabMat);
    slab.position.set(rect.w / 2, -0.085, rect.d / 2);
    group.add(floor, slab);
    for (const it of items) {
      const obj = buildItem(it, matFor);
      let lift = it.lift || 0;
      obj.position.set(it.x, lift, it.z);
      obj.rotation.y = THREE.MathUtils.degToRad(-it.rot);
      if (it.type !== 'rug') { obj.traverse((o) => { o.userData.item = { room: name, id: it.id }; }); itemObjs.push(obj); }
      group.add(obj);
    }
    const room = { name, kind, rect, group, floor, items, spots };
    // the room's name, on the floor near its front edge
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'h3d-room' + (roomNames().includes(name) || name === OTHER ? '' : ' nolights');   // no lights: name only while editing
    el.innerHTML = '<span class="dot"></span>';
    el.append(name);
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      // editing: drag the label to move its room, or tap it to rename the room
      if (editing) { e.preventDefault(); const rr = layout.rooms[name]; begin(e, { type: 'room', name, x0: rr.x, z0: rr.z, label: true }); }
    });
    el.addEventListener('click', (e) => { e.stopPropagation(); if (!editing) opts.onRoom?.(name === OTHER ? '' : name); });
    room.label = new CSS2DObject(el);
    room.label.position.set(rect.w / 2, 0.02, rect.d - 0.28);
    group.add(room.label);
    // resize handle (Edit layout)
    const hd = document.createElement('div');
    hd.className = 'h3d-handle';
    hd.title = 'Drag to resize';
    hd.addEventListener('pointerdown', (e) => startResize(e, name));
    room.handle = new CSS2DObject(hd);
    room.handle.position.set(rect.w, 0.05, rect.d);
    group.add(room.handle);
    roomsGroup.add(group);
    R.set(name, room);
    return room;
  }

  // ---------- walls: one low wall along every room edge, shared edges drawn once, with doors ----------
  const WALL_H = 1.0;
  const T = 0.11;
  function buildWalls() {
    for (const m of wallGroup.children) m.geometry.dispose();
    wallGroup.clear();
    const lines = new Map();   // "h:z" or "v:x" -> [{a,b,out}]
    const push = (k, a, b, room) => { if (!lines.has(k)) lines.set(k, []); lines.get(k).push({ a, b, room }); };
    const inside = [...R.values()].filter((r) => r.kind !== 'outside');
    for (const r of inside) {
      const { x, z, w, d } = r.rect;
      push('h:' + snap(z).toFixed(2), x, x + w, r.name);
      push('h:' + snap(z + d).toFixed(2), x, x + w, r.name);
      push('v:' + snap(x).toFixed(2), z, z + d, r.name);
      push('v:' + snap(x + w).toFixed(2), z, z + d, r.name);
    }
    for (const [k, segs] of lines) {
      const horiz = k[0] === 'h';
      const at = parseFloat(k.slice(2));
      // cut the line into pieces between every end point, keep each piece once, note which rooms share it
      const cuts = [...new Set(segs.flatMap((s) => [s.a, s.b]).map((v) => +v.toFixed(3)))].sort((p, q) => p - q);
      for (let i = 0; i < cuts.length - 1; i++) {
        const a = cuts[i], b = cuts[i + 1];
        if (b - a < 0.05) continue;
        const owners = [...new Set(segs.filter((s) => s.a <= a + 1e-3 && s.b >= b - 1e-3).map((s) => s.room))];
        if (!owners.length) continue;
        const shared = owners.length > 1;
        const openings = [];
        if (shared && b - a > 1.1) openings.push([(a + b) / 2 - 0.42, (a + b) / 2 + 0.42, 'door']);
        else if (!shared && b - a > 2.2) openings.push([(a + b) / 2 - 0.6, (a + b) / 2 + 0.6, 'window']);
        let cur = a - T / 2;
        const piece = (u0, u1, y0, y1, mat, thick = T) => {
          if (u1 - u0 < 0.02) return;
          const geo = new THREE.BoxGeometry(horiz ? u1 - u0 : thick, y1 - y0, horiz ? thick : u1 - u0);
          const m = new THREE.Mesh(geo, mat);
          const mid = (u0 + u1) / 2;
          m.position.set(horiz ? mid : at, (y0 + y1) / 2, horiz ? at : mid);
          wallGroup.add(m);
        };
        for (const [o0, o1, kind] of openings) {
          piece(cur, o0, 0, WALL_H, boxMats);
          if (kind === 'window') { piece(o0, o1, 0, 0.75, boxMats); piece(o0, o1, 0.75, WALL_H, glassMat, T * 0.3); }
          cur = o1;
        }
        piece(cur, b + T / 2, 0, WALL_H, boxMats);
      }
    }
    invalidate();
  }

  // ---------- lights ----------
  function glowMat(fx, base, color = 0xdedad2, extra = {}) {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, emissive: 0x000000, ...extra });
    fx.emissive.push({ mat, base });
    return mat;
  }
  function halo(fx, pos, size) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    s.position.copy(pos);
    s.visible = false;
    fx.group.add(s);
    fx.halos.push({ sprite: s, size });
  }
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  function hit(fx, pos, r) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), hitMat);
    m.position.copy(pos);
    m.userData.lightId = fx.id;
    fx.group.add(m);
    fx.hitAt = pos.clone();
  }

  /** Where each light goes: its saved spot, else the next free spot of its kind in its room. */
  function placeAll() {
    const used = new Map();
    const place = new Map();
    for (const l of data.lights || []) {
      const room = R.get(roomNameOf(l));
      if (!room) continue;
      const kind = fixtureKind(l.name, room.kind);
      const saved = layout.lights[l.id];
      if (saved && saved.room === room.name && Number.isFinite(saved.x)) {
        place.set(l.id, { room, kind, x: clamp(saved.x, 0.1, room.rect.w - 0.1), z: clamp(saved.z, 0.05, room.rect.d - 0.05), saved: true });
        continue;
      }
      if (!used.has(room.name)) used.set(room.name, {});
      const u = used.get(room.name);
      let spot = null;
      let as = kind;
      for (const k of FALLBACK[kind]) {
        const list = room.spots[k] || [];
        u[k] = u[k] || 0;
        if (u[k] < list.length) { spot = list[u[k]++]; as = k; break; }
      }
      if (!spot) { const n = (u.extra = (u.extra || 0) + 1); spot = { x: clamp(room.rect.w * (0.25 + 0.17 * (n % 4)), 0.3, room.rect.w - 0.3), z: clamp(room.rect.d * 0.3 + 0.4 * Math.floor(n / 4), 0.3, room.rect.d - 0.3) }; as = kind === 'strip' ? 'floor' : kind; }
      place.set(l.id, { room, kind: as, ...spot });
    }
    return place;
  }

  function buildFixture(l, p) {
    const old = F.get(l.id);
    if (old) { disposeTree(old.group); old.group.parent?.remove(old.group); }
    const fx = { id: l.id, group: new THREE.Group(), lights: [], emissive: [], halos: [], level: old ? old.level : 0,
      color: old ? old.color.clone() : new THREE.Color(shadeHex(l.color) || DEFAULT_COLOR), target: 0, targetColor: new THREE.Color(), place: p };
    const { room, kind, x, z } = p;
    const metal = matFor('#3b3f45');
    if (kind === 'lamp' || kind === 'floor') {
      const floorLamp = kind === 'floor';
      const base = floorLamp ? 0 : surfaceAt(room, x, z);
      const height = floorLamp ? 1.55 : 0.5;
      const shadeY = base + height - 0.12;
      if (floorLamp) {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.03, 24), metal);
        foot.position.set(x, 0.015, z);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, height - 0.2, 8), metal);
        pole.position.set(x, (height - 0.2) / 2, z);
        fx.group.add(foot, pole);
      } else {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.24, 16), matFor('#c7b9a3'));
        foot.position.set(x, base + 0.12, z);
        fx.group.add(foot);
      }
      const r = floorLamp ? [0.14, 0.2, 0.28] : [0.08, 0.13, 0.18];
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(r[0], r[1], r[2], 28, 1, true), glowMat(fx, 0.55, 0xefe5d3, { side: THREE.DoubleSide, roughness: 0.9 }));
      shade.position.set(x, shadeY, z);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), glowMat(fx, 3));
      bulb.position.set(x, shadeY - 0.03, z);
      fx.group.add(shade, bulb);
      const pl = new THREE.PointLight(0xffffff, 0, 5, 2);
      pl.position.set(x, shadeY - 0.05, z);
      fx.group.add(pl);
      fx.lights.push({ light: pl, base: floorLamp ? 6 : 3.5 });
      halo(fx, new THREE.Vector3(x, shadeY, z), floorLamp ? 1.1 : 0.8);
      hit(fx, new THREE.Vector3(x, shadeY - 0.05, z), 0.3);
    } else if (kind === 'pendant') {
      const dark = matFor('#2a2e34');
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.2, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0x2a2e34, side: THREE.DoubleSide, roughness: 0.6 }));
      shade.position.set(x, 1.62, z);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.5, 6), dark);
      cord.position.set(x, 1.97, z);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), glowMat(fx, 3));
      bulb.position.set(x, 1.54, z);
      fx.group.add(cord, shade, bulb);
      const pl = new THREE.PointLight(0xffffff, 0, 4.5, 2);
      pl.position.set(x, 1.45, z);
      fx.group.add(pl);
      fx.lights.push({ light: pl, base: 6 });
      halo(fx, new THREE.Vector3(x, 1.52, z), 0.8);
      hit(fx, new THREE.Vector3(x, 1.58, z), 0.35);
    } else if (kind === 'strip') {
      const len = p.len || 1.2;
      const y = p.y || 0.9;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(len, p.string ? 0.025 : 0.035, 0.03), glowMat(fx, 2.5, 0x222222));
      bar.position.set(x, y, z + 0.02);
      fx.group.add(bar);
      if (p.string) {
        for (let i = 0; i <= 8; i++) {
          const b = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), glowMat(fx, 3, 0xf3efe6));
          b.position.set(x - len / 2 + (len * i) / 8, y - 0.05, z + 0.02);
          fx.group.add(b);
        }
      }
      const wash = new THREE.Mesh(new THREE.PlaneGeometry(len + 1, 1.1), new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
      wash.position.set(x, y, z + (p.string ? 0.03 : -0.02));
      fx.group.add(wash);
      fx.wash = wash;
      const pl = new THREE.PointLight(0xffffff, 0, 3.2, 2);
      pl.position.set(x, y, z + 0.3);
      fx.group.add(pl);
      fx.lights.push({ light: pl, base: 3 });
      hit(fx, new THREE.Vector3(x, y, z + 0.05), Math.max(0.3, len * 0.35));
    } else if (kind === 'sconce') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.1), metal);
      box.position.set(x, 1.65, z + 0.05);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.18, 0.06), glowMat(fx, 2.6, 0xf1ead8));
      glass.position.set(x, 1.65, z + 0.11);
      fx.group.add(box, glass);
      const pl = new THREE.PointLight(0xffffff, 0, 4.5, 2);
      pl.position.set(x, 1.6, z + 0.35);
      fx.group.add(pl);
      fx.lights.push({ light: pl, base: 5 });
      halo(fx, new THREE.Vector3(x, 1.65, z + 0.15), 0.9);
      hit(fx, new THREE.Vector3(x, 1.65, z + 0.12), 0.3);
    } else {
      const y = 1.6;
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 32), glowMat(fx, 2.2, 0xe9e6df));
      disk.position.set(x, y, z);
      fx.group.add(disk);
      const reach = 0.55 * Math.sqrt(room.rect.w * room.rect.d);
      const spot = new THREE.SpotLight(0xffffff, 0, 9, clamp(Math.atan(reach / (y - 0.05)), 0.45, 1.2), 0.7, 1.6);
      spot.position.set(x, y - 0.05, z);
      spot.target.position.set(x, 0, z);
      fx.group.add(spot, spot.target);
      fx.lights.push({ light: spot, base: 23 * Math.pow((y - 0.05) / 2.34, 1.6) });
      halo(fx, new THREE.Vector3(x, y - 0.05, z), 1.0);
      hit(fx, new THREE.Vector3(x, y, z), 0.35);
    }
    fx.group.traverse((o) => { if (o.isMesh) o.userData.lightId = l.id; });
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'h3d-dot';
    el.setAttribute('aria-label', `Switch ${l.name} on or off`);
    el.addEventListener('pointerdown', (e) => { if (editing) startDragLight(e, l.id); else e.stopPropagation(); });
    el.addEventListener('click', (e) => { e.stopPropagation(); if (!editing && !moved) opts.toggle?.(l.id); });
    fx.dot = new CSS2DObject(el);
    fx.dot.position.copy(fx.hitAt);
    fx.group.add(fx.dot);
    room.group.add(fx.group);
    F.set(l.id, fx);
    setTarget(l);
    fx.level = old ? old.level : fx.target;
    fx.color.copy(old ? old.color : fx.targetColor);
    applyFx(fx);
    return fx;
  }

  function applyFx(fx) {
    const L = fx.level;
    for (const { light, base } of fx.lights) { light.intensity = base * L; light.color.copy(fx.color); }
    for (const { mat, base } of fx.emissive) { mat.emissive.copy(fx.color); mat.emissiveIntensity = L > 0.002 ? base * (0.3 + 0.7 * L) : 0; }
    for (const { sprite, size } of fx.halos) {
      sprite.visible = L > 0.01;
      sprite.material.opacity = Math.min(1, L * 1.3) * 0.8;
      sprite.material.color.copy(fx.color);
      const s = size * (0.55 + 0.6 * L);
      sprite.scale.set(s, s, 1);
    }
    if (fx.wash) { fx.wash.visible = L > 0.01; fx.wash.material.opacity = Math.min(1, L * 1.4) * 0.9; fx.wash.material.color.copy(fx.color); }
  }
  function setTarget(l) {
    const fx = F.get(l.id);
    if (!fx) return;
    fx.target = l.is_on && l.reachable !== false ? Math.max(0.08, (l.brightness ?? 100) / 100) : 0;
    fx.targetColor.set(shadeHex(l.color) || DEFAULT_COLOR);
    const el = fx.dot.element;
    el.classList.toggle('on', !!l.is_on);
    el.classList.toggle('offline', l.reachable === false);
    el.style.setProperty('--c', shadeHex(l.color) || DEFAULT_COLOR);
    el.title = `${l.name}: ${l.reachable === false ? 'not answering' : l.is_on ? 'on' : 'off'}`;
  }
  function stepFx(dt) {
    let busy = false;
    const k = 1 - Math.exp(-dt * 9);
    for (const fx of F.values()) {
      const dl = fx.target - fx.level;
      const dc = Math.abs(fx.color.r - fx.targetColor.r) + Math.abs(fx.color.g - fx.targetColor.g) + Math.abs(fx.color.b - fx.targetColor.b);
      if (Math.abs(dl) < 0.002 && dc < 0.003) {
        if (fx.level !== fx.target) { fx.level = fx.target; fx.color.copy(fx.targetColor); applyFx(fx); busy = true; }
        continue;
      }
      fx.level += dl * k;
      fx.color.lerp(fx.targetColor, k);
      applyFx(fx);
      busy = true;
    }
    return busy;
  }
  function paintLabels() {
    for (const room of R.values()) {
      const ls = (data.lights || []).filter((l) => roomNameOf(l) === room.name);
      room.label.element.classList.toggle('on', ls.some((l) => l.is_on));
    }
  }

  function rebuild() {
    for (const fx of F.values()) disposeTree(fx.group);
    const levels = new Map([...F].map(([id, fx]) => [id, { level: fx.level, color: fx.color.clone() }]));
    F.clear();
    for (const name of [...R.keys()]) if (!layout.rooms[name]) { disposeTree(R.get(name).group); roomsGroup.remove(R.get(name).group); R.delete(name); }
    itemObjs = itemObjs.filter((o) => o.userData.item && layout.rooms[o.userData.item.room]);
    for (const name of Object.keys(layout.rooms)) buildRoom(name);
    buildWalls();
    const place = placeAll();
    for (const l of data.lights || []) {
      const p = place.get(l.id);
      if (!p) continue;
      const fx = buildFixture(l, p);
      const was = levels.get(l.id);
      if (was) { fx.level = was.level; fx.color.copy(was.color); applyFx(fx); }
    }
    // Only the first dozen cast real light (phones slow down with more); the rest still glow.
    let n = 0;
    for (const fx of F.values()) {
      if (n++ < 12) continue;
      const drop = [];
      fx.group.traverse((o) => { if (o.isLight) drop.push(o); });
      for (const o of drop) o.parent.remove(o);
      fx.lights = [];
    }
    hits = [];
    for (const fx of F.values()) fx.group.traverse((o) => { if (o.isMesh && o.material === hitMat) hits.push(o); });
    paintLabels();
    invalidate();
  }

  // ---------- camera ----------
  function bounds() {
    const rs = Object.values(layout.rooms);
    if (!rs.length) return { cx: 0, cz: 0, w: 6, d: 6 };
    const x0 = Math.min(...rs.map((r) => r.x)), x1 = Math.max(...rs.map((r) => r.x + r.w));
    const z0 = Math.min(...rs.map((r) => r.z)), z1 = Math.max(...rs.map((r) => r.z + r.d));
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
  }
  let tween = null;
  const TOP = { polar: 0.001, azimuth: 0 };      // Edit layout: straight from above
  /** Camera spot that fits the given box (corners projected, then centred and scaled, a few rounds). */
  function fit(box, angle, margin = 0.93) {
    const cam = camera.clone();
    const target = new THREE.Vector3(box.cx, 0.3, box.cz);
    let dist = Math.max(box.w, box.d) * 2;
    const corners = [];
    for (const x of [box.cx - box.w / 2, box.cx + box.w / 2]) for (const z of [box.cz - box.d / 2, box.cz + box.d / 2]) for (const y of [0, 1.1]) corners.push(new THREE.Vector3(x, y, z));
    for (let i = 0; i < 5; i++) {
      cam.position.setFromSphericalCoords(dist, angle.polar, angle.azimuth).add(target);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (const c of corners) { const v = c.clone().project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      const halfH = dist * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      target.addScaledVector(right, ((x0 + x1) / 2) * halfH * cam.aspect).addScaledVector(up, ((y0 + y1) / 2) * halfH);
      dist *= Math.max((x1 - x0) / 2, (y1 - y0) / 2) / margin;
    }
    dist = clamp(dist, 3, 40);
    return { target, pos: new THREE.Vector3().setFromSphericalCoords(dist, angle.polar, angle.azimuth).add(target) };
  }
  function frame(animate = true, angle = editing ? TOP : { polar: 0.9, azimuth: -0.3 }) {
    const { target, pos } = fit(bounds(), angle, angle === TOP ? 0.78 : 0.93);   // room for the buttons above and below
    if (!animate) { camera.position.copy(pos); controls.target.copy(target); controls.update(); invalidate(); return; }
    tween = { t0: performance.now(), ms: 700, p0: camera.position.clone(), t0v: controls.target.clone(), p1: pos, t1: target };
    invalidate();
  }

  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    labels.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  // ---------- render loop (runs only while something moves) ----------
  let raf = 0;
  let last = performance.now();
  let alive = true;
  let manual = false;     // recording video: frames are drawn by capStep only
  function kick() { if (!raf && alive && !manual) { last = performance.now(); raf = requestAnimationFrame(loop); } }
  function loop(now) {
    raf = 0;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let busy = stepFx(dt);
    if (tween) {
      const t = clamp((now - tween.t0) / tween.ms, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(tween.p0, tween.p1, e);
      controls.target.lerpVectors(tween.t0v, tween.t1, e);
      if (t >= 1) tween = null;
      busy = true;
    }
    if (opts.spin) { const a = dt * opts.spin; const off = camera.position.clone().sub(controls.target); off.applyAxisAngle(new THREE.Vector3(0, 1, 0), a); camera.position.copy(controls.target).add(off); busy = true; }
    const moving = controls.update();
    if (busy || moving || dirty) {
      dirty = false;
      renderer.render(scene, camera);
      labels.render(scene, camera);
    }
    if (busy || moving) kick();
  }

  // ---------- Edit layout: drag lights and rooms, resize rooms by their corner ----------
  let editing = false;
  let drag = null;
  let moved = false;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function groundAt(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(floorPlane, p) ? p : null;
  }
  function begin(e, d) {
    if (fingers.size > 1) return;      // two fingers turn and zoom the view, never drag
    drag = { ...d, start: groundAt(e), sx: e.clientX, sy: e.clientY };
    moved = false;
    controls.enabled = false;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
  }
  function startDragLight(e, id) {
    e.stopPropagation();
    e.preventDefault();
    const fx = F.get(id);
    if (!fx) return;
    begin(e, { type: 'light', id, x0: fx.place.x, z0: fx.place.z, room: fx.place.room.name });
  }
  function startResize(e, name) {
    if (!editing) return;
    e.stopPropagation();
    e.preventDefault();
    const r = layout.rooms[name];
    begin(e, { type: 'size', name, w0: r.w, d0: r.d });
  }
  // Touches on the home: one finger on a light or a piece of furniture moves it (Edit layout); anything else,
  // and every two-finger touch, turns, pans and zooms the view. Rooms move by their name tag, so a stray finger
  // on the floor never drags a whole room.
  const fingers = new Set();
  const dropFinger = (e) => fingers.delete(e.pointerId);
  window.addEventListener('pointerup', dropFinger, true);
  window.addEventListener('pointercancel', dropFinger, true);
  // a second finger anywhere (also on a room's name or a light) stops a drag, so pinching never moves things
  const onFinger = (e) => { if (e.pointerType === 'mouse') return; fingers.add(e.pointerId); if (fingers.size > 1) cancelDrag(); };
  window.addEventListener('pointerdown', onFinger, true);
  function cancelDrag() {
    if (!drag) return;
    const d = drag, r = d.name && layout.rooms[d.name];
    if (r && d.type === 'room') { r.x = d.x0; r.z = d.z0; }
    if (r && d.type === 'size') { r.w = d.w0; r.d = d.d0; }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    drag = null; moved = false;
    controls.enabled = !editing;
    rebuild();         // puts back whatever was half moved
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (fingers.size > 1) return;
    if (!editing) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return startDragLight(e, h.object.userData.lightId);
    const f = ray.intersectObjects(itemObjs, true)[0];
    if (f && f.object.userData.item) {
      const { room: name, id } = f.object.userData.item;
      const room = R.get(name), it = room && room.items.find((x) => x.id === id);
      if (!it) return;
      e.stopPropagation(); e.preventDefault();
      begin(e, { type: 'item', room: name, id, x0: it.x, z0: it.z });
    }
  }, { capture: true });

  // Touch is handled here, not by the orbit controls (they miss a finger that lands on a name or a light, then
  // spin the view). Edit layout shows the home from straight above, flat like a floor plan, and never turns:
  // one finger on the floor slides it. Otherwise one finger turns it a little. Two fingers (anywhere) always
  // zoom and slide. A mouse still uses the orbit controls outside Edit layout.
  const TILT = [0.25, 1.15];
  const pts = new Map();
  const pt = (e) => ({ clientX: e.clientX, clientY: e.clientY });
  function moveView(shift) { camera.position.add(shift); controls.target.add(shift); }
  function settle() { controls.update(); camera.updateMatrixWorld(); invalidate(); }
  function zoomAt(screen, k) {
    const g = groundAt(screen);
    const off = camera.position.clone().sub(controls.target);
    const len = off.length(), nl = clamp(len * k, 3, 40);
    k = nl / len;
    if (g) { const t = controls.target; t.set(g.x + (t.x - g.x) * k, t.y, g.z + (t.z - g.z) * k); }
    camera.position.copy(controls.target).add(off.multiplyScalar(k));
    settle();
  }
  function turn(dx, dy) {
    const off = camera.position.clone().sub(controls.target);
    const sp = new THREE.Spherical().setFromVector3(off);
    sp.theta -= dx * 0.008;
    sp.phi = clamp(sp.phi - dy * 0.006, TILT[0], TILT[1]);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sp));
    settle();
  }
  const onEditDown = (e) => {
    if (e.pointerType === 'mouse') { controls.enabled = !editing; if (!editing) return; }
    else controls.enabled = false;
    pts.set(e.pointerId, pt(e)); tween = null;
  };
  const onEditMove = (e) => {
    if (!pts.has(e.pointerId)) return;
    const before = [...pts.values()];
    pts.set(e.pointerId, pt(e));
    if (drag) return;                    // a room, light or piece of furniture is moving
    const after = [...pts.values()];
    if (after.length === 1) {
      if (!editing) { turn(after[0].clientX - before[0].clientX, after[0].clientY - before[0].clientY); return; }
      const a = groundAt(before[0]), b = groundAt(after[0]);
      if (a && b) { moveView(a.sub(b)); settle(); }
      return;
    }
    const mid = (q) => ({ clientX: (q[0].clientX + q[1].clientX) / 2, clientY: (q[0].clientY + q[1].clientY) / 2 });
    const dist = (q) => Math.hypot(q[0].clientX - q[1].clientX, q[0].clientY - q[1].clientY) || 1;
    const a = groundAt(mid(before)), b = groundAt(mid(after));
    if (a && b) { moveView(a.sub(b)); settle(); }
    zoomAt(mid(after), dist(before.slice(0, 2)) / dist(after.slice(0, 2)));
  };
  const onEditUp = (e) => pts.delete(e.pointerId);
  host.addEventListener('pointerdown', onEditDown, true);
  window.addEventListener('pointermove', onEditMove);
  window.addEventListener('pointerup', onEditUp, true);
  window.addEventListener('pointercancel', onEditUp, true);
  host.addEventListener('wheel', (e) => { if (!editing) return; e.preventDefault(); zoomAt(pt(e), Math.exp(e.deltaY * 0.0015)); }, { passive: false });

  // snap a moving room's edges to its neighbours' edges
  function snapRoom(name, x, z) {
    const me = layout.rooms[name];
    let bx = 0.3, bz = 0.3, sx = x, sz = z;
    for (const [n, o] of Object.entries(layout.rooms)) {
      if (n === name) continue;
      for (const [a, b] of [[x, o.x + o.w], [x + me.w, o.x], [x, o.x], [x + me.w, o.x + o.w]]) { const dd = Math.abs(a - b); if (dd < bx) { bx = dd; sx = x + (b - a); } }
      for (const [a, b] of [[z, o.z + o.d], [z + me.d, o.z], [z, o.z], [z + me.d, o.z + o.d]]) { const dd = Math.abs(a - b); if (dd < bz) { bz = dd; sz = z + (b - a); } }
    }
    return [snap(sx), snap(sz)];
  }
  let wallsQueued = false;
  function queueWalls() { if (wallsQueued) return; wallsQueued = true; requestAnimationFrame(() => { wallsQueued = false; buildWalls(); }); }
  function onMove(e) {
    if (!drag) return;
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) moved = true;
    const p = groundAt(e);
    if (!p || !drag.start) return;
    const dx = p.x - drag.start.x, dz = p.z - drag.start.z;
    if (drag.type === 'room') {
      const r = layout.rooms[drag.name];
      [r.x, r.z] = snapRoom(drag.name, drag.x0 + dx, drag.z0 + dz);
      R.get(drag.name).group.position.set(r.x, 0, r.z);
      queueWalls();
    } else if (drag.type === 'size') {
      const r = layout.rooms[drag.name];
      r.w = clamp(snap(drag.w0 + dx, 0.1), 1.4, 12);
      r.d = clamp(snap(drag.d0 + dz, 0.1), 1.2, 12);
      const room = R.get(drag.name);
      room.handle.position.set(r.w, 0.05, r.d);
      room.floor.scale.set(r.w / room.rect.w, r.d / room.rect.d, 1);
      room.floor.position.set(r.w / 2, 0.001, r.d / 2);
      queueWalls();
    } else if (drag.type === 'item') {
      const room = R.get(drag.room), it = room && room.items.find((x) => x.id === drag.id);
      const obj = it && itemObjs.find((o) => o.userData.item && o.userData.item.room === drag.room && o.userData.item.id === drag.id);
      if (obj) {
        const x = clamp(drag.x0 + dx, 0.05, room.rect.w - 0.05), z = clamp(drag.z0 + dz, 0.05, room.rect.d - 0.05);
        obj.position.x = x; obj.position.z = z; drag.x = x; drag.z = z;
      }
    } else if (drag.type === 'light') {
      const fx = F.get(drag.id);
      const room = R.get(drag.room);
      const x = clamp(drag.x0 + dx, 0.1, room.rect.w - 0.1), z = clamp(drag.z0 + dz, 0.05, room.rect.d - 0.05);
      fx.group.position.set(x - fx.place.x, 0, z - fx.place.z);
      drag.x = x; drag.z = z;
    }
    invalidate();
  }
  function onUp() {
    window.removeEventListener('pointermove', onMove);
    controls.enabled = !editing;
    const d = drag;
    drag = null;
    if (d && !moved && d.label) { opts.onEditRoom?.(d.name); return; }
    if (d && !moved && d.type === 'light') { opts.onEditLight?.(d.id, !!layout.lights[d.id]); return; }
    if (d && !moved && d.type === 'item') { opts.onEditItem?.(d.room, d.id, !!(layout.items[d.room] && layout.items[d.room][d.id])); return; }
    if (d && moved && d.type === 'item' && Number.isFinite(d.x)) {
      const it = R.get(d.room)?.items.find((x) => x.id === d.id);
      layout.items[d.room] = { ...(layout.items[d.room] || {}), [d.id]: { x: +d.x.toFixed(2), z: +d.z.toFixed(2), rot: it ? it.rot : 0 } };
    }
    if (!d || !moved) return;
    if (d.type === 'light' && Number.isFinite(d.x)) layout.lights[d.id] = { room: d.room, x: +d.x.toFixed(2), z: +d.z.toFixed(2) };
    if (d.type === 'size') {
      // keep lights inside the new size
      for (const l of data.lights || []) if (roomNameOf(l) === d.name && layout.lights[l.id]) {
        const s = layout.lights[l.id];
        s.x = clamp(s.x, 0.1, layout.rooms[d.name].w - 0.1); s.z = clamp(s.z, 0.05, layout.rooms[d.name].d - 0.05);
      }
    }
    rebuild();
    opts.save?.(JSON.parse(JSON.stringify(layout)));
    setTimeout(() => (moved = false), 0);
  }

  // ---------- floor plan: the picture under the home while editing, and rooms read from it ----------
  let planMesh = null;
  let planUrl = null;
  function placePlan() {
    if (!planMesh || !layout.plan) return;
    const p = layout.plan;
    planMesh.scale.set(p.w, p.d, 1);
    planMesh.position.set(p.x + p.w / 2, 0.03, p.z + p.d / 2);
    planMesh.visible = editing;
    invalidate();
  }
  function setPlanImage(url) {
    planUrl = url || null;
    if (planMesh) { scene.remove(planMesh); planMesh.geometry.dispose(); planMesh.material.map?.dispose(); planMesh.material.dispose(); planMesh = null; }
    if (!planUrl) { invalidate(); return; }
    new THREE.TextureLoader().load(planUrl, (tex) => {
      if (url !== planUrl) return;
      tex.colorSpace = THREE.SRGBColorSpace;
      planMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.72, depthWrite: false }));
      planMesh.rotation.x = -Math.PI / 2;
      planMesh.renderOrder = 2;
      scene.add(planMesh);
      placePlan();
    });
  }
  /** Line up edges that are nearly the same, so neighbouring rooms share one wall (and get a door). */
  function tidy(rooms) {
    for (const [a, b] of [['x', 'w'], ['z', 'd']]) {
      const edges = rooms.flatMap((r) => [r[a], r[a] + r[b]]).sort((p, q) => p - q);
      const groups = [];
      for (const e of edges) { const g = groups[groups.length - 1]; if (g && e - g[g.length - 1] < 0.25) g.push(e); else groups.push([e]); }
      const to = (v) => { const g = groups.find((gr) => gr.some((e) => Math.abs(e - v) < 1e-6)); return snap(g.reduce((s2, e) => s2 + e, 0) / g.length); };
      for (const r of rooms) { const lo = to(r[a]), hi = to(r[a] + r[b]); r[a] = lo; r[b] = Math.max(0.6, snap(hi - lo)); }
    }
    return rooms;
  }

  // ---------- start ----------
  applyTheme();
  setLayout(opts.layout);
  rebuild();
  resize();
  frame(false);
  const mo = new MutationObserver(applyTheme);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-hb', 'class', 'style'] });

  return {
    update(d, savedLayout) {
      const before = roomNames().join('|') + '#' + (data.lights || []).map((l) => l.id + ':' + l.name + ':' + l.room).join('|');
      data = d || { lights: [] };
      const after = roomNames().join('|') + '#' + (data.lights || []).map((l) => l.id + ':' + l.name + ':' + l.room).join('|');
      if (before !== after || savedLayout !== undefined) {
        if (savedLayout !== undefined) setLayout(savedLayout);
        else { const keep = layout; setLayout(keep); }
        rebuild();
        if (before.split('#')[0] !== after.split('#')[0]) frame(true);
      } else {
        for (const l of data.lights || []) setTarget(l);
        paintLabels();
        invalidate();
      }
    },
    setEditing(on) {
      editing = !!on;
      host.classList.toggle('h3d-editing', editing);
      if (planMesh) planMesh.visible = editing;
      cancelDrag(); pts.clear();
      controls.enabled = !editing;
      frame(true);         // editing: straight from above; done: back to the 3D view
    },
    /** A copy of the whole layout, to put back with restore() (Undo). */
    snapshot() { return JSON.parse(JSON.stringify(layout)); },
    restore(saved) {
      setLayout(JSON.parse(JSON.stringify(saved)));
      rebuild();
      placePlan();
      frame(true);
      opts.save?.(JSON.parse(JSON.stringify(layout)));
    },
    /** Puts every piece of furniture back where it started. Rooms, lights and the floor plan stay. */
    resetFurniture() {
      if (!Object.keys(layout.items || {}).length) return false;
      layout.items = {};
      rebuild();
      opts.save?.(JSON.parse(JSON.stringify(layout)));
      return true;
    },
    get movedFurniture() { return Object.keys(layout.items || {}).length > 0; },
    /** Rooms Claude read from a floor plan: { width, depth, rooms: [{ name, x, z, w, d, outside }] } in metres. */
    usePlan(res) {
      const ox = -res.width / 2, oz = -res.depth / 2;
      const list = tidy(res.rooms.map((r) => ({ name: r.name, x: ox + r.x, z: oz + r.z, w: r.w, d: r.d, outside: r.outside })));
      const rooms = {};
      for (const r of list) rooms[r.name] = { x: r.x, z: r.z, w: r.w, d: r.d, extra: true, ...(r.outside ? { kind: 'outside' } : {}) };
      // where the picture goes: the plan's outer walls sit inside the picture's margins
      const c = res.crop;
      const plan = c ? { w: res.width / (c.r - c.l), d: res.depth / (c.b - c.t) } : { w: res.width, d: res.depth };
      plan.x = ox - (c ? c.l * plan.w : 0); plan.z = oz - (c ? c.t * plan.d : 0);
      setLayout({ v: 1, rooms, lights: {}, items: {}, plan });
      rebuild();
      placePlan();
      frame(true);
      opts.save?.(JSON.parse(JSON.stringify(layout)));
    },
    /** No reading available: lay the picture under the home, sized to it, to drag rooms over. */
    tracePlan(aspect) {
      const b = bounds();
      const w = Math.max(b.w, 5);
      layout.plan = { x: b.cx - w / 2, z: b.cz - (w * aspect) / 2, w, d: w * aspect };
      placePlan();
      opts.save?.(JSON.parse(JSON.stringify(layout)));
    },
    planWidth(w) {
      const p = layout.plan;
      if (!p) return null;
      if (w == null) return p.w;
      const cx = p.x + p.w / 2, cz = p.z + p.d / 2, k = p.d / p.w;
      p.w = clamp(w, 2, 60); p.d = p.w * k; p.x = cx - p.w / 2; p.z = cz - p.d / 2;
      placePlan();
      return p.w;
    },
    savePlanSize() { opts.save?.(JSON.parse(JSON.stringify(layout))); },
    removePlan() {
      layout.plan = null;
      for (const [n, r] of Object.entries(layout.rooms)) if (r.extra && !roomNames().includes(n)) delete layout.rooms[n];
      setPlanImage(null);
      rebuild();
      frame(true);
      opts.save?.(JSON.parse(JSON.stringify(layout)));
    },
    setPlanImage,
    get hasPlan() { return !!layout.plan; },
    /** Rooms the user adds by hand (no lights in them): placed beside the home, to drag into place. Returns the name used. */
    addRoom(name) {
      let n = String(name || 'Room').replace(/\s+/g, ' ').trim().slice(0, 30) || 'Room';
      if (layout.rooms[n]) { let i = 2; while (layout.rooms[`${n} ${i}`]) i++; n = `${n} ${i}`; }
      const kind = kindOf(n), [w, d] = SIZE[kind] || SIZE.room;
      const b = bounds(), p = layout.plan;     // just right of the home (and its plan), so it doesn't sit on another room
      const x = Math.max(b.cx + b.w / 2, p ? p.x + p.w : -Infinity) + 0.4;
      layout.rooms[n] = { x: snap(x), z: snap(b.cz - b.d / 2), w, d, extra: true };
      rebuild();
      frame(true);
      opts.save?.(JSON.parse(JSON.stringify(layout)));
      return n;
    },
    /** Renames a room in the layout. For a room with lights, rename the lights' room too (the app does). */
    renameRoom(from, to) {
      if (!layout.rooms[from] || from === to) return;
      layout.rooms[to] = layout.rooms[from];
      delete layout.rooms[from];
      for (const pl of Object.values(layout.lights || {})) if (pl && pl.room === from) pl.room = to;
      if (!roomNames().includes(from)) rebuild();
      opts.save?.(JSON.parse(JSON.stringify(layout)));
    },
    deleteRoom(name) {
      if (!layout.rooms[name] || roomNames().includes(name)) return false;
      delete layout.rooms[name];
      rebuild();
      opts.save?.(JSON.parse(JSON.stringify(layout)));
      return true;
    },
    roomHasLights(name) { return roomNames().includes(name); },
    /** Turns a piece of furniture a quarter turn, or puts it back where it started. */
    turnItem(room, id) {
      const it = R.get(room)?.items.find((x) => x.id === id); if (!it) return false;
      const cur = (layout.items[room] && layout.items[room][id]) || { x: it.x, z: it.z };
      layout.items[room] = { ...(layout.items[room] || {}), [id]: { x: cur.x, z: cur.z, rot: (it.rot + 90) % 360 } };
      rebuild(); opts.save?.(JSON.parse(JSON.stringify(layout))); return true;
    },
    resetItem(room, id) {
      if (!layout.items[room] || !layout.items[room][id]) return false;
      delete layout.items[room][id];
      if (!Object.keys(layout.items[room]).length) delete layout.items[room];
      rebuild(); opts.save?.(JSON.parse(JSON.stringify(layout))); return true;
    },
    itemName(room, id) { const it = R.get(room)?.items.find((x) => x.id === id); return it ? it.type.replace(/-/g, ' ') : 'This'; },
    /** Puts a light back where it started in its room (undoes dragging it). */
    resetLight(id) {
      if (!layout.lights || !layout.lights[id]) return false;
      delete layout.lights[id];
      rebuild();
      opts.save?.(JSON.parse(JSON.stringify(layout)));
      return true;
    },
    hasRoom(name) { return !!layout.rooms[name]; },
    reset() {
      layout = { v: 1, rooms: autoRooms(roomNames()), lights: {}, items: {}, plan: null };
      setPlanImage(null);
      rebuild();
      frame(true);
      opts.save?.(JSON.parse(JSON.stringify(layout)));
    },
    frame,
    focus(name, animate = true) {
      const r = layout.rooms[name || OTHER];
      if (!r) return frame(animate);
      const { target, pos } = fit({ cx: r.x + r.w / 2, cz: r.z + r.d / 2, w: r.w + 0.6, d: r.d + 0.6 }, { polar: 0.85, azimuth: -0.25 }, 0.8);
      if (!animate) { camera.position.copy(pos); controls.target.copy(target); controls.update(); invalidate(); return; }
      tween = { t0: performance.now(), ms: 700, p0: camera.position.clone(), t0v: controls.target.clone(), p1: pos, t1: target };
      invalidate();
    },
    set spin(v) { opts.spin = v; kick(); },
    /** Recording video: from now on nothing moves by itself; each call advances the light fades by dt seconds,
        sets the camera angle ({ polar, azimuth }, fitted to the home) and draws one frame. */
    capStep(dt, angle) {
      manual = true;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (angle) frame(false, angle);
      stepFx(dt);
      controls.update();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    },
    destroy() {
      alive = false;
      window.removeEventListener('pointerdown', onFinger, true);
      window.removeEventListener('pointermove', onEditMove);
      window.removeEventListener('pointerup', onEditUp, true);
      window.removeEventListener('pointercancel', onEditUp, true);
      window.removeEventListener('pointerup', dropFinger, true);
      window.removeEventListener('pointercancel', dropFinger, true);
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      controls.dispose();
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      renderer.dispose();
      host.replaceChildren();
    },
  };
}
