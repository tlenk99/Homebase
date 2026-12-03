// Furniture: a catalog of piece types, each drawn from simple shapes, plus the starting layout.
//
// A piece in the layout:
//   { id, type, x, y, rot, w, d, h, lift?, color?, name? }
//   x, y   centre on the floor plan (drawing pixels, like floorplan.js)
//   rot    degrees, clockwise on the plan. 0 = the front faces down the plan (south),
//          90 = faces west (left), 180 = faces north (up), 270 = faces east (right).
//   w      width across the front, d depth front to back, h height (all in metres)
//   lift   height off the floor (metres), e.g. a TV on a stand or wall cabinets.
//          A TV with no lift sits on whatever furniture is under it.
//
// Builders draw in the piece's own frame: width along x, front towards +z, floor at y = 0.
import * as THREE from 'three';

export const IN = 0.0254; // metres per inch

const WOOD = '#8a6a4f';
const DARK_WOOD = '#5b4636';
const DARK = '#2f3338';
const COUNTER = '#dfe3e6';
const CABINET = '#cbbfae';
const WHITE = '#f3f2ef';
const LINEN = '#f1ede6';
const METAL = '#3b3f45';
const CHAIR = '#3c3f44';
const PORCELAIN = '#e8e4dc';

// ---------------------------------------------------------------------------
// shape helpers (all positions in the piece's own frame)
// ---------------------------------------------------------------------------
function box(g, mat, x0, y0, z0, x1, y1, z1) {
  const sx = Math.abs(x1 - x0);
  const sy = Math.abs(y1 - y0);
  const sz = Math.abs(z1 - z0);
  if (sx < 1e-4 || sy < 1e-4 || sz < 1e-4) return null;
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  g.add(m);
  return m;
}
function cyl(g, mat, x, z, rTop, rBottom, y0, y1, seg = 24) {
  if (y1 - y0 < 1e-4) return null;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, y1 - y0, seg), mat);
  m.position.set(x, (y0 + y1) / 2, z);
  g.add(m);
  return m;
}
const shade = (hex, f) => '#' + new THREE.Color(hex).multiplyScalar(f).getHexString();

function legs(g, mat, w, d, h, inset = 0.04, t = 0.045) {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - inset - t / 2);
      const z = sz * (d / 2 - inset - t / 2);
      box(g, mat, x - t / 2, 0, z - t / 2, x + t / 2, h, z + t / 2);
    }
  }
}

function drawerFronts(g, mat, w, h, zFront, cols, rows, y0 = 0.08) {
  const gap = 0.02;
  const cw = (w - 0.06 - gap * (cols - 1)) / cols;
  const rh = (h - y0 - 0.06 - gap * (rows - 1)) / rows;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const x0 = -w / 2 + 0.03 + c * (cw + gap);
      const yb = y0 + r * (rh + gap);
      box(g, mat, x0, yb, zFront, x0 + cw, yb + rh, zFront + 0.012);
    }
  }
}

// ---------------------------------------------------------------------------
// builders
// ---------------------------------------------------------------------------
function buildBed(g, { w, d, h, color }, M) {
  const head = 0.07;
  const frameTop = Math.min(0.3, h * 0.5);
  const z0 = -d / 2 + head;
  box(g, M(DARK_WOOD), -w / 2, 0, -d / 2, w / 2, Math.max(h + 0.45, 0.95), z0); // headboard
  box(g, M(WOOD), -w / 2, 0, z0, w / 2, frameTop, d / 2); // frame
  box(g, M(LINEN), -w / 2 + 0.03, frameTop, z0 + 0.02, w / 2 - 0.03, h - 0.04, d / 2 - 0.03); // mattress
  const len = d / 2 - z0;
  box(g, M(color), -w / 2 + 0.01, h - 0.08, z0 + len * 0.42, w / 2 - 0.01, h, d / 2 - 0.01); // blanket
  const n = w > 1.2 ? 2 : 1;
  const pw = (w - 0.14 - 0.06 * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -w / 2 + 0.07 + i * (pw + 0.06);
    box(g, M('#ffffff'), x0, h - 0.06, z0 + 0.06, x0 + pw, h + 0.06, z0 + 0.42);
  }
}

function buildNightstand(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0.05, -d / 2, w / 2, h - 0.03, d / 2);
  box(g, M(shade(color, 0.8)), -w / 2 + 0.03, 0, -d / 2 + 0.03, w / 2 - 0.03, 0.05, d / 2 - 0.03);
  box(g, M(shade(color, 1.08)), -w / 2 - 0.01, h - 0.03, -d / 2 - 0.01, w / 2 + 0.01, h, d / 2 + 0.01);
  drawerFronts(g, M(shade(color, 0.86)), w, h - 0.03, d / 2, 1, 2, 0.1);
}

