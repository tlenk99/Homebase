import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import * as plan from './floorplan.js';
import { CATALOG, buildItem, footprint, defaultItems } from './furniture.js';
import { createEditor } from './editor.js';
import { api } from './api.js'; // the PC's server, or Supabase in Homebase

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
const S = plan.METERS_PER_PX;
const X = (px) => (px - plan.CENTER[0]) * S;
const Z = (py) => (py - plan.CENTER[1]) * S;
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const DEFAULT_COLOR = { ceiling: '#fff0d8', lamp: '#ffd39a', pendant: '#ffd8a3', strip: '#6f8dff', bars: '#ffd9a8' };
const ROOMS = new Map(plan.rooms.map((r) => [r.id, r]));

const prefs = Object.assign(
  { night: true, cutaway: true, view: '3d', panelClosed: false },
  JSON.parse(localStorage.getItem('apartment-prefs') || '{}'),
);
const savePrefs = () => localStorage.setItem('apartment-prefs', JSON.stringify(prefs));
let editor = null; // Edit layout (editor.js), created once everything below exists
const clientId = Math.random().toString(36).slice(2); // so this page ignores its own layout saves

function roomBox(room) {
  const xs = room.poly.map((p) => p[0]);
  const ys = room.poly.map((p) => p[1]);
  return { x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) };
}

// ---------------------------------------------------------------------------
// renderer, camera, controls
// ---------------------------------------------------------------------------
const stage = $('#stage');
const host = $('#canvas-host');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
host.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const labelRenderer = new CSS2DRenderer();
Object.assign(labelRenderer.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
host.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.screenSpacePanning = false;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 2.5;
controls.maxDistance = 45;

let needsRender = true;
const invalidate = () => (needsRender = true);
controls.addEventListener('change', invalidate);

// ---------------------------------------------------------------------------
// environment: sky light, sun, ground
// ---------------------------------------------------------------------------
const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
const sun = new THREE.DirectionalLight(0xfff1df, 0);
sun.position.set(-6, 14, 9);
scene.add(hemi, sun);

const groundMat = new THREE.MeshStandardMaterial({ color: 0x12161c, roughness: 1 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.16;
scene.add(ground);

function applyTimeOfDay() {
  document.body.classList.toggle('night', prefs.night);
  document.body.classList.toggle('day', !prefs.night);
  $('#btn-time span').textContent = prefs.night ? 'Night' : 'Day';
  if (prefs.night) {
    scene.background = new THREE.Color(0x0b0f14);
    groundMat.color.set(0x141920);
    hemi.color.set(0x8aa0d0);
    hemi.groundColor.set(0x1c1a18);
    hemi.intensity = 0.42;
    sun.intensity = 0;
  } else {
    scene.background = new THREE.Color(0xdfe5eb);
    groundMat.color.set(0xc3cbd2);
    hemi.color.set(0xeef4ff);
    hemi.groundColor.set(0x8a8174);
    hemi.intensity = 1.5;
    sun.intensity = 1.9;
  }
  invalidate();
}

// ---------------------------------------------------------------------------
// floors (procedural textures, nothing to download)
// ---------------------------------------------------------------------------
function canvasTexture(size, draw, metersPerTile) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.repeat.set(1 / metersPerTile, 1 / metersPerTile);
  return tex;
}

let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const woodTex = canvasTexture(512, (g, n) => {
  const planks = 5;
  const w = n / planks;
  for (let i = 0; i < planks; i++) {
    const l = 0.86 + rnd() * 0.24;
    g.fillStyle = `rgb(${190 * l | 0}, ${150 * l | 0}, ${112 * l | 0})`;
    g.fillRect(i * w, 0, w, n);
    g.globalAlpha = 0.07;
    for (let j = 0; j < 14; j++) {
      g.fillStyle = rnd() > 0.5 ? '#4a2f1b' : '#f3d9b8';
      g.fillRect(i * w + rnd() * w, 0, 1 + rnd() * 2, n);
    }
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(55,35,20,0.5)';
    g.fillRect(i * w, 0, 2, n);
    g.fillRect(i * w, rnd() * n, w, 2);
  }
}, 1.0);

const tileTex = canvasTexture(128, (g, n) => {
  g.fillStyle = '#dcdfe1';
  g.fillRect(0, 0, n, n);
  g.fillStyle = '#b9bec2';
  g.fillRect(0, 0, n, 3);
  g.fillRect(0, 0, 3, n);
}, 0.3);

const floorMats = {
  wood: new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.72 }),
  tile: new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.45 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0x9a9d9f, roughness: 0.95 }),
};
const slabMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 1 });

for (const room of plan.rooms) {
  const shape = new THREE.Shape(room.poly.map(([px, py]) => new THREE.Vector2(X(px), -Z(py))));
  const floorGeo = new THREE.ShapeGeometry(shape);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, floorMats[room.floor] || floorMats.wood);
  floor.position.y = 0.001;
  scene.add(floor);

  const slabGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false });
  slabGeo.rotateX(-Math.PI / 2);
  const slab = new THREE.Mesh(slabGeo, slabMat);
  slab.position.y = -0.16;
  scene.add(slab);
}

// ---------------------------------------------------------------------------
// walls (rebuilt when switching low / full height)
// ---------------------------------------------------------------------------
const wallMat = new THREE.MeshStandardMaterial({ color: 0xece8e1, roughness: 0.92 });
const capMat = new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.9 });
const boxMats = [wallMat, wallMat, capMat, wallMat, wallMat, wallMat];
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x9fd0ee, transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false,
});
const railMat = new THREE.MeshStandardMaterial({ color: 0x30353b, roughness: 0.6, metalness: 0.4 });
const THICK = { ext: 0.16, int: 0.11, railing: 0.04, glass: 0.025 };
const DOOR_H = 2.05;
const SILL_H = 0.85;
const HEAD_H = 2.1;

const wallGroup = new THREE.Group();
scene.add(wallGroup);

function buildWalls(cutaway) {
  for (const m of wallGroup.children) m.geometry.dispose();
  wallGroup.clear();
  const H = cutaway ? plan.CUTAWAY_HEIGHT : plan.WALL_HEIGHT;

  for (const w of plan.walls) {
    let [ax, ay] = w.a;
    let [bx, by] = w.b;
    const horizontal = ay === by;
    const vertical = ax === bx;
    // Always run along the wall from its smaller end, so openings measure the same way.
    if ((horizontal && ax > bx) || (vertical && ay > by)) [ax, ay, bx, by] = [bx, by, ax, ay];
    const lenPx = Math.hypot(bx - ax, by - ay);
    const dx = (bx - ax) / lenPx;
    const dy = (by - ay) / lenPx;
    const t = THICK[w.type];
    const angle = Math.atan2(-dy, dx);
    const startAlong = horizontal ? ax : ay;

    const piece = (u0, u1, y0, y1, mat, thick = t) => {
      if (u1 - u0 <= 0.5 || y1 - y0 <= 0.005) return;
      const cx = ax + dx * (u0 + u1) / 2;
      const cy = ay + dy * (u0 + u1) / 2;
      const geo = new THREE.BoxGeometry((u1 - u0) * S, y1 - y0, thick);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(X(cx), (y0 + y1) / 2, Z(cy));
      mesh.rotation.y = angle;
      wallGroup.add(mesh);
    };

    if (w.type === 'railing') {
      piece(0, lenPx, 0, 1.0, glassMat, 0.02);
      piece(0, lenPx, 1.0, 1.05, railMat, 0.05);
      continue;
    }
    if (w.type === 'glass') {
      piece(0, lenPx, 0, Math.min(2.0, H), glassMat);
      continue;
    }

    const ext = t / S / 2; // run past the ends so corners close up
    const openings = [];
    for (const [o0, o1] of w.doors || []) openings.push({ u0: o0 - startAlong, u1: o1 - startAlong, kind: 'door' });
    for (const [o0, o1] of w.windows || []) openings.push({ u0: o0 - startAlong, u1: o1 - startAlong, kind: 'window' });
    openings.sort((p, q) => p.u0 - q.u0);

    let cur = -ext;
    for (const o of openings) {
      piece(cur, o.u0, 0, H, boxMats);
      if (o.kind === 'door') {
        if (H > DOOR_H) piece(o.u0, o.u1, DOOR_H, H, boxMats);
      } else {
        piece(o.u0, o.u1, 0, Math.min(SILL_H, H), boxMats);
        if (H > SILL_H) piece(o.u0, o.u1, SILL_H, Math.min(HEAD_H, H), glassMat, t * 0.3);
        if (H > HEAD_H) piece(o.u0, o.u1, HEAD_H, H, boxMats);
      }
      cur = o.u1;
    }
    piece(cur, lenPx + ext, 0, H, boxMats);
  }
  invalidate();
}

