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
// https://<project>.supabase.co/functions/v1/quick?t=<your shortcut token>&do=say&text=dog walked and peed
// (or do=walk|fed|pee|poop|grocery|note[&text=...] for one-tap buttons and NFC tags)
// Replies with one plain sentence, which the Shortcuts app shows or Siri reads aloud.
const PET = "Mallie";
const newId = () => { const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; return Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => a[x % a.length]).join(""); };
const QTY_RE = /^\s*(\d+(\.\d+)?|a|an|one|two|three|four|five|six|a few|some)\s*(x|lbs?|pounds?|oz|ounces?|gallons?|gal|dozen|packs?|bags?|boxes?|cans?|bottles?|jars?|bunch(es)?|heads?|loaf|loaves|cartons?)?\s+(of\s+)?/i;
const gkey = (n: string) => String(n || "").toLowerCase().replace(QTY_RE, "").replace(/[^a-z0-9 &'-]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
const gname = (n: string) => { const x = String(n || "").replace(QTY_RE, "").trim(); return x.charAt(0).toUpperCase() + x.slice(1); };
const say = (text: string, status = 200) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" } });

/** Reads a spoken sentence ("dog walked and pooped", "fed Mallie", "add milk and eggs", "note: call the vet")
    and returns what to do. Dog words win over everything else, since that's what the shortcut is mostly for. */
export function understand(raw: string) {
  let t = String(raw || "").toLowerCase().replace(/[“”"]/g, "").replace(/[.!?]+$/g, "").trim();
  t = t.replace(/^(hey siri,?\s*)?(please\s+)?(update|tell|log (to|in))\s+(home ?base|homebass|home bass)\s*(with|that|to say)?\s*[:,]?\s*/, "")
       .replace(/^(home ?base)\s*[:,]?\s*/, "").trim();
  // groceries and notes first, so "add dog food" or "note: the dog ate a sock" go where they say
  let m = t.match(/^(?:add|put|buy|get|grocery|groceries|we need|need)\s+(.+?)(?:\s+(?:to|on)\s+(?:the\s+)?(?:grocery|groceries|shopping)(?:\s+list)?)?$/);
  if (m && !/\b(walk|walked|walking)\b/.test(m[1])) return { grocery: m[1] };
  m = t.match(/^(?:groceries|grocery list|shopping list)\s*[:,-]?\s*(.+)$/);
  if (m) return { grocery: m[1] };
  m = t.match(/^(?:note|leave a note|send a note|message|tell (?:kayla|trevor|her|him))\s*(?:that|saying|:|,|-)?\s*(.+)$/);
  if (m) return { note: raw.replace(/^[^:,]*?(note|message|tell \w+)\s*(that|saying|:|,|-)?\s*/i, "").trim() || m[1] };
  const walk = /\b(walk|walked|walkies|walking|went out|took (her|the dog|mallie) out|outside)\b/.test(t);
  const pee = /\b(pee|peed|pees|peeing|wee|weed|piss|pissed|tinkle|tinkled|number one|#1)\b/.test(t);
  const poop = /\b(poop|pooped|poops|pooping|poo|pooed|poo'd|pood|dump|dumped|number two|#2|did her business)\b/.test(t);
  const fed = /\b(fed|feed|fead|fet|ate|eaten|eat|food|breakfast|dinner|meal|kibble)\b/.test(t);
  const noPee = /\b(no|didn'?t|did not|without)\s+(pee|peeing|wee)/.test(t);
  const noPoop = /\b(no|didn'?t|did not|without)\s+(poop|pooping|poo)/.test(t);
  if (walk || pee || poop || fed) return { pet: { walk: walk || pee || poop, pee: pee && !noPee, poop: poop && !noPoop, fed } };
  return {};
}

async function setDoc(household: string, path: string, data: Doc) {
  const coll = path.slice(0, path.lastIndexOf("/"));
  const { error } = await admin.from("docs").upsert({ household, path, coll, data, updated_at: new Date().toISOString() }, { onConflict: "household,path" });
  if (error) throw error;
}
async function getDoc(household: string, path: string) {
  const { data } = await admin.from("docs").select("data").eq("household", household).eq("path", path).maybeSingle();
  return (data?.data ?? null) as Doc | null;
}

Deno.serve(async (req) => {
  const url = new URL(req.url); let p: Record<string, string> = Object.fromEntries(url.searchParams.entries());
  if (req.method === "POST") { try { p = { ...p, ...(await req.json()) }; } catch { /* query string only */ } }
  if (!/^[0-9a-f]{36}$/.test(p.t ?? "")) return say("That shortcut link isn't valid. Copy it again from Homebase.", 401);
  const { data: tok } = await admin.from("user_tokens").select("user_id").eq("quick", p.t).maybeSingle();
  if (!tok) return say("That shortcut link isn't valid anymore. Copy a new one from Homebase.", 401);
  const me = tok.user_id;
  const { data: mem } = await admin.from("members").select("household").eq("user_id", me).maybeSingle();
  if (!mem) return say("You're not in a Homebase household.", 403);
  const hh = mem.household;
  const { data: house } = await admin.from("households").select("tz").eq("id", hh).maybeSingle();
  const clock = localNow(house?.tz || "America/New_York");
  // Mallie's day runs until 4 AM, so a walk after midnight counts toward the evening before.
  const lateNight = clock.min < 4 * 60;
  const T = lateNight ? addDays(clock.date, -1) : clock.date;
  const part = lateNight || clock.min >= 14 * 60 ? "pm" : "am", label = part === "am" ? "morning" : "evening";
  const now = new Date().toISOString();
  const what = String(p.do ?? "").toLowerCase();
  const truthy = (v: unknown) => v === true || v === "1" || v === "true" || v === "yes";
  try {
    // Log a walk and/or feeding for the current part of Mallie's day; returns the sentence to say back.
    const logPet = async (o: { walk?: boolean; fed?: boolean; pee?: boolean; poop?: boolean }) => {
      const path = `mallie/${T}`, cur = (await getDoc(hh, path)) ?? { date: T };
      const slot = { ...(cur[part] ?? {}) }, said: string[] = [];
      for (const kind of ["walk", "fed"] as const) {
        if (!o[kind]) continue;
        const already = slot[kind]?.at, rec = { ...(slot[kind] ?? {}) };
        if (!already) {
          const act = newId();
          await setDoc(hh, `activity/${act}`, { by: me, kind: "pet", title: `${kind === "walk" ? "Walked" : "Fed"} ${PET} (${label})`, at: now, week: weekOf(T) });
          Object.assign(rec, { by: me, at: now, act });
        }
        if (kind === "walk") {
          if (o.pee) rec.pee = true;
          if (o.poop) rec.poop = true;
          const extras = [rec.pee ? "pee" : "", rec.poop ? "poop" : ""].filter(Boolean).join(" and ");
          said.push(`${already ? "updated" : "logged"} ${PET}'s ${label} walk${extras ? ` with ${extras}` : ""}`);
        } else said.push(already ? `${PET} was already fed this ${label}` : `logged ${PET}'s ${label} feeding`);
        slot[kind] = rec;
      }
      cur[part] = slot; cur.date = T;
      await setDoc(hh, path, cur);
      const out = said.join(", and ");
      return out.charAt(0).toUpperCase() + out.slice(1) + ".";
    };
    const addGroceries = async (text: string) => {
      const items = String(text ?? "").split(/\s*(?:,|\band\b|\n)\s*/i).map((x) => x.trim()).filter(Boolean).slice(0, 20);
      if (!items.length) return null;
      for (const it of items) await setDoc(hh, `tasks/${newId()}`, { title: it.slice(0, 200), list: "grocery", who: "both", done: false, repeat: "none", due: "", createdBy: me, createdAt: now });
      // count them toward the one-tap "usuals" on the grocery list
      const stats = (await getDoc(hh, "grocerystats/all")) ?? { items: {} };
      stats.items = stats.items ?? {};
      for (const it of items) {
        const k = gkey(it); if (!k) continue;
        const cur = stats.items[k] ?? {};
        stats.items[k] = { name: cur.name || gname(it), n: (Number(cur.n) || 0) + 1, last: now };
      }
      await setDoc(hh, "grocerystats/all", stats);
      return `Added ${items.join(", ")} to groceries.`;
    };
    const addNote = async (text: string) => {
      const n = String(text ?? "").trim().slice(0, 1000);
      if (!n) return null;
      await setDoc(hh, `notes/${newId()}`, { text: n, by: me, at: now, likes: {} });
      return "Note sent.";
    };

    // One shortcut for everything: "Update Homebase", then say what happened.
    if (what === "say" || what === "update" || (!what && p.text)) {
      const u = understand(String(p.text ?? ""));
      if (u.pet) return say(await logPet(u.pet));
      if (u.grocery) return say((await addGroceries(u.grocery)) ?? "Say what to add, like milk and eggs.");
      if (u.note) return say((await addNote(u.note)) ?? "Say the note you want to leave.");
      return say(`Homebase didn't catch that. Try "dog walked and peed", "dog fed", "add milk", or "note, I'll be late".`, 400);
    }
    if (["walk", "fed", "feed", "pee", "poop"].includes(what)) {
      const fed = what === "fed" || what === "feed";
      return say(await logPet({ walk: !fed, fed, pee: what === "pee" || truthy(p.pee), poop: what === "poop" || truthy(p.poop) }));
    }
    if (what === "grocery" || what === "groceries") return say((await addGroceries(String(p.text ?? ""))) ?? "Say what to add, like milk and eggs.", 200);
    if (what === "note") return say((await addNote(String(p.text ?? ""))) ?? "Say the note you want to leave.", 200);
    return say("Homebase didn't understand that shortcut.", 400);
  } catch (e) {
    console.error(e);
    return say("Homebase couldn't save that. Try again in a moment.", 500);
  }
});
