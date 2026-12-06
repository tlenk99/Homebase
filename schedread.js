/* Homebase schedule reader: turns the text of a work schedule (pasted, or read from a photo on the
   phone) into shifts for one person. Free and offline: no AI service is called.
   Handles two shapes:
   - a team grid: a header row of weekdays (with or without dates) and one row per person,
     e.g. "Alex R.  9-5  OFF  2-10 ..."; only the row with the given name is used;
   - a list: "Mon 12/7 9-5, Tue off, Wed 12/9 2pm-10pm", or a work app screenshot with the
     date on one line and the times on the next.
   SchedRead.read(text, { name, today: 'YYYY-MM-DD' }) -> { shifts: [{date,start,end}], note } */
(function (root) {
'use strict';
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (s, k) => { const d = parseIso(s); d.setUTCDate(d.getUTCDate() + k); return iso(d); };
const wday = s => parseIso(s).getUTCDay();
const hm = m => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);

/** A real calendar date for month/day, in the year that puts it closest to today. */
function dateFor(mo, da, yr, today) {
  if (!(mo >= 1 && mo <= 12 && da >= 1 && da <= 31)) return null;
  const ok = y => { const d = new Date(Date.UTC(y, mo - 1, da)); return d.getUTCMonth() === mo - 1 ? iso(d) : null; };
  if (yr) return ok(yr < 100 ? 2000 + yr : yr);
  const ty = +today.slice(0, 4), t = +parseIso(today);
  return [ty - 1, ty, ty + 1].map(ok).filter(Boolean).sort((a, b) => Math.abs(+parseIso(a) - t) - Math.abs(+parseIso(b) - t))[0] || null;
}

/* ---------- times ---------- */
const MER = '([ap])\\.?\\s?m?\\.?(?![a-z])';
const TIME = `(\\d{1,2})(?:[:.](\\d{2}))?\\s*(?:${MER})?`;
const RANGE_RE = new RegExp(`(?<![\\d/:.])${TIME}\\s*(?:-|\u2013|\u2014|~|to|until|till)\\s*${TIME}(?![\\d/])`, 'gi');
const RANGE_RE_1 = new RegExp(RANGE_RE.source, 'i');

/** Clock minutes for a shift; fills in am/pm the way schedules usually mean it (9-5, 2-10, 8-4). */
function toShift(sh, sm, sa, eh, em, ea) {
  sh = +sh; eh = +eh; sm = +(sm || 0); em = +(em || 0);
  if (sh > 24 || eh > 24 || sm > 59 || em > 59) return null;
  const fix = (h, a) => (h % 12) + (a === 'p' ? 12 : 0);
  const cands = (h, a) => a ? [fix(h, a)] : (h === 0 || h > 12) ? [h % 24] : h === 12 ? [12, 0] : [h, h + 12];
  let S, E;
  if (sa || sh === 0 || sh > 12) S = cands(sh, sa)[0] * 60 + sm;
  else if (ea) {           // "9-5pm": pick the start that makes a normal-length shift
    const e = fix(eh, ea) * 60 + em;
    S = cands(sh, '').map(h => h * 60 + sm).sort((a, b) => ((e - a + 1440) % 1440) - ((e - b + 1440) % 1440))[0];
    E = e;
  } else S = (sh >= 6 && sh <= 11 ? sh : sh === 12 ? 12 : sh + 12) * 60 + sm;   // 1-5 → afternoon
  if (E == null) {
    const dur = x => (x - S + 1440) % 1440;
    E = cands(eh, ea).map(h => h * 60 + em).filter(x => dur(x) >= 30).sort((a, b) => dur(a) - dur(b))[0];
    if (E == null) return null;
  }
  const len = (E - S + 1440) % 1440;
  if (len < 30 || len > 16 * 60) return null;
  return { start: hm(S), end: hm(E) };
}
const rangeFrom = m => toShift(m[1], m[2], m[3] && m[3].toLowerCase(), m[4], m[5], m[6] && m[6].toLowerCase());

/** A photo often loses the dash: "95" was 9-5, "210" was 2-10, "1210" was 12-10. Only used in grids. */
function squashed(tok) {
  if (!/^\d{2,4}$/.test(tok)) return null;
  for (let i = 1; i < tok.length; i++) {
    const a = tok.slice(0, i), b = tok.slice(i);
    if (a[0] === '0' || b[0] === '0') continue;
    if (+a >= 1 && +a <= 12 && +b >= 1 && +b <= 12) { const r = toShift(a, 0, '', b, 0, ''); if (r) return r; }
  }
  return null;
}

/* ---------- dates ---------- */
const MON_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE_RES = [
  [/\b(\d{4})-(\d{2})-(\d{2})\b/gi, m => [+m[2], +m[3], +m[1]]],
  [/(?<![\d:])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d:])/gi, m => [+m[1], +m[2], m[3] ? +m[3] : 0]],
  [new RegExp(`\\b${MON_RE}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,?\\s*(\\d{4}))?`, 'gi'), m => [MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2], m[3] ? +m[3] : 0]],
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}`, 'gi'), m => [MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1], 0]],
];
const WD_RE = /\b(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rsday|urday|\.)?\b/gi;

/** Every date, weekday, time range and "off" in a piece of text, in reading order. */
function tokens(text, today) {
  const out = [], taken = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const add = (i, len, t) => { if (!free(i, i + len)) return; taken.push([i, i + len]); out.push({ i, e: i + len, ...t }); };
  for (const m of text.matchAll(RANGE_RE)) { const r = rangeFrom(m); if (r) add(m.index, m[0].length, { type: 'range', ...r }); }
  for (const [re, f] of DATE_RES) for (const m of text.matchAll(re)) {
    const [mo, da, yr] = f(m), d = mo ? dateFor(mo, da, yr, today) : null;
    if (d) add(m.index, m[0].length, { type: 'date', date: d });
  }
  for (const m of text.matchAll(WD_RE)) add(m.index, m[0].length, { type: 'wd', wd: WD.indexOf(m[1].toLowerCase()) });
  for (const m of text.matchAll(/\b(off|day off|rdo|pto|vac|vacation|req off|x)\b/gi)) add(m.index, m[0].length, { type: 'off' });
  return out.sort((a, b) => a.i - b.i);
}

/* ---------- shift names ("Barista", "Close", "Main St") ---------- */
const NOT_WORD = /^(off|rdo|pto|vac|vacation|x|am|pm|a\.m\.|p\.m\.|to)$/i, NOT_NAME = /^(shifts?|work|hours?|hrs?|total|and)$/i;
function cleanLabel(s) {
  const words = String(s || '').replace(/[|\[\]{}()"*_=<>]/g, ' ').split(/\s+/)
    .map(w => /^[\u00b7\u2022\-\u2013\u2014/]$/.test(w) ? '\u00b7' : w.replace(/^[^a-z0-9#&]+|[^a-z0-9.)&]+$/gi, '')).filter(w => w && !NOT_WORD.test(w));
  while (words.length && !/[a-z]{2}/i.test(words[0])) words.shift();
  while (words.length && !/[a-z]{2}|\d/i.test(words[words.length - 1])) words.pop();
  const t = words.join(' ').replace(/(\s*\u00b7\s*)+/g, ' \u00b7 ').trim();
  if (!/[a-z]{3}/i.test(t) || NOT_NAME.test(t)) return '';
  return (t === t.toLowerCase() ? t[0].toUpperCase() + t.slice(1) : t).slice(0, 40).trim();
}

/* ---------- names ---------- */
function nameMatcher(name) {
  const parts = String(name || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  const first = parts[0], last = parts.length > 1 ? parts[parts.length - 1] : '';
  return line => {
    const words = line.toLowerCase().replace(/[^a-z\s.]/g, ' ').split(/[\s.]+/).filter(Boolean);
    const joined = words.join('');
    if (first.length >= 3 && (words.includes(first) || joined.startsWith(first))) return true;
    if (last.length >= 3 && words.includes(last)) return true;
    if (first.length <= 2 && joined.startsWith(parts.join(''))) return true;   // initials like "AR"
    return false;
  };
}

/* ---------- the two shapes ---------- */
function readGrid(lines, today, isMe, nameParts) {
  const hi = lines.findIndex(l => (l.match(WD_RE) || []).length >= 3);
  if (hi < 0 && !isMe) return null;
  const cols = hi < 0 ? null : [...lines[hi].matchAll(WD_RE)].map(m => WD.indexOf(m[1].toLowerCase()));
  // dates on the header line or the line under it
  let hdrDates = hi < 0 ? [] : tokens(lines[hi], today).filter(t => t.type === 'date').map(t => t.date);
  if (hi >= 0 && hdrDates.length < 2 && lines[hi + 1]) hdrDates = tokens(lines[hi + 1], today).filter(t => t.type === 'date').map(t => t.date);
  // a row's cells: time ranges, "off", or a range that lost its dash
  const cellsOf = line => {
    const cells = [];
    let rest = line;
    const re = new RegExp(`${RANGE_RE.source}|\\b(off|rdo|pto|vac|x)\\b|(?<![\\d/:])(\\d{1,4})(?![\\d/:])`, 'gi');
    const at = [];
    for (const m of rest.matchAll(re)) {
      if (m[7]) cells.push(null);
      else if (m[8]) cells.push(squashed(m[8]) || '?');   // keeps the column even when the box is unreadable
      else cells.push(rangeFrom(m) || '?');
      at.push([m.index, m.index + m[0].length]);
    }
    // a shift's name sits in its box, after the times ("9-5 Barista") or before them ("Barista 9-5")
    const gaps = at.map(([a], k) => line.slice(k ? at[k - 1][1] : 0, a)).concat(at.length ? [line.slice(at[at.length - 1][1])] : []);
    if (gaps.length) gaps[0] = gaps[0].split(/\s+/).filter(w => !(nameParts.includes(w.toLowerCase().replace(/[^a-z]/g, '')) || /^[a-z]\.?$/i.test(w) || (isMe && isMe(w)))).join(' ');
    const before = !!cleanLabel(gaps[0]);
    cells.forEach((c, k) => { if (c && c !== '?') cells[k] = { ...c, label: cleanLabel(before ? gaps[k] : gaps[k + 1]) }; });
    return cells;
  };
  const rows = lines.map((l, i) => ({ l, i, cells: cellsOf(l) })).slice(hi + 1)
    .filter(r => r.cells.length >= (hi < 0 ? 3 : 2) && /[a-z]{2}/i.test(r.l) && tokens(r.l, today).filter(t => t.type === 'date').length < 2);
  if (!rows.length) return null;
  let row = isMe ? rows.find(r => isMe(r.l)) : null, note = '';
  // names printed under the times, on their own line ("Barista    Close    Open"): one per shift, left to right
  const underNames = r => {
    const nx = r && lines[r.i + 1];
    if (!nx || cellsOf(nx).some(c => c && c !== '?') || rows.some(o => o.i === r.i + 1)) return;
    const parts = nx.split(/\s{2,}/).map(cleanLabel).filter(Boolean), work = r.cells.filter(c => c && c !== '?');
    if (parts.length === work.length && work.every(c => !c.label)) work.forEach((c, k) => { c.label = parts[k]; });
  };
  // boxes with two lines can come out as the times on one line and the names on the person's own line
  const work = r => r && r.cells.some(c => c && c !== '?');
  if (row && !work(row)) for (const j of [row.i - 1, row.i + 1]) {
    const tl = lines[j]; if (!tl || /[a-z]{3}/i.test(tl.replace(/\b(am|pm|off)\b/gi, ''))) continue;
    const times = cellsOf(tl).filter(c => c && c !== '?'); if (!times.length) continue;
    const chunks = row.l.split(/\s{2,}/).slice(1).map(x => /^(off|rdo|pto|vac|x)$/i.test(x.trim()) ? null : cleanLabel(x));
    if (chunks.filter(c => c !== null).length !== times.length) continue;
    let q = 0; row = { ...row, cells: chunks.map(c => c === null ? null : { ...times[q++], label: c }) }; break;
  }
  underNames(row);
  if (hi < 0) {
    // the weekday row couldn't be read: if the person's row is there, count days from the first date above it
    const above = row && lines.slice(0, row.i).flatMap(l => tokens(l, today)).find(t => t.type === 'date');
    if (!above) return null;
    const shifts = [];
    row.cells.forEach((c, k) => { if (c && c !== '?') shifts.push({ date: addDays(above.date, k), ...c }); });
    return { shifts, note: `Couldn't read the days at the top, so these count day by day from ${+above.date.slice(5, 7)}/${+above.date.slice(8)}. Check them against the photo.` };
  }
  if (!row) {
    if (isMe) return { shifts: [], note: "Couldn't find that name on the schedule. Check the spelling, or paste the text." };
    row = rows[0]; underNames(row); note = 'The schedule lists more than one person, so this is the first row. Type your name as it appears to pick yours.';
  }
  // the date of each column: from header dates that match the weekday, else from any date on the page
  const offs = [0];
  for (let k = 1; k < cols.length; k++) offs.push(offs[k - 1] + ((cols[k] - cols[k - 1] + 7) % 7 || 7));
  let base = null;
  hdrDates.forEach((d, j) => { if (!base && j < cols.length && wday(d) === cols[j]) base = addDays(d, -offs[j]); });
  if (!base) {
    const any = lines.flatMap(l => tokens(l, today)).find(t => t.type === 'date');
    if (any) base = addDays(any.date, (cols[0] - wday(any.date) + 7) % 7);
  }
  if (!base) { base = addDays(today, (cols[0] - wday(today) + 7) % 7); note = (note ? note + ' ' : '') + 'No dates on the schedule, so these are for the coming week.'; }
  const dates = offs.map(o => addDays(base, o));
  if (row.cells.length !== cols.length || row.cells.includes('?')) note = (note ? note + ' ' : '') + 'Some boxes were hard to read, so check each day against the photo.';
  const shifts = [];
  row.cells.slice(0, cols.length).forEach((c, k) => { if (c && c !== '?') shifts.push({ date: dates[k], ...c }); });
  return { shifts, note };
}

