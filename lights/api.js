// How the Lights tab talks to the lights: it reads the tables lights, light_routines and light_home
// (live, through Supabase Realtime) and changes things through the "lights" function, which talks to
// Govee's cloud. Everything else in this folder is the same page as the PC app (my-3d-apartment).
//
// This page runs inside Homebase's Lights tab (an iframe on the same site). It borrows the signed-in
// session from Homebase, so there is no second sign-in. Opened on its own, it goes to Homebase.

const hb = (() => {
  try {
    return window.parent !== window ? window.parent.homebase : null;
  } catch {
    return null;
  }
})();
if (!hb) {
  location.replace('../#lights');
  throw new Error('Open the lights from Homebase');
}

const CFG = window.HOMEBASE_CONFIG;
// Its own client (it goes away with this page), using Homebase's sign-in.
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
  accessToken: async () => (await hb.client.auth.getSession()).data.session?.access_token ?? null,
});

// ---------- colors: follow Homebase's theme ----------
const THEME = {
  '--bg': '--bg', '--panel': '--bg', '--card': '--surface', '--card-2': '--surface-2', '--line': '--line', '--line-2': '--line',
  '--text': '--ink', '--text-strong': '--ink', '--text-2': '--ink', '--muted': '--muted', '--muted-2': '--muted',
  '--blue': '--accent', '--blue-soft': '--accent-soft', '--accent': '--accent', '--accent-ink': '--accent-ink',
  '--on-accent': '--accent-ink', '--link': '--accent', '--input': '--surface-2', '--sheet': '--surface',
  '--warm-text': '--warn', '--track': '--surface-2', '--track-warm': '--surface-2', '--danger': '--bad',
};
let themeKey = '';
function syncTheme() {
  const top = window.parent.document.documentElement;
  const cs = window.parent.getComputedStyle(top);
  const root = document.documentElement.style;
  for (const [mine, theirs] of Object.entries(THEME)) {
    const v = cs.getPropertyValue(theirs).trim();
    if (v) root.setProperty(mine, v);
  }
  const ink = cs.getPropertyValue('--ink').trim();
  if (ink) root.setProperty('--wash', `color-mix(in srgb, ${ink} 7%, transparent)`);
  // Homebase's dark themes set color-scheme: dark. The page must use the same, or the browser
  // paints this frame's background solid.
  const dark = String(cs.colorScheme).includes('dark');
  root.setProperty('color-scheme', dark ? 'dark' : 'light');
  document.body?.classList.toggle('hb-light', !dark);
  document.body?.classList.toggle('hb-dark', dark);
  // Tell the 3D view when the colours change (it follows Homebase's theme).
  const key = Object.keys(THEME).map((k) => root.getPropertyValue(k)).join('|') + dark;
  if (key !== themeKey) {
    themeKey = key;
    window.dispatchEvent(new Event('hb-theme'));
  }
}
syncTheme();
document.addEventListener('DOMContentLoaded', syncTheme);
new MutationObserver(syncTheme).observe(window.parent.document.documentElement, { attributes: true });
window.parent.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncTheme);

// ---------- the same rules as the PC (and the lights function) ----------
const kelvinToHex = (kelvin) => {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join('');
};

let rows = { lights: [], routines: [], home: null, event: null };

function roomOf(l) {
  const s = rows.home?.layout?.lights?.[l.id];
  return (s && typeof s.room === 'string' && s.room) || l.room;
}

function scenePatches(name) {
  const scene = (rows.home?.scenes || []).find((s) => s.name === name);
  const out = {};
  if (!scene) return out;
  const set = scene.set || {};
  for (const l of rows.lights) {
    const p = { ...set['*'], ...set[`room:${roomOf(l)}`], ...set[`kind:${l.kind}`], ...set[l.id] };
    if (!Object.keys(p).length) continue;
    if (p.on === false) for (const k of ['brightness', 'color', 'kelvin']) delete p[k];
    out[l.id] = p;
  }
  return out;
}