// ---------------------------------------------------------------------------
// furniture: built from the layout (furniture.js until you edit it, then data/layout.json)
// ---------------------------------------------------------------------------
const matCache = new Map();
const matFor = (c) => {
  if (!matCache.has(c)) matCache.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
  return matCache.get(c);
};
const furnitureGroup = new THREE.Group();
scene.add(furnitureGroup);
const itemObjs = new Map(); // item id -> { root, inner, item, top }
let layout = { items: defaultItems(), lights: {} };

function cleanLayout(raw) {
  const items = Array.isArray(raw?.items) ? raw.items.filter((it) => it && it.id && CATALOG[it.type]) : defaultItems();
  const lightSpots = raw && raw.lights && typeof raw.lights === 'object' ? raw.lights : {};
  return { items, lights: lightSpots };
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** The room a floor-plan point is in (closets count as their bedroom), or null. */
function roomAt(px, py) {
  const r = plan.rooms.find((room) => pointInPoly(px, py, room.poly));
  return r ? r.parent || r.id : null;
}

function inFootprint(item, px, py) {
  const { w, d } = footprint(item);
  const dx = (px - item.x) * S;
  const dz = (py - item.y) * S;
  const r = THREE.MathUtils.degToRad(item.rot || 0);
  const lx = dx * Math.cos(r) + dz * Math.sin(r);
  const lz = -dx * Math.sin(r) + dz * Math.cos(r);
  return Math.abs(lx) <= w / 2 + 1e-6 && Math.abs(lz) <= d / 2 + 1e-6;
}
const liftOf = (it) => it.lift ?? CATALOG[it.type]?.lift ?? 0;

/** Height of the furniture top at a floor-plan point (0 = the floor). Table lamps and TVs stand on it. */
function surfaceTopAt(px, py, skipId) {
  let top = 0;
  for (const it of layout.items) {
    if (it.id === skipId || CATALOG[it.type]?.autoLift) continue;
    const t = liftOf(it) + footprint(it).h;
    if (t < 1.9 && t > top && inFootprint(it, px, py)) top = t;
  }
  return top;
}
function itemLift(it) {
  if (it.lift == null && CATALOG[it.type]?.autoLift) return surfaceTopAt(it.x, it.y, it.id);
  return liftOf(it);
}

function addItemObj(item) {
  const inner = buildItem(item, matFor);
  inner.updateMatrixWorld(true);
  const top = Math.max(0.01, new THREE.Box3().setFromObject(inner).max.y);
  const root = new THREE.Group();
  root.add(inner);
  root.userData.itemId = item.id;
  const o = { root, inner, item, top };
  itemObjs.set(item.id, o);
  furnitureGroup.add(root);
  placeItemObj(o);
  return o;
}

function placeItemObj(o) {
  const it = o.item;
  const lift = itemLift(it);
  o.root.position.set(X(it.x), lift, Z(it.y));
  o.root.rotation.y = -THREE.MathUtils.degToRad(it.rot || 0);
  // Low walls: squash tall pieces under the cut, hide ones hanging above it.
  const cap = plan.CUTAWAY_HEIGHT - 0.03;
  if (!prefs.cutaway || lift + o.top <= 1.45) {
    o.inner.visible = true;
    o.inner.scale.y = 1;
  } else if (cap - lift < 0.2) {
    o.inner.visible = false;
  } else {
    o.inner.visible = true;
    o.inner.scale.y = (cap - lift) / o.top;
  }
  invalidate();
}

function removeItemObj(id) {
  const o = itemObjs.get(id);
  if (!o) return;
  o.root.traverse((m) => m.geometry && m.geometry.dispose());
  furnitureGroup.remove(o.root);
  itemObjs.delete(id);
  invalidate();
}

function rebuildItemObj(id) {
  const item = layout.items.find((it) => it.id === id);
  removeItemObj(id);
  if (item) addItemObj(item);
}

function buildFurniture() {
  for (const id of [...itemObjs.keys()]) removeItemObj(id);
  for (const it of layout.items) addItemObj(it);
}

// TVs sit on whatever is under them, so re-place everything after a move.
function placeAllItems() {
  for (const o of itemObjs.values()) placeItemObj(o);
}

// ---------------------------------------------------------------------------
// light fixtures: each one owns real three.js lights plus glowing materials
// ---------------------------------------------------------------------------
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

const hitMat = new THREE.MeshBasicMaterial({ visible: false });
const fixtureGroup = new THREE.Group();
scene.add(fixtureGroup);
const fixtures = new Map(); // light id -> fixture
const hitTargets = [];

function makeHalo(fx, pos, size) {
  const mat = new THREE.SpriteMaterial({
    map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.position.copy(pos);
  sprite.visible = false;
  fx.group.add(sprite);
  fx.halos.push({ sprite, size });
}

function glowMat(fx, base, color = 0xdedad2, extra = {}) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, emissive: 0x000000, ...extra });
  fx.emissive.push({ mat, base });
  return mat;
}

function addHit(fx, pos, r) {
  const hit = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), hitMat);
  hit.position.copy(pos);
  hit.userData.lightId = fx.id;
  fx.group.add(hit);
  hitTargets.push(hit);
}

/**
 * Where a light sits. Its spot from Edit layout wins, then "at" in config.json,
 * then floorplan.js, then the middle of its room.
 */
function fixturePlacement(light) {
  const def = plan.fixtures[light.id] || {};
  const spot = layout.lights[light.id];
  const room = ROOMS.get(light.room);
  let at = spot ? [spot.x, spot.y] : light.at || def.at;
  if (!at && room) {
    const b = roomBox(room);
    at = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
  }
  at = at || plan.CENTER;
  const rot = spot?.rot || 0;
  const height = spot?.height ?? def.height ?? 1.5;
  const floorLamp = light.kind === 'lamp' && height >= 1;
  const onFurniture = (light.kind === 'lamp' && !floorLamp) || light.kind === 'bars';
  const base = onFurniture ? surfaceTopAt(at[0], at[1]) : 0;
  // Pendants and light bars have several parts: keep their shape around the new spot, turned by rot.
  const origin = def.at || at;
  const shift = (pts) => {
    if (!pts) return null;
    const r = THREE.MathUtils.degToRad(rot);
    return pts.map(([px, py]) => {
      const ox = px - origin[0];
      const oy = py - origin[1];
      return [at[0] + ox * Math.cos(r) - oy * Math.sin(r), at[1] + ox * Math.sin(r) + oy * Math.cos(r)];
    });
  };
  const barsDef = def.bars || [[origin[0], origin[1] - 50], [origin[0], origin[1] + 50]];
  return { at, rot, height, floorLamp, base, bars: shift(barsDef), spread: shift(def.spread) };
}

