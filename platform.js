/* Homebase platform layer.
 * The app was first built as a claude.ai artifact and talks to `window.claude.use("db" | "user" | "sample")`.
 * This file provides that same API on top of Supabase, plus sign-in and push alerts,
 * so the app code itself barely changes. */
(() => {
'use strict';
const CFG = window.HOMEBASE_CONFIG || {};
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

let session = null, member = null, household = null;

/* ---------- small DOM helper for the sign-in screen ---------- */
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}

/* ---------- sign-in gate ---------- */
function screen() {
  let s = document.getElementById('auth');
  if (!s) { s = el('div', { id: 'auth', class: 'auth' }); document.body.append(s); }
  s.hidden = false;
  return s;
}
function hideScreen() { const s = document.getElementById('auth'); if (s) s.hidden = true; }

function brand() {
  return el('div', { class: 'auth-brand' },
    el('img', { src: 'icons/icon-192.png', alt: '', width: 56, height: 56 }),
    el('h1', { text: 'Homebase' }));
}

/* ---------- welcome, sign in, create an account ---------- */
// What a new person said they're here to do: start a new home or join their partner's.
const INTENT_KEY = 'hb-intent';
const setIntent = v => { try { v ? localStorage.setItem(INTENT_KEY, v) : localStorage.removeItem(INTENT_KEY); } catch (e) { /* fine */ } };
const getIntent = () => { try { return localStorage.getItem(INTENT_KEY) || ''; } catch (e) { return ''; } };
// An invite link looks like …/Homebase/?join=K7Q4MX
const urlJoin = (() => { try { const c = new URLSearchParams(location.search).get('join'); return c ? c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) : ''; } catch (e) { return ''; } })();
if (urlJoin) { setIntent('join'); try { localStorage.setItem('hb-join', urlJoin); history.replaceState(null, '', location.pathname); } catch (e) { /* fine */ } }
const savedJoin = () => { try { return localStorage.getItem('hb-join') || ''; } catch (e) { return ''; } };
const field = (label, input, id) => el('label', { class: 'field', for: id }, el('span', { class: 'field-label', text: label }), input);
const friendly = m => /invalid login/i.test(m) ? 'That email and password don\'t match. Try again.' :
  /already registered|already been registered/i.test(m) ? 'That email already has an account. Sign in instead.' :
  /fetch|network|load failed/i.test(m) ? 'Can\'t reach Homebase. Check your connection and try again.' : m;

function showSignIn(message) {
  return new Promise(resolve => {
    // Someone who's been here before goes straight to sign in; a newcomer sees the welcome screen.
    let mode = message ? 'in' : getIntent() ? 'up' : (() => { try { return localStorage.getItem('hb-been-here') ? 'in' : 'welcome'; } catch (e) { return 'welcome'; } })();
    const s = screen();
    const render = () => {
      if (mode === 'welcome') {
        s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
          el('p', { class: 'auth-sub', text: 'One place for the two of you: calendar, lists, bills, notes, date nights and more.' }),
          el('button', { class: 'btn primary big', type: 'button', text: 'Start a new home', onclick: () => { setIntent('new'); mode = 'up'; render(); } }),
          el('button', { class: 'btn big', type: 'button', text: 'Join my partner with a code', onclick: () => { setIntent('join'); mode = 'up'; render(); } }),
          el('p', { class: 'auth-sub center' }, 'Already have an account? ', el('button', { class: 'linkbtn', type: 'button', text: 'Sign in', onclick: () => { mode = 'in'; render(); } })),
          el('p', { class: 'hint center', text: 'Each home is private. Other homes can\'t see your stuff.' })));
        return;
      }
      if (mode === 'forgot') { showForgot(() => { mode = 'in'; render(); }, sess => resolve(sess)); return; }
      const name = el('input', { type: 'text', id: 'auth-name', autocomplete: 'given-name', placeholder: 'Your first name' });
      const email = el('input', { type: 'email', id: 'auth-email', autocomplete: 'email', inputmode: 'email', placeholder: 'you@example.com', required: true });
      const pass = el('input', { type: 'password', id: 'auth-pass', autocomplete: mode === 'in' ? 'current-password' : 'new-password', placeholder: mode === 'in' ? 'Password' : 'At least 8 characters', required: true });
      const err = el('p', { class: 'auth-err', role: 'alert', text: message || '' });
      const btn = el('button', { class: 'btn primary', type: 'submit', text: mode === 'in' ? 'Sign in' : 'Create account' });
      const intent = getIntent();
      const form = el('form', { class: 'auth-form', onsubmit: async ev => {
        ev.preventDefault(); err.textContent = ''; btn.disabled = true;
        try {
          if (mode === 'up') {
            if (!name.value.trim()) throw new Error('Add your first name.');
            if (pass.value.length < 8) throw new Error('Use a password with at least 8 characters.');
            const { data, error } = await sb.auth.signUp({ email: email.value.trim(), password: pass.value, options: { data: { name: name.value.trim() } } });
            if (error) throw error;
            if (!data.session) { mode = 'in'; message = 'Check your email for a confirmation link, then sign in here.'; render(); return; }
            try { localStorage.setItem('hb-been-here', '1'); } catch (e) { /* fine */ }
            resolve(data.session);
          } else {
            const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
            if (error) throw error;
            try { localStorage.setItem('hb-been-here', '1'); } catch (e) { /* fine */ }
            resolve(data.session);
          }
        } catch (e) {
          err.textContent = friendly(String(e && e.message || e));
          btn.disabled = false;
        }
      } },
        mode === 'up' ? field('First name', name, 'auth-name') : null,
        field('Email', email, 'auth-email'),
        field('Password', pass, 'auth-pass'),
        err, btn,
        mode === 'in' ? el('button', { class: 'btn ghost', type: 'button', text: 'Forgot password?', onclick: () => { mode = 'forgot'; render(); } }) : null,
        el('button', { class: 'btn ghost', type: 'button', text: mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in',
          onclick: () => { if (mode === 'in') { mode = 'welcome'; } else { mode = 'in'; } message = ''; render(); } }));
      const sub = mode === 'in' ? 'Sign in to your home.' :
        intent === 'join' ? 'Make your account. Next you\'ll enter the code your partner sent.' :
        intent === 'new' ? 'Make your account. Next you\'ll set up your home.' : 'Make your account.';
      s.replaceChildren(el('div', { class: 'auth-card' }, brand(), el('p', { class: 'auth-sub', text: sub }), form));
    };
    render();
  });
}