function buildDresser(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0.06, -d / 2, w / 2, h - 0.03, d / 2);
  box(g, M(shade(color, 0.8)), -w / 2 + 0.03, 0, -d / 2 + 0.03, w / 2 - 0.03, 0.06, d / 2 - 0.03);
  box(g, M(shade(color, 1.08)), -w / 2 - 0.01, h - 0.03, -d / 2 - 0.01, w / 2 + 0.01, h, d / 2 + 0.01);
  drawerFronts(g, M(shade(color, 0.86)), w, h - 0.03, d / 2, w > 1.0 ? 2 : 1, 3, 0.1);
}

function buildTallCabinet(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
  const door = M(shade(color, 0.92));
  const doors = w > 0.7 ? 2 : 1;
  const dw = (w - 0.04 - 0.01 * (doors - 1)) / doors;
  for (let i = 0; i < doors; i++) {
    const x0 = -w / 2 + 0.02 + i * (dw + 0.01);
    box(g, door, x0, 0.05, d / 2, x0 + dw, h - 0.03, d / 2 + 0.012);
  }
}

function buildBookshelf(g, { w, d, h, color }, M) {
  const mat = M(color);
  const t = 0.025;
  box(g, mat, -w / 2, 0, -d / 2, -w / 2 + t, h, d / 2);
  box(g, mat, w / 2 - t, 0, -d / 2, w / 2, h, d / 2);
  box(g, mat, -w / 2, 0, -d / 2, w / 2, h, -d / 2 + 0.01);
  const shelves = Math.max(2, Math.round(h / 0.36));
  const books = ['#7b3b3b', '#3d5a7a', '#c9a24a', '#4f6b4a', '#8a8f96', '#6b4a7a'];
  for (let i = 0; i <= shelves; i++) {
    const y = Math.min(h - t, (i * (h - t)) / shelves);
    box(g, mat, -w / 2 + t, y, -d / 2, w / 2 - t, y + t, d / 2);
    if (i < shelves) {
      let x = -w / 2 + t + 0.02;
      let k = i * 3;
      while (x < w / 2 - t - 0.08) {
        const bw = 0.03 + ((k * 37) % 5) * 0.008;
        const bh = Math.min(((h - t) / shelves) * (0.55 + ((k * 13) % 4) * 0.08), (h - t) / shelves - 0.02);
        box(g, M(books[k % books.length]), x, y + t, -d / 2 + 0.03, x + bw, y + t + bh, d / 2 - 0.04);
        x += bw + 0.004;
        k++;
      }
    }
  }
}

function buildCloset(g, { w, d, h, color }, M) {
  const shelfY = Math.min(h - 0.03, 1.75);
  box(g, M(color), -w / 2, shelfY, -d / 2, w / 2, shelfY + 0.03, d / 2); // shelf
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, w - 0.04, 10), M(METAL));
  rod.rotation.z = Math.PI / 2;
  rod.position.set(0, shelfY - 0.1, 0);
  g.add(rod);
  const tones = ['#a9a29a', '#5b6670', '#8b7766', '#d0ccc4', '#3f4650', '#9aa6b0', '#7d6b5f'];
  let x = -w / 2 + 0.03;
  let k = 0;
  while (x < w / 2 - 0.06) {
    const cw = 0.06 + ((k * 7) % 4) * 0.02;
    const len = 0.7 + ((k * 5) % 3) * 0.2;
    const x1 = Math.min(w / 2 - 0.03, x + cw);
    box(g, M(tones[k % tones.length]), x, Math.max(0.05, shelfY - 0.12 - len), -d / 2 + 0.06, x1, shelfY - 0.12, d / 2 - 0.06);
    x = x1 + 0.01;
    k++;
  }
}

function buildDesk(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, h - 0.03, -d / 2, w / 2, h, d / 2);
  legs(g, M(shade(color, 0.7)), w, d, h - 0.03, 0.03, 0.04);
}

function buildTable(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, h - 0.04, -d / 2, w / 2, h, d / 2);
  legs(g, M(shade(color, 0.7)), w, d, h - 0.04, 0.05, 0.05);
}

function chairAt(g, M, color, x, z, facing, seatW = 0.44) {
  const c = new THREE.Group();
  const mat = M(color);
  const sd = 0.44;
  box(c, mat, -seatW / 2, 0.42, -sd / 2, seatW / 2, 0.47, sd / 2);
  box(c, mat, -seatW / 2, 0.47, -sd / 2, seatW / 2, 0.88, -sd / 2 + 0.05);
  legs(c, M(shade(color, 0.75)), seatW, sd, 0.42, 0.02, 0.03);
  c.position.set(x, 0, z);
  c.rotation.y = facing;
  g.add(c);
}

function buildDiningTable(g, item, M) {
  buildTable(g, item, M);
  const { w, d } = item;
  const per = Math.max(1, Math.floor((w + 0.1) / 0.62));
  for (let i = 0; i < per; i++) {
    const x = -w / 2 + (w * (i + 0.5)) / per;
    chairAt(g, M, CHAIR, x, -d / 2 - 0.12, 0); // north side, facing the table (+z)
    chairAt(g, M, CHAIR, x, d / 2 + 0.12, Math.PI); // south side
  }
}