function createFixture(light) {
  const def = plan.fixtures[light.id] || {};
  const room = ROOMS.get(light.room);
  const place = fixturePlacement(light);
  const at = place.at;
  const x = X(at[0]);
  const z = Z(at[1]);
  const fx = {
    id: light.id, kind: light.kind, group: new THREE.Group(), lights: [], emissive: [], halos: [],
    level: 0, target: 0, color: new THREE.Color(DEFAULT_COLOR[light.kind] || '#fff0d8'), targetColor: new THREE.Color(),
  };
  fx.targetColor.copy(fx.color);
  // With low walls, hang ceiling lights lower so each one reads as part of its own room.
  const H = prefs.cutaway ? 2.1 : plan.WALL_HEIGHT;
  const ceilingY = prefs.cutaway ? 1.6 : plan.WALL_HEIGHT - 0.05;

  if (light.kind === 'lamp') {
    const { base, height, floorLamp } = place;
    const shadeY = base + height - 0.12;
    const metal = matFor('#3b3f45');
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
    const shadeR = floorLamp ? [0.14, 0.2, 0.28] : [0.08, 0.13, 0.18];
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(shadeR[0], shadeR[1], shadeR[2], 28, 1, true),
      glowMat(fx, 0.55, 0xefe5d3, { side: THREE.DoubleSide, roughness: 0.9 }),
    );
    shade.position.set(x, shadeY, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), glowMat(fx, 3));
    bulb.position.set(x, shadeY - 0.03, z);
    fx.group.add(shade, bulb);
    const pl = new THREE.PointLight(0xffffff, 0, 5, 2);
    pl.position.set(x, shadeY - 0.05, z);
    fx.group.add(pl);
    fx.lights.push({ light: pl, base: floorLamp ? 6 : 3.5 });
    makeHalo(fx, new THREE.Vector3(x, shadeY, z), floorLamp ? 1.1 : 0.8);
    addHit(fx, new THREE.Vector3(x, shadeY - 0.05, z), 0.3);
  } else if (light.kind === 'pendant') {
    const spots = place.spread || [at];
    const shadeMat = matFor('#2a2e34');
    const bulbMat = glowMat(fx, 3);
    for (const [px, py] of spots) {
      const sx = X(px);
      const sz = Z(py);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, H - 1.95, 6), shadeMat);
      cord.position.set(sx, (H + 1.95) / 2, sz);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.17, 24, 1, true), shadeMat);
      shade.material = shade.material.clone();
      shade.material.side = THREE.DoubleSide;
      shade.position.set(sx, 1.9, sz);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), bulbMat);
      bulb.position.set(sx, 1.83, sz);
      fx.group.add(cord, shade, bulb);
      makeHalo(fx, new THREE.Vector3(sx, 1.82, sz), 0.6);
    }
    const pl = new THREE.PointLight(0xffffff, 0, 4.5, 2);
    pl.position.set(x, 1.75, z);
    fx.group.add(pl);
    fx.lights.push({ light: pl, base: 6 });
    addHit(fx, new THREE.Vector3(x, 1.86, z), 0.45);
  } else if (light.kind === 'bars') {
    // A pair of upright light bars (like Govee Flow bars) standing on furniture.
    const base = place.base;
    const spots = place.bars;
    const barMat = glowMat(fx, 2.4, 0x2a2d33);
    const footMat = matFor('#1f2226');
    for (const [px, py] of spots) {
      const bx = X(px);
      const bz = Z(py);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.02, 16), footMat);
      foot.position.set(bx, base + 0.01, bz);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.32, 0.045), barMat);
      bar.position.set(bx, base + 0.18, bz);
      fx.group.add(foot, bar);
      makeHalo(fx, new THREE.Vector3(bx, base + 0.2, bz), 0.7);
    }
    const pl = new THREE.PointLight(0xffffff, 0, 3.5, 2);
    pl.position.set(x, base + 0.3, z);
    fx.group.add(pl);
    fx.lights.push({ light: pl, base: 3.5 });
    addHit(fx, new THREE.Vector3(x, base + 0.2, z), 0.45);
  } else if (light.kind === 'strip') {
    const tv = def.tvRef && itemObjs.get(def.tvRef);
    const box = tv ? new THREE.Box3().setFromObject(tv.root) :new THREE.Box3(new THREE.Vector3(x - 0.02, 0.7, z - 0.6), new THREE.Vector3(x + 0.02, 1.4, z + 0.6));
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    // glowing frame just behind the TV
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.015, size.y + 0.05, size.z + 0.05), glowMat(fx, 2.5, 0x222222));
    frame.position.set(box.min.x - 0.012, c.y, c.z);
    fx.group.add(frame);
    // light wash on the wall behind
    const washMat = new THREE.MeshBasicMaterial({
      map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0,
    });
    const wash = new THREE.Mesh(new THREE.PlaneGeometry(size.z + 1.1, size.y + 0.9), washMat);
    wash.rotation.y = Math.PI / 2;
    wash.position.set(box.min.x - 0.03, c.y, c.z);
    fx.group.add(wash);
    fx.wash = wash;
    const pl = new THREE.PointLight(0xffffff, 0, 3, 2);
    pl.position.set(box.min.x + 0.05, c.y, c.z);
    fx.group.add(pl);
    fx.lights.push({ light: pl, base: 2.5 });
    addHit(fx, c, Math.max(size.z, size.y) * 0.55);
  } else {
    // ceiling light
    const y = ceilingY;
    const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 32), glowMat(fx, 2.2, 0xe9e6df));
    disk.position.set(x, y, z);
    fx.group.add(disk);
    const b = room ? roomBox(room) : { x1: at[0] - 60, x2: at[0] + 60, y1: at[1] - 60, y2: at[1] + 60 };
    const reach = 0.55 * Math.sqrt((b.x2 - b.x1) * S * (b.y2 - b.y1) * S);
    const drop = y - 0.05;
    const spot = new THREE.SpotLight(0xffffff, 0, 9, clamp(Math.atan(reach / drop), 0.45, 1.2), 0.7, 1.6);
    spot.position.set(x, drop, z);
    spot.target.position.set(x, 0, z);
    fx.group.add(spot, spot.target);
    // Scale so the floor gets about the same light whatever height the fixture hangs at.
    fx.lights.push({ light: spot, base: 23 * Math.pow(drop / 2.34, 1.6) });
    makeHalo(fx, new THREE.Vector3(x, y - 0.05, z), 1.0);
    addHit(fx, new THREE.Vector3(x, y, z), 0.35);
  }

  fx.group.traverse((o) => {
    if (o.isMesh) o.userData.lightId = light.id; // lets Edit layout pick the fixture itself
  });
  fixtureGroup.add(fx.group);
  fixtures.set(light.id, fx);
  applyFixture(fx);
  return fx;
}

/** Rebuild fixtures (after moving lights or furniture), keeping their current glow. */
function rebuildFixtures(ids = [...lights.keys()]) {
  for (const id of ids) {
    const l = lights.get(id);
    if (!l) continue;
    const old = fixtures.get(id);
    const level = old?.level ?? 0;
    const color = old?.color.clone();
    removeFixture(id);
    const fx = createFixture(l);
    fx.level = level;
    if (color) fx.color.copy(color);
    setFixtureTarget(l);
    applyFixture(fx);
  }
  invalidate();
  editor?.refresh();
}

function removeFixture(id) {
  const fx = fixtures.get(id);
  if (!fx) return;
  fx.group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const i = hitTargets.indexOf(o);
    if (i >= 0) hitTargets.splice(i, 1);
  });
  fixtureGroup.remove(fx.group);
  fixtures.delete(id);
}

function applyFixture(fx) {
  const L = fx.level;
  for (const { light, base } of fx.lights) {
    // Never hide lights: changing the light count makes three.js recompile every shader.
    light.intensity = base * L;
    light.color.copy(fx.color);
  }
  for (const { mat, base } of fx.emissive) {
    mat.emissive.copy(fx.color);
    mat.emissiveIntensity = L > 0.002 ? base * (0.3 + 0.7 * L) : 0;
  }
  for (const { sprite, size } of fx.halos) {
    sprite.visible = L > 0.01;
    sprite.material.opacity = Math.min(1, L * 1.3) * 0.8;
    sprite.material.color.copy(fx.color);
    const s = size * (0.55 + 0.6 * L);
    sprite.scale.set(s, s, 1);
  }
  if (fx.wash) {
    fx.wash.material.opacity = Math.min(1, L * 1.4) * 0.9;
    fx.wash.material.color.copy(fx.color);
    fx.wash.visible = L > 0.01;
  }
}

function setFixtureTarget(light) {
  const fx = fixtures.get(light.id) || createFixture(light);
  fx.target = light.on ? Math.max(0.05, (light.brightness ?? 100) / 100) : 0;
  fx.targetColor.set(light.color || DEFAULT_COLOR[light.kind] || '#fff0d8');
  invalidate();
}

function stepFixtures(dt) {
  let busy = false;
  const k = 1 - Math.exp(-dt * 10);
  for (const fx of fixtures.values()) {
    const dl = fx.target - fx.level;
    const colorOff = Math.abs(fx.color.r - fx.targetColor.r) + Math.abs(fx.color.g - fx.targetColor.g) + Math.abs(fx.color.b - fx.targetColor.b);
    if (Math.abs(dl) < 0.002 && colorOff < 0.003) {
      if (fx.level !== fx.target) {
        fx.level = fx.target;
        fx.color.copy(fx.targetColor);
        applyFixture(fx);
        busy = true;
      }
      continue;
    }
    fx.level += dl * k;
    fx.color.lerp(fx.targetColor, k);
    applyFixture(fx);
    busy = true;
  }
  return busy;
}

