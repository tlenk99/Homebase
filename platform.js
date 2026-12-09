/* Homebase platform layer.
 * The app was first built as a claude.ai artifact and talks to `window.claude.use("db" | "user" | "sample")`.
 * This file provides that same API on top of Supabase, plus sign-in and push alerts,
 * so the app code itself barely changes. */
(() => {
'use strict';
const CFG = window.HOMEBASE_CONFIG || {};
/* The demo (?demo) runs on made-up data in this browser only, with its own storage names. */
const DEMO = !!window.HB_DEMO;
/* The owner's own copy of the app (config ownApp) keeps its own storage names, and has no sign-up: one home only. */
const OWN = !!CFG.ownApp;
const NS = DEMO ? 'hbd-' : (CFG.storagePrefix || 'hbf-');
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

/* ---------- the getting-started video (kept in the app's own files) ---------- */
function showVideo() {
  if (document.getElementById('hb-video')) return;
  const v = el('video', { src: 'video/getting-started.mp4', poster: 'video/getting-started.jpg', controls: true, playsinline: true, autoplay: true, preload: 'auto' });
  v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
  const close = () => { try { v.pause(); } catch (e) { /* fine */ } wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  const wrap = el('div', { class: 'hb-video', id: 'hb-video', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How Homebase works' },
    el('button', { class: 'hb-video-x', type: 'button', 'aria-label': 'Close video', text: '\u2715', onclick: close }), v);
  wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(wrap);
  v.play().catch(() => { /* they can tap play */ });
}
function videoCard() {
  return el('button', { class: 'vid-card', type: 'button', onclick: showVideo },
    el('span', { class: 'vid-thumb' }, el('img', { src: 'video/getting-started.jpg', alt: '' }), el('span', { class: 'vid-play', 'aria-hidden': 'true' }), el('span', { class: 'vid-len', text: '1:29' })),
    el('span', { class: 'vid-txt' }, el('b', { text: 'Watch how it works' }), el('span', { text: 'Making a home, adding it to your phone, and your first day' })));
}

/* ---------- welcome, sign in, create an account ---------- */
// What a new person said they're here to do: start a new home or join their partner's.
const INTENT_KEY = NS + 'intent';
const setIntent = v => { try { v ? localStorage.setItem(INTENT_KEY, v) : localStorage.removeItem(INTENT_KEY); } catch (e) { /* fine */ } };
const getIntent = () => { try { return localStorage.getItem(INTENT_KEY) || ''; } catch (e) { return ''; } };
// An invite link looks like …/Homebase/?join=K7Q4MX
const urlJoin = (() => { try { const c = new URLSearchParams(location.search).get('join'); return c ? c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) : ''; } catch (e) { return ''; } })();
if (urlJoin) { setIntent('join'); try { localStorage.setItem(NS + 'join', urlJoin); history.replaceState(null, '', location.pathname); } catch (e) { /* fine */ } }
const savedJoin = () => { try { return localStorage.getItem(NS + 'join') || ''; } catch (e) { return ''; } };
const field = (label, input, id) => el('label', { class: 'field', for: id }, el('span', { class: 'field-label', text: label }), input);
const friendly = m => /invalid login/i.test(m) ? 'That email and password don\'t match. Try again.' :
  /already registered|already been registered/i.test(m) ? 'That email already has an account. Sign in instead.' :
  /fetch|network|load failed/i.test(m) ? 'Can\'t reach Homebase. Check your connection and try again.' : m;

function showSignIn(message) {
  return new Promise(resolve => {
    // Someone who's been here before goes straight to sign in; a newcomer sees the welcome screen.
    let mode = message || OWN ? 'in' : getIntent() ? 'up' : (() => { try { return localStorage.getItem(NS + 'been-here') ? 'in' : 'welcome'; } catch (e) { return 'welcome'; } })();
    const s = screen();
    const render = () => {
      if (mode === 'welcome') {
        s.replaceChildren(el('div', { class: 'auth-card' }, brand(),
          el('p', { class: 'auth-sub', text: 'One place for the two of you: calendar, lists, bills, notes, date nights and more.' }),
          videoCard(),
          el('button', { class: 'btn primary big', type: 'button', text: 'Start a new home', onclick: () => { setIntent('new'); mode = 'up'; render(); } }),
          el('button', { class: 'btn big', type: 'button', text: 'Join my partner with a code', onclick: () => { setIntent('join'); mode = 'up'; render(); } }),
          el('p', { class: 'auth-sub center' }, 'Already have an account? ', el('button', { class: 'linkbtn', type: 'button', text: 'Sign in', onclick: () => { mode = 'in'; render(); } })),
          el('p', { class: 'hint center', text: 'Each home is private. Other homes can\'t see your stuff.' })));
        maybeShowInstall();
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
            // The account function makes the account ready to use (no confirmation email), then we sign in.
            const r = await fetch(CFG.supabaseUrl + '/functions/v1/account', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'signup', email: email.value.trim(), password: pass.value, name: name.value.trim() }) });
            const j = await r.json().catch(() => ({}));
            if (!r.ok || !j.ok) throw new Error(j.error || 'Couldn\'t make the account. Try again.');
            const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
            if (error) throw error;
            try { localStorage.setItem(NS + 'been-here', '1'); } catch (e) { /* fine */ }
            resolve(data.session);
          } else {
            const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
            if (error) throw error;
            try { localStorage.setItem(NS + 'been-here', '1'); } catch (e) { /* fine */ }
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
        OWN ? null : el('button', { class: 'btn ghost', type: 'button', text: mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in',
          onclick: () => { if (mode === 'in') { mode = 'welcome'; } else { mode = 'in'; } message = ''; render(); } }));
      const sub = mode === 'in' ? 'Sign in to your home.' :
        intent === 'join' ? 'Make your account. Next you\'ll enter the code your partner sent.' :
        intent === 'new' ? 'Make your account. Next you\'ll set up your home.' : 'Make your account.';
      s.replaceChildren(el('div', { class: 'auth-card' }, brand(), el('p', { class: 'auth-sub', text: sub }), form));
    };
    render();
  });
}

