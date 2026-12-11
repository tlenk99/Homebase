// Homebase alerts. Runs in Supabase's cloud as an Edge Function.
//  - type "doc":  called by a database trigger the moment a note, task or event is added
//  - type "tick": called every 15 minutes by pg_cron for timed reminders
//  - type "done": called by a database trigger when someone ticks off a task or chore
//  - type "test": called by the app when someone taps "Send a test alert"
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
/** A function secret if one is set, else the copy in the database vault. */
async function secret(name: string) {
  const v = Deno.env.get(name); if (v) return v;
  const { data } = await admin.rpc("app_secret", { p_name: name });
  return (data as string | null) ?? "";
}
const CRON_SECRET = await secret("CRON_SECRET");
const APP_URL = (await secret("APP_URL")) || "https://tlenk99.github.io/homebase-friends/";
let vapidPublic = await secret("VAPID_PUBLIC_KEY"), vapidPrivate = await secret("VAPID_PRIVATE_KEY");
if (!vapidPublic || !vapidPrivate) {
  // First run: make the alert signing key and keep it in the vault (only if nobody beat us to it).
  const k = webpush.generateVAPIDKeys();
  await admin.rpc("app_secret_init", { p_name: "VAPID_PUBLIC_KEY", p_value: k.publicKey });
  await admin.rpc("app_secret_init", { p_name: "VAPID_PRIVATE_KEY", p_value: k.privateKey });
  vapidPublic = await secret("VAPID_PUBLIC_KEY"); vapidPrivate = await secret("VAPID_PRIVATE_KEY");
}
webpush.setVapidDetails(APP_URL, vapidPublic, vapidPrivate);

type Doc = Record<string, any>;
type Member = { user_id: string; name: string };