// ---------------------------------------------------------------------------
// room labels
// ---------------------------------------------------------------------------
const roomLabels = new Map();
for (const room of plan.rooms) {
  if (room.minor || !room.label) continue;
  const el = document.createElement('div');
  el.className = 'room-label';
  el.innerHTML = `<span class="dot"></span>${esc(room.name)}`;
  el.title = `Zoom to ${room.name}`;
  // Rooms with lights also show just their lights in the list.
  el.addEventListener('click', () => (roomsWithLights().includes(room.id) ? selectRoom(room.id) : focusRoom(room.id)));
  const obj = new CSS2DObject(el);
  obj.position.set(X(room.label[0]), 0.05, Z(room.label[1]));
  scene.add(obj);
  roomLabels.set(room.id, el);
}

// ---------------------------------------------------------------------------
// camera framing
// ---------------------------------------------------------------------------
const planBounds = (() => {
  const xs = plan.rooms.flatMap((r) => r.poly.map((p) => X(p[0])));
  const zs = plan.rooms.flatMap((r) => r.poly.map((p) => Z(p[1])));
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
})();

function framing(mode) {
  const { minX, maxX, minZ, maxZ } = planBounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const w = maxX - minX;
  const d = maxZ - minZ;
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const fit = (depth) => Math.max(depth / (2 * tan), w / (2 * tan * camera.aspect));
  if (mode === 'top') {
    const dist = fit(d * 1.08) * 1.04;
    return { target: new THREE.Vector3(cx, 0, cz), pos: new THREE.Vector3(cx, dist, cz + 0.001) };
  }
  const elev = THREE.MathUtils.degToRad(52);
  const dist = fit(d * 0.82) * 1.06 + 1.2;
  const target = new THREE.Vector3(cx, 0, cz + 0.2);
  return { target, pos: new THREE.Vector3(cx, Math.sin(elev) * dist, cz + 0.2 + Math.cos(elev) * dist) };
}

let tween = null;
function flyTo(pos, target, ms = 750) {
  tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now(), ms };
  invalidate();
}
function stepTween(now) {
  if (!tween) return false;
  const k = Math.min(1, (now - tween.start) / tween.ms);
  const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  camera.position.lerpVectors(tween.p0, tween.p1, e);
  controls.target.lerpVectors(tween.t0, tween.t1, e);
  if (k >= 1) tween = null;
  return true;
}
controls.addEventListener('start', () => {
  tween = null;
  $('#hint').classList.add('fade');
});

function resetView(animate = true) {
  const { pos, target } = framing(prefs.view);
  if (animate) flyTo(pos, target);
  else {
    camera.position.copy(pos);
    controls.target.copy(target);
    controls.update();
  }
}

function focusRoom(id) {
  const room = ROOMS.get(id);
  if (!room) return;
  const b = roomBox(room);
  const center = new THREE.Vector3(X((b.x1 + b.x2) / 2), 0, Z((b.y1 + b.y2) / 2));
  const size = Math.max((b.x2 - b.x1) * S, (b.y2 - b.y1) * S);
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const dist = (size * 1.3) / (2 * tan * Math.min(1, camera.aspect)) + 1.5;
  const dir = camera.position.clone().sub(controls.target).normalize();
  const minUp = Math.sin(THREE.MathUtils.degToRad(48));
  if (dir.y < minUp) {
    const h = Math.hypot(dir.x, dir.z) || 1;
    const c = Math.cos(Math.asin(minUp));
    dir.set((dir.x / h) * c, minUp, (dir.z / h) * c);
  }
  flyTo(center.clone().addScaledVector(dir, dist), center);
}

// ---------------------------------------------------------------------------
// resize + render loop (renders only when something changed, to save battery)
// ---------------------------------------------------------------------------
function resize() {
  const w = Math.max(1, stage.clientWidth);
  const h = Math.max(1, stage.clientHeight);
  renderer.setSize(w, h, false);
  labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  invalidate();
}
new ResizeObserver(resize).observe(stage);

let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const moving = stepTween(now);
  const changed = controls.update();
  const fading = stepFixtures(dt);
  if (moving || changed || fading || needsRender) {
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
    needsRender = false;
  }
}

// ---------------------------------------------------------------------------
// talking to the lights (api.js: the PC's server, or Supabase in Homebase)
// ---------------------------------------------------------------------------
const lights = new Map(); // id -> light from server
let sceneNames = [];
const post = (path, body) => api.post(path, body);
document.body.classList.add(`api-${api.where}`);

let toastTimer;
function toast(msg, ok = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('ok', ok);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ok ? 3500 : 6000);
}

function setLight(id, patch) {
  const l = lights.get(id);
  if (!l) return;
  // Show the change right away; the server confirms (or corrects) a moment later.
  Object.assign(l, patch);
  if (patch.brightness && patch.on === undefined) l.on = true;
  if (patch.kelvin) l.color = kelvinToHex(patch.kelvin);
  else if (patch.color) l.kelvin = null;
  setFixtureTarget(l);
  updatePanel();
  post(`/api/lights/${encodeURIComponent(id)}`, patch).catch((err) => toast(err.message));
}

const toggle = (id) => {
  const l = lights.get(id);
  if (l) setLight(id, { on: !l.on });
};

function applySnapshot(snap) {
  const seen = new Set();
  for (const l of snap.lights) {
    seen.add(l.id);
    const old = lights.get(l.id);
    if (old && (old.kind !== l.kind || old.room !== l.room || JSON.stringify(old.at) !== JSON.stringify(l.at))) removeFixture(l.id);
    if (dragging === l.id && old) {
      l.brightness = old.brightness; // don't fight the slider being dragged
      l.on = old.on;
    }
    lights.set(l.id, l);
    setFixtureTarget(l);
  }
  for (const id of [...lights.keys()]) {
    if (!seen.has(id)) {
      lights.delete(id);
      removeFixture(id);
    }
  }
  sceneNames = snap.scenes || [];
  routines = snap.routines || [];
  activeScene = snap.activeScene || null;
  renderPanel();
  editor?.refresh();
}

function connect() {
  api.connect({
    state: applySnapshot,
    // Someone moved furniture on another screen.
    layout: (raw, from) => from !== clientId && applyLayout(raw),
    lost: () => ($('#conn').hidden = false),
    back: () => ($('#conn').hidden = true),
  });
}

// ---------------------------------------------------------------------------
// layout: load, apply, save (data/layout.json on the PC, or Supabase in Homebase)
// ---------------------------------------------------------------------------
function applyLayout(raw) {
  layout = cleanLayout(raw);
  buildFurniture();
  rebuildFixtures();
}

let saveTimer = null;
function saveLayout(reset = false) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.saveLayout(reset ? null : layout, clientId).catch((err) => toast(`Layout not saved: ${err.message}`));
  }, reset ? 0 : 300);
}

function resetLayout() {
  layout = { items: defaultItems(), lights: {} };
  buildFurniture();
  rebuildFixtures();
  saveLayout(true);
}

async function loadLayout() {
  try {
    const saved = await api.loadLayout();
    if (saved) layout = cleanLayout(saved);
  } catch {
    /* keep the starting layout */
  }
}

// ---------------------------------------------------------------------------
// controls: scenes, routines, room chips, light cards and the light detail view
// ---------------------------------------------------------------------------
const ICON = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  sofa: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4Z"/><path d="M6 18v2M18 18v2"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  bed: '<path d="M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11.5" r="1.6"/>',
  door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M3 21h18"/><path d="M14.5 12h.01"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 15.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6Z"/>',
  coffee: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8 2.5v2.5M12 2.5v2.5"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>',
  leaf: '<path d="M5 19C5 10 11 5 20 5c0 9-5 14-14 14"/><path d="M5 19l8-8"/>',
  alexa: '<path d="M6 6c0-1.7 2.7-3 6-3s6 1.3 6 3v12c0 1.7-2.7 3-6 3s-6-1.3-6-3V6Z"/><path d="M6 6c0 1.7 2.7 3 6 3s6-1.3 6-3"/><path d="M10 14.5h4"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z"/>',
  lamp: '<path d="M8 3h8l3 8H5l3-8Z"/><path d="M12 11v9M8 21h8"/>',
  bars: '<rect x="5.5" y="3" width="4" height="18" rx="2"/><rect x="14.5" y="3" width="4" height="18" rx="2"/>',
  strip: '<path d="M3 17c3-6 6 0 9-6s6 0 9-6"/>',
  pendant: '<path d="M12 3v5"/><path d="M5 15a7 7 0 0 1 14 0H5Z"/><path d="M10 18a2 2 0 0 0 4 0"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const svg = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ICON.sparkle}</svg>`;
