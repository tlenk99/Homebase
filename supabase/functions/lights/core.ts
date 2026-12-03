// Homebase lights: the rules, kept apart from the database and Govee so they can be tested.
// index.ts loads one household's rows, makes a Home, runs one action and saves what changed.
// The same rules as the PC app (lib/lights.js and lib/routines.js there).

export type Patch = { on?: boolean; brightness?: number; color?: string; kelvin?: number; toggle?: boolean };
export type Caps = { color?: boolean; kelvin?: [number, number] | null; brightness?: [number, number]; missing?: boolean };
export type LightRow = {
  id: string; name: string; room: string; kind: string; sku: string; device: string; sort: number;
  caps: Caps; is_on: boolean; brightness: number; color: string | null; kelvin: number | null;
  reachable: boolean | null; error: string | null; state_at: string | null; hold_until: string | null;
};
export type RoutineRow = {
  id: string; name: string; icon: string; action: string; scene: string | null;
  lights: Record<string, Patch>; auto_off: number; off_at: string | null; matching: boolean | null;
  misses: number; sort: number;
};
export type Scene = { name: string; set: Record<string, Patch> };
export type HomeRow = { scenes: Scene[]; layout: any; layout_from: string | null; caps_at: string | null };
export type GoveeDevice = { sku: string; device: string; deviceName?: string; capabilities?: any[] };
export type GoveeState = { online: boolean; on: boolean; brightness: number | null; rgb: number | null; kelvin: number | null };

/** Govee's cloud. index.ts makes the real one; tests use a fake. */
export interface Govee {
  devices(): Promise<GoveeDevice[]>;
  state(sku: string, device: string): Promise<GoveeState>;
  control(sku: string, device: string, capability: { type: string; instance: string; value: number }): Promise<void>;
}

/** Saving. Only the fields named are written, so two calls at once don't undo each other. */
export interface Store {
  light(id: string, fields: Partial<LightRow>, onlyIfNotHeld?: boolean): Promise<void>;
  routine(id: string, fields: Partial<RoutineRow>, ifOffAtIs?: string | null): Promise<boolean>;
  addRoutine(row: RoutineRow): Promise<void>;
  removeRoutine(id: string): Promise<void>;
  link(routineId: string, url: string | null): Promise<void>;
  getLink(routineId: string): Promise<string | null>;
  home(fields: Partial<HomeRow>): Promise<void>;
  addLight(row: LightRow): Promise<void>;
  removeLight(id: string): Promise<void>;
  /** A line for the activity list ("Nightlights turned off"). */
  event(text: string): Promise<void>;
}

export class Fail extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Govee said "too many requests" twice in a row. The light is fine, just busy. */
export class GoveeBusy extends Error {
  busy = true;
}
const isBusy = (err: unknown) => Boolean(err && (err as GoveeBusy).busy);

export const ICONS = new Set(['sun', 'moon', 'bulb', 'sofa', 'film', 'bed', 'door', 'home', 'sparkle', 'coffee', 'book', 'music', 'power', 'leaf', 'alexa']);
export const KINDS = new Set(['ceiling', 'lamp', 'pendant', 'strip', 'bars']);
const MAX_ROUTINES = 24;
const MAX_LIGHTS = 40;
const HOLD_MS = 15000; // Govee's cloud can report the old state for a few seconds after a change
const FRESH_MS = 2 * 60000; // a light read or changed this recently: trust what we know about it
export const DAILY_LIMIT = 10000; // Govee's requests a day for one API key

/**
 * How often lights are read, by how many Govee requests were made today. Near the daily limit the
 * other lights slow down first; lights with an off timer keep being read so the timer still works.
 */
export function pollPlan(used: number) {
  if (used >= 9500) return { timer: 5 * 60000, other: Infinity, open: Infinity };
  if (used >= 8500) return { timer: 3 * 60000, other: 60 * 60000, open: 5 * 60000 };
  if (used >= 6000) return { timer: 2 * 60000, other: 15 * 60000, open: 2 * 60000 };
  // Lights with an off timer every minute, the rest every 5 minutes, every 20 s while the tab is open.
  return { timer: 50000, other: 5 * 60000, open: 20000 };
}

export function kelvinToHex(kelvin: number): string {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join('');
}

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string | null) => (s ? Date.parse(s) : 0);

/** What Govee's device list says a light can do. */
export function capsFrom(d: GoveeDevice): Caps {
  const caps: Caps = { color: false, kelvin: null, brightness: [1, 100] };
  for (const c of d.capabilities || []) {
    const range = c?.parameters?.range;
    if (c.instance === 'colorRgb') caps.color = true;
    if (c.instance === 'colorTemperatureK' && range) caps.kelvin = [Number(range.min) || 2000, Number(range.max) || 9000];
    if (c.instance === 'brightness' && range) caps.brightness = [Number(range.min) || 0, Number(range.max) || 100];
  }
  return caps;
}

// ---------- reading what someone said to Siri ----------

const NUM_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', first: '1', second: '2', third: '3',
  ten: '10', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90', hundred: '100',
};
/** "Trev's night-stand to 20%" -> ["trev", "night", "stand", "to", "20", "percent"] */
export function words(s: string): string[] {
  return String(s ?? '').toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/(\d+)\s*(%|per\s*cent)/g, ' $1 percent ')
    .replace(/'s\b/g, '')
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(Boolean)
    .map((w) => NUM_WORDS[w] ?? w);
}
const stem = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const ROOM_NOUNS = new Set(['room', 'bedroom', 'bath', 'bathroom', 'kitchen', 'hall', 'hallway', 'closet', 'office', 'den', 'entry', 'balcony',
  'laundry', 'living', 'dining', 'garage', 'porch', 'patio', 'basement', 'attic', 'nursery', 'loft', 'study', 'foyer', 'mech', 'deck', 'yard', 'pantry']);
