// Edit layout: drag furniture and lights to where they really are, turn them, delete or add pieces.
// Kept simple on purpose: click to select, drag to move, a few buttons. Changes save by themselves.
import { CATALOG, GROUPS, IN } from './furniture.js';

const INCH_PX = 2.5; // the floor plan is drawn at 30 px per foot
const $ = (s) => document.querySelector(s);
const ROTATE_SVG = '<svg viewBox="0 0 24 24"><path d="M12 5V2L8 6l4 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z"/></svg>';
const TRASH_SVG = '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 12H7L6 9Z"/></svg>';
const UNDO_SVG = '<svg viewBox="0 0 24 24"><path d="M12.5 8a7.5 7.5 0 0 1 7.1 5.1l-2 .7A5.5 5.5 0 0 0 7.3 12H11l-4 4-4-4h2.3a7.5 7.5 0 0 1 7.2-4Z"/></svg>';

function feetInches(m) {
  const inches = Math.round(m / IN);
  const f = Math.floor(inches / 12);
  const i = inches % 12;
  return f ? `${f}′${i ? ` ${i}″` : ''}` : `${i}″`;
}
const turnDeg = (deg, step) => (((deg || 0) + step) % 360 + 360) % 360;

export function createEditor(app) {
  const { THREE, camera, canvas, host, S, plan, esc } = app;
  const panel = $('#editor');
  const button = $('#btn-edit');
  const hint = $('#hint');
  const normalHint = hint.textContent;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const outlineMat = new THREE.LineBasicMaterial({ color: 0xffc857, depthTest: false, transparent: true });
  const undoStack = [];
  let active = false;
  let sel = null; // { kind: 'item' | 'light', id }
  let outline = null;
  let drag = null;
  let downEmpty = null;
  let lastNudge = 0;

  const items = () => app.layout.items;
  const getItem = (id) => items().find((it) => it.id === id);
  const snapshot = () => JSON.stringify(app.layout);
  function remember(before = snapshot()) {
    undoStack.push(before);
    if (undoStack.length > 80) undoStack.shift();
  }

  // ---------- changes ----------
  function commit() {
    app.placeAllItems();
    app.rebuildFixtures();
    app.saveLayout();
    render();
  }

  function setLightSpot(id, x, y) {
    const spot = app.layout.lights[id] || (app.layout.lights[id] = {});
    spot.x = Math.round(x * 10) / 10;
    spot.y = Math.round(y * 10) / 10;
    const room = app.roomAt(spot.x, spot.y);
    if (room) spot.room = room;
    else delete spot.room;
    return spot;
  }
  function ensureSpot(id) {
    if (app.layout.lights[id]) return app.layout.lights[id];
    const at = app.fixturePlacement(app.lights.get(id)).at;
    return setLightSpot(id, at[0], at[1]);
  }

  /** TVs, table lamps and light bars standing on a piece move (and turn) with it. */
  function riders(item) {
    const out = { items: [], lights: [] };
    if (CATALOG[item.type]?.flat) return out;
    for (const it of items()) {
      if (it !== item && CATALOG[it.type]?.autoLift && it.lift == null && app.inFootprint(item, it.x, it.y)) {
        out.items.push({ it, x: it.x, y: it.y });
      }
    }
    for (const l of app.lights.values()) {
      const p = app.fixturePlacement(l);
      const onTop = (l.kind === 'lamp' && !p.floorLamp) || l.kind === 'bars';
      if (onTop && app.inFootprint(item, p.at[0], p.at[1])) out.lights.push({ id: l.id, kind: l.kind, at: p.at });
    }
    return out;
  }

  function moveSelected(nx, ny, start, ride) {
    const dx = nx - start[0];
    const dy = ny - start[1];
    if (sel.kind === 'item') {
      const it = getItem(sel.id);
      it.x = Math.round(nx * 10) / 10;
      it.y = Math.round(ny * 10) / 10;
      for (const r of ride.items) {
        r.it.x = r.x + dx;
        r.it.y = r.y + dy;
      }
      for (const r of ride.lights) setLightSpot(r.id, r.at[0] + dx, r.at[1] + dy);
      app.placeAllItems();
      if (ride.lights.length) app.rebuildFixtures(ride.lights.map((r) => r.id));
    } else {
      setLightSpot(sel.id, nx, ny);
      app.rebuildFixtures([sel.id]);
    }
    updateOutline();
  }

  function rotate(step = 90) {
    if (!sel) return;
    const before = snapshot();
    if (sel.kind === 'item') {
      const it = getItem(sel.id);
      const ride = riders(it);
      const a = (step * Math.PI) / 180;
      const turn = (x, y) => {
        const ox = x - it.x;
        const oy = y - it.y;
        return [it.x + ox * Math.cos(a) - oy * Math.sin(a), it.y + ox * Math.sin(a) + oy * Math.cos(a)];
      };
      it.rot = turnDeg(it.rot, step);
      for (const r of ride.items) {
        [r.it.x, r.it.y] = turn(r.x, r.y);
        r.it.rot = turnDeg(r.it.rot, step);
      }
      for (const r of ride.lights) {
        const [x, y] = turn(r.at[0], r.at[1]);
        const spot = setLightSpot(r.id, x, y);
        if (r.kind === 'bars') spot.rot = turnDeg(spot.rot, step);
      }
    } else {
      const spot = ensureSpot(sel.id);
      spot.rot = turnDeg(spot.rot, step);
    }
    remember(before);
    commit();
  }

  function nudge(dx, dy) {
    const now = performance.now();
    if (now - lastNudge > 1200) remember();
    lastNudge = now;
    if (sel.kind === 'item') {
      const it = getItem(sel.id);
      moveSelected(it.x + dx, it.y + dy, [it.x, it.y], riders(it));
    } else {
      const at = app.fixturePlacement(app.lights.get(sel.id)).at;
      moveSelected(at[0] + dx, at[1] + dy, at, null);
    }
    commit();
  }

  function remove() {
    if (sel?.kind !== 'item') return;
    remember();
    const list = items();
    list.splice(list.findIndex((it) => it.id === sel.id), 1);
    app.removeItemObj(sel.id);
    sel = null;
    updateOutline();
    commit();
  }

  function viewCenter() {
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const p = new THREE.Vector3();
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const toPlan = (v) => [v.x / S + plan.CENTER[0], v.z / S + plan.CENTER[1]];
    if (raycaster.ray.intersectPlane(floor, p)) {
      const at = toPlan(p);
      if (app.roomAt(at[0], at[1])) return at;
    }
    const at = toPlan(app.controls.target);
    return app.roomAt(at[0], at[1]) ? at : plan.CENTER;
  }

  function add(type) {
    const t = CATALOG[type];
    if (!t) return;
    const [x, y] = viewCenter();
    const it = { id: `${type}-${Date.now().toString(36)}`, type, x: Math.round(x), y: Math.round(y), rot: 0, w: t.w, d: t.d, h: t.h, color: t.color };
    if (t.lift) it.lift = t.lift;
    remember();
    items().push(it);
    app.addItemObj(it);
    sel = { kind: 'item', id: it.id };
    commit();
    updateOutline();
  }

  function undo() {
    const s = undoStack.pop();
    if (!s) return;
    app.setLayout(JSON.parse(s));
    app.saveLayout();
    render();
  }

  // ---------- selecting ----------
  function exists(s) {
    return s && (s.kind === 'item' ? Boolean(getItem(s.id)) : app.lights.has(s.id));
  }

  function select(kind, id) {
    sel = kind ? { kind, id } : null;
    updateOutline();
    render();
  }

  function updateOutline() {
    if (outline) {
      outline.parent?.remove(outline);
      outline.geometry.dispose();
      outline = null;
    }
    if (active && sel && exists(sel)) {
      if (sel.kind === 'item') {
        const o = app.itemObjs.get(sel.id);
        if (o && o.inner.visible) {
          const { w, d } = { w: o.item.w, d: CATALOG[o.item.type]?.round ? o.item.w : o.item.d };
          const h = Math.max(0.05, o.top * o.inner.scale.y);
          outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.04, h + 0.02, d + 0.04)), outlineMat);
          outline.position.y = h / 2;
          o.root.add(outline);
        }
      } else {
        const fx = app.fixtures.get(sel.id);
        if (fx) {
          const box = new THREE.Box3();
          fx.group.updateMatrixWorld(true);
          fx.group.traverse((m) => {
            if (m.isMesh && m.material !== app.hitMat) box.expandByObject(m);
          });
          if (!box.isEmpty()) {
            const size = box.getSize(new THREE.Vector3()).addScalar(0.08);
            outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)), outlineMat);
            box.getCenter(outline.position);
            app.scene.add(outline);
          }
        }
      }
      if (outline) outline.renderOrder = 10;
    }
    app.invalidate();
  }

  function setRay(ev) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }
  const shown = (o) => {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  function pick(ev) {
    setRay(ev);
    const hits = raycaster.intersectObjects([app.furnitureGroup, app.fixtureGroup], true);
    const find = (allowHitSpheres) => {
      for (const h of hits) {
        const o = h.object;
        if (!o.isMesh || (o.material === app.hitMat) !== allowHitSpheres || !shown(o)) continue;
        if (o.userData.lightId) return { kind: 'light', id: o.userData.lightId, point: h.point };
        for (let p = o; p; p = p.parent) if (p.userData.itemId) return { kind: 'item', id: p.userData.itemId, point: h.point };
      }
      return null;
    };
    // The real shapes first; the larger invisible click areas around lights only if nothing else is there.
    return find(false) || find(true);
  }

  // ---------- pointer ----------
  function onDown(e) {
    if (!active || e.target !== canvas || e.button !== 0) return;
    const hit = pick(e);
    if (!hit) {
      downEmpty = { x: e.clientX, y: e.clientY };
      return; // empty floor: let the view rotate as usual
    }
    e.stopPropagation(); // keep the camera still while dragging a piece
    e.preventDefault();
    if (!sel || sel.kind !== hit.kind || sel.id !== hit.id) select(hit.kind, hit.id);
    let start;
    let ride = null;
    if (hit.kind === 'item') {
      const it = getItem(hit.id);
      start = [it.x, it.y];
      ride = riders(it);
    } else {
      start = app.fixturePlacement(app.lights.get(hit.id)).at.slice();
    }
    drag = {
      pointerId: e.pointerId,
      plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y),
      hit: hit.point.clone(),
      start,
      ride,
      before: snapshot(),
      cx: e.clientX,
      cy: e.clientY,
      moved: false,
    };
    canvas.setPointerCapture?.(e.pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) < 4) return;
    setRay(e);
    const p = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(drag.plane, p)) return;
    if (!drag.moved) {
      drag.moved = true;
      host.classList.add('dragging');
    }
    const snap = (v) => (e.altKey ? v : Math.round(v / INCH_PX) * INCH_PX); // 1-inch steps
    moveSelected(snap(drag.start[0] + (p.x - drag.hit.x) / S), snap(drag.start[1] + (p.z - drag.hit.z) / S), drag.start, drag.ride);
  }

  function onUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    host.classList.remove('dragging');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (d.moved) {
      remember(d.before);
      commit();
    }
  }

  // Capture phase on the canvas's parent runs before the camera controls see the press.
  host.addEventListener('pointerdown', onDown, { capture: true });
  canvas.addEventListener('pointerup', (e) => {
    if (active && downEmpty && Math.hypot(e.clientX - downEmpty.x, e.clientY - downEmpty.y) < 5) select(null);
    downEmpty = null;
  });
  let hoverEv = null;
  canvas.addEventListener('pointermove', (e) => {
    if (!active || e.buttons) return;
    if (!hoverEv) {
      requestAnimationFrame(() => {
        host.classList.toggle('grab', Boolean(pick(hoverEv)));
        hoverEv = null;
      });
    }
    hoverEv = e;
  });

  window.addEventListener('keydown', (e) => {
    if (!active || e.target.closest?.('input, select, textarea')) return;
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if ((k === 'Delete' || k === 'Backspace') && sel?.kind === 'item') {
      e.preventDefault();
      remove();
    } else if ((k === 'r' || k === 'R') && !e.ctrlKey && !e.metaKey && sel) {
      rotate(e.shiftKey ? -90 : 90);
    } else if (k === 'Escape') {
      e.preventDefault();
      if (sel) select(null);
      else exit();
    } else if (k.startsWith('Arrow') && sel) {
      e.preventDefault();
      const step = e.shiftKey ? INCH_PX * 12 : INCH_PX;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k] || [0, 0];
      nudge(dx, dy);
    }
  });

  // ---------- panel ----------
  function itemCard(it) {
    const t = CATALOG[it.type];
    const room = app.roomAt(it.x, it.y);
    const d = t.round ? it.w : it.d;
    let sizes = '';
    if (t.sizes) {
      const match = Object.entries(t.sizes).find(([, s]) => Math.abs(s[0] - it.w) < 0.02 && Math.abs(s[1] - it.d) < 0.02);
      sizes = `<select data-act="size" title="Size">
        ${match ? '' : '<option selected disabled>Size…</option>'}
        ${Object.keys(t.sizes).map((n) => `<option ${match && match[0] === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
      </select>`;
    }
    return `<div class="ed-name"><b>${esc(it.name || t.label)}</b>
        <span>${esc(room ? app.roomName(room) : 'Outside the rooms')} · ${feetInches(it.w)} × ${feetInches(d)}</span></div>
      <div class="ed-actions">
        <button data-act="rotate" title="Turn 90° (R)">${ROTATE_SVG}Rotate</button>
        ${sizes}
        <button data-act="delete" class="danger" title="Delete (Del)">${TRASH_SVG}Delete</button>
      </div>`;
  }

  function lightCard(l) {
    const p = app.fixturePlacement(l);
    const what = { ceiling: 'Ceiling light', lamp: p.floorLamp ? 'Floor lamp' : 'Table lamp', pendant: 'Pendant lights', strip: 'LED strip', bars: 'Light bars' }[l.kind] || 'Light';
    const on = (l.kind === 'lamp' && !p.floorLamp) || l.kind === 'bars' ? (p.base > 0.05 ? ` · on furniture ${feetInches(p.base)} high` : ' · on the floor') : '';
    const room = app.roomAt(p.at[0], p.at[1]) || l.room;
    const lampType = l.kind === 'lamp'
      ? `<select data-act="lamp-type" title="Lamp type">
          <option value="floor" ${p.floorLamp ? 'selected' : ''}>Floor lamp</option>
          <option value="table" ${p.floorLamp ? '' : 'selected'}>Table lamp</option>
        </select>`
      : '';
    const turn = l.kind === 'bars' ? `<button data-act="rotate" title="Turn 90° (R)">${ROTATE_SVG}Rotate</button>` : '';
    return `<div class="ed-name"><b>${esc(l.name)}</b><span>${esc(app.roomName(room))} · ${what}${on}</span></div>
      <div class="ed-actions">${lampType}${turn}
        <button data-act="reset-light" ${app.layout.lights[l.id] ? '' : 'disabled'} title="Back to where it started">Reset spot</button>
      </div>`;
  }

  function render() {
    if (!active || drag) return;
    let card = '<p class="ed-empty">Click a piece of furniture or a light to select it, or just drag it where it belongs.</p>';
    if (sel?.kind === 'item' && getItem(sel.id)) card = itemCard(getItem(sel.id));
    if (sel?.kind === 'light' && app.lights.has(sel.id)) card = lightCard(app.lights.get(sel.id));
    const addOptions = GROUPS.map(
      (g) => `<optgroup label="${esc(g)}">${Object.entries(CATALOG)
        .filter(([, t]) => t.group === g)
        .map(([type, t]) => `<option value="${type}">${esc(t.label)}</option>`)
        .join('')}</optgroup>`,
    ).join('');
    const html = `
      <div class="ed-head">
        <div><h2>Edit layout</h2><p>Drag things to where they really are. Saved automatically.</p></div>
        <button class="ed-done" data-act="done">Done</button>
      </div>
      <div class="ed-card">${card}</div>
      <div class="ed-tools">
        <select data-act="add" title="Add furniture"><option value="">+ Add furniture…</option>${addOptions}</select>
        <button data-act="undo" ${undoStack.length ? '' : 'disabled'} title="Undo (Ctrl+Z)">${UNDO_SVG}Undo</button>
      </div>
      <p class="ed-tip">Arrow keys nudge 1″ (Shift: 1 ft) · R rotates · Del deletes · Esc deselects</p>
      <button class="ed-reset" data-act="reset-all">Reset to the original floor plan…</button>`;
    // Light updates arrive every few seconds: only touch the page when something changed,
    // so an open drop-down isn't closed under the mouse.
    if (html !== lastHtml) {
      lastHtml = html;
      panel.innerHTML = html;
    }
  }
  let lastHtml = '';

  panel.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'done') exit();
    else if (act === 'rotate') rotate(90);
    else if (act === 'delete') remove();
    else if (act === 'undo') undo();
    else if (act === 'reset-light' && sel?.kind === 'light') {
      remember();
      delete app.layout.lights[sel.id];
      commit();
    } else if (act === 'reset-all') {
      if (!window.confirm('Put all furniture and lights back where they were on the original floor plan?')) return;
      remember();
      sel = null;
      app.resetLayout();
      render();
    }
  });
  panel.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.act === 'add') {
      const type = t.value;
      t.value = '';
      add(type);
      return;
    }
    if (t.dataset.act === 'size' && sel?.kind === 'item') {
      const it = getItem(sel.id);
      const s = CATALOG[it.type].sizes?.[t.value];
      if (!s) return;
      remember();
      [it.w, it.d] = s;
      if (s[2]) it.h = s[2];
      app.rebuildItemObj(it.id);
      commit();
      updateOutline();
    }
    if (t.dataset.act === 'lamp-type' && sel?.kind === 'light') {
      remember();
      ensureSpot(sel.id).height = t.value === 'floor' ? 1.6 : 0.5;
      commit();
    }
  });

  // ---------- on / off ----------
  function enter() {
    active = true;
    document.body.classList.add('editing');
    button.classList.add('active');
    app.openPanel();
    hint.textContent = 'Drag furniture or lights to move them · click one for options · drag empty floor to turn the view';
    hint.classList.remove('fade');
    render();
    updateOutline();
  }
  function exit() {
    active = false;
    sel = null;
    drag = null;
    document.body.classList.remove('editing');
    button.classList.remove('active');
    host.classList.remove('grab', 'dragging');
    hint.textContent = normalHint;
    hint.classList.add('fade');
    panel.innerHTML = '';
    lastHtml = '';
    updateOutline();
  }
  button.addEventListener('click', () => (active ? exit() : enter()));

  return {
    get active() {
      return active;
    },
    /** Called after the layout or the lights change underneath (other screens, undo, new state). */
    refresh() {
      if (!active) return;
      if (sel && !exists(sel)) sel = null;
      updateOutline();
      render();
    },
  };
}