const ROUTINE_ICONS = ['sparkle', 'sun', 'moon', 'bulb', 'sofa', 'film', 'bed', 'coffee', 'book', 'music', 'door', 'home', 'power', 'alexa'];
const WHITES = [
  { k: 2700, name: 'Warm white' },
  { k: 4000, name: 'Neutral white' },
  { k: 6500, name: 'Daylight' },
];
const COLORS = [
  ['#ff3b30', 'Red'], ['#ff8a00', 'Orange'], ['#ffb000', 'Amber'], ['#ffd60a', 'Yellow'], ['#34c759', 'Green'], ['#32d2f5', 'Cyan'],
  ['#3a6dff', 'Blue'], ['#9b5cff', 'Purple'], ['#ff4fa3', 'Pink'],
];

function sceneIcon(name) {
  const n = name.toLowerCase();
  if (/\boff\b|power/.test(n)) return 'power';
  if (/bright|day|full/.test(n)) return 'sun';
  if (/cozy|cosy|relax|chill|sofa/.test(n)) return 'sofa';
  if (/movie|film|\btv\b|cinema/.test(n)) return 'film';
  if (/night|sleep|bed/.test(n)) return 'moon';
  if (/away|leave|\bout\b/.test(n)) return 'door';
  if (/morning|coffee|wake/.test(n)) return 'coffee';
  if (/read|book|study/.test(n)) return 'book';
  if (/party|music|dance/.test(n)) return 'music';
  return 'sparkle';
}
const lightIcon = (l) => ({ lamp: 'lamp', bars: 'bars', strip: 'strip', pendant: 'pendant' })[l.kind] || 'bulb';

// White light as a colour, for the glow on screen (the bulb itself uses its white LEDs).
function kelvinToHex(kelvin) {
  const t = clamp(kelvin, 1000, 40000) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return '#' + [r, g, b].map((v) => clamp(v | 0, 0, 255).toString(16).padStart(2, '0')).join('');
}

let routines = [];
let activeScene = null;
let roomFilter = null; // a room id, or null for the whole home
let detailId = null; // the light shown in the detail view
let canEdit = false; // routines are made and changed on the PC
let session = { local: false, phone: false };
let panelKey = '';
let dragging = null;
const busy = new Set(); // scenes and routines that are running

// "12m", "1h 05m": time left on a routine's off timer
function untilText(at) {
  const min = Math.max(0, Math.ceil((at - Date.now()) / 60000));
  if (min < 1) return '<1m';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}
setInterval(() => routines.some((r) => r.offAt) && updatePanel(), 15000); // keep the countdowns moving

function roomName(id) {
  return ROOMS.get(id)?.name || id;
}
function roomsWithLights() {
  const list = [...lights.values()];
  return [...plan.roomOrder, ...new Set(list.map((l) => l.room))]
    .filter((r, i, a) => a.indexOf(r) === i)
    .filter((r) => list.some((l) => l.room === r));
}

function renderPanel() {
  const list = [...lights.values()];
  const rooms = roomsWithLights();
  if (roomFilter && !rooms.includes(roomFilter)) roomFilter = null;
  if (detailId && !lights.has(detailId)) detailId = null;
  const key = JSON.stringify([
    sceneNames, routines.map((r) => [r.id, r.name, r.icon, r.action, r.autoOff]), canEdit, roomFilter, detailId,
    list.map((l) => [l.id, l.name, l.room, l.kind, l.dimmable, l.colorable]),
  ]);
  if (key !== panelKey) {
    panelKey = key;
    $('#scenes').innerHTML = sceneNames
      .map((n) => `<button class="tile" data-scene="${esc(n)}" title="${esc(n)}">${svg(sceneIcon(n))}<span>${esc(n)}</span></button>`)
      .join('');
    // Scenes fill one row (4 or 5 across, like the video); routines line up under them.
    $('#panel-body').style.setProperty('--cols', String(clamp(sceneNames.length, 4, 5)));

    $('#routines-sec').hidden = !routines.length && !canEdit;
    $('#btn-add-routine').hidden = !canEdit || !routines.length || routines.length >= 24;
    $('#routines').innerHTML =
      routines
        .map(
          (r) => `<button class="tile" data-routine="${esc(r.id)}" title="${esc(r.name)}${r.action === 'alexa' ? ' (starts the Alexa routine)' : ''}">
            ${svg(r.icon)}<span>${esc(r.name)}</span>${r.action === 'alexa' ? '<i class="badge-alexa"></i>' : ''}${r.autoOff ? '<i class="timer" hidden></i>' : ''}
            ${canEdit ? `<span class="edit" data-edit-routine="${esc(r.id)}" title="Change this routine">${svg('pencil')}</span>` : ''}
          </button>`,
        )
        .join('') + (canEdit && !routines.length ? `<button class="tile add" data-add-routine>${svg('plus')}<span>Add routine</span></button>` : '');

    $('#chips').innerHTML =
      `<button class="chip" data-chip="">All<b></b></button>` +
      rooms.map((r) => `<button class="chip" data-chip="${esc(r)}">${esc(roomName(r))}<b></b></button>`).join('');

    const shown = roomFilter ? [roomFilter] : rooms;
    $('#rooms').innerHTML = shown.length
      ? shown
          .map(
            (room) => `<section class="room-sec"><div class="sec-h"><span>${esc(roomName(room))}</span></div><div class="cards">${list
              .filter((l) => l.room === room)
              .map(
                (l) => `<div class="card" data-id="${esc(l.id)}">
                  <button class="card-icon" data-toggle="${esc(l.id)}" title="Switch on / off" aria-label="Switch ${esc(l.name)} on or off">${svg(lightIcon(l))}</button>
                  <button class="card-body" data-open="${esc(l.id)}" aria-label="${esc(l.name)}: brightness${l.colorable ? ' and colour' : ''}">
                    <span class="card-name">${esc(l.name)}</span><span class="card-sub"></span>
                  </button>
                </div>`,
              )
              .join('')}</div></section>`,
          )
          .join('')
      : '<p class="empty-note">No lights yet. Add them in config.json (see README).</p>';

    renderDetail();
  }
  updatePanel();
}

function renderDetail() {
  const l = detailId && lights.get(detailId);
  $('#detail').hidden = !l;
  $('#panel-body').hidden = Boolean(l);
  document.body.classList.toggle('detail-open', Boolean(l));
  if (!l) {
    $('#detail').innerHTML = '';
    return;
  }
  $('#detail').innerHTML = `
    <div class="det-head">
      <button class="round-btn" data-back title="Back">${svg('back')}</button>
      <div class="title"><h2>${esc(l.name)}</h2><p data-det-state></p></div>
      <button class="power-btn" data-power title="On / off">${svg('power')}</button>
    </div>
    <div class="det-big"><span class="num"></span><span class="pct">%</span></div>
    <div class="det-state" data-det-hint></div>
    <input class="det-slider" type="range" min="1" max="100" step="1" data-dim="${esc(l.id)}" aria-label="Brightness" ${l.dimmable ? '' : 'disabled'}>
    ${
      l.colorable
        ? `<div class="det-label">Colour</div>
      <div class="swatches">
        ${WHITES.map((w) => `<button class="swatch" data-kelvin="${w.k}" style="--c:${kelvinToHex(w.k)}" title="${w.name}" aria-label="${w.name}"></button>`).join('')}
        ${COLORS.map(([c, n]) => `<button class="swatch" data-color="${c}" style="--c:${c}" title="${n}" aria-label="${n}"></button>`).join('')}
      </div>`
        : ''
    }
    <div class="det-tip">${svg('bulb')}<div data-det-tip></div></div>`;
}