/* ---------- Add to Home Screen helper (iPhone and iPad, before the account is made) ----------
   The Home Screen app keeps its own sign-in and is the only place alerts work, so newcomers add it first. */
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function maybeShowInstall() {
  if (DEMO || !isIOS() || isStandalone()) return;
  try { if (localStorage.getItem(NS + 'a2hs-skip')) return; } catch (e) { /* fine */ }
  if (document.getElementById('a2hs')) return;
  const notSafari = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(navigator.userAgent);
  const share = () => { const sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.setAttribute('viewBox', '0 0 24 24'); sv.setAttribute('class', 'share'); sv.setAttribute('aria-hidden', 'true');
    sv.innerHTML = '<path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'; return sv; };
  const menu = () => { const sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.setAttribute('viewBox', '0 0 24 24'); sv.setAttribute('class', 'menu'); sv.setAttribute('aria-hidden', 'true');
    sv.innerHTML = '<path d="M5 7h14M5 12h14M5 17h9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'; return sv; };
  const close = () => { try { localStorage.setItem(NS + 'a2hs-skip', '1'); } catch (e) { /* fine */ } wrap.remove(); arrow.remove(); };
  const step = (n, ...kids) => el('li', null, el('span', { class: 'n', text: String(n) }), el('span', null, ...kids));
  const steps = notSafari
    ? [step(1, 'Copy this page\'s address and open it in ', el('b', { text: 'Safari' })), step(2, 'Tap ', el('b', { text: 'Share' }), ' ', share(), ', then ', el('b', { text: 'Add to Home Screen' })), step(3, 'Tap ', el('b', { text: 'Add' }), ', then open Homebase from your Home Screen')]
    : [step(1, 'Tap ', menu(), ' (three lines) or ', el('b', { text: '\u2022\u2022\u2022' }), ' in Safari\u2019s address bar, then ', el('b', { text: 'Share' }), ' ', share(), ' (older iPhones: just tap Share)'), step(2, 'Scroll down, tap ', el('b', { text: 'Add to Home Screen' })), step(3, 'Tap ', el('b', { text: 'Add' }), ', then open Homebase from your Home Screen')];
  const wrap = el('div', { class: 'a2hs', id: 'a2hs', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'a2hs-t' },
    el('div', { class: 'a2hs-card' },
      el('h2', { id: 'a2hs-t', text: 'First, put Homebase on your Home Screen' }),
      el('p', { class: 'auth-sub', text: 'Alerts only work from there, and it signs in on its own, so do this before making your account.' }),
      el('ol', null, steps),
      el('div', { class: 'a2hs-foot' }, el('button', { class: 'btn ghost', type: 'button', text: 'Skip for now', onclick: close }))));
  const arrow = el('div', { class: 'a2hs-arrow', 'aria-hidden': 'true', text: '\u2193' });
  document.body.append(wrap); if (!notSafari) document.body.append(arrow);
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
            setIntent(''); try { localStorage.removeItem(NS + 'join'); } catch (e) { /* fine */ }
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
      let solo = null;   // nothing picked yet: people choose "Me and a partner" or "Just me" themselves
      const whoRow = el('div', { class: 'seg', role: 'group', 'aria-label': 'Who is this home for' });
      const paintWho = () => whoRow.replaceChildren(...[[false, 'Me and a partner'], [true, 'Just me']].map(([k, l]) =>
        el('button', { type: 'button', class: k === solo ? 'on' : '', 'aria-pressed': k === solo ? 'true' : 'false', text: l, onclick: () => { solo = k; paintWho(); } })));
      paintWho();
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
            if (solo === null) throw new Error('Choose who this home is for: "Me and a partner" or "Just me".');
            if (hasPet.checked && !petName.value.trim()) throw new Error('Add your pet\'s name, or turn the pet switch off.');
            if (!loc && city.value.trim().length >= 3) { try { loc = (await weather.search(city.value.trim()))[0] || null; } catch (e) { /* optional */ } }
            const { data, error } = await sb.rpc('create_home', { p_home: home.value.trim(), p_name: name.value.trim(), p_has_pet: hasPet.checked,
              p_pet_name: petName.value.trim(), p_pet_kind: kind, p_place: loc ? loc.place : '', p_lat: loc ? loc.lat : null, p_lon: loc ? loc.lon : null,
              p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '' });
            if (error) throw error;
            setIntent('');
            if (solo) {
              const r = await sb.from('households').update({ solo: true }).eq('id', data);
              if (r.error) throw r.error;
            }
            pick(data, hasPet.checked, () => { if (solo) resolve('created'); else invite(); });
          } catch (e) { err.textContent = friendly(String(e && e.message || e)); btn.disabled = false; }
        } },
          field('Your first name', name, 'su-name'),
          el('div', { class: 'field' }, el('span', { class: 'field-label', text: 'Who is this home for?' }), whoRow,
            el('span', { class: 'hint', text: '"Just me" hides partner things like date nights, check-ins and invites. You can change it later.' })),
          field('Home name', home, 'su-home'),
          field('City, for weather', city, 'su-city'), cityList,
          el('label', { class: 'field field-toggle', for: 'su-pet' }, el('span', { text: 'We have a pet' }), hasPet), petBox,
          el('p', { class: 'hint', text: 'Smart lights (Govee, LIFX, Alexa) can be connected later in the Lights tab.' }),
          err, btn, el('button', { class: 'btn ghost', type: 'button', text: 'Back', onclick: choose }))));
    };

    // "What do you want Homebase for?": only the picks show up; the rest can be turned on later in Home & account.
    const pick = (hh, pet, next) => {
      const ICON = { check: '<path d="M5 12l4 4 10-10"/>', cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', list: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/>',
        cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M3 4h2l2.4 11h10.2L20 8H6.2"/>', bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
        paw: '<circle cx="5.5" cy="10.5" r="2"/><circle cx="9.5" cy="5.5" r="2"/><circle cx="14.5" cy="5.5" r="2"/><circle cx="18.5" cy="10.5" r="2"/><path d="M12 12c-3 0-6 3.6-6 6.2a2.4 2.4 0 0 0 3.4 2.2c1.7-.7 3.5-.7 5.2 0a2.4 2.4 0 0 0 3.4-2.2C18 15.6 15 12 12 12z"/>',
        bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>' };
      const OPTS = [['calendar', 'Calendar', 'Events and work shifts', 'cal'], ['lists', 'To-do and chores', 'Repeating jobs', 'list'], ['groceries', 'Groceries', 'Learns your usuals', 'cart'],
        ['bills', 'Bills', 'Due dates, autopay', 'bill'], ['pet', 'Pet', 'Walks and feedings', 'paw'], ['lights', 'Lights', 'Govee, LIFX, Hue, Alexa', 'bulb'], ['habits', 'Habits and mood', 'Private to each of you', 'check']];
      const on = new Set(['calendar', 'lists', 'groceries', 'bills', 'lights', 'habits']); if (pet) on.add('pet');
      const grid = el('div', { class: 'pick-grid' }), err = el('p', { class: 'auth-err', role: 'alert' });
      const btn = el('button', { class: 'btn primary big', type: 'button' });
      const paint = () => {
        grid.replaceChildren(...OPTS.map(([k, t, d, ic]) => {
          const locked = k === 'calendar' || (k === 'pet' && !pet);
          const b = el('button', { type: 'button', class: 'pick' + (on.has(k) ? ' on' : ''), 'aria-pressed': on.has(k) ? 'true' : 'false', disabled: locked && k === 'pet' ? true : null,
            onclick: () => { if (k === 'calendar') return; if (on.has(k)) on.delete(k); else on.add(k); paint(); } },
            el('span', { class: 'pick-ic' }), el('b', { text: t }), el('small', { text: k === 'calendar' ? 'Always on' : k === 'pet' && !pet ? 'Turn on "We have a pet" to add one' : d }));
          b.firstChild.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[ic] + '</svg>';
          return b; }));
        btn.textContent = `Next · ${on.size} picked`;
      };
      btn.addEventListener('click', async () => {
        btn.disabled = true; err.textContent = '';
        const features = ['lists', 'groceries', 'bills', 'lights', 'habits'].filter(k => !on.has(k));
        try {
          const r = await sb.from('households').update(pet && !on.has('pet') ? { features, has_pet: false } : { features }).eq('id', hh);
          if (r.error) throw r.error;
          next();
        } catch (e) { err.textContent = friendly(String(e && e.message || e)); btn.disabled = false; }
      });
      paint();
      s.replaceChildren(el('div', { class: 'auth-card' },
        el('h2', { class: 'auth-title', style: 'font-size:28px;line-height:1.15', text: 'What do you want Homebase for?' }),
        el('p', { class: 'auth-sub', text: 'Pick as many as you like. Only these show up, and you can change them anytime in Home & account.' }),
        grid, err, btn));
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
const MEMBER_KEY = NS + 'member';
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
    const { data, error } = await memberRows(q => q.eq('user_id', session.user.id).maybeSingle(), ',household');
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
    const r = indexedDB.open(CFG.offlineDb || 'homebase-friends', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('colls');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction('colls', mode); const out = fn(t.objectStore('colls')); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); };
  if (DEMO) return { get: async () => null, put: async () => {}, clear: async () => {} };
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
      // Deletes can't be filtered by home on the server, so drop any that belong to another home.
      if (row.household && row.household !== household) return;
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
  const { data } = await memberRows(q => q.eq('household', household));
  if (data) { membersList = data; membersAt = Date.now(); }
  return membersList;
}
/** members rows with the photo column, or without it on a database that doesn't have it yet. */
async function memberRows(filter, extra = '') {
  const r = await filter(sb.from('members').select('user_id,name,color,photo' + extra));
  return r.error && /photo/.test(r.error.message || '') ? filter(sb.from('members').select('user_id,name,color' + extra)) : r;
}
/** A short-lived private link to someone's profile photo (photos live in the home's own private folder). */
async function photoLink(path) { if (!path) return null; try { return await photos.url(path); } catch (e) { return null; } }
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
    const photoUrl = await photoLink(member.photo);
    return { id: session.user.id, name: member.name || '', avatarUrl: photoUrl || avatar(member.name, color), photoUrl, color, email: session.user.email || null, isOwner: false, canEdit: true };
  },
  async avatarUrl() { const m = await this.me(); return m.avatarUrl; },
  async profiles(ids) {
    await ready;
    const list = await loadMembers(), out = {};
    for (const id of [...new Set([].concat(ids || []))]) {
      const m = list.find(x => x.user_id === id);
      const color = m && /^#[0-9a-fA-F]{6}$/.test(m.color) ? m.color : '#7A8A87';
      const photoUrl = m && m.photo ? await photoLink(m.photo) : null;
      out[id] = { id, name: (m && m.name) || '', avatarUrl: photoUrl || avatar(m && m.name, color), photoUrl, photo: (m && m.photo) || null, color, email: null, isMe: id === session.user.id, guest: false, roles: null };
    }
    return out;
  },
  /** Everyone in this home, with their color and photo path. */
  async people() { await ready; membersAt = 0; return loadMembers(); },
  /** Change my own color and/or profile photo. A photo is a JPEG blob; photo: null removes it. */
  async setLook({ color, photo }) {
    await ready;
    const row = {}, old = member.photo || (membersList.find(x => x.user_id === session.user.id) || {}).photo || null;
    if (color != null) { if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw { code: 'invalid_argument', message: 'Pick one of the colors.' }; row.color = color; }
    if (photo instanceof Blob) row.photo = await photos.upload(`people/${session.user.id}-${Date.now()}.jpg`, photo);
    else if (photo === null) row.photo = null;
    if (!Object.keys(row).length) return;
    const { error } = await sb.from('members').update(row).eq('user_id', session.user.id);
    if (error) {
      if (row.photo) photos.remove(row.photo).catch(() => {});
      throw /duplicate|unique/i.test(error.message || '') ? { code: 'already_exists', message: 'Someone else in your home has that color. Pick another.' } : toErr(error);
    }
    Object.assign(member, row); membersAt = 0;
    if ('photo' in row && old && old !== row.photo) photos.remove(old).catch(() => {});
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
if ('serviceWorker' in navigator && !DEMO) {
  navigator.serviceWorker.register('sw.js').then(r => { swReg = r; }).catch(e => console.warn('Service worker failed', e));
  // Updates: look for a new version whenever the app comes back to the screen, and if one takes over
  // in the first seconds after opening, reload once so the newest version shows right away.
  const swBoot = Date.now(), swHad = !!navigator.serviceWorker.controller; let swReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swHad && !swReloaded && Date.now() - swBoot < 15000) { swReloaded = true; location.reload(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && swReg) swReg.update().catch(() => {}); });
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const push = {
  /** 'unsupported' | 'install' (iPhone: add to Home Screen first) | 'blocked' | 'off' | 'on' */
  async status() {
    if (DEMO) return 'unsupported';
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
    if (!sub) {
      const key = CFG.vapidPublicKey || (await sb.rpc('vapid_public_key')).data;
      if (!key) throw new Error('Alerts aren\'t ready yet. Try again in a minute.');
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    }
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

/** Every stored photo in this home (memories), removed in batches. */
async function removeAllPhotos() {
  const bucket = sb.storage.from('photos');
  for (const dir of ['memories', '']) {
    const prefix = dir ? `${household}/${dir}` : `${household}`;
    for (let round = 0; round < 50; round++) {
      const { data, error } = await bucket.list(prefix, { limit: 100 });
      if (error) throw toErr(error);
      const files = (data || []).filter(f => f.id).map(f => `${prefix}/${f.name}`);
      if (!files.length) break;
      const { error: e2 } = await bucket.remove(files);
      if (e2) throw toErr(e2);
    }
  }
}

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
const HOME_KEY = NS + 'home';
let homeInfo = (() => { try { return JSON.parse(localStorage.getItem(HOME_KEY) || 'null'); } catch (e) { return null; } })();
const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw toErr(error); return data; };
const home = {
  /** The cached copy (may be null before the first load). */
  current: () => homeInfo,
  async info() {
    const [h, ms, host] = await Promise.all([
      sb.from('households').select('id,name,has_pet,pet_name,pet_kind,pets,lights_mode,solo,features').eq('id', household).maybeSingle(),
      memberRows(q => q.eq('household', household)),
      sb.rpc('is_site_admin')]);
    if (!h.data) return homeInfo;
    homeInfo = { ...h.data, members: ms.data || [], isHost: host.data === true, me: session.user.id, email: session.user.email };
    try { localStorage.setItem(HOME_KEY, JSON.stringify(homeInfo)); } catch (e) { /* fine */ }
    return homeInfo;
  },
  async update(fields) {
    await ready;
    const ok = ['name', 'has_pet', 'pet_name', 'pet_kind', 'pets', 'solo', 'features'], row = {};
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
    await ready;
    // The last person out takes the home with them: remove its photos first, while they still can.
    const { data: people } = await sb.from('members').select('user_id').eq('household', household);
    if ((people || []).length <= 1) await removeAllPhotos();
    await rpc('leave_home');
    try { localStorage.removeItem(HOME_KEY); localStorage.removeItem(MEMBER_KEY); } catch (e) { /* fine */ }
    await idb.clear(); location.reload();
  },
  inviteButtons: code => inviteButtons(code),
  /** An idea, a problem or a kind word for the person who runs this Homebase. */
  feedback: async (kind, message, page, contact) => {
    await ready;
    const device = `${navigator.userAgent.match(/iPhone|iPad|Android|Mac|Windows|Linux/) || 'other'}${isStandalone() ? ' · app' : ''}`;
    const { error } = await sb.rpc('send_feedback', { p_kind: kind, p_message: message, p_page: page || '', p_device: device, p_contact: contact || '' });
    if (error) throw error.code === 'P0001' ? { code: 'form', message: error.message } : toErr(error);
    return true;
  },
};

/* ---------- what the app sees ---------- */
const spaces = { db, user, sample: CFG.aiEnabled ? sample : null };
window.claude = Object.freeze({ use: name => ready.then(() => spaces[name] || null) });
window.homebase = Object.freeze({ push, photos, links, weather, home, signOut: () => sb.auth.signOut(), isStandalone, client: sb, isOffline: () => offline, ready, video: showVideo });
})();