/* ---------- forgot password: a reset code from your partner ---------- */
function showForgot(back, done) {
  const s = screen();
  const email = el('input', { type: 'email', id: 'fp-email', autocomplete: 'email', inputmode: 'email', placeholder: 'you@example.com', required: true });
  const code = el('input', { type: 'text', id: 'fp-code', inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '6-digit code', required: true });
  const pass = el('input', { type: 'password', id: 'fp-pass', autocomplete: 'new-password', placeholder: 'At least 8 characters', required: true });
  const err = el('p', { class: 'auth-err', role: 'alert' });
  const btn = el('button', { class: 'btn primary', type: 'submit', text: 'Reset and sign in' });
  s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
    el('h2', { class: 'auth-title', text: 'Forgot password' }),
    el('div', { class: 'auth-step' }, el('b', { text: '1. Ask your partner for a reset code' }),
      el('p', { class: 'auth-sub', text: 'On their phone: tap the people in the top corner of Homebase, then the "Reset password" button with your name. They\'ll see a 6-digit code that works for 15 minutes.' })),
    el('form', { class: 'auth-form', onsubmit: async ev => {
      ev.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        const r = await fetch(CFG.supabaseUrl + '/functions/v1/account', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.value.trim(), code: code.value, password: pass.value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || 'That didn\'t work. Try again.');
        const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) throw error;
        done(data.session);
      } catch (e) { err.textContent = friendly(String(e && e.message || e)); btn.disabled = false; }
    } },
      el('b', { text: '2. Enter it and pick a new password' }),
      field('Email', email, 'fp-email'), field('Reset code', code, 'fp-code'), field('New password', pass, 'fp-pass'),
      err, btn, el('button', { class: 'btn ghost', type: 'button', text: 'Back to sign in', onclick: back })),
    el('p', { class: 'hint center', text: 'Both of you locked out? Ask whoever runs this Homebase. They can make a code for any account.' })));
}

