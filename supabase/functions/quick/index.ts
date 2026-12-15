import { createClient } from "npm:@supabase/supabase-js@2.45.4";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
type Doc = Record<string, any>;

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


// ---------- Siri and NFC shortcuts ----------
// One shortcut for everything ("Hey Siri, Update Homebase", then say anything):
//   https://<project>.supabase.co/functions/v1/quick?t=<your shortcut token>&do=say&text=<what you said>
// One-tap buttons and NFC tags: do=walk|fed|pee|poop|grocery|note[&text=...]
// Who's home: do=home|out, or do=heading[&min=<drive time from Apple Maps' Get Travel Time>]
// Replies with one plain sentence, which the Shortcuts app shows and Siri reads aloud.
// The words are read by brain.ts; quickparse.js is the app's own quick add (copied in at deploy).
import "./quickparse.js";
import { interpret, bestMatch, type Person } from "./brain.ts";
const QP = (globalThis as any).HomebaseQuick as { parseQuick: (t: string, c: unknown) => any; grocerySection: (n: string) => string };

const newId = () => { const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; return Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => a[x % a.length]).join(""); };
const QTY_RE = /^\s*(\d+(\.\d+)?|a|an|one|two|three|four|five|six|a few|some)\s*(x|lbs?|pounds?|oz|ounces?|gallons?|gal|dozen|packs?|bags?|boxes?|cans?|bottles?|jars?|bunch(es)?|heads?|loaf|loaves|cartons?)?\s+(of\s+)?/i;
const gkey = (n: string) => String(n || "").toLowerCase().replace(QTY_RE, "").replace(/[^a-z0-9 &'-]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
const gname = (n: string) => { const x = String(n || "").replace(QTY_RE, "").trim(); return x.charAt(0).toUpperCase() + x.slice(1); };
const say = (text: string, status = 200) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const quote = (s: string, n = 90) => `“${s.length > n ? s.slice(0, n - 1) + "…" : s}”`;
const listOf = (xs: string[]) => xs.length <= 1 ? xs.join("") : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs.slice(0, -1).join(", ")}, and ${xs[xs.length - 1]}`;
const FREQ_WORD: Record<string, string> = { daily: "every day", weekly: "every week", biweekly: "every other week", monthly: "every month", quarterly: "every 3 months", yearly: "every year" };

async function getDoc(household: string, path: string) {
  const { data } = await admin.from("docs").select("data").eq("household", household).eq("path", path).maybeSingle();
  return (data?.data ?? null) as Doc | null;
}
async function putDoc(household: string, path: string, data: Doc) {
  const coll = path.slice(0, path.lastIndexOf("/"));
  const { error } = await admin.from("docs").upsert({ household, path, coll, data, updated_at: new Date().toISOString() }, { onConflict: "household,path" });
  if (error) throw error;
}
async function dropDoc(household: string, path: string) {
  const { error } = await admin.from("docs").delete().eq("household", household).eq("path", path);
  if (error) throw error;
}

/** Example phrases, fitted to this home: its pet (if any), the partner's name, and whether it has lights. */
const helpFor = (pet: string, dog: boolean, partner: string, lights: string) =>
  `Try: ${pet ? (dog ? `"dog walked and peed", "dog fed", ` : `"fed ${pet}", `) : ""}"send ${partner || "a note"}${partner ? " a note saying hi" : " saying hi"}", "add milk and eggs", "dentist Friday at 2", ` +
  `"remind me to call the vet tomorrow", "mark laundry done", "paid the water bill", "date idea: sushi", ` +
  `"what's on today", ${pet ? `"has ${pet} been fed", ` : ""}"what's on the grocery list", ${lights === "3d" ? `"nightlights", "lights off", ` : lights ? `"lights off", ` : ""}or "undo".`;

/**
 * The lights ("Nightlights", "turn off the light bars", "are the lights on?") are the lights function's.
 * Gives what Siri should say, or null when it isn't about the lights (or the lights can't be reached).
 */
let cronSecret: string | null = null;
async function askLights(household: string, by: string, text: string): Promise<string | null> {
  if (cronSecret === null) cronSecret = Deno.env.get("CRON_SECRET") || "";
  if (!cronSecret) { const { data } = await admin.rpc("app_secret", { p_name: "CRON_SECRET" }); cronSecret = (data as string) || ""; }
  const secret = cronSecret;
  if (!secret) return null;
  try {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/lights`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cron-secret": secret },
      body: JSON.stringify({ type: "say", household, by, text }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { console.warn("[quick] lights:", res.status, await res.text().catch(() => "")); return null; }
    const out = await res.json();
    return out?.handled && out.reply ? String(out.reply) : null;
  } catch (e) {
    console.warn("[quick] lights:", e);
    return null;
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url); let p: Record<string, string> = Object.fromEntries(url.searchParams.entries());
  if (req.method === "POST") { try { p = { ...p, ...(await req.json()) }; } catch { /* query string only */ } }
  if (!/^[0-9a-f]{36}$/.test(p.t ?? "")) return say("That shortcut link isn't valid. Copy it again from Homebase.", 401);
  const { data: tok } = await admin.from("user_tokens").select("user_id,last_voice").eq("quick", p.t).maybeSingle();
  if (!tok) return say("That shortcut link isn't valid anymore. Copy a new one from Homebase.", 401);
  const me = tok.user_id as string;
  const { data: mem } = await admin.from("members").select("household").eq("user_id", me).maybeSingle();
  if (!mem) return say("You're not in a Homebase household.", 403);
  const hh = mem.household as string;
  const { data: house } = await admin.from("households").select("tz,has_pet,pet_name,pet_kind,pets,lights_mode").eq("id", hh).maybeSingle();
  // This home's pet, or "" when it has none. Only dogs get walks.
  let PET = house?.has_pet === false ? "" : (house?.pet_name || "your pet");
  let DOG = (house?.pet_kind || "dog") === "dog";
  // More pets: the first pet's log is mallie/<date>, another pet's mallie/<pet id>~<date>. With more than one,
  // the person names the pet ("fed Luna"); without a name we ask which.
  const PETS = !PET ? [] : [{ id: "", name: PET, kind: house?.pet_kind || "dog" },
    ...(Array.isArray(house?.pets) ? house.pets : []).filter((x: any) => x && x.id && x.name).map((x: any) => ({ id: String(x.id), name: String(x.name), kind: String(x.kind || "dog") }))];
  let PETKEY = "", askWhich = false;
  const choosePet = (said: string) => {
    if (PETS.length < 2) return;
    const low = ` ${said.toLowerCase().replace(/[^a-z0-9' ]+/g, " ")} `;
    const hit = PETS.find((x) => low.includes(` ${x.name.toLowerCase()} `) || low.includes(` ${x.name.toLowerCase()}'s `));
    if (!hit) { askWhich = true; return; }
    PET = hit.name; DOG = hit.kind === "dog"; PETKEY = hit.id ? hit.id + "~" : "";
  };
  const whichPet = () => `Which pet? Say it with a name, like "${PETS.find((x) => x.kind === "dog") ? "walked " + PETS.find((x) => x.kind === "dog")!.name : "fed " + PETS[0].name}" or "fed ${PETS[PETS.length - 1].name}".`;
  const tz = house?.tz || "America/New_York";
  const { data: memRows } = await admin.from("members").select("user_id,name").eq("household", hh);
  const people: Person[] = (memRows ?? []).map((m: any) => ({ id: m.user_id, first: String(m.name || "").split(" ")[0], me: m.user_id === me }));
  const partner = people.find((x) => !x.me);
  const nameOf = (id: unknown) => id === me ? "you" : people.find((x) => x.id === id)?.first || "your partner";
  const NameOf = (id: unknown) => cap(nameOf(id));
  const HELP = helpFor(PET, DOG, partner?.first || "", house?.lights_mode || "");

  const clock = localNow(tz);
  const today = clock.date;
  // The pet's day runs until 4 AM, so a walk after midnight counts toward the evening before.
  const lateNight = clock.min < 4 * 60;
  // Morning runs until 6:30 PM, evening from 6:30 PM.
  const petDay = lateNight ? addDays(today, -1) : today;
  const part = lateNight || clock.min >= 18 * 60 + 30 ? "pm" : "am", label = part === "am" ? "morning" : "evening";
  const now = new Date().toISOString();
  const what = String(p.do ?? "").toLowerCase();
  const truthy = (v: unknown) => v === true || v === "1" || v === "true" || v === "yes";
  const clockOf = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const rel = (d: string) => d === today ? "today" : d === addDays(today, 1) ? "tomorrow" : d === addDays(today, -1) ? "yesterday" : fmtDate(d);
  const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4);
    return m < 2 ? "just now" : m < 60 ? `${m} minutes ago` : m < 120 ? "an hour ago" : m < 1440 ? `${Math.round(m / 60)} hours ago` : m < 2880 ? "yesterday" : `${Math.round(m / 1440)} days ago`; };

  // Every change is written down, so "undo" can put things back the way they were.
  const journal: { path: string; before: Doc | null }[] = [];
  const touched = new Set<string>();
  const w = {
    async set(path: string, data: Doc) { if (!touched.has(path)) { touched.add(path); journal.push({ path, before: await getDoc(hh, path) }); } await putDoc(hh, path, data); },
    async del(path: string) { if (!touched.has(path)) { touched.add(path); journal.push({ path, before: await getDoc(hh, path) }); } await dropDoc(hh, path); },
  };
  const finish = async (text: string, status = 200) => {
    if (journal.length) await admin.from("user_tokens").update({ last_voice: { at: now, said: text, ops: journal } }).eq("user_id", me);
    return say(text, status);
  };

  // ---------- the household's things, loaded once when needed ----------
  let cache: Record<string, { id: string; path: string; data: Doc }[]> | null = null;
  const load = async () => {
    if (cache) return cache;
    const { data } = await admin.from("docs").select("path,coll,data").eq("household", hh).in("coll", ["tasks", "bills", "events", "notes", "ideas"]);
    cache = { tasks: [], bills: [], events: [], notes: [], ideas: [] };
    for (const r of data ?? []) (cache[r.coll] ??= []).push({ id: r.path.split("/").pop(), path: r.path, data: r.data ?? {} });
    return cache;
  };
  const logDone = async (kind: string, title: string, by = me) => w.set(`activity/${newId()}`, { by, kind, title: String(title).slice(0, 120), at: now, week: weekOf(today) });

  // ---------- actions ----------
  const logPet = async (o: { walk?: boolean; fed?: boolean; pee?: boolean; poop?: boolean; by?: string }) => {
    if (!PET) return "This home doesn't have a pet set up. Add one in Homebase: tap the people in the top corner.";
    if (askWhich) return whichPet();
    if (!DOG) { if (!o.fed) return `${PET} doesn't get walks in Homebase. Try "fed ${PET}".`; o = { fed: true, by: o.by }; }
    const by = o.by || me, path = `mallie/${PETKEY}${petDay}`, cur = (await getDoc(hh, path)) ?? { date: petDay };
    const slot = { ...(cur[part] ?? {}) }, said: string[] = [];
    for (const kind of ["walk", "fed"] as const) {
      if (!o[kind]) continue;
      const already = slot[kind]?.at, rec = { ...(slot[kind] ?? {}) };
      if (!already) {
        const act = newId();
        await w.set(`activity/${act}`, { by, kind: "pet", title: `${kind === "walk" ? "Walked" : "Fed"} ${PET} (${label})`, at: now, week: weekOf(petDay) });
        Object.assign(rec, { by, at: now, act });
      }
      if (kind === "walk") {
        if (o.pee !== undefined) rec.pee = o.pee;
        if (o.poop !== undefined) rec.poop = o.poop;
        const extras = [rec.pee ? "pee" : "", rec.poop ? "poop" : ""].filter(Boolean).join(" and ");
        said.push(`${already ? "updated" : "logged"} ${PET}'s ${label} walk${extras ? ` with ${extras}` : ""}${by !== me && !already ? ` for ${NameOf(by)}` : ""}`);
      } else said.push(already ? `${PET} was already fed this ${label} by ${nameOf(slot.fed.by)}` : `logged ${PET}'s ${label} feeding${by !== me ? ` for ${NameOf(by)}` : ""}`);
      slot[kind] = rec;
    }
    cur[part] = slot; cur.date = petDay; if (PETKEY) cur.pet = PETKEY.slice(0, -1);
    await w.set(path, cur);
    return cap(said.join(", and ")) + ".";
  };
  const addGroceries = async (items: string[]) => {
    items = items.map((x) => String(x).trim()).filter(Boolean).slice(0, 25);
    if (!items.length) return null;
    const { tasks } = await load();
    const added: string[] = [], had: string[] = [];
    for (const it of items) {
      const k = gkey(it), same = tasks.find((x) => x.data.list === "grocery" && gkey(x.data.title) === k);
      if (same && !same.data.done) { had.push(it); continue; }
      if (same) await w.set(same.path, { ...same.data, done: false, doneAt: null, doneBy: null });   // already in the cart: back on the list
      else await w.set(`tasks/${newId()}`, { title: it.slice(0, 200), list: "grocery", who: "both", done: false, repeat: "none", due: "", createdBy: me, createdAt: now });
      added.push(it);
    }
    if (added.length) {   // count them toward the one-tap "usuals" on the grocery list
      const stats = (await getDoc(hh, "grocerystats/all")) ?? { items: {} };
      stats.items = stats.items ?? {};
      for (const it of added) { const k = gkey(it); if (!k) continue; const c = stats.items[k] ?? {}; stats.items[k] = { name: c.name || gname(it), n: (Number(c.n) || 0) + 1, last: now }; }
      await w.set("grocerystats/all", stats);
    }
    return [added.length ? `Added ${listOf(added)} to groceries.` : "", had.length ? `${cap(listOf(had))} ${had.length > 1 ? "were" : "was"} already on the list.` : ""].filter(Boolean).join(" ");
  };
  const addNote = async (text: string) => {
    const n = String(text ?? "").trim().slice(0, 1000);
    if (!n) return null;
    await w.set(`notes/${newId()}`, { text: n, by: me, at: now, likes: {} });
    return `Sent to ${partner?.first || "Homebase"}: ${quote(n)}`;
  };
  const completeTask = async (x: { path: string; data: Doc }) => {
    const t = x.data;
    if (t.list === "grocery" || !t.repeat || t.repeat === "none") {
      await w.set(x.path, { ...t, done: true, doneAt: now, doneBy: me });
      if (t.list !== "grocery") await logDone("task", t.title);
      return t.list === "grocery" ? `Checked off ${t.title}.` : `Checked off ${quote(t.title)}.`;
    }
    const base = isDate(t.due) && t.due > today ? t.due : today;
    const next = nextAfter(t.anchor || t.due || today, t.repeat, base);
    await w.set(x.path, { ...t, due: next, lastDoneAt: now, lastDoneBy: me });
    await logDone("task", t.title);
    return `Checked off ${quote(t.title)}. Next one is ${rel(next!)}.`;
  };
  // Who's home: Home, Heading home (with the drive time a Shortcut got from Apple Maps) or Out. Where someone is is never stored.
  const minutesOf = (v: unknown) => {   // "15", "15 min", "1 hr 5 min", "58 seconds", "900" (seconds) or "0:25"
    const t = String(v ?? "").toLowerCase().trim(); if (!t) return null;
    const hm = /^(\d{1,2}):(\d{2})/.exec(t); if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
    const h = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)\b/.exec(t), m = /(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes)\b/.exec(t);
    const sec = /(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds)\b/.exec(t);
    if (sec && !h && !m) return Math.max(1, Math.round(Number(sec[1]) / 60));   // "58 seconds": already there, call it 1 min
    let n = h || m ? (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0) : Number(t.replace(/[^0-9.]/g, ""));
    if (!isFinite(n) || n <= 0) return null; if (!h && !m && n > 300) n = n / 60;   // a bare big number is seconds
    return Math.min(600, Math.round(n));
  };
  const setWhere = async (state: string, min?: unknown) => {
    const eta = state === "heading" ? minutesOf(min) : null;
    const { data: old } = await admin.from("docs").select("path,data").eq("household", hh).eq("coll", "presence");
    await w.set(`presence/${newId()}`, { by: me, state, eta, at: now });
    for (const r of old ?? []) if (r.data?.by === me) await w.del(r.path);
    const who = partner?.first || "Homebase";
    return state === "home" ? `Welcome home. ${who} can see you're home.` : state === "out" ? `Got it. ${who} can see you're out for a while.`
      : `${who} can see you're heading home${eta ? `, about ${eta} minutes away` : ""}.`;
  };
  const openTodos = async () => (await load()).tasks.filter((x) => x.data.list !== "grocery" && !x.data.done);
  const openGroceries = async () => (await load()).tasks.filter((x) => x.data.list === "grocery" && !x.data.done);

  try {
    // ---------- one-tap buttons and NFC tags ----------
    if (["walk", "fed", "feed", "pee", "poop"].includes(what)) {
      const fed = what === "fed" || what === "feed";
      return await finish(await logPet({ walk: !fed, fed, pee: what === "pee" || truthy(p.pee) ? true : undefined, poop: what === "poop" || truthy(p.poop) ? true : undefined }));
    }
    if (what === "grocery" || what === "groceries") {
      const r = await addGroceries(String(p.text ?? "").split(/\s*(?:,|\band\b|\n)\s*/i));
      return r ? await finish(r) : say("Say what to add, like milk and eggs.", 400);
    }
    if (what === "note") { const r = await addNote(String(p.text ?? "")); return r ? await finish(r) : say("Say the note you want to leave.", 400); }
    if (what === "home" || what === "heading" || what === "out") return await finish(await setWhere(what, p.min));
    if (what && what !== "say" && what !== "update") return say("Homebase didn't understand that shortcut.", 400);

    // ---------- "Update Homebase": say anything ----------
    const text = String(p.text ?? "").trim();
    if (!text) return say(`What should I do? ${HELP}`);
    { const t = text.toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();
      if (/^(i'?m |i am )?(heading|headed|on my way|leaving for|going) home( now)?$|^(omw|on my way)$/.test(t)) return await finish(await setWhere("heading"));
      if (/^(i'?m |i am )?(home|back home|back)( now)?$/.test(t)) return await finish(await setWhere("home"));
      if (/^(i'?m |i am )?(out|going out|heading out)( for a (while|bit))?$/.test(t)) return await finish(await setWhere("out")); }
    // One word that only starts a sentence ("Send", "Tell", "Dog") means the shortcut cut the rest off:
    // iPhone sends everything after the first space only when the words are URL-encoded.
    if (/^(send|tell|leave|let|text|message|add|put|remind|ask|mark|check|paid|pay|what|what's|whats|when|has|have|did|does|do|is|are|can|could|please|update|the|i|we|my|our|dog|note|date|schedule|we're|got|bought|hey|ok|okay)$/i.test(text) && !/\s/.test(text)
      || !/\s/.test(text) && people.some((x) => x.first && x.first.toLowerCase() === text.toLowerCase()))
      return say(`I only heard ${quote(text)}. Your shortcut is cutting off everything after the first word. In the Shortcuts app, add a "URL Encode" step before "Get Contents of URL" (steps are in Homebase under Siri & shortcuts).`, 400);
    const lit = house?.lights_mode ? await askLights(hh, people.find((x) => x.me)?.first || "", text) : null;
    if (lit) {
      // "Undo" puts back notes and lists, not lights: don't let it reach past this to an older change.
      if (tok.last_voice) await admin.from("user_tokens").update({ last_voice: null }).eq("user_id", me);
      return say(lit);
    }
    choosePet(text);
    const it = interpret(text, { today, people, parseQuick: QP.parseQuick, grocerySection: QP.grocerySection,
      pet: PET ? { name: PET, kind: house?.pet_kind || "dog" } : null });

    switch (it.kind) {
      case "help": return say(HELP);
      case "thanks": return say("Anytime.");
      case "unknown": return say(`Homebase didn't catch that. ${HELP}`, 400);

      case "undo": {
        const lv = tok.last_voice as { at: string; said: string; ops: { path: string; before: Doc | null }[] } | null;
        if (!lv?.ops?.length) return say("There's nothing to undo.");
        for (const op of [...lv.ops].reverse()) { if (op.before) await putDoc(hh, op.path, op.before); else await dropDoc(hh, op.path); }
        await admin.from("user_tokens").update({ last_voice: null }).eq("user_id", me);
        return say(`Undone. That was: ${lv.said}`);
      }

      case "pet": return await finish(await logPet(it));
      case "note": return await finish((await addNote(it.text))!);
      case "grocery": { const r = await addGroceries(it.items); return r ? await finish(r) : say("Say what to add, like milk and eggs.", 400); }

      case "like": {
        const notes = (await load()).notes.filter((x) => x.data.by && x.data.by !== me).sort((a, b) => String(b.data.at).localeCompare(String(a.data.at)));
        const n = notes[0];
        if (!n) return say(`There are no notes from ${partner?.first || "your partner"} to like.`);
        if (n.data.likes?.[me]) return say(`You already liked ${partner?.first || "their"}'s last note: ${quote(n.data.text, 80)}`);
        await w.set(n.path, { ...n.data, likes: { ...(n.data.likes ?? {}), [me]: now } });
        return await finish(`Liked ${NameOf(n.data.by)}'s note: ${quote(n.data.text, 80)}`);
      }

      case "idea": {
        await w.set(`ideas/${newId()}`, { title: it.title.slice(0, 120), cost: "", notes: "", done: false, createdBy: me, createdAt: now });
        return await finish(`Saved date idea: ${quote(it.title)}`);
      }

      case "got": {
        const list = await openGroceries(), got: string[] = [], missing: string[] = [];
        for (const name of it.items) {
          const hit = bestMatch(name, list.filter((x) => !touched.has(x.path)), (x) => x.data.title, 0.5);
          if (hit) { await w.set(hit.item.path, { ...hit.item.data, done: true, doneAt: now, doneBy: me }); got.push(hit.item.data.title); }
          else missing.push(name);
        }
        if (!got.length) {   // "picked up the dry cleaning" may be a to-do
          const td = bestMatch(it.query, await openTodos(), (x) => x.data.title, 0.6);
          if (td) return await finish(await completeTask(td.item));
          return say(`${cap(listOf(missing))} ${missing.length > 1 ? "aren't" : "isn't"} on the grocery list, so nothing changed.`);
        }
        return await finish(`Checked off ${listOf(got)}.${missing.length ? ` ${cap(listOf(missing))} wasn't on the list.` : ""}`);
      }

      case "done": {
        const hit = bestMatch(it.query, await openTodos(), (x) => x.data.title, 0.5) ?? bestMatch(it.query, await openGroceries(), (x) => x.data.title, 0.5);
        if (!hit) return say(`I couldn't find a to-do like ${quote(it.query)}. Say "what's on my to-do list" to hear them.`);
        return await finish(await completeTask(hit.item));
      }

      case "paid": {
        const bills = (await load()).bills.filter((x) => isDate(x.data.due));
        const hit = bestMatch(it.query, bills, (x) => x.data.name, 0.5);
        if (!hit) return say(`I couldn't find an unpaid bill like ${quote(it.query)}.`);
        const b = hit.item.data, one = !b.repeat || b.repeat === "none";
        const history = [{ due: b.due, paidOn: today, by: me, amount: Number(b.amount) || 0 }].concat(b.history || []).slice(0, 24);
        const due = one ? "" : nextAfter(b.anchor || b.due, b.repeat, b.due);
        await w.set(hit.item.path, { ...b, due, history, paid: one });
        return await finish(`Marked ${b.name} paid, ${money(b.amount)}.${due ? ` Next due ${rel(due)}.` : ""}`);
      }

      case "add": {
        const q = it.parsed;
        if (it.maybeDone) {   // "I took out the trash": check off a matching to-do, or just count it
          const hit = bestMatch(it.maybeDone, await openTodos(), (x) => x.data.title, 0.6);
          if (hit) return await finish(await completeTask(hit.item));
          await logDone("task", cap(it.maybeDone));
          return await finish(`Nice. Logged ${quote(cap(it.maybeDone))} in this week's teamwork.`);
        }
        const base = { createdBy: me, createdAt: now };
        const whoTxt = (who: string) => who && who !== "both" ? ` for ${nameOf(who)}` : "";
        if (q.type === "bill") {
          if (q.amount == null) return say("How much is it? Say it again with the amount, like water bill $60 on the 12th.", 400);
          const due = q.date || today;
          await w.set(`bills/${newId()}`, { name: q.title.slice(0, 200), amount: Math.max(0, Number(q.amount) || 0), due, anchor: due, repeat: q.repeat || "monthly", autopay: !!q.autopay, who: q.who || "both", notes: "", history: [], paid: false, ...base });
          return await finish(`Added bill ${q.title}, ${money(q.amount)}, due ${rel(due)}${q.repeat && q.repeat !== "none" ? `, ${FREQ_WORD[q.repeat] || q.repeat}` : ""}.`);
        }
        if (q.type === "work") {
          const who = q.who && q.who !== "both" ? q.who : me, rep = q.repeat === "biweekly" ? "biweekly" : (q.repeat !== "none" || q.days.length) ? "weekly" : "none";
          const date = q.date || today;
          await w.set(`events/${newId()}`, { kind: "work", title: (q.title || "Work").slice(0, 80), who, repeat: rep, days: rep === "none" ? [] : (q.days.length ? q.days : [wday(date)]), date, time: q.time || "09:00", end: q.end || "17:00", until: "", notes: "", skip: [], ...base });
          return await finish(`Added ${who === me ? "your" : NameOf(who) + "'s"} ${rep === "none" ? `shift ${rel(date)}` : "work schedule"}, ${fmtTime(q.time || "09:00")} to ${fmtTime(q.end || "17:00")}.`);
        }
        if (q.type === "event") {
          const date = q.date || today;
          await w.set(`events/${newId()}`, { title: q.title.slice(0, 200), kind: q.kind || "event", date, time: q.time || "", repeat: q.repeat || "none", who: q.who || "both", notes: "", ...base });
          return await finish(`Added ${quote(q.title)} to the calendar${whoTxt(q.who)}, ${rel(date)}${q.time ? ` at ${fmtTime(q.time)}` : ""}${q.repeat && q.repeat !== "none" ? `, ${FREQ_WORD[q.repeat] || q.repeat}` : ""}.`);
        }
        const due = q.date || (q.repeat !== "none" ? today : "");
        await w.set(`tasks/${newId()}`, { title: q.title.slice(0, 200), list: "todo", who: q.who || "both", notes: "", repeat: q.repeat || "none", due, anchor: due, done: false, ...base });
        return await finish(`Added to-do ${quote(q.title)}${whoTxt(q.who)}${due ? `, ${rel(due)}` : ""}${q.repeat && q.repeat !== "none" ? `, ${FREQ_WORD[q.repeat] || q.repeat}` : ""}.`);
      }

      case "ask": return say(await answer(it));
    }
    return say(`Homebase didn't catch that. ${HELP}`, 400);
  } catch (e) {
    console.error(e);
    return say("Homebase couldn't save that. Try again in a moment.", 500);
  }

  // ---------- questions, read back by Siri ----------
  async function answer(a: { topic: string; day: string | null; week: boolean; person: string | null; query: string }) {
    const { tasks, bills, events, notes, ideas } = await load();
    const mine = (who: unknown) => !a.person || !who || who === "both" || who === a.person;
    const shiftsOn = (d: string) => events.filter((x) => x.data.kind === "work" && eventDates(x.data, d, d).length);
    const shiftTxt = (x: { data: Doc }) => `${NameOf(x.data.who)} ${x.data.who === me ? "work" : "works"} ${fmtTime(x.data.time)} to ${fmtTime(x.data.end)}`;
    const evTxt = (e: Doc) => `${e.title}${e.time ? ` at ${fmtTime(e.time)}` : ""}${e.who && e.who !== "both" ? ` (${nameOf(e.who)})` : ""}`;
    const nextOcc = (e: Doc, days: number) => eventDates(e, today, addDays(today, days))[0];

    switch (a.topic) {
      case "weather": {
        const { data: h } = await admin.from("households").select("lat,lon,place").eq("id", hh).maybeSingle();
        if (h?.lat == null || h?.lon == null) return "Weather isn't set up yet. Add your city in Homebase under Alerts.";
        const d = a.day && a.day !== today ? 1 : 0;
        try {
          const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${h.lat}&longitude=${h.lon}&current=temperature_2m&hourly=precipitation_probability&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&temperature_unit=fahrenheit&timezone=${encodeURIComponent(tz)}&forecast_days=2`);
          const w = await r.json();
          const hi = Math.round(w.daily.temperature_2m_max[d]), lo = Math.round(w.daily.temperature_2m_min[d]), code = w.daily.weather_code[d];
          const sky = code >= 95 ? "storms" : code >= 71 && code <= 86 ? "snow" : code >= 51 ? "rain" : code === 45 || code === 48 ? "fog" : code <= 1 ? "sunny" : code <= 2 ? "partly cloudy" : "cloudy";
          const probs: number[] = (w.hourly.precipitation_probability ?? []).slice(d * 24, d * 24 + 24);
          const wet = probs.map((x, i) => [i, x] as const).filter(([i, x]) => i >= 6 && x >= 50).map(([i]) => i);
          const hr = (x: number) => `${x % 12 || 12} ${x >= 12 ? "PM" : "AM"}`;
          let out = `${d ? "Tomorrow" : "Today"} in ${h.place || "your area"}: ${sky}, high ${hi}°, low ${lo}°.`;
          if (!d && w.current?.temperature_2m != null) out = `It's ${Math.round(w.current.temperature_2m)}° now. ` + out;
          if (wet.length) out += ` Rain likely around ${hr(wet[0])}${wet.length > 1 ? ` to ${hr(wet[wet.length - 1] + 1)}` : ""}.`;
          if (PET && DOG && wet.some((x) => x >= 21 && x <= 22)) out += ` Walk ${PET} early tonight.`;
          return out;
        } catch { return "Couldn't get the weather right now."; }
      }
      case "pet": {
        if (!PET) return "This home doesn't have a pet set up.";
        if (askWhich) return whichPet();
        const d = (await getDoc(hh, `mallie/${PETKEY}${petDay}`)) ?? {};
        const slot = (k: "am" | "pm", when: string) => {
          const x = d[k] ?? {};
          const walk = x.walk?.at ? `was walked by ${nameOf(x.walk.by)} at ${clockOf(x.walk.at)}${(() => { const ex = [x.walk.pee ? "pee" : "", x.walk.poop ? "poop" : ""].filter(Boolean).join(" and "); return ex ? ` with ${ex}` : ", no pee or poop logged"; })()}` : "hasn't been walked";
          const fed = x.fed?.at ? `fed by ${nameOf(x.fed.by)} at ${clockOf(x.fed.at)}` : "hasn't been fed";
          return DOG ? `${when} ${PET} ${walk}, and ${fed}.` : `${when} ${PET} ${x.fed?.at ? "was " + fed : fed}.`;
        };
        return part === "am" ? slot("am", "This morning") : `${slot("am", "This morning")} ${slot("pm", "This evening")}`;
      }
      case "grocery": {
        const list = tasks.filter((x) => x.data.list === "grocery" && !x.data.done);
        const m = a.query.match(/\b(?:need|have|got|on the list|out of)\s+(?:any\s+|some\s+|more\s+)?(.+?)(?:\s+on the list)?$/);
        if (m && !/\b(list|store|grocer|groceries|anything)\b/.test(m[1])) {
          const hit = bestMatch(m[1], list, (x) => x.data.title, 0.5);
          return hit ? `Yes, ${hit.item.data.title} is on the grocery list.` : `${cap(m[1])} isn't on the grocery list. Say "add ${m[1]}" to add it.`;
        }
        if (!list.length) return "The grocery list is empty.";
        const names = list.map((x) => x.data.title);
        return `${names.length} on the grocery list: ${listOf(names.slice(0, 15))}${names.length > 15 ? `, and ${names.length - 15} more` : ""}.`;
      }
      case "bills": {
        const open = bills.filter((x) => isDate(x.data.due) && mine(x.data.who)).sort((x, y) => x.data.due.localeCompare(y.data.due));
        const hit = bestMatch(a.query, open, (x) => x.data.name, 0.99);
        const bt = (b: Doc) => `${b.name} ${money(b.amount)} ${b.due < today ? `was due ${rel(b.due)}` : `due ${rel(b.due)}`}${b.autopay ? " (autopay)" : ""}`;
        if (hit) return `${bt(hit.item.data)}.`;
        const late = open.filter((x) => x.data.due < today && !x.data.autopay), soon = open.filter((x) => x.data.due >= today && x.data.due <= addDays(today, 30));
        if (!late.length && !soon.length) return "No bills due in the next 30 days.";
        return [late.length ? `Late: ${listOf(late.map((x) => bt(x.data)))}.` : "", soon.length ? `Coming up: ${listOf(soon.slice(0, 5).map((x) => bt(x.data)))}.` : ""].filter(Boolean).join(" ");
      }
      case "notes": {
        const list = notes.filter((x) => !a.person || x.data.by === a.person || a.person === me).sort((x, y) => String(y.data.at).localeCompare(String(x.data.at)));
        const fromPartner = list.filter((x) => x.data.by !== me);
        const pick = (a.person && a.person !== me ? list : fromPartner.length ? fromPartner : list).slice(0, 2);
        if (!pick.length) return "No notes yet.";
        return pick.map((x) => `${NameOf(x.data.by)}, ${ago(x.data.at)}: ${quote(x.data.text, 140)}${x.data.likes && Object.keys(x.data.likes).some((k) => x.data.likes[k] && k !== x.data.by) ? " (liked)" : ""}`).join(". ") + ".";
      }
      case "date": {
        const next = events.filter((x) => x.data.kind === "date").map((x) => ({ e: x.data, d: nextOcc(x.data, 180) })).filter((x) => x.d).sort((x, y) => x.d!.localeCompare(y.d!))[0];
        return next ? `Next date night: ${next.e.title && next.e.title !== "Date night" ? next.e.title + ", " : ""}${rel(next.d!)}${next.e.time ? ` at ${fmtTime(next.e.time)}` : ""}.` : `No date night planned yet. Say "date night Saturday at 7" to add one.`;
      }
      case "ideas": {
        const open = ideas.filter((x) => !x.data.done).map((x) => x.data.title);
        return open.length ? `${open.length} date ideas: ${listOf(open.slice(0, 8))}.` : `The idea jar is empty. Say "date idea" and then the idea to add one.`;
      }
      case "big": {
        const big = events.filter((x) => x.data.kind === "birthday" || x.data.kind === "anniversary").map((x) => ({ e: x.data, d: nextOcc(x.data, 366) })).filter((x) => x.d)
          .sort((x, y) => x.d!.localeCompare(y.d!));
        const named = a.person ? big.filter((x) => x.e.who === a.person || new RegExp(people.find((pp) => pp.id === a.person)?.first || "^$", "i").test(x.e.title)) : [];
        const pick = (named.length ? named : big).slice(0, named.length ? 1 : 3);
        if (!pick.length) return "No birthdays or anniversaries saved yet.";
        return pick.map((x) => `${x.e.title} is ${rel(x.d!)}${x.d !== today ? ` (in ${dn(x.d!) - dn(today)} days)` : ""}`).join(". ") + ".";
      }
      case "work": {
        if (a.day) {
          const s = shiftsOn(a.day).filter((x) => !a.person || x.data.who === a.person);
          if (!s.length) return a.person ? `${NameOf(a.person)} ${a.person === me ? "aren't" : "isn't"} working ${rel(a.day)}.` : `Nobody's working ${rel(a.day)}.`;
          return `${rel(a.day) === "today" ? "Today" : cap(rel(a.day))}: ${listOf(s.map(shiftTxt))}.`;
        }
        const who = a.person || me;
        for (let i = 0; i < 21; i++) {
          const d = addDays(today, i), s = shiftsOn(d).find((x) => x.data.who === who);
          if (s) return `${NameOf(who)} ${who === me ? "work" : "works"} ${rel(d)}, ${fmtTime(s.data.time)} to ${fmtTime(s.data.end)}.`;
        }
        return `No shifts for ${nameOf(who)} in the next 3 weeks.`;
      }
      case "todo": {
        const open = tasks.filter((x) => x.data.list !== "grocery" && !x.data.done && mine(x.data.who));
        const late = open.filter((x) => isDate(x.data.due) && x.data.due < today), now_ = open.filter((x) => x.data.due === today);
        const rest = open.filter((x) => !isDate(x.data.due));
        if (!late.length && !now_.length && !rest.length) return "Nothing on the to-do list. Nice.";
        return [now_.length ? `Today: ${listOf(now_.map((x) => x.data.title))}.` : "Nothing due today.",
          late.length ? `Late: ${listOf(late.map((x) => x.data.title))}.` : "",
          rest.length ? `Anytime: ${listOf(rest.slice(0, 6).map((x) => x.data.title))}${rest.length > 6 ? `, and ${rest.length - 6} more` : ""}.` : ""].filter(Boolean).join(" ");
      }
      default: {   // agenda
        const dayTxt = (d: string) => {
          const ev = events.filter((x) => x.data.kind !== "work" && mine(x.data.who) && eventDates(x.data, d, d).length).map((x) => x.data).sort((x, y) => String(x.time || "99").localeCompare(String(y.time || "99")));
          const sh = shiftsOn(d).filter((x) => !a.person || x.data.who === a.person);
          const td = tasks.filter((x) => x.data.list !== "grocery" && !x.data.done && x.data.due === d && mine(x.data.who)).map((x) => x.data.title);
          const bl = bills.filter((x) => x.data.due === d && !x.data.autopay).map((x) => `${x.data.name} ${money(x.data.amount)} due`);
          const parts = [...ev.map(evTxt), ...sh.map(shiftTxt), ...bl, ...(td.length ? [`to-do: ${listOf(td)}`] : [])];
          return parts;
        };
        if (a.week) {
          const out: string[] = [];
          for (let i = 0; i < 7; i++) { const d = addDays(today, i), parts = dayTxt(d).filter((x) => !/ works? \d/.test(x)); if (parts.length) out.push(`${cap(rel(d))}: ${parts.join("; ")}`); }
          return out.length ? out.join(". ") + "." : "Nothing on the calendar this week.";
        }
        const d = a.day || today, parts = dayTxt(d);
        const late = d === today ? tasks.filter((x) => x.data.list !== "grocery" && !x.data.done && isDate(x.data.due) && x.data.due < today && mine(x.data.who)).length : 0;
        let out = parts.length ? `${cap(rel(d))}: ${parts.join("; ")}.` : `Nothing on ${rel(d) === "today" || rel(d) === "tomorrow" ? rel(d) : fmtDate(d)}.`;
        if (late) out += ` Plus ${late} late to-do${late > 1 ? "s" : ""}.`;
        if (!parts.length && !a.day) {
          for (let i = 1; i <= 14; i++) { const dd = addDays(today, i), pp = dayTxt(dd).filter((x) => !/ works? \d/.test(x)); if (pp.length) { out += ` Next up, ${rel(dd)}: ${pp[0]}.`; break; } }
        }
        return out;
      }
    }
  }
});