function buildChair(g, { w, d, h, color }, M) {
  const mat = M(color);
  const seatH = Math.min(0.47, h * 0.52);
  box(g, mat, -w / 2, seatH - 0.05, -d / 2, w / 2, seatH, d / 2);
  box(g, mat, -w / 2, seatH, -d / 2, w / 2, h, -d / 2 + 0.06);
  legs(g, M(shade(color, 0.75)), w, d, seatH - 0.05, 0.02, 0.03);
}

function buildSofa(g, { w, d, h, color }, M) {
  const mat = M(color);
  const dark = M(shade(color, 0.88));
  const arm = Math.min(0.2, w * 0.12);
  const back = Math.min(0.22, d * 0.28);
  const seatTop = Math.min(0.45, h * 0.55);
  box(g, M(DARK), -w / 2 + 0.05, 0, -d / 2 + 0.05, w / 2 - 0.05, 0.08, d / 2 - 0.05); // feet
  box(g, dark, -w / 2, 0.08, -d / 2, w / 2, seatTop - 0.12, d / 2); // base
  const seats = Math.max(1, Math.round((w - 2 * arm) / 0.75));
  const sw = (w - 2 * arm) / seats;
  for (let i = 0; i < seats; i++) {
    const x0 = -w / 2 + arm + i * sw;
    box(g, mat, x0 + 0.008, seatTop - 0.12, -d / 2 + back, x0 + sw - 0.008, seatTop, d / 2 - 0.01); // cushion
  }
  box(g, dark, -w / 2, seatTop - 0.12, -d / 2, w / 2, h, -d / 2 + back); // back
  box(g, mat, -w / 2, seatTop - 0.12, -d / 2, -w / 2 + arm, Math.min(h, seatTop + 0.18), d / 2); // arms
  box(g, mat, w / 2 - arm, seatTop - 0.12, -d / 2, w / 2, Math.min(h, seatTop + 0.18), d / 2);
}

function buildCoffeeTable(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, h - 0.04, -d / 2, w / 2, h, d / 2);
  box(g, M(shade(color, 0.85)), -w / 2 + 0.06, 0.1, -d / 2 + 0.06, w / 2 - 0.06, 0.13, d / 2 - 0.06);
  legs(g, M(shade(color, 0.7)), w, d, h - 0.04, 0.03, 0.045);
}

function buildRoundTable(g, { w, h, color }, M) {
  const r = w / 2;
  cyl(g, M(color), 0, 0, r, r, h - 0.03, h, 32);
  cyl(g, M(shade(color, 0.7)), 0, 0, 0.03, 0.03, 0.02, h - 0.03, 12);
  cyl(g, M(shade(color, 0.7)), 0, 0, r * 0.45, r * 0.5, 0, 0.02, 24);
}

function buildStool(g, { w, h, color }, M) {
  const r = w / 2;
  cyl(g, M(color), 0, 0, r, r * 0.95, h - 0.06, h, 24);
  cyl(g, M(METAL), 0, 0, 0.025, 0.025, 0.02, h - 0.06, 10);
  cyl(g, M(METAL), 0, 0, r * 0.8, r * 0.85, 0, 0.02, 24);
}

function buildTv(g, { w, d, h, color }, M) {
  const foot = Math.min(0.06, h * 0.1);
  box(g, M(METAL), -Math.min(0.2, w * 0.18), 0, -Math.min(0.1, d * 1.5), Math.min(0.2, w * 0.18), 0.012, Math.min(0.1, d * 1.5));
  box(g, M(METAL), -0.03, 0.012, -0.015, 0.03, foot, 0.015);
  box(g, M(color), -w / 2, foot, -d / 2, w / 2, h, d / 2);
  // screen face, a touch lighter so it reads as glass
  box(g, M(shade(color, 1.6)), -w / 2 + 0.015, foot + 0.015, d / 2, w / 2 - 0.015, h - 0.015, d / 2 + 0.003);
}

function buildTvStand(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0.06, -d / 2, w / 2, h, d / 2);
  box(g, M(shade(color, 0.8)), -w / 2 + 0.04, 0, -d / 2 + 0.04, w / 2 - 0.04, 0.06, d / 2 - 0.04);
  const n = Math.max(2, Math.round(w / 0.5));
  const dw = (w - 0.04 - 0.01 * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -w / 2 + 0.02 + i * (dw + 0.01);
    box(g, M(shade(color, 1.18)), x0, 0.09, d / 2, x0 + dw, h - 0.03, d / 2 + 0.01);
  }
}

function buildRug(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
  box(g, M(shade(color, 0.82)), -w / 2 + 0.08, h, -d / 2 + 0.08, w / 2 - 0.08, h + 0.002, d / 2 - 0.08);
  box(g, M(color), -w / 2 + 0.12, h + 0.002, -d / 2 + 0.12, w / 2 - 0.12, h + 0.003, d / 2 - 0.12);
}