/* ---------- no home yet: start one, or join a partner's ---------- */
function showNoHome() {
  return new Promise(resolve => {
    const s = screen();
    const meta = (session && session.user && session.user.user_metadata) || {};
    const intent = getIntent();
    const choose = () => s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
      el('p', { class: 'auth-sub', text: `You're signed in as ${session.user.email}. Now start a home, or join the one your partner made.` }),
      el('button', { class: 'btn primary big', type: 'button', text: 'Start a new home', onclick: () => { setIntent('new'); setup(); } }),
      el('button', { class: 'btn big', type: 'button', text: 'Join my partner with a code', onclick: () => { setIntent('join'); join(); } }),
      el('button', { class: 'btn ghost', type: 'button', text: 'Sign out', onclick: async () => { setIntent(''); await sb.auth.signOut(); resolve('signed-out'); } })));

    const join = () => {
      const code = el('input', { type: 'text', id: 'join-code', autocomplete: 'off', autocapitalize: 'characters', placeholder: 'K7Q-4MX', value: savedJoin() ? savedJoin().slice(0, 3) + '-' + savedJoin().slice(3) : '' });
      const name = el('input', { type: 'text', id: 'join-name', autocomplete: 'given-name', value: meta.name || '' });
      const err = el('p', { class: 'auth-err', role: 'alert' });
      const btn = el('button', { class: 'btn primary', type: 'submit', text: 'Join' });
      s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
        el('h2', { class: 'auth-title', text: 'Join your partner' }),
        el('p', { class: 'auth-sub', text: 'Enter the code they sent you. They can make one in Homebase by tapping the people in the top corner.' }),
        el('form', { class: 'auth-form', onsubmit: async ev => {
          ev.preventDefault(); err.textContent = ''; btn.disabled = true;
          try {
            if (!name.value.trim()) throw new Error('Add your first name.');
            const { data, error } = await sb.rpc('join_home', { p_code: code.value, p_name: name.value.trim() });
            if (error) throw error;
            if (!data) throw new Error('That code didn\'t work. Check it, or ask your partner for a new one.');
            setIntent(''); try { localStorage.removeItem('hb-join'); } catch (e) { /* fine */ }
            resolve('joined');
          } catch (e) { err.textContent = friendly(String(e && e.message || e)); btn.disabled = false; }
        } }, field('Code', code, 'join-code'), field('Your first name', name, 'join-name'), err, btn,
          el('button', { class: 'btn ghost', type: 'button', text: 'Back', onclick: choose }))));
    };

    const setup = () => {
      const name = el('input', { type: 'text', id: 'su-name', autocomplete: 'given-name', value: meta.name || '' });
      const home = el('input', { type: 'text', id: 'su-home', autocomplete: 'off', placeholder: 'e.g. The Rivera House' });
      const city = el('input', { type: 'text', id: 'su-city', autocomplete: 'off', placeholder: 'Your city' });
      const cityList = el('div', { class: 'city-list' });
      let loc = null, tm = 0;
      city.addEventListener('input', () => {
        loc = null; clearTimeout(tm); const q = city.value.trim(); if (q.length < 3) { cityList.replaceChildren(); return; }
        tm = setTimeout(async () => {
          try {
            const found = await weather.search(q);
            cityList.replaceChildren(...found.slice(0, 4).map(f => el('button', { class: 'choice small', type: 'button', text: f.place,
              onclick: () => { loc = f; city.value = f.place; cityList.replaceChildren(); } })));
          } catch (e) { /* weather search is optional */ }
        }, 350);
      });
      const hasPet = el('input', { type: 'checkbox', class: 'switch', id: 'su-pet', 'aria-label': 'We have a pet' });
      const petName = el('input', { type: 'text', id: 'su-petname', autocomplete: 'off', placeholder: 'Pet\'s name' });
      let kind = 'dog';
      const kindRow = el('div', { class: 'seg', role: 'group', 'aria-label': 'Kind of pet' });
      const paintKind = () => kindRow.replaceChildren(...[['dog', 'Dog'], ['cat', 'Cat'], ['other', 'Other']].map(([k, l]) =>
        el('button', { type: 'button', class: k === kind ? 'on' : '', 'aria-pressed': k === kind ? 'true' : 'false', text: l, onclick: () => { kind = k; paintKind(); } })));
      paintKind();
      const petBox = el('div', { class: 'auth-form', hidden: true }, field('Name', petName, 'su-petname'), kindRow,
        el('p', { class: 'hint', text: 'Walks, potty and feedings for the dog; feedings for any pet. You can change this later.' }));
      hasPet.addEventListener('change', () => { petBox.hidden = !hasPet.checked; });
      const err = el('p', { class: 'auth-err', role: 'alert' });
      const btn = el('button', { class: 'btn primary', type: 'submit', text: 'Next' });
      s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
        el('h2', { class: 'auth-title', text: 'Set up your home' }), el('p', { class: 'auth-sub', text: 'Takes a minute. Everything can be changed later.' }),
        el('form', { class: 'auth-form', onsubmit: async ev => {
          ev.preventDefault(); err.textContent = ''; btn.disabled = true;
          try {
            if (!name.value.trim()) throw new Error('Add your first name.');
            if (hasPet.checked && !petName.value.trim()) throw new Error('Add your pet\'s name, or turn the pet switch off.');
            if (!loc && city.value.trim().length >= 3) { try { loc = (await weather.search(city.value.trim()))[0] || null; } catch (e) { /* optional */ } }
            const { error } = await sb.rpc('create_home', { p_home: home.value.trim(), p_name: name.value.trim(), p_has_pet: hasPet.checked,
              p_pet_name: petName.value.trim(), p_pet_kind: kind, p_place: loc ? loc.place : '', p_lat: loc ? loc.lat : null, p_lon: loc ? loc.lon : null,
              p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '' });
            if (error) throw error;
            setIntent('');
            invite();
          } catch (e) { err.textContent = friendly(String(e && e.message || e)); btn.disabled = false; }
        } },
          field('Your first name', name, 'su-name'), field('Home name', home, 'su-home'),
          field('City, for weather', city, 'su-city'), cityList,
          el('label', { class: 'field field-toggle', for: 'su-pet' }, el('span', { text: 'We have a pet' }), hasPet), petBox,
          el('p', { class: 'hint', text: 'Smart lights (Govee, LIFX, Philips Hue, Alexa) can be connected later: tap the people in the top corner.' }),
          err, btn, el('button', { class: 'btn ghost', type: 'button', text: 'Back', onclick: choose }))));
    };

    const invite = async () => {
      const box = el('div', { class: 'join-code', text: '…' });
      s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
        el('h2', { class: 'auth-title', text: 'Invite your partner' }),
        el('p', { class: 'auth-sub', text: 'Send them this code. It works once and lasts 7 days. They tap "Join my partner with a code".' }),
        box, inviteButtons(() => box.dataset.code),
        el('p', { class: 'hint center', text: 'You can start now. You can make a new code any time by tapping the people in the top corner.' }),
        el('button', { class: 'btn ghost', type: 'button', text: 'Done', onclick: () => resolve('created') })));
      try { const { data, error } = await sb.rpc('make_join_code'); if (error) throw error; box.textContent = data; box.dataset.code = data; }
      catch (e) { box.textContent = 'Couldn\'t make a code. You can make one later.'; }
    };

    if (intent === 'join' || savedJoin()) join(); else if (intent === 'new') setup(); else choose();
  });
}
/** "Text the code" and "Copy invite link" buttons; code() returns the current code. */
function inviteButtons(code) {
  const link = () => location.origin + location.pathname + '?join=' + String(code() || '').replace(/[^A-Z0-9]/gi, '');
  const msg = () => `Join our Homebase! Open ${link()} and tap "Join my partner with a code". Code: ${code()}`;
  return el('div', { class: 'auth-form' },
    el('button', { class: 'btn primary', type: 'button', text: 'Text the code', onclick: async () => {
      if (!code()) return;
      try { if (navigator.share) { await navigator.share({ text: msg() }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
      location.href = 'sms:&body=' + encodeURIComponent(msg());
    } }),
    el('button', { class: 'btn', type: 'button', text: 'Copy invite link', onclick: async ev => {
      if (!code()) return;
      try { await navigator.clipboard.writeText(msg()); ev.target.textContent = 'Copied'; setTimeout(() => { ev.target.textContent = 'Copy invite link'; }, 1600); } catch (e) { /* fine */ }
    } }));
}

function showConnecting() {
  const s = screen();
  s.replaceChildren(el('div', { class: 'auth-card' }, brand(), el('p', { class: 'auth-sub', text: 'Connecting…' })));
}
function showOffline() {
  return new Promise(resolve => {
    const s = screen();
    s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
      el('p', { class: 'auth-sub', text: "Can't reach Homebase right now. Check your connection, then try again." }),
      el('button', { class: 'btn primary', type: 'button', text: 'Try again', onclick: () => resolve() })));
  });
}
const MEMBER_KEY = 'hb-member';
function cachedMember(uid) {
  try { const m = JSON.parse(localStorage.getItem(MEMBER_KEY) || 'null'); return m && m.user_id === uid ? m : null; } catch (e) { return null; }
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const isAuthError = e => e && (e.status === 401 || e.code === 'PGRST301' || e.code === 'PGRST303' || /jwt/i.test(String(e.message || '')));

/** Look up this person's household, riding out a slow network or an expired sign-in.
 *  Returns the member row, 'not-member', 'signed-out' or 'offline'. */
async function findMember() {
  const delays = [0, 600, 1200, 2500, 4000, 6000];
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await wait(delays[i]);
    if (i === 1) showConnecting();
    const { data, error } = await sb.from('members').select('user_id,household,name,color').eq('user_id', session.user.id).maybeSingle();
    if (data) { try { localStorage.setItem(MEMBER_KEY, JSON.stringify(data)); } catch (e) { /* fine */ } return data; }
    if (!error) return 'not-member';
    if (isAuthError(error)) {
      const r = await sb.auth.refreshSession();
      if (r.data && r.data.session) session = r.data.session;
      else if (r.error && !/fetch|network|load failed/i.test(String(r.error.message || r.error.name || ''))) return 'signed-out';
    }
  }
  return 'offline';
}

const ready = (async () => {
  const { data } = await sb.auth.getSession();
  session = data.session;
  for (;;) {
    if (!session) session = await showSignIn();
    const m = await findMember();
    if (m === 'not-member') { const r = await showNoHome(); if (r === 'signed-out') session = null; continue; }
    if (m === 'signed-out') { await sb.auth.signOut().catch(() => {}); session = null; continue; }
    if (m === 'offline') {
      const c = cachedMember(session.user.id);
      if (c) { member = c; household = c.household; break; }   // open with what we have; data syncs when back online
      await showOffline(); continue;
    }
    member = m; household = m.household; break;
  }
  hideScreen();
  await home.info().catch(() => null);
  // Keep the household's time zone current so timed alerts fire at local times.
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) await sb.from('households').update({ tz }).eq('id', household);
  } catch (e) { /* not critical */ }
  startRealtime();
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { try { localStorage.removeItem(MEMBER_KEY); localStorage.removeItem(HOME_KEY); } catch (e) { /* fine */ } idb.clear().finally(() => location.reload()); } });
  return true;
})();