function matches(patches) {
  const ids = Object.keys(patches || {}).filter((id) => rows.lights.some((l) => l.id === id));
  if (!ids.length) return false;
  return ids.every((id) => {
    const st = rows.lights.find((l) => l.id === id);
    const p = patches[id];
    const on = p.on ?? (p.brightness ? true : st.is_on);
    if (Boolean(st.is_on) !== on) return false;
    if (!on) return true;
    if (Number.isFinite(p.brightness) && Math.abs((st.brightness ?? 100) - p.brightness) > 2) return false;
    if (Number.isFinite(p.kelvin) && st.kelvin && Math.abs(st.kelvin - p.kelvin) > 60) return false;
    if (typeof p.color === 'string' && st.color && st.color.toLowerCase() !== p.color.toLowerCase()) return false;
    return true;
  });
}

/** The same shape the PC's server sends (lib/lights.js snapshot + routines). */
function snapshot() {
  const lights = rows.lights.map((l) => ({
    id: l.id,
    name: l.name,
    room: roomOf(l),
    kind: l.kind,
    at: null,
    adapter: 'govee-cloud',
    source: 'Govee',
    simulated: false,
    dimmable: true,
    colorable: l.caps?.color !== false,
    on: Boolean(l.is_on),
    brightness: l.brightness ?? 100,
    color: l.color || (l.kelvin ? kelvinToHex(l.kelvin) : null),
    kelvin: l.kelvin || null,
    reachable: l.reachable,
    error: l.error,
  }));
  const scenes = (rows.home?.scenes || []).map((s) => s.name);
  const activeScene = scenes.find((n) => matches(scenePatches(n))) || null;
  const routines = rows.routines.map((r) => ({
    id: r.id,
    name: r.name,
    icon: r.icon,
    action: r.action,
    scene: r.action === 'scene' ? r.scene : undefined,
    lightIds: r.action === 'lights' ? Object.keys(r.lights || {}) : undefined,
    patches: r.action === 'lights' ? r.lights || {} : undefined,
    autoOff: r.auto_off || 0,
    offAt: r.off_at ? Date.parse(r.off_at) : null,
    active: r.action === 'lights' ? matches(r.lights) : r.action === 'scene' ? r.scene === activeScene : false,
  }));
  const activity = rows.event ? { text: rows.event.text, at: Date.parse(rows.event.at) } : null;
  return { lights, scenes, activeScene, routines, activity };
}

// ---------- reading ----------

const ROUTINE_COLS = 'id,name,icon,action,scene,lights,auto_off,off_at,sort'; // never the Alexa links