// ---------- dates (same rules as the app) ----------
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return { y, m, d }; };
const dn = (s: string) => { const { y, m, d } = parse(s); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
const fromDn = (n: number) => { const t = new Date(n * 864e5); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
const addDays = (s: string, n: number) => fromDn(dn(s) + n);
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const wday = (s: string) => (((dn(s) + 4) % 7) + 7) % 7;
const weekOf = (d: string) => addDays(d, -((wday(d) + 6) % 7));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FREQ: Record<string, [string, number] | null> = {
  none: null, daily: ["d", 1], weekly: ["d", 7], biweekly: ["d", 14], monthly: ["m", 1], quarterly: ["m", 3], yearly: ["m", 12],
};
function occ(anchor: string, freq: string, k: number) {
  const f = FREQ[freq]; if (!f) return anchor;
  if (f[0] === "d") return fromDn(dn(anchor) + k * f[1]);
  const { y, m, d } = parse(anchor); const t = y * 12 + (m - 1) + k * f[1];
  const y2 = Math.floor(t / 12), m2 = t - y2 * 12 + 1;
  return ymd(y2, m2, Math.min(d, dim(y2, m2)));
}
function nextAfter(anchor: string, freq: string, after: string): string | null {
  const f = FREQ[freq]; if (!f) return anchor > after ? anchor : null;
  let k: number;
  if (f[0] === "d") k = Math.max(0, Math.floor((dn(after) - dn(anchor)) / f[1]) + 1);
  else { const a = parse(anchor), b = parse(after); k = Math.max(0, Math.floor(((b.y - a.y) * 12 + (b.m - a.m)) / f[1]) - 1); }
  let o = occ(anchor, freq, k), g = 0;
  while (o <= after && g++ < 2000) { k++; o = occ(anchor, freq, k); }
  return o;
}
function between(anchor: string, freq: string, from: string, to: string) {
  const out: string[] = []; if (!isDate(anchor)) return out;
  if (!FREQ[freq]) { if (anchor >= from && anchor <= to) out.push(anchor); return out; }
  let o = nextAfter(anchor, freq, addDays(from, -1)), g = 0;
  while (o && o <= to && g++ < 500) { out.push(o); o = nextAfter(anchor, freq, o); }
  return out;
}
function eventDates(e: Doc, from: string, to: string) {
  const rep = e.repeat || "none"; const end = e.until && e.until < to ? e.until : to; let out: string[];
  if (Array.isArray(e.days) && e.days.length && (rep === "weekly" || rep === "biweekly")) {
    out = []; const start = from > e.date ? from : e.date; const base = dn(e.date) - wday(e.date);
    for (let n = dn(start), z = dn(end); n <= z; n++) {
      const d = fromDn(n); if (!e.days.includes(wday(d))) continue;
      if (rep === "biweekly" && Math.floor((n - base) / 7) % 2 !== 0) continue;
      out.push(d);
    }
  } else out = between(e.date, rep, from, end);
  return Array.isArray(e.skip) && e.skip.length ? out.filter((d) => !e.skip.includes(d)) : out;
}
const fmtTime = (t: string) => { if (!t) return ""; const [H, M] = t.split(":").map(Number); return `${H % 12 || 12}:${pad(M)} ${H >= 12 ? "PM" : "AM"}`; };
const fmtDate = (s: string) => { const { m, d } = parse(s); return `${WD[wday(s)]}, ${MON[m - 1]} ${d}`; };
const money = (n: unknown) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(n) || 0);
const toMin = (t: string) => { const [H, M] = (t || "0:0").split(":").map(Number); return H * 60 + (M || 0); };
function localNow(tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

// ---------- each person's alert settings ----------
type Prefs = {
  morning: { on: boolean; time: string }; petAm: { on: boolean; time: string }; petPm: { on: boolean; time: string };
  bills: { on: boolean; time: string }; date: { on: boolean; before: number }; big: { on: boolean; days: number };
  checkin: { on: boolean; time: string }; week: { on: boolean; day: number; time: string }; note: boolean; datePlanned: boolean; assigned: boolean; liked: boolean;
  quiet: { on: boolean; from: string; to: string };
  done: { on: boolean; mode: string; time: string }; added: boolean; heading: boolean; trade: boolean;
};
const DEFAULTS: Prefs = {
  morning: { on: true, time: "08:00" }, petAm: { on: true, time: "10:00" }, petPm: { on: true, time: "19:00" },
  bills: { on: true, time: "18:00" }, date: { on: true, before: 120 }, big: { on: true, days: 7 },
  checkin: { on: true, time: "09:00" }, week: { on: true, day: 0, time: "18:00" }, note: true, datePlanned: true, assigned: true, liked: false,
  quiet: { on: true, from: "22:00", to: "06:00" },
  done: { on: false, mode: "each", time: "20:00" },   // starts off: each person turns it on for themselves
  added: false,   // any new task or chore, not just ones for you; starts off
  heading: false,   // the other person is heading home; starts off
  trade: true,   // "can you take this?" asks are a direct question, so they start on
};
function withDefaults(p: any): Prefs {
  const out: any = structuredClone(DEFAULTS);
  for (const [k, v] of Object.entries(p ?? {})) {
    if (!(k in out)) continue;
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...out[k], ...v } : v;
  }
  return out as Prefs;
}
async function prefsFor(household: string): Promise<Record<string, Prefs>> {
  const { data } = await admin.from("docs").select("path,data").eq("household", household).eq("coll", "alertprefs");
  const out: Record<string, Prefs> = {};
  for (const r of data ?? []) out[r.path.split("/").pop()!] = withDefaults(r.data);
  return out;
}
const prefOf = (all: Record<string, Prefs>, uid: string) => all[uid] ?? withDefaults({});
function inQuiet(p: Prefs, min: number) {
  if (!p.quiet.on) return false;
  const a = toMin(p.quiet.from), b = toMin(p.quiet.to);
  return a <= b ? min >= a && min < b : min >= a || min < b;
}

// ---------- sending ----------
type Payload = { title: string; body: string; url?: string; tag?: string };
/** Late items plus unread notes from the other person: the number shown on the app icon. */
const badgeCache = new Map<string, number>();
async function badgeFor(userId: string): Promise<number | undefined> {
  if (badgeCache.has(userId)) return badgeCache.get(userId);
  try {
    const { data: m } = await admin.from("members").select("household").eq("user_id", userId).maybeSingle();
    if (!m) return undefined;
    const { data: hh } = await admin.from("households").select("tz,features").eq("id", m.household).maybeSingle();
    const OFF = new Set<string>(Array.isArray(hh?.features) ? hh.features : []);
    const T = localNow(hh?.tz || "America/New_York").date;
    const { data: rows } = await admin.from("docs").select("coll,data").eq("household", m.household).in("coll", ["tasks", "bills", "notes"]);
    let n = 0;
    for (const r of rows ?? []) {
      const d = r.data as Doc;
      if (r.coll === "tasks" && !OFF.has("lists") && d.list !== "grocery" && !d.done && isDate(d.due) && d.due < T) n++;
      else if (r.coll === "bills" && !OFF.has("bills") && isDate(d.due) && d.due < T) n++;
      else if (r.coll === "notes" && d.by && d.by !== userId && !(d.likes && d.likes[userId]) && Date.now() - Date.parse(d.at) < 3 * 864e5) n++;
    }
    badgeCache.set(userId, n);
    return n;
  } catch (e) { console.error("badge", e); return undefined; }
}
/** Keeps a record of every alert handed to Apple, so a missing one can be traced. */
async function logPush(userId: string, payload: Payload, status: number | null, error: string | null, endpoint?: string) {
  try {
    await admin.from("push_log").insert({ user_id: userId, tag: payload.tag ?? null, title: payload.title ?? null, status, error,
      host: endpoint ? new URL(endpoint).host : null });
  } catch { /* logging never blocks an alert */ }
}
async function deliver(userId: string, payload: Payload) {
  const badge = await badgeFor(userId);
  if (badge !== undefined) (payload as any) = { ...payload, badge };
  const { data: subs } = await admin.from("push_subs").select("endpoint,p256dh,auth").eq("user_id", userId);
  let sent = 0;
  if (!subs?.length) await logPush(userId, payload, null, "no devices with alerts on");
  for (const s of subs ?? []) {
    try {
      // Unique tag per alert, so an iPhone never swaps it silently into an older one.
      const body = JSON.stringify({ url: "./", ...payload, tag: `${payload.tag ?? "homebase"}-${Date.now()}` });
      const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body, { TTL: 6 * 3600, urgency: "high" });
      await logPush(userId, payload, r?.statusCode ?? 201, null, s.endpoint);
      sent++;
    } catch (e: any) {
      await logPush(userId, payload, e?.statusCode ?? null, String(e?.body ?? e?.message ?? e).slice(0, 500), s.endpoint);
      if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
      else console.error("push failed", e?.statusCode, e?.body ?? e);
    }
  }
  return sent;
}
/** Sends now, or holds the alert until this person's quiet hours end. Alerts that only matter right now
 *  (heading home) pass hold=false: in quiet hours they're skipped, not saved for the morning. */