/* ---------- document store (same shape as the artifact db API) ---------- */
const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
const collOf = p => p.slice(0, p.lastIndexOf('/'));
const idOf = p => p.slice(p.lastIndexOf('/') + 1);
function checkPath(p, even) {
  if (typeof p !== 'string' || !p) throw new TypeError('Path must be a non-empty string');
  const parts = p.split('/');
  if (parts.some(x => !SEG.test(x) || x === '.' || x === '..')) throw new TypeError('Invalid path: ' + p);
  if ((parts.length % 2 === 0) !== even) throw new TypeError(`Path needs an ${even ? 'even' : 'odd'} number of segments: ${p}`);
}
function newId() {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', b = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(b, x => a[x % a.length]).join('');
}
function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function mergeDeep(a, b) {
  if (!a || typeof a !== 'object' || Array.isArray(a) || !b || typeof b !== 'object' || Array.isArray(b)) return clone(b);
  const r = { ...a };
  for (const [k, v] of Object.entries(b)) {
    r[k] = v && typeof v === 'object' && !Array.isArray(v) && r[k] && typeof r[k] === 'object' && !Array.isArray(r[k]) ? mergeDeep(r[k], v) : clone(v);
  }
  return r;
}
function toErr(e) {
  const code = e && e.code, msg = String(e && (e.message || e) || 'error');
  if (code === '42501' || code === 'P0002' || /row-level security/i.test(msg)) return { code: 'invalid_argument', message: msg };
  if (code === '53100' || /disk|quota/i.test(msg)) return { code: 'quota_exceeded', message: msg };
  return { code: 'unavailable', message: msg };
}