/** "bedroom2" -> bedroom 2, "primary" -> primary bedroom */
function roomWords(id: string): string[] {
  const w = words(String(id).replace(/[-_]/g, ' ')).map(stem);
  if (!w.some((x) => ROOM_NOUNS.has(x))) w.push('bedroom');
  return w;
}
// Words that start or end a request without saying which routine.
const LEAD = ['please', 'hey', 'ok', 'okay', 'can you', 'could you', 'would you', 'go ahead and', 'run', 'start', 'do', 'activate', 'trigger',
  'begin', 'play', 'turn on', 'switch on', 'put on', 'set', 'switch to', 'go to', 'use'];
const TAIL = ['routine', 'mode', 'scene', 'please', 'now', 'for me', 'thanks', 'thank you'];
const OFF_LEAD = ['turn off', 'switch off', 'shut off', 'stop', 'end', 'cancel'];
const FILLER = new Set(['the', 'my', 'our', 'a']);
function strip(w: string[], lead: string[], tail: string[]) {
  let out = w.slice();
  for (let changed = true; changed;) {
    changed = false;
    for (const p of lead) {
      const pw = p.split(' ');
      if (out.length > pw.length && pw.every((x, i) => out[i] === x)) { out = out.slice(pw.length); changed = true; }
    }
    for (const p of tail) {
      const pw = p.split(' ');
      if (out.length > pw.length && pw.every((x, i) => out[out.length - pw.length + i] === x)) { out = out.slice(0, out.length - pw.length); changed = true; }
    }
  }
  return out;
}
/** "Night Lights" and "nightlight" read the same. */
const compact = (w: string[]) => w.filter((x) => !FILLER.has(x)).map(stem).join('');
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const minutesText = (n: number) => (n >= 60 && n % 60 === 0 ? `${n / 60} hour${n === 60 ? '' : 's'}` : `${n} minute${n === 1 ? '' : 's'}`);
const sentence = (s: string) => String(s).trim().replace(/[.!]?$/, '.');
// Things for the rest of Homebase ("put light bulbs on the grocery list", "paid the light bill").
const NOT_LIGHTS = /\b(grocery|groceries|list|remind|reminder|calendar|todo|to-do|buy|bill|note|idea)\b/i;
const LIGHT_WORDS = /\b(lights?|lamps?|bulbs?|night ?stands?|bars|everything)\b/i;
// Words in "turn the lights off" that aren't the lights' names.
const COMMAND_WORDS = new Set(['turn', 'switch', 'shut', 'put', 'set', 'make', 'dim', 'brighten', 'on', 'off', 'out', 'to', 'at', 'percent', 'the', 'all',
  'both', 'every', 'please', 'light', 'room', 'brightness', 'bright', 'half', 'full', 'max', 'maximum', 'way', 'up', 'down', 'in', 'of', 'and',
  'can', 'you', 'could', 'would', 'hey', 'ok', 'okay', 'now', 'thanks', 'thank', 'for', 'me', 'a', 'our', 'it', 'them', 'just', 'too', 'is', 'are',
  'any', 'what', 'which', 'whats', 'still', 'left', 'there', 'does', 'do', 'did', 'has', 'have', 'been', 'was', 'were', 'turned', 'switched', 'lit',
  'this', 'that', 'these', 'those', 'right', 'go', 'get', 'tonight']);
const ALL_WORDS = new Set(['everything', 'everywhere', 'house', 'home', 'apartment', 'place']);
const QUESTION = /^(is|are|what|whats|which|did|do|does|how|any)\b/;

export class Home {
  lights: LightRow[];
  routines: RoutineRow[];
  home: HomeRow;
  govee: Govee;
  store: Store;
  now: number;
  used: number;
  by: string;

  /** used: Govee requests made today. by: the first name of whoever is using the app ('' for the timer). */
  constructor(o: { lights: LightRow[]; routines: RoutineRow[]; home: HomeRow; govee: Govee; store: Store; now?: number; used?: number; by?: string }) {
    this.lights = o.lights.slice().sort((a, b) => a.sort - b.sort);
    this.routines = o.routines.slice().sort((a, b) => a.sort - b.sort);
    this.home = o.home;
    this.govee = o.govee;
    this.store = o.store;
    this.now = o.now ?? Date.now();
    this.used = o.used ?? 0;
    this.by = o.by ?? '';
  }

  /** Adds a line to the activity list. A failure here never stops the lights. */
  async log(text: string) {
    try {
      await this.store.event(text.slice(0, 120));
    } catch (err) {
      console.warn('[lights] activity:', err instanceof Error ? err.message : err);
    }
  }

  light(id: string): LightRow {
    const l = this.lights.find((x) => x.id === id);
    if (!l) throw new Fail(`No light called "${id}"`, 404);
    return l;
  }

  /** Lights moved into another room in Edit layout belong to that room. */
  roomOf(l: LightRow): string {
    const s = this.home.layout && this.home.layout.lights && this.home.layout.lights[l.id];
    return (s && typeof s.room === 'string' && s.room) || l.room;
  }

  colorable(l: LightRow) {
    return l.caps.color !== false;
  }

  // ---------- reading the lights ----------