function buildPlant(g, { w, h, color }, M) {
  const pot = Math.min(0.4, h * 0.3);
  cyl(g, M('#b8a48c'), 0, 0, w * 0.32, w * 0.25, 0, pot, 20);
  const leaves = M(color);
  const r = w / 2;
  const top = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leaves);
  top.scale.set(1, Math.max(0.6, (h - pot) / (2 * r)), 1);
  top.position.y = pot + (h - pot) / 2;
  g.add(top);
}

function buildCounter(g, { w, d, h, color }, M, opts = {}) {
  const topT = 0.04;
  const base = h - topT;
  box(g, M(DARK), -w / 2, 0, -d / 2, w / 2, 0.1, d / 2 - 0.06); // toe kick
  box(g, M(color), -w / 2, 0.1, -d / 2, w / 2, base, d / 2 - 0.02);
  const n = Math.max(1, Math.round(w / 0.5));
  const dw = (w - 0.02 - 0.008 * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -w / 2 + 0.01 + i * (dw + 0.008);
    box(g, M(shade(color, 0.93)), x0, 0.12, d / 2 - 0.02, x0 + dw, base - 0.02, d / 2 - 0.008);
  }
  box(g, M(COUNTER), -w / 2, base, -d / 2, w / 2, h, d / 2 + 0.01);
  if (opts.sink) {
    const sw = Math.min(0.8, w - 0.1);
    box(g, M('#9aa3ab'), -sw / 2, h, -d / 2 + 0.12, sw / 2, h + 0.004, d / 2 - 0.1);
    box(g, M('#7d868e'), -sw / 2 + 0.03, h + 0.004, -d / 2 + 0.15, sw / 2 - 0.03, h + 0.006, d / 2 - 0.13);
    cyl(g, M('#c9ced3'), 0, -d / 2 + 0.06, 0.018, 0.022, h, h + 0.3, 12);
    box(g, M('#c9ced3'), -0.015, h + 0.27, -d / 2 + 0.06, 0.015, h + 0.3, -d / 2 + 0.25);
  }
}

function buildIsland(g, { w, d, h, color }, M) {
  const over = Math.min(0.28, d * 0.3); // seating overhang on the front
  const topT = 0.04;
  box(g, M(DARK), -w / 2 + 0.05, 0, -d / 2 + 0.05, w / 2 - 0.05, 0.1, d / 2 - over);
  box(g, M(color), -w / 2 + 0.04, 0.1, -d / 2 + 0.04, w / 2 - 0.04, h - topT, d / 2 - over);
  box(g, M(COUNTER), -w / 2, h - topT, -d / 2, w / 2, h, d / 2);
}

function buildRange(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h - 0.03, d / 2);
  box(g, M('#1d1f22'), -w / 2, h - 0.03, -d / 2, w / 2, h, d / 2); // cooktop
  box(g, M('#2a2d31'), -w / 2 + 0.05, 0.12, d / 2, w / 2 - 0.05, h - 0.2, d / 2 + 0.01); // oven door
  box(g, M('#c9ced3'), -w / 2 + 0.08, h - 0.17, d / 2 + 0.01, w / 2 - 0.08, h - 0.15, d / 2 + 0.035); // handle
  const ring = M('#4a4e54');
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) cyl(g, ring, sx * w * 0.22, sz * d * 0.22, 0.09, 0.09, h, h + 0.004, 20);
  }
  box(g, M(color), -w / 2, h, -d / 2, w / 2, h + 0.12, -d / 2 + 0.05); // back panel
}

function buildFridge(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
  const door = M(shade(color, 1.06));
  const split = h * 0.62;
  box(g, door, -w / 2 + 0.01, 0.02, d / 2, w / 2 - 0.01, split - 0.01, d / 2 + 0.02);
  box(g, door, -w / 2 + 0.01, split + 0.01, d / 2, -0.005, h - 0.02, d / 2 + 0.02);
  box(g, door, 0.005, split + 0.01, d / 2, w / 2 - 0.01, h - 0.02, d / 2 + 0.02);
  const handle = M('#8c9198');
  box(g, handle, -0.05, split + 0.1, d / 2 + 0.02, -0.03, h - 0.15, d / 2 + 0.05);
  box(g, handle, 0.03, split + 0.1, d / 2 + 0.02, 0.05, h - 0.15, d / 2 + 0.05);
  box(g, handle, -w / 2 + 0.1, split - 0.1, d / 2 + 0.02, w / 2 - 0.1, split - 0.08, d / 2 + 0.05);
}

function buildUpperCabinets(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
  const n = Math.max(1, Math.round(w / 0.45));
  const dw = (w - 0.02 - 0.008 * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -w / 2 + 0.01 + i * (dw + 0.008);
    box(g, M(shade(color, 0.93)), x0, 0.02, d / 2, x0 + dw, h - 0.02, d / 2 + 0.012);
  }
}