/* An offline copy of each collection, so Homebase opens with your last data when there's no signal. */
const idb = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('homebase', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('colls');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction('colls', mode); const out = fn(t.objectStore('colls')); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); };
  return {
    get: k => tx('readonly', st => st.get(k)).catch(() => null),
    put: (k, v) => tx('readwrite', st => st.put(v, k)).catch(() => {}),
    clear: () => tx('readwrite', st => st.clear()).catch(() => {}),
  };
})();
const saveTimers = new Map();
function persist(c) {
  clearTimeout(saveTimers.get(c));
  saveTimers.set(c, setTimeout(() => { const e = cache.get(c); if (e && household) idb.put(household + '|' + c, { v: 2, since: e.since || null, docs: [...e.docs] }); }, 400));
}
let offline = false;

const cache = new Map();      // collection path -> { docs: Map(path -> data), loaded: Promise }
const listeners = new Set();  // { coll, run }

/* Loading strategy: show the saved copy instantly, then download only what changed since the last sync
   (rows whose updated_at is newer), plus a cheap list of paths to notice deletions. */
async function pageRows(c, cols, since) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from('docs').select(cols).eq('household', household).eq('coll', c);
    if (since) q = q.gte('updated_at', since);
    const { data, error } = await q.order('path').range(from, from + 999);
    if (error) throw toErr(error);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
const syncing = new Map();
function syncColl(c) {
  if (syncing.has(c)) return syncing.get(c);
  const run = (async () => {
    const e = cache.get(c); if (!e) return;
    const changed = await pageRows(c, 'path,data,updated_at', e.since || null);
    let since = e.since || '';
    if (!e.since) e.docs = new Map();
    for (const r of changed) { e.docs.set(r.path, r.data); if (r.updated_at > since) since = r.updated_at; }
    if (e.since) {   // notice anything deleted since last time, and fetch anything this phone has never seen
      const live = new Set((await pageRows(c, 'path', null)).map(r => r.path));
      for (const path of [...e.docs.keys()]) if (!live.has(path)) e.docs.delete(path);
      const missing = [...live].filter(path => !e.docs.has(path));
      for (let i = 0; i < missing.length; i += 100) {
        const { data, error } = await sb.from('docs').select('path,data,updated_at').eq('household', household).in('path', missing.slice(i, i + 100));
        if (error) throw toErr(error);
        for (const r of data) { e.docs.set(r.path, r.data); if (r.updated_at > since) since = r.updated_at; }
      }
    }
    e.since = since || e.since || null;
    offline = false; notify(c); persist(c);
  })();
  syncing.set(c, run);
  run.finally(() => syncing.delete(c));
  return run;
}
function loadColl(c) {
  let e = cache.get(c);
  if (e) return e.loaded;
  e = { docs: new Map(), since: null };
  cache.set(c, e);
  e.loaded = (async () => {
    const saved = await idb.get(household + '|' + c);
    if (saved) {
      const docs = Array.isArray(saved) ? saved : saved.docs;          // older copies were a bare list
      e.docs = new Map(docs); e.since = Array.isArray(saved) ? null : saved.since;
      syncColl(c).catch(() => { offline = true; notify(c); });          // open instantly, catch up in the background
      return;
    }
    await syncColl(c);
  })();
  e.loaded.catch(() => cache.delete(c));
  return e.loaded;
}
let lastReload = 0;
function reloadAll() {
  if (Date.now() - lastReload < 4000) return;
  lastReload = Date.now();
  for (const c of cache.keys()) syncColl(c).catch(() => { offline = true; notify(c); });
}

const pending = new Set(); let queued = false;
function notify(c) {
  pending.add(c);
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    const cs = new Set(pending); pending.clear();
    for (const l of [...listeners]) if (cs.has(l.coll)) l.run();
  });
}