function updatePanel() {
  const list = [...lights.values()];
  const onCount = list.filter((l) => l.on).length;
  const offline = list.filter((l) => l.reachable === false).length;
  $('#summary span').textContent = list.length
    ? `${onCount} of ${list.length} light${list.length === 1 ? '' : 's'} on${offline ? ` · ${offline} not answering` : ''}`
    : 'No lights yet';
  $('#summary .status-dot').className = `status-dot${offline ? ' warn' : onCount ? ' on' : ''}`;
  $('#open-panel-count').textContent = `${onCount} on`;
  const master = $('#btn-master');
  master.classList.toggle('on', onCount > 0);
  master.title = onCount ? 'Turn everything off' : 'Turn everything on';

  for (const b of document.querySelectorAll('#scenes [data-scene]')) {
    b.classList.toggle('active', b.dataset.scene === activeScene);
    b.classList.toggle('busy', busy.has(`s:${b.dataset.scene}`));
  }
  for (const b of document.querySelectorAll('#routines [data-routine]')) {
    b.classList.toggle('active', Boolean(routines.find((r) => r.id === b.dataset.routine)?.active));
    b.classList.toggle('busy', busy.has(`r:${b.dataset.routine}`));
    const timer = b.querySelector('.timer');
    if (timer) {
      const r = routines.find((x) => x.id === b.dataset.routine);
      timer.hidden = !r?.offAt;
      if (r?.offAt) {
        timer.textContent = `off in ${untilText(r.offAt)}`;
        timer.title = `Turns its lights off at ${new Date(r.offAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      }
    }
  }
  for (const b of document.querySelectorAll('#chips [data-chip]')) {
    const room = b.dataset.chip || null;
    const n = list.filter((l) => l.on && (!room || l.room === room)).length;
    b.classList.toggle('active', room === roomFilter);
    const badge = b.querySelector('b');
    badge.textContent = n;
    badge.classList.toggle('on', n > 0);
    badge.title = `${n} on`;
  }
  const scope = roomFilter ? list.filter((l) => l.room === roomFilter) : list;
  const scopeOn = scope.filter((l) => l.on).length;
  $('#whole-name').textContent = roomFilter ? roomName(roomFilter) : 'Whole home';
  $('#whole-count').textContent = `${scopeOn} of ${scope.length} on`;
  $('#whole [data-all="on"]').classList.toggle('lit', scope.length > 0 && scopeOn === scope.length);
  $('#whole [data-all="off"]').classList.toggle('dark', scopeOn === 0);

  for (const l of list) {
    const card = document.querySelector(`.card[data-id="${CSS.escape(l.id)}"]`);
    if (!card) continue;
    card.classList.toggle('on', l.on);
    const glow = l.color || (l.kind === 'strip' ? DEFAULT_COLOR.strip : '');
    if (glow) card.style.setProperty('--glow', glow);
    else card.style.removeProperty('--glow');
    const where = esc(roomName(l.room));
    card.querySelector('.card-sub').innerHTML =
      l.reachable === false
        ? `<span class="offline">Not answering</span> · ${where}`
        : `${l.on ? (l.dimmable ? `${l.brightness}%` : 'On') : 'Off'} · ${where}`;
  }
  for (const [roomId, el] of roomLabels) {
    el.classList.toggle('on', list.some((l) => l.room === roomId && l.on));
  }
  updateDetail();
}

function updateDetail() {
  const l = detailId && lights.get(detailId);
  if (!l || $('#detail').hidden) return;
  const d = $('#detail');
  d.querySelector('[data-det-state]').textContent = `${roomName(l.room)} · ${l.reachable === false ? 'Not answering' : l.on ? 'On' : 'Off'}`;
  d.querySelector('[data-power]').classList.toggle('on', l.on);
  const big = d.querySelector('.det-big');
  big.classList.toggle('off', !l.on);
  big.querySelector('.num').textContent = l.on ? (l.dimmable ? l.brightness : 'On') : 'Off';
  big.querySelector('.pct').hidden = !l.on || !l.dimmable;
  d.querySelector('[data-det-hint]').textContent = !l.dimmable
    ? 'This one only switches on and off.'
    : l.on
      ? 'Slide to dim'
      : 'Slide to turn it on';
  const slider = d.querySelector('[data-dim]');
  const glow = l.color || (l.kind === 'strip' ? DEFAULT_COLOR.strip : '');
  if (glow) slider.style.setProperty('--glow', glow);
  else slider.style.removeProperty('--glow');
  if (dragging !== l.id) slider.value = l.on ? l.brightness : 1;
  slider.style.setProperty('--pct', `${l.on ? ((slider.value - 1) / 99) * 100 : 0}%`);
  for (const s of d.querySelectorAll('.swatch')) {
    const active = s.dataset.kelvin
      ? Boolean(l.kelvin) && Math.abs(l.kelvin - Number(s.dataset.kelvin)) < 150
      : !l.kelvin && (l.color || '').toLowerCase() === s.dataset.color;
    s.classList.toggle('active', l.on && active);
  }
  d.querySelector('[data-det-tip]').innerHTML =
    l.reachable === false
      ? `<b>${esc(l.source)}</b> isn't answering right now${l.error ? `: ${esc(l.error)}` : ''}. Is it switched on at the wall?`
      : `<b>${esc(l.source)}</b> · controlled on your Wi-Fi.<br>Tip: you can also tap the light in the 3D view to switch it.`;
}

function openDetail(id) {
  detailId = id;
  renderPanel();
  const l = lights.get(id);
  if (l) focusRoom(l.room);
}
function closeDetail() {
  if (!detailId) return;
  detailId = null;
  renderPanel();
}
function selectRoom(id) {
  roomFilter = id || null;
  detailId = null;
  renderPanel();
  if (roomFilter) focusRoom(roomFilter);
  else resetView();
}
function setAll(list, on) {
  for (const l of list) if (l.on !== on) setLight(l.id, { on });
}

const sendLater = new Map();
function sendBrightnessThrottled(id, value) {
  const s = sendLater.get(id) || { last: 0, timer: null };
  sendLater.set(id, s);
  clearTimeout(s.timer);
  const go = () => {
    s.last = performance.now();
    post(`/api/lights/${encodeURIComponent(id)}`, { brightness: value }).catch((err) => toast(err.message));
  };
  const wait = api.brightnessWait - (performance.now() - s.last);
  if (wait <= 0) go();
  else s.timer = setTimeout(go, wait);
}

async function runBusy(tag, path, okMsg) {
  if (busy.has(tag)) return;
  busy.add(tag);
  updatePanel();
  try {
    const r = await post(path);
    if (r.errors && r.errors.length) toast(r.errors.join(' · '));
    else if (okMsg) toast(okMsg, true);
  } catch (err) {
    toast(err.message);
  } finally {
    busy.delete(tag);
    updatePanel();
  }
}

$('#panel-body').addEventListener('click', (e) => {
  const t = e.target.closest('[data-scene],[data-routine],[data-edit-routine],[data-add-routine],#btn-add-routine,[data-chip],[data-all],[data-toggle],[data-open]');
  if (!t) return;
  const ds = t.dataset;
  if (e.target.closest('[data-edit-routine]')) return openRoutineForm(e.target.closest('[data-edit-routine]').dataset.editRoutine);
  if (ds.scene) return runBusy(`s:${ds.scene}`, `/api/scenes/${encodeURIComponent(ds.scene)}`);
  if (ds.routine) {
    const r = routines.find((x) => x.id === ds.routine);
    return runBusy(`r:${ds.routine}`, `/api/routines/${encodeURIComponent(ds.routine)}/run`, r?.action === 'alexa' ? `Alexa is starting “${r.name}”` : '');
  }
  if (ds.addRoutine !== undefined || t.id === 'btn-add-routine') return openRoutineForm();
  if (ds.chip !== undefined) return selectRoom(ds.chip);
  if (ds.all) {
    const list = [...lights.values()].filter((l) => !roomFilter || l.room === roomFilter);
    return setAll(list, ds.all === 'on');
  }
  if (ds.toggle) return toggle(ds.toggle);
  if (ds.open) return openDetail(ds.open);
});
// Right-click a routine on the PC to change it.
$('#routines').addEventListener('contextmenu', (e) => {
  const t = e.target.closest('[data-routine]');
  if (!t || !canEdit) return;
  e.preventDefault();
  openRoutineForm(t.dataset.routine);
});

$('#detail').addEventListener('click', (e) => {
  const t = e.target.closest('[data-back],[data-power],[data-kelvin],[data-color]');
  if (!t || !detailId) return;
  if (t.dataset.back !== undefined) return closeDetail();
  if (t.dataset.power !== undefined) return toggle(detailId);
  if (t.dataset.kelvin) return setLight(detailId, { kelvin: Number(t.dataset.kelvin), on: true });
  if (t.dataset.color) return setLight(detailId, { color: t.dataset.color, on: true });
});
$('#detail').addEventListener('input', (e) => {
  const t = e.target;
  if (!t.dataset.dim) return;
  dragging = t.dataset.dim;
  const l = lights.get(dragging);
  if (!l) return;
  l.brightness = Number(t.value);
  l.on = true;
  setFixtureTarget(l);
  updatePanel();
  sendBrightnessThrottled(l.id, l.brightness);
});
$('#detail').addEventListener('change', (e) => {
  const t = e.target;
  if (!t.dataset.dim) return;
  dragging = null;
  clearTimeout(sendLater.get(t.dataset.dim)?.timer);
  setLight(t.dataset.dim, { brightness: Number(t.value) });
});
$('#detail').addEventListener('pointerup', () => {
  dragging = null;
});

$('#btn-master').addEventListener('click', () => {
  const list = [...lights.values()];
  setAll(list, !list.some((l) => l.on));
});
$('#btn-home').addEventListener('click', () => selectRoom(null));

// the "more" menu
const menu = $('#menu');
function setMenu(open) {
  menu.hidden = !open;
  $('#btn-menu').setAttribute('aria-expanded', String(open));
}
$('#btn-menu').addEventListener('click', (e) => {
  e.stopPropagation();
  setMenu(menu.hidden);
});
menu.addEventListener('click', () => setMenu(false));
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('#btn-menu')) setMenu(false);
});
// Phones get no menu items (phones are managed at the PC), so no menu button either.
function updateMenuButton() {
  const narrow = window.matchMedia('(max-width: 760px)').matches;
  $('#btn-menu').hidden = !(Boolean(window.appShell) || (session.local && session.phone) || !narrow);
}
updateMenuButton();
window.matchMedia('(max-width: 760px)').addEventListener('change', updateMenuButton);

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !$('#phone-dialog').hidden) return;
  if (!menu.hidden) setMenu(false);
  else if (!$('#routine-dialog').hidden) closeRoutineForm();
  else if (detailId && !editor?.active) closeDetail();
  else return;
  e.preventDefault();
});