async function sendTo(userIds: string[], payload: Payload, ctx?: { prefs: Record<string, Prefs>; min: number }, hold = true) {
  let sent = 0;
  for (const u of userIds) {
    if (ctx && inQuiet(prefOf(ctx.prefs, u), ctx.min)) {
      if (hold) await admin.from("held_alerts").insert({ user_id: u, payload });
      continue;
    }
    sent += await deliver(u, payload);
  }
  return sent;
}
/** True the first time a key is seen, so each alert goes out once. */
async function once(key: string) {
  const { error } = await admin.from("sent_log").insert({ key });
  return !error;
}
const first = (m: Member | undefined) => (m?.name || "Your partner").split(" ")[0];
async function householdContext(household: string) {
  const { data: hh } = await admin.from("households").select("tz").eq("id", household).maybeSingle();
  const { data: members } = await admin.from("members").select("user_id,name").eq("household", household);
  return { ms: (members ?? []) as Member[], prefs: await prefsFor(household), min: localNow(hh?.tz || "America/New_York").min };
}

// ---------- instant alerts ----------
async function onDoc(b: Doc) {
  const { ms, prefs, min } = await householdContext(b.household);
  const ctx = { prefs, min };
  const d = b.data ?? {}; const by = ms.find((m) => m.user_id === (d.by ?? d.createdBy));
  // Names in a record come from the app, so only people who live in this home can be sent its alerts.
  const inHome = (u: unknown) => typeof u === "string" && ms.some((m) => m.user_id === u);
  const others = (author: string) => ms.map((m) => m.user_id).filter((u) => u !== author);
  if (b.coll === "notes" && d.by) {
    const text = String(d.text ?? "");
    return sendTo(others(d.by).filter((u) => prefOf(prefs, u).note),
      { title: `Note from ${first(by)}`, body: text.length > 160 ? text.slice(0, 157) + "…" : text, url: "./#today", tag: "note" }, ctx);
  }
  if (b.coll === "tasks" && d.list !== "grocery" && inHome(d.createdBy)) {
    // One alert per person: "New task for you" if it's theirs and they want those, else "Jordan added a task" if they asked for every task.
    const due = isDate(d.due) ? ` · due ${fmtDate(d.due)}` : "";
    const chore = d.repeat && d.repeat !== "none";
    let sent = 0;
    for (const u of others(d.createdBy)) {
      const p = prefOf(prefs, u);
      if (u === d.who && p.assigned) sent += await sendTo([u], { title: "New task for you", body: `${first(by)} added: ${d.title}${due}`, url: "./#lists", tag: "task" }, ctx);
      else if (p.added) sent += await sendTo([u], { title: `${first(by)} added a ${chore ? "chore" : "task"}`, body: `${String(d.title ?? "").slice(0, 120)}${due}`, url: "./#lists", tag: "task" }, ctx);
    }
    return sent;
  }
  if (b.coll === "presence" && d.state === "heading" && inHome(d.by)) {
    const eta = Number(d.eta) > 0 ? `About ${Math.round(Number(d.eta))} min away` : "On the way";
    return sendTo(others(d.by).filter((u) => prefOf(prefs, u).heading), { title: `${first(by)} is heading home`, body: eta, url: "./#today", tag: "presence" });   // no ctx: heading home ignores quiet hours (owner, 2026-12-11)
  }
  if (b.coll === "trades" && d.state === "asked" && inHome(d.from) && inHome(d.to) && d.from !== d.to && prefOf(prefs, d.to).trade) {
    const from = ms.find((m) => m.user_id === d.from), note = String(d.note ?? "").slice(0, 80);
    return sendTo([d.to], { title: `${first(from)} asked: can you take this?`, body: `${String(d.title ?? "").slice(0, 120)}${note ? ` · "${note}"` : ""}`, url: "./#today", tag: "trade" }, ctx);
  }
  if (b.coll === "events" && d.kind === "date") {
    return sendTo(others(d.createdBy).filter((u) => prefOf(prefs, u).datePlanned),
      { title: "Date night planned ❤️", body: `${d.title || "Date night"} · ${fmtDate(d.date)}${d.time ? " at " + fmtTime(d.time) : ""}`, url: "./#us", tag: "date" }, ctx);
  }
  if (b.coll === "events" && d.kind !== "work" && inHome(d.who) && d.who !== d.createdBy && prefOf(prefs, d.who).assigned) {
    return sendTo([d.who], { title: "Added to your calendar", body: `${first(by)} added: ${d.title} · ${fmtDate(d.date)}${d.time ? " at " + fmtTime(d.time) : ""}`, url: "./#calendar", tag: "event" }, ctx);
  }
  return 0;
}
/** Who finished a task and when: a one-time task is ticked (done/doneBy), a repeating one moves on (lastDoneAt/lastDoneBy). */
function finished(d: Doc, old?: Doc): { by: string; at: string } | null {
  if (d.done === true && d.doneBy && d.doneAt && (!old || old.done !== true)) return { by: d.doneBy, at: d.doneAt };
  if (d.lastDoneBy && d.lastDoneAt && (!old || old.lastDoneAt !== d.lastDoneAt)) return { by: d.lastDoneBy, at: d.lastDoneAt };
  return null;
}
/** "Jordan finished a chore ✓": waits 10 seconds so tapping Undo stops it, then tells the others who asked for it. */
async function onDone(b: Doc) {
  const d = b.data ?? {};
  if (d.list === "grocery") return 0;
  const f = finished(d, b.old ?? {});
  if (!f) return 0;
  await new Promise((r) => setTimeout(r, 10_000));
  const { data: now } = await admin.from("docs").select("data").eq("household", b.household).eq("path", b.path).maybeSingle();
  const cur = (now?.data ?? null) as Doc | null;
  const still = cur && (cur.done === true ? cur.doneAt === f.at && cur.doneBy === f.by : cur.lastDoneAt === f.at && cur.lastDoneBy === f.by);
  if (!still) return 0;   // undone, or done again by someone else
  const { data: hh } = await admin.from("households").select("solo,features").eq("id", b.household).maybeSingle();
  if (hh?.solo || (Array.isArray(hh?.features) && hh.features.includes("lists"))) return 0;
  const { ms, prefs, min } = await householdContext(b.household);
  const by = ms.find((m) => m.user_id === f.by);
  if (!by) return 0;
  const to = ms.map((m) => m.user_id).filter((u) => u !== f.by && prefOf(prefs, u).done.on && prefOf(prefs, u).done.mode !== "wrap");
  if (!to.length) return 0;
  const chore = cur.repeat && cur.repeat !== "none";
  const title = String(cur.title ?? "A task").slice(0, 120);
  return sendTo(to, { title: `${first(by)} finished a ${chore ? "chore" : "task"} ✓`,
    body: chore && isDate(cur.due) ? `${title} · next one ${fmtDate(cur.due)}` : title, url: "./#lists", tag: `done-${b.path}` }, { prefs, min });
}
const localDate = (iso: string, tz: string) => {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
};
async function onLike(b: Doc) {
  const d = b.data ?? {}, before = b.old_likes ?? {}, after = d.likes ?? {};
  const likers = Object.keys(after).filter((k) => after[k] && !before[k] && k !== d.by);
  if (!likers.length || !d.by) return 0;
  const { ms, prefs, min } = await householdContext(b.household);
  if (!ms.some((m) => m.user_id === d.by) || !prefOf(prefs, d.by).liked) return 0;
  const text = String(d.text ?? "");
  return sendTo([d.by], { title: `${first(ms.find((m) => m.user_id === likers[0]))} liked your note ❤️`, body: text.length > 120 ? text.slice(0, 117) + "…" : text, url: "./#today", tag: "like" }, { prefs, min });
}