let channel = null;
function startRealtime() {
  if (channel) return;
  channel = sb.channel('docs-' + household)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: 'household=eq.' + household }, p => {
      const row = (p.new && p.new.path) ? p.new : p.old;
      if (!row || !row.path) return;
      const c = row.coll || collOf(row.path), e = cache.get(c);
      if (!e) return;
      if (p.eventType === 'DELETE') e.docs.delete(row.path); else e.docs.set(row.path, p.new.data);
      notify(c); persist(c);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: 'household=eq.' + household }, () => { membersAt = 0; })
    .subscribe();
  // Phones pause pages in the background; catch up on anything missed when Homebase comes back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reloadAll(); });
  window.addEventListener('online', reloadAll);
}

const meta = { fromCache: false, hasPendingWrites: false };
const dsnap = (path, data) => ({ id: idOf(path), exists: data !== undefined, data: () => data, metadata: meta });

function cmp(x, op, v) {
  switch (op) {
    case '==': return x === v;
    case '!=': return x !== v;
    case '<': return x !== undefined && x < v;
    case '<=': return x !== undefined && x <= v;
    case '>': return x !== undefined && x > v;
    case '>=': return x !== undefined && x >= v;
    case 'in': return Array.isArray(v) && v.includes(x);
    case 'not-in': return Array.isArray(v) && !v.includes(x);
    case 'array-contains': return Array.isArray(x) && x.includes(v);
    default: throw new TypeError('Unsupported operator ' + op);
  }
}

class Query {
  constructor(coll, f = [], o = null, l = 0) { this.coll = coll; this.f = f; this.o = o; this.l = l; }
  where(field, op, value) { return new Query(this.coll, [...this.f, [field, op, value]], this.o, this.l); }
  orderBy(field, dir = 'asc') { return new Query(this.coll, this.f, [field, dir], this.l); }
  limit(n) { return new Query(this.coll, this.f, this.o, n); }
  _eval() {
    const e = cache.get(this.coll);
    let rows = e ? [...e.docs].map(([path, data]) => ({ path, data })) : [];
    rows = rows.filter(r => this.f.every(([k, op, v]) => cmp(r.data ? r.data[k] : undefined, op, v)));
    if (this.o) {
      const [k, dir] = this.o;
      rows.sort((a, b) => {
        const x = a.data ? a.data[k] : undefined, y = b.data ? b.data[k] : undefined;
        if (x === undefined && y === undefined) return 0;
        if (x === undefined) return 1;
        if (y === undefined) return -1;
        const r = x < y ? -1 : x > y ? 1 : 0;
        return dir === 'desc' ? -r : r;
      });
    } else rows.sort((a, b) => (idOf(a.path) < idOf(b.path) ? -1 : 1));
    if (this.l) rows = rows.slice(0, this.l);
    const docs = rows.map(r => dsnap(r.path, r.data));
    return { docs, size: docs.length, empty: !docs.length, metadata: meta, docChanges: () => [] };
  }
  async get() { await ready; await loadColl(this.coll); return this._eval(); }
  onSnapshot(next, error) {
    let dead = false;
    const l = { coll: this.coll, run: () => { if (!dead) { try { next(this._eval()); } catch (e) { console.error(e); } } } };
    ready.then(() => loadColl(this.coll)).then(() => { if (dead) return; listeners.add(l); l.run(); },
      e => { if (!dead && error) error(e && e.code ? e : toErr(e)); });
    return () => { dead = true; listeners.delete(l); };
  }
}

class Collection extends Query {
  constructor(path) { checkPath(path, false); super(path); this.path = path; }
  doc(id) { return new DocRef(this.path + '/' + (id == null ? newId() : id)); }
  async add(data) { const r = this.doc(); await r.set(data); return r; }
}

class DocRef {
  constructor(path) { checkPath(path, true); this.path = path; this.id = idOf(path); this.coll = collOf(path); }
  collection(sub) { return new Collection(this.path + '/' + sub); }
  async get() { await ready; await loadColl(this.coll); return dsnap(this.path, cache.get(this.coll).docs.get(this.path)); }
  async _write(local, remote) {
    await ready;
    await loadColl(this.coll).catch(() => {});
    const e = cache.get(this.coll), before = e ? e.docs.get(this.path) : undefined;
    if (e) { local(e); notify(this.coll); persist(this.coll); }
    try { await remote(); }
    catch (err) {
      if (e) { if (before === undefined) e.docs.delete(this.path); else e.docs.set(this.path, before); notify(this.coll); persist(this.coll); }
      throw toErr(err);
    }
  }
  set(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return Promise.reject({ code: 'invalid_argument', message: 'Document body must be an object' });
    const body = clone(data);
    return this._write(e => e.docs.set(this.path, body), async () => {
      const { error } = await sb.rpc('doc_set', { p_path: this.path, p_data: body }); if (error) throw error;
    });
  }
  update(patch) {
    const body = clone(patch);
    return this._write(e => { const cur = e.docs.get(this.path); if (cur !== undefined) e.docs.set(this.path, mergeDeep(cur, body)); },
      async () => { const { error } = await sb.rpc('doc_update', { p_path: this.path, p_patch: body }); if (error) throw error; });
  }
  delete() {
    return this._write(e => e.docs.delete(this.path), async () => {
      const { error } = await sb.rpc('doc_delete', { p_path: this.path }); if (error) throw error;
    });
  }
  onSnapshot(next, error) {
    let dead = false;
    const l = { coll: this.coll, run: () => { if (!dead) { try { next(dsnap(this.path, cache.get(this.coll).docs.get(this.path))); } catch (e) { console.error(e); } } } };
    ready.then(() => loadColl(this.coll)).then(() => { if (dead) return; listeners.add(l); l.run(); },
      e => { if (!dead && error) error(e && e.code ? e : toErr(e)); });
    return () => { dead = true; listeners.delete(l); };
  }
  async acquire() { return { acquired: true }; }
}