// ---------------------------------------------------------------------------
// routine form (on the PC): name, icon, and what it does
// ---------------------------------------------------------------------------
const routineDialog = $('#routine-dialog');
const routineForm = $('#routine-form');
let formState = null; // { id, icon, kind }

function openRoutineForm(id) {
  if (!canEdit) return;
  const r = id ? routines.find((x) => x.id === id) : null;
  if (id && !r) return;
  const list = [...lights.values()];
  formState = {
    id: r?.id || null,
    icon: r?.icon || 'sparkle',
    kind: r?.action || 'lights',
    wasAlexa: r?.action === 'alexa',
    only: new Set(r?.lightIds || list.map((l) => l.id)), // the lights this routine changes
  };
  const on = list.filter((l) => l.on);
  const now = on.length
    ? `Right now: ${on.map((l) => `${l.name}${l.dimmable ? ` ${l.brightness}%` : ''}`).join(', ')} on${list.length > on.length ? `, ${list.length - on.length} off` : ''}.`
    : 'Right now every light is off.';
  routineForm.innerHTML = `
    <button type="button" class="round-btn modal-close" data-close title="Close">${svg('close')}</button>
    <h2 id="routine-title">${r ? 'Change routine' : 'New routine'}</h2>
    <label class="rt-field"><span>Name</span>
      <input class="rt-input" name="name" maxlength="40" placeholder="Good night" value="${esc(r?.name || '')}" required></label>
    <div class="rt-field"><span>Icon</span>
      <div class="rt-icons" role="radiogroup" aria-label="Icon">${ROUTINE_ICONS.map(
        (i) => `<button type="button" class="rt-icon" role="radio" data-icon="${i}" aria-checked="${i === formState.icon}" title="${i === 'alexa' ? 'speaker' : i}">${svg(i)}</button>`,
      ).join('')}</div></div>
    <div class="rt-field"><span>What it does</span>
      <div class="rt-kinds" role="radiogroup" aria-label="What it does">
        <button type="button" class="rt-kind" role="radio" data-kind="lights">${svg('bulb')}<div><b>Set the lights like they are now</b>
          <small>Set your lights the way you want first, then save. Tapping the routine puts them back exactly like that. Instant, works without internet.</small></div></button>
        <button type="button" class="rt-kind" role="radio" data-kind="alexa">${svg('alexa')}<div><b>Start one of my Alexa routines</b>
          <small>For routines that do more than these lights: music, announcements, other devices.</small></div></button>
        <button type="button" class="rt-kind" role="radio" data-kind="scene">${svg('sparkle')}<div><b>Run a scene</b>
          <small>Same as one of the scene buttons.</small></div></button>
      </div></div>
    <div class="rt-more" data-for="lights">
      <div class="rt-sub">Lights it changes (the others are left alone)</div>
      <div class="rt-lights">${list
        .map((l) => `<button type="button" class="rt-light" data-light="${esc(l.id)}" aria-pressed="${formState.only.has(l.id)}">${esc(l.name)}</button>`)
        .join('')}</div>
      <label class="rt-check rt-timer"><input type="checkbox" name="autoOffOn" ${r?.autoOff ? 'checked' : ''}>
        Turn them off after <input class="rt-num" name="autoOff" type="number" min="1" max="720" step="1" value="${r?.autoOff || 40}" aria-label="Minutes"> minutes</label>
      <p class="phone-note">Also counts when Alexa sets them like this. Changing them before then cancels it.</p>${
      r?.action === 'lights'
        ? `<label class="rt-check"><input type="checkbox" name="recapture"> Update it to the lights as they are right now</label><p class="phone-note">${esc(now)}</p>`
        : `<p class="phone-note">${esc(now)}</p>`
    }</div>
    <div class="rt-more" data-for="scene"><select class="rt-select" name="scene" aria-label="Scene">${sceneNames
      .map((n) => `<option ${r?.scene === n ? 'selected' : ''}>${esc(n)}</option>`)
      .join('')}</select></div>
    <div class="rt-more" data-for="alexa">
      <input class="rt-input" name="url" inputmode="url" spellcheck="false" autocapitalize="off"
        placeholder="${formState.wasAlexa ? 'Linked ✓  (paste a new link only to change it)' : 'Paste the trigger link (https://…)'}" aria-label="Trigger link">
      <div class="rt-help"><b>One-time setup, free:</b>
        <ol>
          <li>Open <a href="https://www.virtualsmarthome.xyz/url_routine_trigger/" target="_blank" rel="noopener noreferrer">virtualsmarthome.xyz/url_routine_trigger</a>,
            sign in with your Amazon account and create a trigger (it only needs a name).</li>
          <li>Copy the trigger's link and paste it above.</li>
          <li>In the Alexa app, enable the <b>URL Routine Trigger</b> skill and let Alexa discover devices.</li>
          <li>Edit your routine in the Alexa app: <b>When this happens</b> → <b>Smart Home</b> → pick the trigger (it shows up as a doorbell). Save.</li>
        </ol>
        ${esc(api.linkNote)}</div>
    </div>
    <p class="rt-error" role="alert"></p>
    <div class="rt-buttons">
      ${r ? '<button type="button" class="btn danger" data-delete>Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn" data-close>Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </div>`;
  applyFormKind();
  routineDialog.hidden = false;
  if (!r) routineForm.elements.name.focus();
}
function applyFormKind() {
  for (const b of routineForm.querySelectorAll('[data-kind]')) b.setAttribute('aria-checked', String(b.dataset.kind === formState.kind));
  for (const el of routineForm.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== formState.kind;
}
function closeRoutineForm() {
  routineDialog.hidden = true;
  routineForm.innerHTML = '';
  formState = null;
}
routineDialog.addEventListener('click', async (e) => {
  if (e.target === routineDialog || e.target.closest('[data-close]')) return closeRoutineForm();
  const lt = e.target.closest('[data-light]');
  if (lt) {
    const on = !formState.only.has(lt.dataset.light);
    if (on) formState.only.add(lt.dataset.light);
    else formState.only.delete(lt.dataset.light);
    lt.setAttribute('aria-pressed', String(on));
    return;
  }
  const icon = e.target.closest('[data-icon]');
  if (icon) {
    formState.icon = icon.dataset.icon;
    for (const b of routineForm.querySelectorAll('[data-icon]')) b.setAttribute('aria-checked', String(b === icon));
    return;
  }
  const kind = e.target.closest('[data-kind]');
  if (kind) {
    formState.kind = kind.dataset.kind;
    // The speaker icon goes with Alexa routines, unless an icon was picked by hand.
    const auto = formState.kind === 'alexa' ? ['sparkle', 'alexa'] : ['alexa', 'sparkle'];
    if (formState.icon === auto[0]) {
      formState.icon = auto[1];
      for (const b of routineForm.querySelectorAll('[data-icon]')) b.setAttribute('aria-checked', String(b.dataset.icon === auto[1]));
    }
    applyFormKind();
    if (formState.kind === 'alexa' && !formState.wasAlexa) routineForm.elements.url.focus();
    return;
  }
  if (e.target.closest('[data-delete]') && formState?.id) {
    const r = routines.find((x) => x.id === formState.id);
    if (!window.confirm(`Delete the routine “${r?.name || ''}”?`)) return;
    try {
      await post(`/api/routines/${encodeURIComponent(formState.id)}/remove`);
      closeRoutineForm();
    } catch (err) {
      routineForm.querySelector('.rt-error').textContent = err.message;
    }
  }
});
routineForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = routineForm.elements;
  const body = { name: f.name.value, icon: formState.icon, action: formState.kind };
  if (formState.kind === 'scene') body.scene = f.scene.value;
  if (formState.kind === 'alexa' && f.url.value.trim()) body.url = f.url.value.trim();
  if (formState.kind === 'lights') {
    if (!formState.only.size) {
      routineForm.querySelector('.rt-error').textContent = 'Pick at least one light';
      return;
    }
    body.only = [...formState.only];
    body.autoOff = f.autoOffOn.checked ? Number(f.autoOff.value) : 0;
    if (f.recapture?.checked) body.recapture = true;
  }
  const save = routineForm.querySelector('[type="submit"]');
  save.disabled = true;
  try {
    await post(formState.id ? `/api/routines/${encodeURIComponent(formState.id)}` : '/api/routines', body);
    closeRoutineForm();
    toast(body.action === 'lights' ? 'Saved. Tap it any time to set the lights like this.' : 'Saved.', true);
  } catch (err) {
    routineForm.querySelector('.rt-error').textContent = err.message;
    save.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// clicking and hovering lights in 3D
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(ev) {
  const rect = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(hitTargets, false)[0];
  return hit ? hit.object.userData.lightId : null;
}

const tooltip = $('#tooltip');
function showTooltip(id, ev) {
  const l = lights.get(id);
  if (!l) return hideTooltip();
  const state = l.on ? (l.dimmable ? `On · ${l.brightness}%` : 'On') : 'Off';
  const extra = l.reachable === false ? ` · offline` : ` · ${l.source}`;
  tooltip.innerHTML = `<b>${esc(l.name)}</b><span>${esc(state + extra)} — click to switch</span>`;
  const rect = stage.getBoundingClientRect();
  tooltip.style.left = `${ev.clientX - rect.left}px`;
  tooltip.style.top = `${ev.clientY - rect.top}px`;
  tooltip.hidden = false;
  host.classList.add('hovering');
}
function hideTooltip() {
  tooltip.hidden = true;
  host.classList.remove('hovering');
}

let down = null;
let hoverQueued = null;
canvas.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY };
  hideTooltip();
});
canvas.addEventListener('pointerup', (e) => {
  if (editor?.active) return; // in Edit layout a click selects instead of switching
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
    const id = pick(e);
    if (id) {
      toggle(id);
      showTooltip(id, e);
      if (e.pointerType === 'touch') setTimeout(hideTooltip, 1600); // no hover on phones
    }
  }
  down = null;
});
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons || editor?.active) return;
  if (!hoverQueued) {
    requestAnimationFrame(() => {
      const ev = hoverQueued;
      hoverQueued = null;
      const id = pick(ev);
      if (id) showTooltip(id, ev);
      else hideTooltip();
    });
  }
  hoverQueued = e;
});
canvas.addEventListener('pointerleave', hideTooltip);