function readList(text, today) {
  const shifts = [];
  let cur = null;
  const toks = tokens(text, today);
  // a shift's name: the words after its times (to the next date, day or time), else the words before them on the same line
  const labelOf = k => {
    const t = toks[k], next = toks[k + 1], prev = toks[k - 1];
    const after = cleanLabel(text.slice(t.e, next ? next.i : text.length));
    if (after) return after;
    const line = text.slice(prev ? prev.e : 0, t.i).split('\n').pop();
    return cleanLabel(line);
  };
  for (const [k, t] of toks.entries()) {
    if (t.type === 'date') cur = t.date;
    else if (t.type === 'wd') {
      // a weekday right before its own date ("Mon 12/7") is handled by the date; otherwise step forward
      const from = cur ? addDays(cur, 1) : today;
      const guess = addDays(from, (t.wd - wday(from) + 7) % 7);
      cur = cur && wday(cur) === t.wd ? cur : guess;
    } else if (t.type === 'range' && cur) shifts.push({ date: cur, start: t.start, end: t.end, label: labelOf(k) });
  }
  return { shifts, note: '' };
}

function read(text, opts = {}) {
  const today = opts.today || iso(new Date(Date.now() - new Date().getTimezoneOffset() * 6e4));
  const clean = String(text || '').replace(/[|\[\]{}]/g, ' ').replace(/[\u2010\u2011\u2012]/g, '-');
  const lines = clean.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const isMe = nameMatcher(opts.name);
  const nameParts = String(opts.name || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  let r = readGrid(lines, today, isMe, nameParts);
  if (!r) r = readList(clean, today);   // a grid without the name stays empty: other people's rows aren't yours
  const seen = new Set();
  r.shifts = r.shifts.filter(s => { const k = s.date + s.start; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return r;
}

/* ---------- reading a photo on the phone (browser only) ---------- */
/** Draws the photo at a size the text reader likes, in black and white, with table lines wiped out
    (they confuse it badly). Returns a canvas. */
async function prepare(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    const k = Math.max(0.3, Math.min(3, 2000 / Math.max(w0, h0)));
    const W = Math.round(w0 * k), H = Math.round(h0 * k);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H), px = d.data, n = W * H, L = new Float32Array(n);
    for (let i = 0; i < n; i++) L[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
    // dark = clearly darker than its surroundings, so shadows and uneven light don't matter
    const I = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += L[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
    const r = Math.max(8, Math.round(Math.max(W, H) / 40)), dark = new Uint8Array(n);
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
        const mean = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        dark[y * W + x] = L[y * W + x] < mean * 0.82 ? 1 : 0;
      }
    }
    // wipe long straight runs (table lines); letters are much shorter
    const runH = Math.max(50, Math.round(W * 0.05)), runV = Math.max(50, Math.round(H * 0.05)), wipe = new Uint8Array(n);
    for (let y = 0; y < H; y++) for (let x = 0; x < W;) {
      if (!dark[y * W + x]) { x++; continue; }
      let e = x; while (e < W && dark[y * W + e]) e++;
      if (e - x >= runH) for (let q = x; q < e; q++) wipe[y * W + q] = 1;
      x = e;
    }
    for (let x = 0; x < W; x++) for (let y = 0; y < H;) {
      if (!dark[y * W + x]) { y++; continue; }
      let e = y; while (e < H && dark[e * W + x]) e++;
      if (e - y >= runV) for (let q = y; q < e; q++) wipe[q * W + x] = 1;
      y = e;
    }
    for (let i = 0; i < n; i++) { const v = dark[i] && !wipe[i] ? 0 : 255; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; }
    g.putImageData(d, 0, 0);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
let libLoading = null;
function loadLib(base) {
  if (root.Tesseract) return Promise.resolve();
  return libLoading = libLoading || new Promise((ok, bad) => {
    const s = document.createElement('script'); s.src = base + 'tesseract.min.js';
    s.onload = ok; s.onerror = () => { libLoading = null; bad(new Error('load')); }; document.head.append(s);
  });
}
/** Reads the photo on this device (nothing is uploaded) and returns the shifts for `name`.
    The reader's files (about 7 MB) download the first time and are kept by the browser after. */
async function readPhoto(file, opts = {}) {
  const base = opts.base || 'vendor/tesseract/';
  await loadLib(base);
  const canvas = await prepare(file);
  const worker = await root.Tesseract.createWorker('eng', 1, {
    workerPath: base + 'worker.min.js', corePath: base, langPath: base, workerBlobURL: false,
    logger: m => { if (opts.onProgress && m.status === 'recognizing text') opts.onProgress(m.progress); },
  });
  try {
    let best = null;
    for (const psm of ['6', '4', '3']) {        // rows kept together first; then other page layouts
      await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' });
      const { data } = await worker.recognize(canvas);
      if (opts.debug) opts.debug.push(data.text);
      const r = read(data.text, opts);
      if (!best || r.shifts.length > best.shifts.length) best = { ...r, text: data.text };
      if (r.shifts.length) break;
    }
    return best;
  } finally { worker.terminate(); }
}

const api = { read, readPhoto, toShift, squashed };
if (typeof module === 'object' && module.exports) module.exports = api; else root.SchedRead = api;
})(typeof self !== 'undefined' ? self : this);