const db = Object.freeze({ doc: p => new DocRef(p), collection: p => new Collection(p) });

/* ---------- people ---------- */
let membersAt = 0, membersList = [];
async function loadMembers() {
  if (Date.now() - membersAt < 60000) return membersList;
  const { data } = await sb.from('members').select('user_id,name,color').eq('household', household);
  if (data) { membersList = data; membersAt = Date.now(); }
  return membersList;
}
function avatar(name, color) {
  const ini = (name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/><text x="32" y="41" font-family="system-ui,sans-serif" font-size="26" font-weight="600" fill="#fff" text-anchor="middle">${ini.replace(/[<&"]/g, '')}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
const user = Object.freeze({
  async isOwner() { return false; },
  async canEdit() { return true; },
  async can(name) { await ready; return name === 'data.write'; },
  async id() { await ready; return session.user.id; },
  async name() { await ready; return member.name || ''; },
  async email() { await ready; return session.user.email || null; },
  async me() {
    await ready;
    const color = /^#[0-9a-fA-F]{6}$/.test(member.color) ? member.color : '#0E7469';
    return { id: session.user.id, name: member.name || '', avatarUrl: avatar(member.name, color), color, email: session.user.email || null, isOwner: false, canEdit: true };
  },
  async avatarUrl() { const m = await this.me(); return m.avatarUrl; },
  async profiles(ids) {
    await ready;
    const list = await loadMembers(), out = {};
    for (const id of [...new Set([].concat(ids || []))]) {
      const m = list.find(x => x.user_id === id);
      const color = m && /^#[0-9a-fA-F]{6}$/.test(m.color) ? m.color : '#7A8A87';
      out[id] = { id, name: (m && m.name) || '', avatarUrl: avatar(m && m.name, color), color, email: null, isMe: id === session.user.id, guest: false, roles: null };
    }
    return out;
  },
  async search() { return []; },
});

/* ---------- Claude (only when an API key is set up; off by default) ---------- */
function blobToJpeg(blob, max = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => {
      const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject({ code: 'invalid_request', message: 'Image could not be read' }); };
    img.src = url;
  });
}
async function askClaude(input, opts = {}) {
  await ready;
  const prompt = typeof input === 'string' ? input : (input || []).map(t => t.content).join('\n\n');
  const images = [];
  for (const b of opts.images || []) images.push({ media_type: 'image/jpeg', data: await blobToJpeg(b) });
  const { data, error } = await sb.functions.invoke('claude', { body: { prompt, images, tier: opts.modelTier || 'default' } });
  if (error) {
    let code = 'upstream_error';
    try { const j = await error.context.json(); if (j && j.code) code = j.code; } catch (e) { /* keep default */ }
    throw { code, message: String(error.message || error) };
  }
  return String((data && data.text) || '');
}
function parseJson(text) {
  try { return JSON.parse(text); } catch (e) { /* try the looser forms below */ }
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (e) { /* keep looking */ } }
  const a = text.search(/[[{]/), z = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (a >= 0 && z > a) { try { return JSON.parse(text.slice(a, z + 1)); } catch (e) { /* fall through */ } }
  throw { code: 'invalid_json', message: 'Reply was not JSON', text };
}
const sample = Object.assign(async (input, opts) => ({ text: await askClaude(input, opts), truncated: false }), {
  json: async (input, opts) => parseJson(await askClaude(input, opts)),
  limits: async () => ({ maxPromptBytes: 200000, images: { maxCount: 1, maxInputBytes: 20e6, mediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] } }),
});

/* ---------- push alerts ---------- */
function b64ToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4), raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
let swReg = null;
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(r => { swReg = r; }).catch(e => console.warn('Service worker failed', e));
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const push = {
  /** 'unsupported' | 'install' (iPhone: add to Home Screen first) | 'blocked' | 'off' | 'on' */
  async status() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    if (ios && !isStandalone()) return 'install';
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    const reg = swReg || await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 4000))]);
    if (!reg) return 'unsupported';
    const sub = await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  },
  /** Call straight from a tap: iPhones only show the permission prompt for a tap. */
  async enable() {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied' ? 'blocked' : 'dismissed');
    await ready;
    const reg = swReg || await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(CFG.vapidPublicKey) });
    const j = sub.toJSON();
    const { error } = await sb.from('push_subs').upsert({ endpoint: j.endpoint, user_id: session.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
    if (error) throw error;
  },
  async disable() {
    const reg = swReg || await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await sb.from('push_subs').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
  },
  async test() {
    await ready;
    const { error } = await sb.functions.invoke('notify', { body: { type: 'test' } });
    if (error) throw error;
  },
};