// ---------------------------------------------------------------------------
// toolbar, panel buttons, tray integration
// ---------------------------------------------------------------------------
function applyView() {
  $('#btn-view span').textContent = prefs.view === 'top' ? 'Top' : '3D';
}
function applyWalls() {
  document.body.classList.toggle('cutaway', prefs.cutaway);
  $('#btn-walls span').textContent = prefs.cutaway ? 'Low walls' : 'Full walls';
  buildWalls(prefs.cutaway);
  placeAllItems();
  // Fixtures hang at a different height in each mode: rebuild them, keeping their glow.
  rebuildFixtures();
}
function applyPanel() {
  document.body.classList.toggle('panel-closed', prefs.panelClosed);
}

$('#btn-view').addEventListener('click', () => {
  prefs.view = prefs.view === 'top' ? '3d' : 'top';
  savePrefs();
  applyView();
  resetView();
});
$('#btn-walls').addEventListener('click', () => {
  prefs.cutaway = !prefs.cutaway;
  savePrefs();
  applyWalls();
});
$('#btn-time').addEventListener('click', () => {
  prefs.night = !prefs.night;
  savePrefs();
  applyTimeOfDay();
});
$('#btn-reset').addEventListener('click', () => resetView());
$('#btn-close-panel').addEventListener('click', () => {
  prefs.panelClosed = !prefs.panelClosed; // on phones the list folds down instead of hiding
  savePrefs();
  applyPanel();
  // On phones the 3D view changes size: fit the whole apartment into it again.
  if (window.matchMedia('(max-width: 760px)').matches) setTimeout(() => resetView(), 60);
});
$('#btn-open-panel').addEventListener('click', () => {
  prefs.panelClosed = false;
  savePrefs();
  applyPanel();
});

const shell = window.appShell; // only present inside the tray app
if (shell) {
  document.body.classList.add('in-tray');
  const pin = $('#btn-pin');
  const pop = $('#btn-popout');
  pin.hidden = false;
  pop.hidden = false;
  const showPinned = (p) => {
    pin.classList.toggle('active', p);
    pin.setAttribute('aria-checked', String(p));
  };
  shell.isPinned().then(showPinned);
  pin.addEventListener('click', async () => showPinned(await shell.setPinned(!pin.classList.contains('active'))));
  pop.addEventListener('click', () => shell.openInBrowser());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !editor?.active && $('#phone-dialog').hidden) shell.hide();
  });
}
setTimeout(() => $('#hint').classList.add('fade'), 9000);

// ---------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------
editor = createEditor({
  THREE, scene, camera, controls, canvas, host, S, X, Z, plan,
  furnitureGroup, fixtureGroup, hitMat, itemObjs, fixtures, lights,
  get layout() {
    return layout;
  },
  setLayout: applyLayout,
  placeAllItems, addItemObj, removeItemObj, rebuildItemObj, rebuildFixtures,
  fixturePlacement, roomAt, roomName, inFootprint,
  saveLayout, resetLayout, invalidate, toast, esc,
  openPanel() {
    prefs.panelClosed = false;
    applyPanel();
  },
});

// "Connect phone…" only exists on the PC (Homebase is on the phones already).
const phone = api.phone ? (await import('./phone.js')).initPhone({ esc, toast }) : null;
shell?.onOpenPhone?.(() => phone?.open());
// On the PC, routines are made and changed at the PC and phones get the buttons.
api
  .session()
  .then((s) => {
    session = s;
    canEdit = Boolean(s.canEdit);
    document.body.classList.toggle('can-edit', canEdit);
    renderPanel();
    updateMenuButton();
  })
  .catch(() => {});

await loadLayout();
buildFurniture();
applyTimeOfDay();
applyWalls();
applyView();
applyPanel();
resize();
resetView(false);
requestAnimationFrame(loop);
connect();