  /** Ask Govee how the lights are. why: 'tick' (every minute), 'open' (the tab is open) */
  async refresh(why: 'tick' | 'open') {
    await this.refreshCaps();
    const plan = pollPlan(this.used);
    const timerIds = new Set(
      this.routines.filter((r) => r.action === 'lights' && r.auto_off > 0).flatMap((r) => Object.keys(r.lights || {})),
    );
    const due = this.lights.filter((l) => {
      if (!l.device || l.caps.missing) return false;
      if (ms(l.hold_until) > this.now) return false;
      const age = this.now - ms(l.state_at);
      const every = timerIds.has(l.id) ? plan.timer : plan.other;
      return age >= (why === 'open' ? Math.min(plan.open, every) : every);
    });
    await Promise.all(due.map((l) => this.readOne(l)));
  }

  async readOne(l: LightRow) {
    const at = iso(Date.now());
    try {
      const s = await this.govee.state(l.sku, l.device);
      if (!s.online) {
        Object.assign(l, { reachable: false, error: "Govee says it's offline (no power or no Wi-Fi)", state_at: at });
        return this.store.light(l.id, { reachable: false, error: l.error, state_at: at });
      }
      const kelvin = s.kelvin && s.kelvin > 0 ? s.kelvin : null;
      const color = kelvin ? kelvinToHex(kelvin) : s.rgb != null && s.rgb > 0 ? '#' + s.rgb.toString(16).padStart(6, '0') : l.color;
      const [lo, hi] = l.caps.brightness || [1, 100];
      const brightness = s.brightness == null ? l.brightness : Math.max(1, Math.min(100, Math.round(hi === 100 && lo <= 1 ? s.brightness : ((s.brightness - lo) / (hi - lo)) * 100)));
      const next = { is_on: s.on, brightness, color, kelvin, reachable: true, error: null, state_at: at };
      Object.assign(l, next);
      await this.store.light(l.id, next, true);
    } catch (err) {
      // Busy isn't broken: keep what we know and read it again next time.
      if (isBusy(err)) return console.warn(`[lights] ${l.name}: Govee busy, reading it later`);
      const error = err instanceof Error ? err.message : String(err);
      Object.assign(l, { reachable: false, error, state_at: at });
      await this.store.light(l.id, { reachable: false, error, state_at: at });
    }
  }

  /** We read or changed this light in the last 2 minutes and it answered. */
  fresh(l: LightRow) {
    const last = Math.max(ms(l.state_at), ms(l.hold_until) - HOLD_MS);
    return l.reachable === true && Date.now() - last < FRESH_MS;
  }

  /** Model, colour and brightness ranges come from Govee's device list (read once a day). */
  async refreshCaps(force = false) {
    const age = this.now - ms(this.home.caps_at);
    // A light that wasn't in the Govee account is looked for again every 10 minutes.
    const stale = age > 24 * 3600e3 || (age > 10 * 60000 && this.lights.some((l) => l.caps && l.caps.missing));
    if (!force && !stale && this.lights.every((l) => l.caps && Object.keys(l.caps).length)) return;
    let list: GoveeDevice[];
    try {
      list = await this.govee.devices();
    } catch (err) {
      console.warn('[lights] Govee device list:', err instanceof Error ? err.message : err);
      return;
    }
    const norm = (s: string) => s.replace(/[^0-9a-f]/gi, '').toLowerCase();
    for (const l of this.lights) {
      const d = list.find((x) => norm(x.device) === norm(l.device));
      const caps: Caps = d ? capsFrom(d) : { missing: true };
      const fields: Partial<LightRow> = { caps };
      if (d && d.sku && d.sku !== l.sku) fields.sku = d.sku;
      if (!d) Object.assign(fields, { reachable: false, error: 'Not found in your Govee account (Govee Home app)' });
      Object.assign(l, fields);
      await this.store.light(l.id, fields);
    }
    this.home.caps_at = iso(this.now);
    await this.store.home({ caps_at: this.home.caps_at });
  }

  // ---------- changing the lights ----------

  async set(id: string, patch: Patch): Promise<LightRow> {
    const l = this.light(id);
    if (patch.toggle) patch = { on: !l.is_on };
    const clean: Patch = {};
    if (typeof patch.on === 'boolean') clean.on = patch.on;
    if (Number.isFinite(patch.brightness)) clean.brightness = Math.max(1, Math.min(100, Math.round(patch.brightness as number)));
    if (Number.isFinite(patch.kelvin)) {
      const [lo, hi] = l.caps.kelvin || [2000, 9000];
      clean.kelvin = Math.max(lo, Math.min(hi, Math.round(patch.kelvin as number)));
      // Bulbs without separate white LEDs get the matching tint instead.
      if (!l.caps.kelvin && l.caps.color !== undefined) {
        clean.color = kelvinToHex(clean.kelvin);
        delete clean.kelvin;
      }
    } else if (typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color)) clean.color = patch.color.toLowerCase();
    if (!this.colorable(l)) {
      delete clean.color;
      delete clean.kelvin;
    }
    if (clean.brightness && clean.on === undefined && !l.is_on) clean.on = true; // the slider turns it on
    if (!Object.keys(clean).length) return l;
    if (!l.device) throw new Fail(`${l.name} isn't linked to a Govee device yet`, 409);

    const before = { is_on: l.is_on, brightness: l.brightness, color: l.color, kelvin: l.kelvin };
    // Each change is a Govee request (10,000 a day), so skip what the light already is.
    const known = this.fresh(l) && l.is_on;
    const send = {
      on: clean.on === true && !known,
      brightness: Boolean(clean.brightness) && !(known && l.brightness === clean.brightness),
      kelvin: Boolean(clean.kelvin) && !(known && l.kelvin === clean.kelvin),
      color: Boolean(clean.color) && !(known && !l.kelvin && (l.color || '').toLowerCase() === clean.color),
      off: clean.on === false,
    };
    if (!Object.values(send).some(Boolean)) return l;