function buildWasher(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
  box(g, M(shade(color, 0.9)), -w / 2, h - 0.12, d / 2 - 0.01, w / 2, h - 0.01, d / 2 + 0.005);
  const door = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.3, w * 0.3, 0.02, 32), M('#5d646c'));
  door.rotation.x = Math.PI / 2;
  door.position.set(0, (h - 0.12) * 0.52, d / 2 + 0.01);
  g.add(door);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.22, w * 0.22, 0.02, 32), M('#9fb2bf'));
  glass.rotation.x = Math.PI / 2;
  glass.position.set(0, (h - 0.12) * 0.52, d / 2 + 0.02);
  g.add(glass);
}

function buildToilet(g, { w, d, h, color }, M) {
  const mat = M(color);
  const tankD = Math.min(0.2, d * 0.3);
  box(g, mat, -w / 2, 0.35, -d / 2, w / 2, h, -d / 2 + tankD); // tank
  box(g, M(shade(color, 0.95)), -w / 2 - 0.01, h - 0.02, -d / 2 - 0.005, w / 2 + 0.01, h, -d / 2 + tankD + 0.01);
  const bowlR = Math.min(w * 0.42, (d - tankD) / 2);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(bowlR, bowlR * 0.7, 0.4, 28), mat);
  bowl.scale.z = (d - tankD) / (2 * bowlR);
  bowl.position.set(0, 0.2, -d / 2 + tankD + (d - tankD) / 2);
  g.add(bowl);
  box(g, mat, -0.1, 0, -d / 2 + 0.04, 0.1, 0.36, -d / 2 + tankD + 0.08);
}

function buildVanity(g, { w, d, h, color }, M) {
  box(g, M(DARK), -w / 2 + 0.03, 0, -d / 2, w / 2 - 0.03, 0.1, d / 2 - 0.05);
  box(g, M(color), -w / 2, 0.1, -d / 2, w / 2, h - 0.03, d / 2);
  const n = Math.max(1, Math.round(w / 0.5));
  const dw = (w - 0.02 - 0.008 * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -w / 2 + 0.01 + i * (dw + 0.008);
    box(g, M(shade(color, 0.93)), x0, 0.13, d / 2, x0 + dw, h - 0.06, d / 2 + 0.012);
  }
  box(g, M(COUNTER), -w / 2, h - 0.03, -d / 2, w / 2, h, d / 2 + 0.01);
  const sinks = w >= 1.45 ? 2 : 1;
  for (let i = 0; i < sinks; i++) {
    const x = sinks === 1 ? 0 : (i === 0 ? -w / 4 : w / 4);
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.004, 28), M('#f7f7f5'));
    basin.scale.z = 0.75;
    basin.position.set(x, h + 0.002, 0.02);
    g.add(basin);
    cyl(g, M('#c9ced3'), x, -d / 2 + 0.06, 0.014, 0.018, h, h + 0.2, 10);
  }
}

function buildTub(g, { w, d, h, color }, M) {
  const mat = M(color);
  const t = 0.07;
  box(g, mat, -w / 2, 0, -d / 2, w / 2, h - 0.15, d / 2);
  box(g, mat, -w / 2, h - 0.15, -d / 2, w / 2, h, -d / 2 + t);
  box(g, mat, -w / 2, h - 0.15, d / 2 - t, w / 2, h, d / 2);
  box(g, mat, -w / 2, h - 0.15, -d / 2, -w / 2 + t, h, d / 2);
  box(g, mat, w / 2 - t, h - 0.15, -d / 2, w / 2, h, d / 2);
  box(g, M('#c6d3dc'), -w / 2 + t, h - 0.15, -d / 2 + t, w / 2 - t, h - 0.14, d / 2 - t); // water
}

function buildShower(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
  cyl(g, M('#7d868e'), 0, 0, 0.04, 0.04, h, h + 0.003, 16);
}

function buildCylinder(g, { w, h, color }, M) {
  cyl(g, M(color), 0, 0, w / 2, w / 2, 0, h, 28);
  cyl(g, M(shade(color, 0.85)), 0, 0, w / 2 * 0.97, w / 2, h, h + 0.02, 28);
}

function buildBox(g, { w, d, h, color }, M) {
  box(g, M(color), -w / 2, 0, -d / 2, w / 2, h, d / 2);
}

// ---------------------------------------------------------------------------
// catalog
// ---------------------------------------------------------------------------
// sizes: named presets [width, depth] (or [width, depth, height]) in metres.
const ft = (f, i = 0) => (f * 12 + i) * IN;