async function read(what) {
  if (what === 'lights') {
    const { data, error } = await sb.from('lights').select('id,name,room,kind,sort,caps,is_on,brightness,color,kelvin,reachable,error').order('sort');
    if (error) throw error;
    rows.lights = data || [];
  } else if (what === 'routines') {
    const { data, error } = await sb.from('light_routines').select(ROUTINE_COLS).order('sort').order('created_at');
    if (error) throw error;
    rows.routines = data || [];
  } else if (what === 'events') {
    const { data, error } = await sb.from('light_events').select('text,at').order('id', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    rows.event = data || null;
  } else {
    const { data, error } = await sb.from('light_home').select('scenes,layout,layout_from').maybeSingle();
    if (error) throw error;
    rows.home = data || null;
  }
}

/** The Lights tab is open and on screen (Homebase keeps it loaded behind its other tabs). */
function onScreen() {
  try {
    return !document.hidden && (!window.frameElement || window.frameElement.getClientRects().length > 0);
  } catch {
    return !document.hidden;
  }
}

// ---------- changing (the lights function) ----------

async function call(body) {
  const { data, error } = await sb.functions.invoke('lights', { body });
  if (error) {
    let msg = error.message;
    try {
      const j = await error.context.json();
      if (j && j.error) msg = j.error;
    } catch {
      /* no details */
    }
    throw new Error(msg === 'Failed to send a request to the Edge Function' ? "Can't reach Homebase. Check your connection." : msg);
  }
  return data;
}

/** The PC app's paths, sent to the lights function. */
function post(path, body = {}) {
  let m;
  if ((m = /^\/api\/lights\/([^/]+)$/.exec(path))) return call({ type: 'set', id: decodeURIComponent(m[1]), patch: body });
  if ((m = /^\/api\/scenes\/(.+)$/.exec(path))) return call({ type: 'scene', name: decodeURIComponent(m[1]) });
  if ((m = /^\/api\/routines\/([^/]+)\/run$/.exec(path))) return call({ type: 'run', id: decodeURIComponent(m[1]) });
  if ((m = /^\/api\/routines\/([^/]+)\/remove$/.exec(path))) return call({ type: 'routine_remove', id: decodeURIComponent(m[1]) });
  if ((m = /^\/api\/routines\/([^/]+)$/.exec(path))) return call({ type: 'routine', id: decodeURIComponent(m[1]), body });
  if (path === '/api/routines') return call({ type: 'routine', body });
  return Promise.reject(new Error(`Unknown request ${path}`));
}

export const api = {
  where: 'homebase',
  phone: false, // Homebase is on the phones already
  brightnessWait: 1500, // while sliding; the last value is sent when you let go (Govee takes 10 changes a minute per light)
  linkNote: 'The link is kept private in Homebase: the app only gets the button.',

  async session() {
    await hb.ready.catch(() => {});
    return { canEdit: true, local: false, phone: false };
  },

  post,

  /** The lights in the Govee account, for "Add a light": [{ device, sku, name, added }] */
  async devices() {
    return (await call({ type: 'devices' })).devices || [];
  },
  addLight(light) {
    return call({ type: 'add_light', light });
  },
  removeLight(id) {
    return call({ type: 'remove_light', id });
  },

  connect(on) {
    let lastLayout;
    let timers = {};
    const emit = () => on.state(snapshot());
    const reload = (what) => {
      clearTimeout(timers[what]);
      timers[what] = setTimeout(async () => {
        try {
          await read(what);
          if (what === 'home') {
            const json = JSON.stringify(rows.home?.layout ?? null);
            if (json !== lastLayout) {
              lastLayout = json;
              on.layout(rows.home?.layout ?? null, rows.home?.layout_from ?? null);
            }
          }
          emit();
        } catch (err) {
          console.warn('[lights]', err);
        }
      }, 60);
    };
    (async () => {
      await hb.ready.catch(() => {});
      try {
        await Promise.all([read('lights'), read('routines'), read('home'), read('events').catch(() => {})]);
        lastLayout = JSON.stringify(rows.home?.layout ?? null);
        emit();
      } catch (err) {
        console.warn('[lights]', err);
        on.lost();
      }
      sb.channel('lights')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'lights' }, () => reload('lights'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'light_routines' }, () => reload('routines'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'light_home' }, () => reload('home'))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'light_events' }, () => reload('events'))
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            on.back();
            ['lights', 'routines', 'home', 'events'].forEach(reload); // catch up on anything missed
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') on.lost();
        });
      // Ask Govee how the lights are now (Alexa or the Govee app may have changed them), and
      // again every 30 seconds while the Lights tab is on screen. Not while Homebase shows another
      // tab or the phone has it in the background: each check is Govee requests (10,000 a day).
      const refresh = () => onScreen() && call({ type: 'refresh' }).catch((err) => console.warn('[lights] refresh:', err.message));
      refresh();
      setInterval(refresh, 30000);
      document.addEventListener('visibilitychange', refresh);
      window.addEventListener('hb-show', refresh); // Homebase switched to the Lights tab
    })();
  },

  async loadLayout() {
    await hb.ready.catch(() => {});
    await read('home');
    return rows.home?.layout ?? null;
  },

  async saveLayout(layout, from) {
    await call({ type: 'layout', layout, from });
  },
};