    const next: Partial<LightRow> = { hold_until: iso(Date.now() + HOLD_MS) };
    if (clean.on !== undefined) next.is_on = clean.on;
    if (clean.brightness) next.brightness = clean.brightness;
    if (clean.kelvin) Object.assign(next, { kelvin: clean.kelvin, color: kelvinToHex(clean.kelvin) });
    else if (clean.color) Object.assign(next, { color: clean.color, kelvin: null });
    Object.assign(l, next);
    await this.store.light(id, next); // everyone sees it straight away

    const cap = (type: string, instance: string, value: number) => this.govee.control(l.sku, l.device, { type, instance, value });
    try {
      if (send.on) await cap('devices.capabilities.on_off', 'powerSwitch', 1);
      if (send.brightness && clean.brightness) {
        const [lo, hi] = l.caps.brightness || [1, 100];
        const value = hi === 100 && lo <= 1 ? clean.brightness : Math.round(lo + ((hi - lo) * clean.brightness) / 100);
        await cap('devices.capabilities.range', 'brightness', value);
      }
      if (send.kelvin && clean.kelvin) await cap('devices.capabilities.color_setting', 'colorTemperatureK', clean.kelvin);
      else if (send.color && clean.color) await cap('devices.capabilities.color_setting', 'colorRgb', parseInt(clean.color.slice(1), 16));
      if (send.off) await cap('devices.capabilities.on_off', 'powerSwitch', 0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Part of it may have happened: show what we knew, and read it again at the next check.
      const undo: Partial<LightRow> = { ...before, hold_until: null, state_at: null };
      if (isBusy(err)) {
        Object.assign(l, undo);
        await this.store.light(id, undo);
        throw new Fail(`${l.name}: ${msg}`, 429);
      }
      Object.assign(undo, { reachable: false, error: msg });
      Object.assign(l, undo);
      await this.store.light(id, undo);
      throw new Fail(`${l.name}: ${msg}`, 502);
    }
    if (l.reachable !== true || l.error) {
      const ok = { reachable: true, error: null };
      Object.assign(l, ok);
      await this.store.light(id, ok);
    }
    return l;
  }

  /** Several lights at once: { id: patch }. Resolves with the error messages, if any. */
  async applyPatches(patches: Record<string, Patch>): Promise<string[]> {
    const ids = Object.keys(patches || {}).filter((id) => this.lights.some((l) => l.id === id));
    const out = await Promise.all(ids.map((id) => this.set(id, { ...patches[id] }).then(() => null, (e) => (e instanceof Error ? e.message : String(e)))));
    return out.filter((x): x is string => Boolean(x));
  }

  // ---------- scenes ----------

  sceneNames() {
    return (this.home.scenes || []).map((s) => s.name);
  }

  /** "*" < "room:<room>" < "kind:<kind>" < a light's id: more specific wins. */
  scenePatches(name: string): Record<string, Patch> {
    const scene = (this.home.scenes || []).find((s) => s.name === name);
    const out: Record<string, Patch> = {};
    if (!scene) return out;
    const set = scene.set || {};
    for (const l of this.lights) {
      const p: Patch = { ...set['*'], ...set[`room:${this.roomOf(l)}`], ...set[`kind:${l.kind}`], ...set[l.id] };
      if (!Object.keys(p).length) continue;
      if (p.on === false) {
        delete p.brightness;
        delete p.color;
        delete p.kelvin;
      }
      out[l.id] = p;
    }
    return out;
  }

  async applyScene(name: string) {
    if (!this.sceneNames().includes(name)) throw new Fail(`No scene called "${name}"`, 404);
    return { scene: name, errors: await this.applyPatches(this.scenePatches(name)) };
  }

  /** True when every light already looks the way these patches would set it. */
  matches(patches: Record<string, Patch>): boolean {
    const ids = Object.keys(patches || {}).filter((id) => this.lights.some((l) => l.id === id));
    if (!ids.length) return false;
    return ids.every((id) => {
      const st = this.light(id);
      const p = patches[id];
      const on = p.on ?? (p.brightness ? true : st.is_on);
      if (Boolean(st.is_on) !== on) return false;
      if (!on) return true;
      if (Number.isFinite(p.brightness) && Math.abs((st.brightness ?? 100) - (p.brightness as number)) > 2) return false;
      if (Number.isFinite(p.kelvin) && st.kelvin && Math.abs(st.kelvin - (p.kelvin as number)) > 60) return false;
      if (typeof p.color === 'string' && st.color && st.color.toLowerCase() !== p.color.toLowerCase()) return false;
      return true;
    });
  }

  /** Every light as it is now, as patches that bring it back (saving a routine). */
  capture(): Record<string, Patch> {
    const out: Record<string, Patch> = {};
    for (const l of this.lights) {
      if (!l.is_on) {
        out[l.id] = { on: false };
        continue;
      }
      const p: Patch = { on: true, brightness: l.brightness ?? 100 };
      if (this.colorable(l) && l.kelvin) p.kelvin = l.kelvin;
      else if (this.colorable(l) && l.color) p.color = l.color;
      out[l.id] = p;
    }
    return out;
  }

  // ---------- routines ----------