export const CATALOG = {
  bed: {
    label: 'Bed', group: 'Bedroom', w: ft(5), d: ft(6, 9), h: 0.6, color: '#8ea6c2', build: buildBed, colorLabel: 'Blanket',
    sizes: {
      'Twin (39 × 75″)': [ft(3, 3), ft(6, 3)],
      'Full (54 × 75″)': [ft(4, 6), ft(6, 3)],
      'Queen (60 × 80″)': [ft(5), ft(6, 8)],
      'King (76 × 80″)': [ft(6, 4), ft(6, 8)],
      'Cal King (72 × 84″)': [ft(6), ft(7)],
    },
  },
  nightstand: { label: 'Nightstand', group: 'Bedroom', w: 0.45, d: 0.4, h: 0.6, color: WOOD, build: buildNightstand },
  dresser: { label: 'Dresser', group: 'Bedroom', w: 1.4, d: 0.45, h: 0.8, color: WOOD, build: buildDresser },
  wardrobe: { label: 'Wardrobe', group: 'Bedroom', w: 1.0, d: 0.6, h: 2.0, color: '#d6d0c6', build: buildTallCabinet },
  closet: { label: 'Closet rod + shelf', group: 'Bedroom', w: 1.8, d: 0.6, h: 1.85, color: '#d8d2c8', build: buildCloset },

  sofa: { label: 'Sofa', group: 'Living', w: 2.2, d: 0.9, h: 0.85, color: '#5f6f86', build: buildSofa },
  armchair: { label: 'Armchair', group: 'Living', w: 0.85, d: 0.85, h: 0.8, color: '#7a6e64', build: buildSofa },
  'coffee-table': { label: 'Coffee table', group: 'Living', w: 1.1, d: 0.6, h: 0.42, color: WOOD, build: buildCoffeeTable },
  tv: {
    label: 'TV', group: 'Living', w: 1.23, d: 0.06, h: 0.76, color: '#0d0f12', build: buildTv, autoLift: true,
    sizes: {
      '43″ TV': [0.97, 0.06, 0.62],
      '50″ TV': [1.12, 0.06, 0.71],
      '55″ TV': [1.23, 0.06, 0.76],
      '65″ TV': [1.45, 0.06, 0.89],
      '75″ TV': [1.68, 0.06, 1.02],
    },
  },
  'tv-stand': { label: 'TV stand', group: 'Living', w: 1.5, d: 0.4, h: 0.5, color: DARK, build: buildTvStand },
  bookshelf: { label: 'Bookshelf', group: 'Living', w: 0.8, d: 0.3, h: 1.8, color: WOOD, build: buildBookshelf },
  rug: { label: 'Rug', group: 'Living', w: ft(8), d: ft(5), h: 0.012, color: '#b8a58f', build: buildRug, flat: true },
  plant: { label: 'Plant', group: 'Living', w: 0.5, d: 0.5, h: 1.2, color: '#4f7a4a', build: buildPlant, round: true },

  'dining-table': { label: 'Dining table + chairs', group: 'Dining & office', w: 1.5, d: 0.9, h: 0.76, color: '#9c7b5b', build: buildDiningTable },
  table: { label: 'Table', group: 'Dining & office', w: 1.2, d: 0.8, h: 0.76, color: '#9c7b5b', build: buildTable },
  'round-table': { label: 'Round table', group: 'Dining & office', w: 0.6, d: 0.6, h: 0.55, color: '#6b7178', build: buildRoundTable, round: true },
  chair: { label: 'Chair', group: 'Dining & office', w: 0.45, d: 0.48, h: 0.9, color: CHAIR, build: buildChair },
  desk: { label: 'Desk', group: 'Dining & office', w: 1.2, d: 0.6, h: 0.76, color: '#a7896b', build: buildDesk },
  stool: { label: 'Stool', group: 'Dining & office', w: 0.36, d: 0.36, h: 0.65, color: CHAIR, build: buildStool, round: true },

  counter: { label: 'Counter + cabinets', group: 'Kitchen', w: 0.9, d: 0.64, h: 0.91, color: CABINET, build: buildCounter, colorLabel: 'Cabinets' },
  'sink-counter': {
    label: 'Sink counter', group: 'Kitchen', w: 0.9, d: 0.64, h: 0.91, color: CABINET, colorLabel: 'Cabinets',
    build: (g, it, M) => buildCounter(g, it, M, { sink: true }),
  },
  range: { label: 'Stove / oven', group: 'Kitchen', w: 0.76, d: 0.66, h: 0.91, color: '#cfd3d7', build: buildRange },
  fridge: { label: 'Fridge', group: 'Kitchen', w: 0.9, d: 0.8, h: 1.8, color: '#c4c8cd', build: buildFridge },
  island: { label: 'Island', group: 'Kitchen', w: 1.6, d: 1.0, h: 0.95, color: '#7d8a96', build: buildIsland, colorLabel: 'Cabinets' },
  'upper-cabinets': { label: 'Wall cabinets', group: 'Kitchen', w: 1.5, d: 0.33, h: 0.7, lift: 1.45, color: CABINET, build: buildUpperCabinets },
  'tall-cabinet': { label: 'Pantry / linen cabinet', group: 'Kitchen', w: 0.6, d: 0.6, h: 2.1, color: CABINET, build: buildTallCabinet },

  toilet: { label: 'Toilet', group: 'Bath & laundry', w: 0.45, d: 0.7, h: 0.76, color: WHITE, build: buildToilet },
  vanity: { label: 'Vanity', group: 'Bath & laundry', w: 1.2, d: 0.55, h: 0.86, color: PORCELAIN, build: buildVanity },
  tub: { label: 'Bathtub', group: 'Bath & laundry', w: ft(5), d: ft(2, 6), h: 0.55, color: WHITE, build: buildTub },
  shower: { label: 'Shower floor', group: 'Bath & laundry', w: 0.9, d: 1.5, h: 0.03, color: '#9fb2bf', build: buildShower, flat: true },
  washer: { label: 'Washer', group: 'Bath & laundry', w: 0.68, d: 0.7, h: 0.95, color: WHITE, build: buildWasher },
  dryer: { label: 'Dryer', group: 'Bath & laundry', w: 0.68, d: 0.7, h: 0.95, color: WHITE, build: buildWasher },
  'water-heater': { label: 'Water heater', group: 'Bath & laundry', w: 0.55, d: 0.55, h: 1.5, color: '#c9ccd1', build: buildCylinder, round: true },

  box: { label: 'Box (anything else)', group: 'Other', w: 0.6, d: 0.6, h: 0.6, color: '#9a8f84', build: buildBox },
};