// ---------- weather (Open-Meteo: free, no account) ----------
async function weatherLine(lat: number, lon: number, tz: string): Promise<{ text: string; rainyEvening: boolean } | null> {
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation_probability&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&temperature_unit=fahrenheit&timezone=${encodeURIComponent(tz)}&forecast_days=1`;
    const r = await fetch(u); if (!r.ok) return null;
    const w = await r.json();
    const hi = Math.round(w.daily.temperature_2m_max[0]), lo = Math.round(w.daily.temperature_2m_min[0]);
    const probs: number[] = w.hourly.precipitation_probability ?? [];
    const wet = probs.map((p, h) => [h, p] as const).filter(([h, p]) => h >= 6 && h <= 23 && p >= 50).map(([h]) => h);
    const code = w.daily.weather_code[0];
    const icon = wet.length ? "🌧" : code >= 71 && code <= 77 ? "❄️" : code <= 1 ? "☀️" : code <= 3 ? "⛅" : "☁️";
    const hr = (h: number) => `${h % 12 || 12} ${h >= 12 ? "PM" : "AM"}`;
    let text = `${icon} ${hi}°/${lo}°`;
    if (wet.length) text += `, rain likely ${hr(wet[0])}${wet.length > 1 ? `–${hr(wet[wet.length - 1] + 1)}` : ""}`;
    else if (hi >= 90) text += ", hot one";
    else if (hi <= 32) text += ", freezing";
    return { text, rainyEvening: wet.some((h) => h >= 21 && h <= 22) };   // the evening walk is usually 9-10 PM
  } catch (e) { console.error("weather", e); return null; }
}

// ---------- autopay: mark bills paid on their due date, even if nobody opens the app ----------
async function runAutopay(household: string, T: string, bills: Doc[]) {
  let n = 0;
  for (const b of bills) {
    if (!b.autopay || !isDate(b.due) || b.due > T) continue;
    let due = b.due as string, guard = 0; const hist: Doc[] = Array.isArray(b.history) ? [...b.history] : [];
    const one = !b.repeat || b.repeat === "none";
    while (due && due <= T && guard++ < 24) {
      hist.unshift({ due, paidOn: due, by: "autopay", amount: Number(b.amount) || 0 });
      due = one ? "" : (nextAfter(b.anchor || b.due, b.repeat, due) ?? "");
    }
    const { id, ...rest } = b;
    const data = { ...rest, due, history: hist.slice(0, 24), paid: one };
    const { error } = await admin.from("docs").update({ data, updated_at: new Date().toISOString() }).eq("household", household).eq("path", `bills/${id}`);
    if (!error) { n++; b.due = due; }
  }
  return n;
}

// ---------- timed reminders ----------
/** One line for the next 7 days: this person's shifts, plans, big days, bills and to-dos. */
function weekAhead(u: string, T: string, events: Doc[], bills: Doc[], tasks: Doc[]) {
  const from = addDays(T, 1), to = addDays(T, 7);
  const mine = (w: unknown) => !w || w === "both" || w === u;
  const parts: string[] = [];
  const shiftDays = [...new Set(events.filter((e) => e.kind === "work" && e.who === u).flatMap((e) => eventDates(e, from, to)))].sort();
  if (shiftDays.length) parts.push(shiftDays.length > 4 ? `Work ${shiftDays.length} days` : `Work ${shiftDays.map((d) => WD[wday(d)]).join(", ")}`);
  const big = events.filter((e) => e.kind === "birthday" || e.kind === "anniversary")
    .flatMap((e) => eventDates(e, from, to).map((d) => `${e.title} ${WD[wday(d)]}`));
  parts.push(...big.slice(0, 2));
  const plans = events.filter((e) => !["work", "birthday", "anniversary"].includes(e.kind) && mine(e.who))
    .flatMap((e) => eventDates(e, from, to).map((d) => ({ d, t: e.time || "", s: `${e.title || (e.kind === "date" ? "Date night" : "Plans")} ${WD[wday(d)]}${e.time ? " " + fmtTime(e.time).replace(":00", "") : ""}` })))
    .sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t));
  if (plans.length) parts.push(plans.slice(0, 3).map((x) => x.s).join(", ") + (plans.length > 3 ? ` +${plans.length - 3} more` : ""));
  const due = bills.filter((b) => isDate(b.due) && b.due >= from && b.due <= to && mine(b.who)).sort((a, b) => a.due.localeCompare(b.due));
  if (due.length) {
    const money = (n: unknown) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(n) || 0).replace(/\.00$/, "");
    const total = due.reduce((n, b) => n + (Number(b.amount) || 0), 0);
    parts.push(due.length === 1 ? `${due[0].name} ${money(due[0].amount)} ${WD[wday(due[0].due)]}` : `${due.length} bills, ${money(total)}`);
  }
  const todo = tasks.filter((t) => t.list !== "grocery" && !t.done && isDate(t.due) && t.due >= from && t.due <= to && mine(t.who)).length;
  if (todo) parts.push(`${todo} to-do${todo > 1 ? "s" : ""} due`);
  return parts.length ? parts.join(" · ") : "A quiet week. Nothing planned yet.";
}

async function tick() {
  const { data: hhs } = await admin.from("households").select("id,tz,lat,lon,has_pet,pet_name,pet_kind,pets,solo,features");
  let sent = 0;
  for (const hh of hhs ?? []) {
    // One home with bad data (an unknown time zone, an odd record) must not stop the others.
    try {
      const tz = hh.tz || "America/New_York";
      const { date: T, min } = localNow(tz);
      const at = (time: string | number) => { const t = typeof time === "number" ? time : toMin(time); return min >= t && min < t + 15; };
      const { data: members } = await admin.from("members").select("user_id,name").eq("household", hh.id);
      const ms = (members ?? []) as Member[];
      const prefs = await prefsFor(hh.id);
      const ctx = { prefs, min };
      const { data: rows } = await admin.from("docs").select("coll,path,data").eq("household", hh.id)
        .in("coll", ["events", "tasks", "bills", "mallie", "checkins"]);
      const by = (c: string) => (rows ?? []).filter((r) => r.coll === c).map((r) => ({ id: r.path.split("/").pop(), ...r.data }));
      const events = by("events"), checkins = by("checkins"), allBills = by("bills");
      // sections the home turned off (feature switches) send no alerts; their data is kept
      const OFF = new Set<string>(Array.isArray(hh.features) ? hh.features : []);
      const tasks = OFF.has("lists") ? [] : by("tasks"), bills = OFF.has("bills") ? [] : allBills;
      const pet = (rows ?? []).find((r) => r.path === `mallie/${T}`)?.data ?? {};
      const key = (k: string) => `${hh.id}:${k}:${T}`;
      // Each home has its own pet (or none). Only dogs get walk reminders.
      const PET = hh.has_pet === false ? "" : (hh.pet_name || "Your pet");
      const DOG = (hh.pet_kind || "dog") === "dog";
      await runAutopay(hh.id, T, allBills);
      let weather: { text: string; rainyEvening: boolean } | null | undefined;
      const getWeather = async () => {
        if (weather === undefined) weather = hh.lat != null && hh.lon != null ? await weatherLine(hh.lat, hh.lon, tz) : null;
        return weather;
      };

      for (const m of ms) {
        const p = prefOf(prefs, m.user_id), u = m.user_id;
        const mine = (w: unknown) => !w || w === "both" || w === u;
        // Morning summary at this person's time
        if (p.morning.on && at(p.morning.time) && await once(key(`morning:${u}`))) {
          const parts: string[] = [];
          const wx = await getWeather();
          if (wx) parts.push(wx.text + (wx.rainyEvening && PET && DOG ? ` (rain around ${PET}'s 9-10 PM walk, go early)` : ""));
          const shift = events.filter((e) => e.kind === "work" && e.who === u && eventDates(e, T, T).length)[0];
          if (shift) parts.push(`Work ${fmtTime(shift.time)}–${fmtTime(shift.end)}`);
          const due = tasks.filter((t) => t.list !== "grocery" && !t.done && t.due === T && mine(t.who));
          const late = tasks.filter((t) => t.list !== "grocery" && !t.done && isDate(t.due) && t.due < T && mine(t.who));
          if (due.length) parts.push(due.length === 1 ? due[0].title : `${due.length} tasks today`);
          if (late.length) parts.push(`${late.length} late`);
          for (const b of bills.filter((b) => isDate(b.due) && !b.autopay && b.due <= addDays(T, 1) && mine(b.who)).slice(0, 2)) {
            parts.push(`${b.name} ${money(b.amount)} ${b.due < T ? "is late" : b.due === T ? "due today" : "due tomorrow"}`);
          }
          const date = events.find((e) => e.kind === "date" && eventDates(e, T, T).length);
          if (date) parts.push(`Date night${date.time ? " at " + fmtTime(date.time) : " tonight"}`);
          const big = events.find((e) => (e.kind === "birthday" || e.kind === "anniversary") && eventDates(e, T, T).length);
          if (big) parts.push(`${big.title} today 🎉`);
          sent += await deliver(u, { title: `Good morning, ${first(m)}`, body: parts.length ? parts.join(" · ") : "Nothing due today. Enjoy it.", url: "./#today", tag: "morning" });
        }
        // The pet, at this person's morning and evening times, only if something is missing
        // Every pet in one alert: the first pet's log is mallie/<date>, another pet's mallie/<pet id>~<date>.
        const PETS = !PET ? [] : [{ id: "", name: PET, dog: DOG },
          ...(Array.isArray(hh.pets) ? hh.pets : []).filter((x: any) => x && x.id && x.name).map((x: any) => ({ id: String(x.id), name: String(x.name), dog: (x.kind || "dog") === "dog" }))];
        for (const [part, pp, label] of [["am", p.petAm, "morning"], ["pm", p.petPm, "evening"]] as const) {
          if (!PETS.length || !pp.on || !at(pp.time)) continue;
          // An evening reminder set after midnight checks the evening that just ended.
          const day = part === "pm" && toMin(pp.time) < 4 * 60 ? addDays(T, -1) : T;
          const lines: string[] = [];
          for (const pet of PETS) {
            const petDoc = (rows ?? []).find((r) => r.path === `mallie/${pet.id ? pet.id + "~" : ""}${day}`)?.data ?? {};
            const rec = petDoc[part] ?? {}, miss: string[] = [];
            if (pet.dog && !rec.walk?.at) miss.push(`${label} walk`);
            if (!rec.fed?.at) miss.push(`${label} feeding`);
            if (miss.length) lines.push(PETS.length > 1 ? `${pet.name} still needs: ${miss.join(" and ")}` : `Still needs: ${miss.join(" and ")}`);
          }
          if (lines.length && await once(`${hh.id}:pet-${part}:${u}:${day}`)) {
            sent += await deliver(u, { title: PETS.length > 1 ? "Your pets 🐾" : `${PET} 🐾`, body: lines.join(" · "), url: "./#today", tag: `pet-${part}` });
          }
        }
        // Bills due tomorrow (not autopay) that this person pays, or that you share
        if (p.bills.on && at(p.bills.time)) {
          for (const b of bills.filter((b) => b.due === addDays(T, 1) && !b.autopay && mine(b.who))) {
            if (await once(key(`bill:${b.id}:${u}`))) sent += await deliver(u, { title: "Bill due tomorrow", body: `${b.name} · ${money(b.amount)}`, url: "./#bills", tag: `bill-${b.id}` });
          }
          // Free trials: 2 days before the cancel-before date
          for (const b of bills.filter((b) => b.sub && isDate(b.trialEnd) && b.trialEnd === addDays(T, 2) && mine(b.who))) {
            const per: Record<string, string> = { weekly: " a week", biweekly: " every 2 weeks", monthly: " a month", quarterly: " every 3 months", yearly: " a year" };
            if (await once(key(`trial:${b.id}:${u}`))) sent += await deliver(u, { title: "Free trial ends soon", body: `${b.name}: cancel before ${WD[wday(b.trialEnd)]}, ${MON[parse(b.trialEnd).m - 1]} ${parse(b.trialEnd).d}, or it becomes ${money(b.amount)}${per[b.repeat] ?? ""}`, url: "./#bills", tag: `trial-${b.id}` });
          }
        }
        // Date night, this person's chosen time before it (or 3 PM if no time is set)
        if (p.date.on && !hh.solo) {
          for (const e of events.filter((e) => e.kind === "date" && eventDates(e, T, T).length)) {
            const target = e.time ? Math.max(0, toMin(e.time) - p.date.before) : 15 * 60;
            if (at(target) && await once(key(`date:${e.id}:${u}`))) {
              sent += await sendTo([u], { title: "Date night tonight ❤️", body: `${e.title || "Date night"}${e.time ? " at " + fmtTime(e.time) : ""}`, url: "./#us", tag: "date" }, ctx);
            }
          }
        }
        // Monday check-in at this person's time, until they answer
        if (p.checkin.on && !hh.solo && wday(T) === 1 && at(p.checkin.time)) {
          const w = weekOf(T);
          if (!checkins.some((c) => c.week === w && c.by === u) && await once(key(`checkin:${u}`))) {
            sent += await deliver(u, { title: "Weekly check-in", body: "Three quick questions about the week ahead.", url: "./#us", tag: "checkin" });
          }
        }
        // Week ahead, on this person's day and time (Sunday 6 PM unless they change it)
        if (p.week.on && wday(T) === Number(p.week.day) && at(p.week.time) && await once(key(`week:${u}`))) {
          sent += await deliver(u, { title: "Your week ahead", body: weekAhead(u, T, events, bills, tasks), url: "./#calendar", tag: "week" });
        }
        // Big days, this person's chosen number of days ahead, at 9 AM (not for their own birthday)
        if (p.big.on && at(9 * 60)) {
          const ahead = addDays(T, p.big.days);
          for (const e of events.filter((e) => (e.kind === "birthday" || e.kind === "anniversary") && e.who !== u && eventDates(e, ahead, ahead).length)) {
            if (!(await once(key(`big:${e.id}:${u}`)))) continue;
            const when = p.big.days === 1 ? "tomorrow" : p.big.days === 7 ? "in a week" : p.big.days === 14 ? "in two weeks" : `in ${p.big.days} days`;
            sent += await deliver(u, { title: `${e.title} is ${when}`, body: "Time to plan something. Your gift ideas are in Homebase.", url: "./#us", tag: `big-${e.id}` });
          }
        }
        // Done wrap-up: one alert at this person's time with what the others finished today
        if (p.done.on && p.done.mode === "wrap" && !hh.solo && at(p.done.time)) {
          const byWho = new Map<string, Set<string>>();
          for (const t of tasks) {
            if (t.list === "grocery") continue;
            for (const f of [t.done === true && t.doneBy ? { by: t.doneBy, at: t.doneAt } : null, t.lastDoneBy ? { by: t.lastDoneBy, at: t.lastDoneAt } : null]) {
              if (!f || f.by === u || !ms.some((x) => x.user_id === f.by) || localDate(String(f.at ?? ""), tz) !== T) continue;
              if (!byWho.has(f.by)) byWho.set(f.by, new Set()); byWho.get(f.by)!.add(String(t.title ?? "A task"));
            }
          }
          for (const [who, set] of byWho) {
            const list = [...set];
            if (!(await once(key(`donewrap:${u}:${who}`)))) continue;
            const body = list.slice(0, 8).join(", ") + (list.length > 8 ? ` +${list.length - 8} more` : "");
            sent += await sendTo([u], { title: `${first(ms.find((x) => x.user_id === who))}'s day: ${list.length} thing${list.length > 1 ? "s" : ""} done`, body, url: "./#lists", tag: `donewrap-${who}` }, ctx);
          }
        }
        // Quiet hours just ended: send what was held, oldest first
        if (!inQuiet(p, min)) {
          const { data: held } = await admin.from("held_alerts").select("id,payload").eq("user_id", u).order("id").limit(10);
          for (const hRow of held ?? []) {
            await admin.from("held_alerts").delete().eq("id", hRow.id);
            sent += await deliver(u, hRow.payload as Payload);
          }
        }
      }
    } catch (e) {
      console.error("timed alerts failed for one home", hh.id, e);
    }
  }
  return sent;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  badgeCache.clear();
  try {
    const body = await req.json().catch(() => ({}));
    if (body.type === "test") {
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data } = await admin.auth.getUser(jwt);
      if (!data?.user) return reply({ error: "sign in first" }, 401);
      const n = await deliver(data.user.id, { title: "Homebase", body: "Alerts are on. Notes and reminders will show up here.", tag: "test" });
      return reply({ sent: n });
    }
    if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) return reply({ error: "forbidden" }, 403);
    if (body.type === "doc") return reply({ sent: await onDoc(body) });
    if (body.type === "like") return reply({ sent: await onLike(body) });
    if (body.type === "done") return reply({ sent: await onDone(body) });
    if (body.type === "tick") return reply({ sent: await tick() });
    return reply({ error: "unknown type" }, 400);
  } catch (e) {
    console.error(e);
    return reply({ error: String(e) }, 500);
  }
});