  routine(id: string): RoutineRow {
    const r = this.routines.find((x) => x.id === id);
    if (!r) throw new Fail('That routine no longer exists', 404);
    return r;
  }

  /** via: how it was started, for the activity list ("with Siri"). */
  async run(id: string, via = '') {
    const r = this.routine(id);
    const out = await this.runOnly(r);
    const how = via ? ` ${via}` : '';
    await this.log(this.by ? `${this.by} started ${r.name}${how}` : `${r.name} started${how}`);
    return out;
  }

  async runOnly(r: RoutineRow) {
    if (r.action === 'lights') {
      if (r.auto_off) {
        // running it again restarts the timer
        const fields = { off_at: iso(Date.now() + r.auto_off * 60000), matching: true, misses: 0 };
        Object.assign(r, fields);
        await this.store.routine(r.id, fields);
      }
      return { errors: await this.applyPatches(r.lights) };
    }
    if (r.action === 'scene') return this.applyScene(r.scene || '');
    // Alexa: opening the trigger link "presses" the doorbell that starts the routine.
    const url = await this.store.getLink(r.id);
    if (!url) throw new Fail(`"${r.name}" has no Alexa link. Change the routine and paste it again.`, 409);
    let res: Response;
    try {
      res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    } catch (err) {
      throw new Fail(`Couldn't reach Alexa (${err instanceof Error && err.name === 'TimeoutError' ? 'no answer' : String(err)})`, 502);
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) throw new Fail(`Alexa didn't start "${r.name}" (error ${res.status}). Check the trigger link.`, 502);
    const status = /"triggerActivationStatus"\s*:\s*"([^"]+)"/.exec(text);
    if (status && status[1].toLowerCase() !== 'success') throw new Fail(`Alexa didn't start "${r.name}" (${status[1]}). Check the trigger link.`, 502);
    return { errors: [], alexa: true };
  }

  /** body: { name, icon, action, scene?, url?, lights?, only?, recapture?, autoOff? } */
  async saveRoutine(id: string | null, body: any) {
    body = body && typeof body === 'object' ? body : {};
    const old = id ? this.routine(id) : null;
    if (!old && this.routines.length >= MAX_ROUTINES) throw new Fail(`That's the most routines the app keeps (${MAX_ROUTINES}). Delete one first.`);
    const r: RoutineRow = old
      ? { ...old }
      : { id: crypto.randomUUID().replace(/-/g, '').slice(0, 10), name: '', icon: '', action: 'lights', scene: null, lights: {}, auto_off: 0, off_at: null, matching: null, misses: 0, sort: Math.max(0, ...this.routines.map((x) => x.sort + 1)) };
    if (!old || body.name !== undefined) {
      const n = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!n) throw new Fail('Give the routine a name');
      r.name = n;
    }
    const action = body.action ?? old?.action ?? 'lights';
    if (!['lights', 'scene', 'alexa'].includes(action)) throw new Fail('Pick what the routine does');
    const icon = body.icon ?? r.icon;
    r.icon = ICONS.has(icon) ? icon : action === 'alexa' ? 'alexa' : 'sparkle';
    let url: string | null = null;
    if (action === 'lights') {
      if (body.lights !== undefined) r.lights = this.cleanPatches(body.lights);
      else {
        // "only": the lights this routine changes (the others are left alone). Default: all of them.
        const only = Array.isArray(body.only) ? body.only.filter((x: string) => this.lights.some((l) => l.id === x)) : null;
        const pick = (p: Record<string, Patch>, ids: string[] | null) => (ids ? Object.fromEntries(ids.filter((x) => p[x]).map((x) => [x, p[x]])) : p);
        if (!old || old.action !== 'lights' || body.recapture) r.lights = pick(this.capture(), only);
        else if (only) {
          const now = this.capture();
          r.lights = Object.fromEntries(only.map((x: string) => [x, (old.lights || {})[x] || now[x]]));
        }
      }
      if (!Object.keys(r.lights || {}).length) throw new Fail('Pick at least one light');
      if (body.autoOff !== undefined) {
        const min = Math.round(Number(body.autoOff) || 0);
        if (min < 0 || min > 720) throw new Fail('The off timer can be 1 to 720 minutes');
        r.auto_off = min;
      }
    } else {
      r.lights = {};
      r.auto_off = 0;
    }
    if (action === 'scene') {
      const scene = body.scene ?? r.scene;
      if (!this.sceneNames().includes(scene)) throw new Fail('Pick one of the scenes');
      r.scene = scene;
    } else r.scene = null;
    if (action === 'alexa') {
      if (body.url !== undefined && String(body.url).trim()) url = cleanUrl(body.url);
      else if (old?.action !== 'alexa') throw new Fail('Paste the trigger link for the Alexa routine');
    }
    r.action = action;
    // Start the off timer afresh (if the lights already look like the routine, it starts at the next check).
    Object.assign(r, { off_at: null, matching: null, misses: 0 });

    if (old) {
      const { id: _id, ...fields } = r;
      await this.store.routine(r.id, fields);
      Object.assign(old, r);
    } else {
      await this.store.addRoutine(r);
      this.routines.push(r);
    }
    if (url) await this.store.link(r.id, url);
    else if (action !== 'alexa') await this.store.link(r.id, null);
    return { ok: true, id: r.id };
  }

  async removeRoutine(id: string) {
    this.routine(id);
    await this.store.removeRoutine(id);
    this.routines = this.routines.filter((r) => r.id !== id);
    return { ok: true };
  }

  // ---------- adding and removing lights ----------

  /** body: { device, name, room, kind } — device is one from the Govee account's list. */
  async addLight(body: any) {
    body = body && typeof body === 'object' ? body : {};
    if (this.lights.length >= MAX_LIGHTS) throw new Fail(`That's the most lights the app keeps (${MAX_LIGHTS})`);
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) throw new Fail('Give the light a name');
    const room = String(body.room ?? '').trim();
    if (!/^[a-z0-9-]{1,40}$/.test(room)) throw new Fail('Pick the room it is in');
    const kind = KINDS.has(body.kind) ? body.kind : 'lamp';
    const norm = (s: unknown) => String(s ?? '').replace(/[^0-9a-f]/gi, '').toLowerCase();
    const want = norm(body.device);
    if (!want) throw new Fail('Pick one of your Govee lights');
    if (this.lights.some((l) => norm(l.device) === want)) throw new Fail('That light is in Homebase already', 409);
    const d = (await this.govee.devices()).find((x) => norm(x.device) === want);
    if (!d) throw new Fail("That light isn't in your Govee account (Govee Home app)", 404);

    const base = `${room}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'light';
    let id = base;
    for (let n = 2; this.lights.some((l) => l.id === id); n++) id = `${base}-${n}`;
    const row: LightRow = {
      id, name, room, kind, sku: d.sku, device: d.device, sort: Math.max(-1, ...this.lights.map((l) => l.sort)) + 1,
      caps: capsFrom(d), is_on: false, brightness: 100, color: null, kelvin: null,
      reachable: null, error: null, state_at: null, hold_until: null,
    };
    await this.store.addLight(row);
    this.lights.push(row);
    await this.readOne(row);
    await this.log(this.by ? `${this.by} added ${name}` : `${name} added`);
    return { ok: true, id };
  }

  /** Takes a light out of Homebase (it stays in the Govee account) and out of the routines. */
  async removeLight(id: string) {
    const l = this.light(id);
    for (const r of this.routines) {
      if (!r.lights || !(id in r.lights)) continue;
      const { [id]: _gone, ...rest } = r.lights;
      r.lights = rest;
      await this.store.routine(r.id, { lights: rest });
    }
    await this.store.removeLight(id);
    this.lights = this.lights.filter((x) => x.id !== id);
    await this.log(this.by ? `${this.by} removed ${l.name}` : `${l.name} removed`);
    return { ok: true };
  }

  cleanPatches(raw: any): Record<string, Patch> {
    const out: Record<string, Patch> = {};
    for (const [id, p] of Object.entries(raw && typeof raw === 'object' ? raw : {}) as [string, any][]) {
      if (!this.lights.some((l) => l.id === id) || !p || typeof p !== 'object') continue;
      const patch: Patch = { on: p.on !== false };
      if (patch.on) {
        if (Number.isFinite(p.brightness)) patch.brightness = Math.max(1, Math.min(100, Math.round(p.brightness)));
        if (Number.isFinite(p.kelvin)) patch.kelvin = Math.max(2000, Math.min(9000, Math.round(p.kelvin)));
        else if (typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color)) patch.color = p.color.toLowerCase();
      }
      out[id] = patch;
    }
    return out;
  }

  // ---------- "turn them off after N minutes" ----------
  // The timer starts when the routine runs, or when the lights start looking like it some other way
  // (for example "Alexa, nightlights"). Changing those lights before then cancels it. Checked every
  // minute in Supabase, so it works with every phone and PC off.

  async checkTimers() {
    const now = Date.now();
    for (const r of this.routines) {
      if (r.action !== 'lights' || !r.auto_off) {
        if (r.off_at) await this.saveTimer(r, { off_at: null, matching: null, misses: 0 });
        continue;
      }
      const ids = Object.keys(r.lights || {}).filter((id) => this.lights.some((l) => l.id === id));
      const onIds = ids.filter((id) => r.lights[id].on !== false);
      if (!onIds.length || !ids.every((id) => this.light(id).reachable === true)) continue; // wait until they answer
      const looks = this.matches(r.lights);
      if (!looks) {
        const misses = Math.min(2, (r.misses || 0) + 1);
        // Someone changed them: leave them alone. (One odd reading from Govee doesn't count.)
        const fields: Partial<RoutineRow> = { matching: false, misses };
        const stop = Boolean(r.off_at && misses >= 2);
        if (stop) fields.off_at = null;
        if (r.matching !== false || r.misses !== misses || stop) {
          if ((await this.saveTimer(r, fields)) && stop) await this.log(`${r.name} timer stopped (lights changed)`);
        }
        continue;
      }
      const fields: Partial<RoutineRow> = { matching: true, misses: 0 };
      let offAt = r.off_at;
      const noticed = !offAt && r.matching !== true; // they came on some other way, like "Alexa, nightlights"
      if (noticed) offAt = fields.off_at = iso(now + r.auto_off * 60000);
      if (offAt && now >= ms(offAt)) {
        fields.off_at = null;
        if (await this.saveTimer(r, fields)) {
          console.log(`[lights] "${r.name}": ${r.auto_off} min are up, switching its lights off`);
          const errors = await this.applyPatches(Object.fromEntries(onIds.map((id) => [id, { on: false }])));
          if (errors.length) console.warn('[lights] off timer:', errors.join(' · '));
          await this.log(errors.length ? `${r.name} couldn't turn everything off` : `${r.name} turned off`);
        }
        continue;
      }
      if (r.matching !== true || r.misses || fields.off_at !== undefined) {
        if ((await this.saveTimer(r, fields)) && noticed) await this.log(`${r.name} came on`);
      }
    }
  }

  /** Saves timer fields only if nobody ran or changed the routine meanwhile. */
  async saveTimer(r: RoutineRow, fields: Partial<RoutineRow>) {
    const ok = await this.store.routine(r.id, fields, r.off_at);
    if (ok) Object.assign(r, fields);
    return ok;
  }

  // ---------- Siri ("Hey Siri, Update Homebase", then "Nightlights") ----------
  // The quick function passes on what was said. handled: false means it isn't about the lights,
  // so Homebase reads it as a to-do, note, grocery item and so on. reply is what Siri says back.

  async voice(text: string): Promise<{ handled: boolean; reply?: string }> {
    const said = String(text ?? '').slice(0, 300);
    const w = words(said);
    if (!w.length) return { handled: false };
    try {
      // A routine by its name: "Nightlights", "start night lights", "nightlights routine".
      const name = compact(strip(w, LEAD, TAIL));
      const r = name ? this.routines.find((x) => compact(strip(words(x.name), LEAD, TAIL)) === name) : undefined;
      if (r) return { handled: true, reply: await this.voiceRun(r) };
      // "Turn off nightlights": the lights that routine turned on.
      const offW = strip(w, OFF_LEAD, ['off']);
      if (offW.length < w.length) {
        const offName = compact(strip(offW, LEAD, TAIL));
        const ro = this.routines.find((x) => x.action === 'lights' && compact(strip(words(x.name), LEAD, TAIL)) === offName);
        if (ro) return { handled: true, reply: await this.voiceRoutineOff(ro) };
      }
      if (NOT_LIGHTS.test(said)) return { handled: false };

      // "Are the lights on?", "is the light bars on"
      if (QUESTION.test(w.join(' '))) {
        const set = this.lightsNamed(w, said);
        if (!set) return { handled: false };
        await this.refresh('open'); // what they are now, not a few minutes ago
        return { handled: true, reply: this.statusText(set) };
      }

      // "Turn off the light bars", "night stands to 20%", "lights out", "dim the lamps"
      const off = w.includes('off') || (w.includes('out') && LIGHT_WORDS.test(said));
      const on = !off && w.includes('on');
      let level: number | null = null;
      let levelAt = -1;
      for (let i = 0; i < w.length; i++) {
        if (/^\d+$/.test(w[i]) && (w[i + 1] === 'percent' || w[i - 1] === 'to' || w[i - 1] === 'at')) {
          level = Number(w[i]);
          levelAt = i;
          break;
        }
      }
      if (level === null) {
        if (w.includes('half')) level = 50;
        else if (w.some((x) => x === 'full' || x === 'max' || x === 'maximum' || x === 'brightest' || x === 'brighten')) level = 100;
        else if (w.includes('dim')) level = 20;
      }
      if (!off && !on && level === null) return { handled: false };
      const set = this.lightsNamed(w.filter((_, i) => i !== levelAt), said);
      if (!set) {
        if (!LIGHT_WORDS.test(said)) return { handled: false };
        return { handled: true, reply: `I couldn't tell which light you meant. Your lights are ${listOf(this.lights.map((l) => l.name))}.` };
      }
      const patch: Patch = off || level === 0 ? { on: false } : level !== null ? { brightness: Math.max(1, Math.min(100, level)) } : { on: true };
      const errors = await this.applyPatches(Object.fromEntries(set.map((l) => [l.id, { ...patch }])));
      if (errors.length >= set.length) return { handled: true, reply: sentence(errors[0]) };
      const n = set.length;
      const who = n > 1 && n === this.lights.length ? `all ${n} lights` : n <= 2 ? listOf(set.map((l) => l.name)) : `${n} lights`;
      const what = patch.on === false ? 'off' : patch.brightness ? `at ${patch.brightness}%` : 'on';
      return { handled: true, reply: `OK, ${who} ${what}.${errors.length ? ` But ${sentence(errors[0])}` : ''}` };
    } catch (err) {
      if (err instanceof Fail) return { handled: true, reply: sentence(err.message) };
      throw err;
    }
  }

  /** The lights the words name (all of them for "the lights"), or null when they name none. */
  lightsNamed(said: string[], text: string): LightRow[] | null {
    const t = said.filter((x) => !COMMAND_WORDS.has(x)).map(stem).filter((x) => !COMMAND_WORDS.has(x));
    const all = t.some((x) => ALL_WORDS.has(x));
    const rest = t.filter((x) => !ALL_WORDS.has(x));
    if (!rest.length) return all || LIGHT_WORDS.test(text) ? this.lights.slice() : null;
    const named = (want: string[]) => this.lights.filter((l) => {
      const own = [...words(l.name), ...words(l.kind), ...roomWords(this.roomOf(l))].map(stem).filter((x) => x !== 'light' && x !== 'room');
      const joined = words(l.name).join('');
      return want.every((x) =>
        own.some((o) => o === x || (Math.min(o.length, x.length) >= 4 && (o.startsWith(x) || x.startsWith(o)))) || (x.length >= 4 && joined.includes(x)));
    });
    // "My night stand": the one with the speaker's name, if there is one.
    const me = words(this.by)[0];
    let hit = me && rest.includes('my') ? named(rest.map((x) => (x === 'my' ? me : x))) : [];
    if (!hit.length) hit = named(rest.filter((x) => x !== 'my'));
    return hit.length ? hit : null;
  }

  async voiceRun(r: RoutineRow) {
    const out: any = await this.run(r.id, 'with Siri');
    if (out?.alexa) return `OK, Alexa is starting ${r.name}.`;
    const errors: string[] = out?.errors || [];
    const count = Object.keys(r.lights || {}).filter((id) => this.lights.some((l) => l.id === id)).length;
    if (errors.length && errors.length >= count) return `${r.name} didn't work. ${sentence(errors[0])}`;
    let s = `OK, ${r.name}.`;
    if (r.action === 'lights' && r.auto_off) s += ` Off in ${minutesText(r.auto_off)}.`;
    if (errors.length) s += ` But ${sentence(errors[0])}`;
    return s;
  }

  async voiceRoutineOff(r: RoutineRow) {
    const onIds = Object.keys(r.lights || {}).filter((id) => r.lights[id].on !== false && this.lights.some((l) => l.id === id));
    const errors = await this.applyPatches(Object.fromEntries(onIds.map((id) => [id, { on: false }])));
    if (r.off_at) await this.saveTimer(r, { off_at: null, matching: false, misses: 2 });
    await this.log(this.by ? `${this.by} turned off ${r.name} with Siri` : `${r.name} turned off with Siri`);
    if (errors.length) return sentence(errors[0]);
    return `OK, ${r.name} off.`;
  }

  /** "Light Bars is on at 60%." / "Night Stand Trev at 100% is on. The rest are off." */
  statusText(set: LightRow[]) {
    const on = set.filter((l) => l.is_on);
    const pct = (l: LightRow) => `${l.brightness ?? 100}%`;
    const whole = set.length === this.lights.length;
    let s: string;
    if (set.length === 1) s = `${set[0].name} is ${set[0].is_on ? `on at ${pct(set[0])}` : 'off'}.`;
    else if (!on.length) s = whole ? `All ${set.length} lights are off.` : set.length === 2 ? 'Both are off.' : "They're all off.";
    else if (on.length === set.length) s = whole ? `All ${set.length} lights are on.` : set.length === 2 ? 'Both are on.' : "They're all on.";
    else {
      const names = on.map((l) => (on.length <= 3 ? `${l.name} at ${pct(l)}` : l.name));
      const offOnes = set.filter((l) => !l.is_on);
      s = `${listOf(names)} ${on.length === 1 ? 'is' : 'are'} on. ${offOnes.length === 1 ? `${offOnes[0].name} is off.` : 'The rest are off.'}`;
    }
    const now = Date.now();
    for (const r of this.routines) {
      if (r.off_at && ms(r.off_at) > now && Object.keys(r.lights || {}).some((id) => on.some((l) => l.id === id))) {
        s += ` ${r.name} turns off in ${minutesText(Math.max(1, Math.round((ms(r.off_at) - now) / 60000)))}.`;
      }
    }
    return s;
  }

  // ---------- layout ----------

  async saveLayout(layout: any, from: unknown) {
    if (layout !== null) {
      if (!layout || typeof layout !== 'object' || !Array.isArray(layout.items) || layout.items.length > 600) {
        throw new Fail('Layout needs an "items" list (at most 600)');
      }
      if (JSON.stringify(layout).length > 400000) throw new Fail('That layout is too big');
    }
    const fields = { layout, layout_from: typeof from === 'string' ? from.slice(0, 40) : null };
    Object.assign(this.home, fields);
    await this.store.home(fields);
    return { ok: true };
  }
}