export const GROUPS = ['Bedroom', 'Living', 'Dining & office', 'Kitchen', 'Bath & laundry', 'Other'];

/** Build a piece as a group in its own frame (front +z, floor y = 0). */
export function buildItem(item, matFor) {
  const type = CATALOG[item.type] || CATALOG.box;
  const g = new THREE.Group();
  const spec = {
    w: item.w ?? type.w,
    d: item.d ?? type.d,
    h: item.h ?? type.h,
    color: item.color || type.color,
  };
  if (type.round) spec.d = spec.w;
  type.build(g, spec, matFor);
  return g;
}

/** Footprint size in metres (round pieces are as deep as they are wide). */
export function footprint(item) {
  const type = CATALOG[item.type] || CATALOG.box;
  const w = item.w ?? type.w;
  return { w, d: type.round ? w : item.d ?? type.d, h: item.h ?? type.h };
}

// ---------------------------------------------------------------------------
// the starting layout, traced from the floor plan
// ---------------------------------------------------------------------------
const P = (id, type, x, y, rot, w, d, h, extra = {}) => ({ id, type, x, y, rot, w, d, h, ...extra });

export function defaultItems() {
  return [
    // Living room
    P('living-rug', 'rug', 1050, 640, 0, 2.03, 2.24, 0.012, { color: '#b8a58f' }),
    P('living-tv-stand', 'tv-stand', 881, 640, 270, 1.63, 0.39, 0.5, { color: DARK }),
    P('living-tv', 'tv', 880, 640, 270, 1.26, 0.06, 0.76, { color: '#0d0f12' }),
    P('living-sofa', 'sofa', 1210, 640, 90, 2.34, 0.81, 0.86, { color: '#5f6f86' }),
    P('living-coffee-table', 'coffee-table', 1045, 640, 90, 0.91, 0.71, 0.42, { color: WOOD }),
    P('dining-table', 'dining-table', 1055, 892.5, 0, 1.42, 0.86, 0.76, { color: '#9c7b5b' }),

    // Kitchen
    P('kitchen-pantry', 'tall-cabinet', 864.5, 1074, 270, 0.33, 0.66, 2.1, { color: CABINET, name: 'Pantry' }),
    P('kitchen-counter-1', 'counter', 864.5, 1131, 270, 0.79, 0.66, 0.95, { color: CABINET }),
    P('kitchen-sink', 'sink-counter', 864.5, 1220, 270, 1.02, 0.66, 0.95, { color: CABINET }),
    P('kitchen-counter-2', 'counter', 864.5, 1296, 270, 0.53, 0.66, 0.95, { color: CABINET }),
    P('kitchen-counter-3', 'counter', 888.5, 1365.5, 180, 1.15, 0.82, 0.95, { color: CABINET }),
    P('kitchen-range', 'range', 981.5, 1365.5, 180, 0.74, 0.82, 0.95, { color: '#cfd3d7' }),
    P('kitchen-counter-4', 'counter', 1041.5, 1365.5, 180, 0.48, 0.82, 0.95, { color: CABINET }),
    P('kitchen-fridge', 'fridge', 1117, 1362, 180, 0.98, 0.89, 1.8, { color: '#c4c8cd' }),
    P('kitchen-island', 'island', 1076.5, 1145, 180, 1.66, 1.12, 0.95, { color: '#7d8a96' }),
    P('kitchen-stool-1', 'stool', 1030, 1072, 0, 0.34, 0.34, 0.65, { color: CHAIR }),
    P('kitchen-stool-2', 'stool', 1076, 1072, 0, 0.34, 0.34, 0.65, { color: CHAIR }),
    P('kitchen-stool-3', 'stool', 1122, 1072, 0, 0.34, 0.34, 0.65, { color: CHAIR }),
    P('kitchen-uppers-1', 'upper-cabinets', 847, 1207, 270, 2.34, 0.3, 0.7, { color: CABINET, lift: 1.45 }),
    P('kitchen-uppers-2', 'upper-cabinets', 981, 1390.5, 180, 1.71, 0.31, 0.7, { color: CABINET, lift: 1.45 }),

    // Laundry
    P('laundry-washer', 'washer', 770, 1098, 90, 0.65, 0.65, 0.92, { color: WHITE }),
    P('laundry-dryer', 'dryer', 770, 1172, 90, 0.65, 0.65, 0.92, { color: WHITE }),

    // Bedroom 2
    P('bedroom2-bed', 'bed', 690, 583.5, 0, ft(5), 2.06, 0.6, { color: '#8ea6c2' }),
    P('bedroom2-nightstand-1', 'nightstand', 592.5, 505.5, 0, 0.42, 0.36, 0.55, { color: WOOD }),
    P('bedroom2-nightstand-2', 'nightstand', 787.5, 505.5, 0, 0.42, 0.36, 0.55, { color: WOOD }),
    P('bedroom2-dresser', 'dresser', 832, 630, 90, 1.42, 0.4, 0.8, { color: WOOD }),
    P('bedroom2-closet', 'closet', 745, 912, 180, 2.13, 0.55, 1.85, { color: '#d8d2c8' }),

    // Primary bedroom
    P('primary-bed', 'bed', 1520, 730, 90, ft(6, 4), 2.04, 0.6, { color: '#b07f6a' }),
    P('primary-nightstand-1', 'nightstand', 1600, 609, 90, 0.45, 0.4, 0.55, { color: WOOD }),
    P('primary-nightstand-2', 'nightstand', 1600, 851, 90, 0.45, 0.4, 0.55, { color: WOOD }),
    P('primary-dresser', 'dresser', 1283, 720, 270, 1.63, 0.45, 0.8, { color: WOOD }),
    P('primary-tv', 'tv', 1278, 720, 270, 1.02, 0.05, 0.62, { color: '#0d0f12' }),
    P('primary-closet-1', 'closet', 1288, 1027.5, 270, 1.88, 0.55, 1.85, { color: '#d8d2c8' }),
    P('primary-closet-2', 'closet', 1376.5, 957.5, 0, 1.23, 0.55, 1.85, { color: '#d8d2c8' }),

    // Primary bath
    P('primary-vanity', 'vanity', 1592, 1080, 90, 2.34, 0.56, 0.86, { color: PORCELAIN }),
    P('primary-linen', 'tall-cabinet', 1576.5, 947.5, 0, 0.64, 0.35, 2.0, { color: PORCELAIN, name: 'Linen cabinet' }),
    P('primary-toilet', 'toilet', 1586, 1240, 90, 0.45, 0.7, 0.76, { color: WHITE }),
    P('primary-shower', 'shower', 1396, 1211.5, 0, 0.89, 1.55, 0.03, { color: '#9fb2bf' }),
    P('water-heater', 'water-heater', 1305, 1190, 0, 0.54, 0.54, 1.5, { color: '#c9ccd1' }),

    // Bedroom 2 bath (upper left)
    P('bath2-tub', 'tub', 269, 798.5, 270, 1.57, 0.87, 0.55, { color: WHITE }),
    P('bath2-toilet', 'toilet', 370, 844, 180, 0.45, 0.7, 0.76, { color: WHITE }),
    P('bath2-vanity', 'vanity', 463, 850, 180, 1.08, 0.57, 0.86, { color: PORCELAIN }),

    // Hall bath (lower left)
    P('hall-bath-tub', 'tub', 269, 969, 270, 1.56, 0.87, 0.55, { color: WHITE }),
    P('hall-bath-toilet', 'toilet', 370, 924, 0, 0.45, 0.7, 0.76, { color: WHITE }),
    P('hall-bath-vanity', 'vanity', 463, 918.5, 0, 1.08, 0.54, 0.86, { color: PORCELAIN }),

    // Bedroom 3
    P('bedroom3-bed', 'bed', 425, 1301, 180, ft(5), 2.06, 0.6, { color: '#7f9c86' }),
    P('bedroom3-nightstand', 'nightstand', 522.5, 1384, 180, 0.42, 0.36, 0.55, { color: WOOD }),
    P('bedroom3-desk', 'desk', 301, 1116, 270, 1.1, 0.51, 0.76, { color: '#a7896b' }),
    P('bedroom3-chair', 'chair', 353.5, 1115, 90, 0.45, 0.45, 0.9, { color: CHAIR }),
    P('bedroom3-closet', 'closet', 730, 1375, 180, 1.73, 0.55, 1.85, { color: '#d8d2c8' }),

    // Balcony
    P('balcony-chair-1', 'armchair', 1395, 440, 180, 0.62, 0.62, 0.75, { color: '#4a4f55' }),
    P('balcony-chair-2', 'armchair', 1505, 440, 180, 0.62, 0.62, 0.75, { color: '#4a4f55' }),
    P('balcony-table', 'round-table', 1450, 478, 0, 0.44, 0.44, 0.5, { color: '#6b7178' }),
  ];
}