/* ---------- full-quality photos (private Supabase Storage bucket) ---------- */
const urlCache = new Map();
const photos = {
  /** Upload a JPEG blob; returns the stored path, inside this household's own folder. */
  async upload(name, blob) {
    await ready;
    const path = `${household}/${name}`;
    const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: true, cacheControl: '31536000' });
    if (error) throw toErr(error);
    return path;
  },
  /** A short-lived private link to view a stored photo. */
  async url(path) {
    await ready;
    const hit = urlCache.get(path);
    if (hit && hit.until > Date.now()) return hit.url;
    const { data, error } = await sb.storage.from('photos').createSignedUrl(path, 3600);
    if (error) throw toErr(error);
    urlCache.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60000 });
    return data.signedUrl;
  },
  async remove(path) { await ready; await sb.storage.from('photos').remove([path]); urlCache.delete(path); },
};

/* ---------- private links for iPhone Calendar and Siri ---------- */
const links = {
  async get() {
    await ready;
    const { data, error } = await sb.rpc('my_tokens');
    if (error) throw toErr(error);
    const t = Array.isArray(data) ? data[0] : data;
    const base = CFG.supabaseUrl.replace(/\/$/, '') + '/functions/v1/';
    return { calendar: base.replace(/^https:/, 'webcal:') + 'ics?t=' + t.cal, calendarHttps: base + 'ics?t=' + t.cal, quick: base + 'quick?t=' + t.quick };
  },
  async reset() { await ready; const { error } = await sb.rpc('reset_my_tokens'); if (error) throw toErr(error); return this.get(); },
};

/* ---------- weather location for the morning summary ---------- */
const weather = {
  async get() { await ready; const { data } = await sb.from('households').select('place,lat,lon').eq('id', household).maybeSingle(); return data || {}; },
  async search(q) {
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=' + encodeURIComponent(q));
    const j = await r.json();
    return (j.results || []).map(x => ({ place: [x.name, x.admin1, x.country_code === 'US' ? '' : x.country].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude }));
  },
  async set(loc) { await ready; const { error } = await sb.from('households').update(loc).eq('id', household); if (error) throw toErr(error); },
};


/* ---------- this home: name, pet, people, invite and reset codes, host tools ---------- */
const HOME_KEY = 'hb-home';
let homeInfo = (() => { try { return JSON.parse(localStorage.getItem(HOME_KEY) || 'null'); } catch (e) { return null; } })();
const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw toErr(error); return data; };
const home = {
  /** The cached copy (may be null before the first load). */
  current: () => homeInfo,
  async info() {
    const [h, ms, host] = await Promise.all([
      sb.from('households').select('id,name,has_pet,pet_name,pet_kind,lights_mode').eq('id', household).maybeSingle(),
      sb.from('members').select('user_id,name,color').eq('household', household),
      sb.rpc('is_site_admin')]);
    if (!h.data) return homeInfo;
    homeInfo = { ...h.data, members: ms.data || [], isHost: host.data === true, me: session.user.id, email: session.user.email };
    try { localStorage.setItem(HOME_KEY, JSON.stringify(homeInfo)); } catch (e) { /* fine */ }
    return homeInfo;
  },
  async update(fields) {
    await ready;
    const ok = ['name', 'has_pet', 'pet_name', 'pet_kind'], row = {};
    for (const k of ok) if (k in fields) row[k] = fields[k];
    const { error } = await sb.from('households').update(row).eq('id', household);
    if (error) throw toErr(error);
    return this.info();
  },
  inviteCode: async () => { await ready; return rpc('make_join_code'); },
  /** A 6-digit code someone types on "Forgot password". By person (your partner) or, for the host, by email. */
  resetCode: async (userId, email) => { await ready; return rpc('make_reset_code', userId ? { p_user: userId } : { p_email: email }); },
  hostHomes: async () => { await ready; return rpc('host_homes'); },
  /** Read (allow omitted) or set whether new people can start homes. */
  hostAllowNew: async allow => { await ready; return rpc('host_settings', { p_allow: allow == null ? null : !!allow }); },
  async leave() {
    await ready; await rpc('leave_home');
    try { localStorage.removeItem(HOME_KEY); localStorage.removeItem(MEMBER_KEY); } catch (e) { /* fine */ }
    await idb.clear(); location.reload();
  },
  inviteButtons: code => inviteButtons(code),
};

/* ---------- what the app sees ---------- */
const spaces = { db, user, sample: CFG.aiEnabled ? sample : null };
window.claude = Object.freeze({ use: name => ready.then(() => spaces[name] || null) });
window.homebase = Object.freeze({ push, photos, links, weather, home, signOut: () => sb.auth.signOut(), isStandalone, client: sb, isOffline: () => offline, ready });
})();