export function cleanUrl(raw: unknown): string {
  const text = String(raw ?? '').trim();
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Fail('Paste the whole trigger link (it starts with https://)');
  }
  if (u.protocol !== 'https:') throw new Fail('The trigger link has to start with https://');
  if (u.username || u.password || text.length > 2048) throw new Fail('That does not look like a trigger link');
  return u.toString();
}

// ---------- Govee's cloud ----------

/** onRequest is told about every request, for counting them against Govee's daily limit. */
export function goveeCloud(apiKey: string, onRequest: () => void = () => {}): Govee {
  const BASE = 'https://openapi.api.govee.com/router/api/v1';
  async function request(method: string, path: string, body?: unknown, again = false): Promise<any> {
    if (!apiKey) throw new Error('The Govee API key is missing (Supabase secret GOVEE_API_KEY)');
    onRequest();
    const res = await fetch(BASE + path, {
      method,
      headers: { 'Govee-API-Key': apiKey, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 429 || json.code === 429) {
      // Too many requests this minute: wait a moment and try once more.
      if (!again) {
        await new Promise((r) => setTimeout(r, 1500));
        return request(method, path, body, true);
      }
      throw new GoveeBusy('Govee is busy right now (too many changes in a minute). Try again in a minute.');
    }
    if (res.status === 401 || res.status === 403) throw new Error('Govee did not accept the API key');
    if (!res.ok || (json.code && json.code !== 200)) throw new Error(`Govee: ${json.msg || json.message || res.status}`);
    return json;
  }
  return {
    async devices() {
      return (await request('GET', '/user/devices')).data || [];
    },
    async state(sku, device) {
      const json = await request('POST', '/device/state', { requestId: crypto.randomUUID(), payload: { sku, device } });
      const caps: any[] = (json.payload && json.payload.capabilities) || [];
      const val = (instance: string) => {
        const c = caps.find((x) => x.instance === instance);
        return c && c.state ? c.state.value : undefined;
      };
      const num = (v: unknown) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
      return {
        online: val('online') !== false,
        on: Number(val('powerSwitch')) === 1,
        brightness: num(val('brightness')),
        rgb: num(val('colorRgb')),
        kelvin: num(val('colorTemperatureK')),
      };
    },
    async control(sku, device, capability) {
      await request('POST', '/device/control', { requestId: crypto.randomUUID(), payload: { sku, device, capability } });
    },
  };
}
