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


// ---------- iPhone Calendar feed ----------
// Subscribe at webcal://<project>.supabase.co/functions/v1/ics?t=<your calendar token>
const esc = (s: unknown) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
function fold(line: string) {
  const out: string[] = []; let cur = "";
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > 74) { out.push(cur); cur = " " + ch; } else cur += ch;
  }
  out.push(cur); return out.join("\r\n");
}
const dt = (d: string, t?: string) => d.replace(/-/g, "") + (t ? "T" + t.replace(":", "") + "00" : "");
const BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
function rrule(rep: string) {
  return ({ daily: "FREQ=DAILY", weekly: "FREQ=WEEKLY", biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY",
    quarterly: "FREQ=MONTHLY;INTERVAL=3", yearly: "FREQ=YEARLY" } as Record<string, string>)[rep] ?? "";
}
function vevent(uid: string, title: string, date: string, opts: { time?: string; end?: string; mins?: number; rule?: string; until?: string; ex?: string[]; notes?: string; alarm?: number; place?: string } = {}) {
  const L = ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`, `SUMMARY:${esc(title)}`];
  if (opts.time) {
    L.push(`DTSTART:${dt(date, opts.time)}`);
    let endD = date, endT = opts.end;
    if (!endT) { const m = toMin(opts.time) + (opts.mins ?? 60); endT = `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; if (m >= 1440) endD = addDays(date, 1); }
    else if (endT <= opts.time) endD = addDays(date, 1);
    L.push(`DTEND:${dt(endD, endT)}`);
  } else {
    L.push(`DTSTART;VALUE=DATE:${dt(date)}`, `DTEND;VALUE=DATE:${dt(addDays(date, 1))}`);
  }
  if (opts.rule) L.push(`RRULE:${opts.rule}${opts.until ? `;UNTIL=${dt(opts.until)}${opts.time ? "T235959" : ""}` : ""}`);
  for (const x of opts.ex ?? []) L.push(opts.time ? `EXDATE:${dt(x, opts.time)}` : `EXDATE;VALUE=DATE:${dt(x)}`);
  if (opts.place) L.push(`LOCATION:${esc(opts.place)}`);
  if (opts.notes) L.push(`DESCRIPTION:${esc(opts.notes)}`);
  if (opts.alarm != null) L.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(title)}`, `TRIGGER:-PT${opts.alarm}M`, "END:VALARM");
  L.push("END:VEVENT");
  return L.map(fold).join("\r\n");
}

Deno.serve(async (req) => {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  if (!/^[0-9a-f]{36}$/.test(t)) return new Response("Not found", { status: 404 });
  const { data: tok } = await admin.from("user_tokens").select("user_id").eq("cal", t).maybeSingle();
  if (!tok) return new Response("Not found", { status: 404 });
  const { data: me } = await admin.from("members").select("household").eq("user_id", tok.user_id).maybeSingle();
  if (!me) return new Response("Not found", { status: 404 });
  const { data: hh } = await admin.from("households").select("tz").eq("id", me.household).maybeSingle();
  const { data: members } = await admin.from("members").select("user_id,name").eq("household", me.household);
  const name = (u: string) => (members ?? []).find((m) => m.user_id === u)?.name?.split(" ")[0] || "";
  const { data: rows } = await admin.from("docs").select("coll,path,data").eq("household", me.household).in("coll", ["events", "bills", "tasks"]);
  const T = localNow(hh?.tz || "America/New_York").date;
  const out: string[] = [];
  for (const r of rows ?? []) {
    const d = r.data as Doc, uid = `${r.path.replace("/", "-")}@homebase`;
    if (r.coll === "events" && isDate(d.date)) {
      if (d.kind === "work") {
        const who = name(d.who);
        const title = `${who ? who + " · " : ""}${d.title || "Work"}`;
        if (Array.isArray(d.days) && d.days.length && (d.repeat === "weekly" || d.repeat === "biweekly")) {
          let start = d.date; for (let i = 0; i < 7 && !d.days.includes(wday(start)); i++) start = addDays(start, 1);
          const rule = `FREQ=WEEKLY${d.repeat === "biweekly" ? ";INTERVAL=2" : ""};WKST=SU;BYDAY=${d.days.map((x: number) => BYDAY[x]).join(",")}`; // weeks start Sunday, same as the app
          out.push(vevent(uid, title, start, { time: d.time, end: d.end, rule, until: d.until || undefined, ex: d.skip, notes: d.notes }));
        } else out.push(vevent(uid, title, d.date, { time: d.time, end: d.end, notes: d.notes }));
      } else {
        const big = d.kind === "birthday" || d.kind === "anniversary";
        const title = (d.kind === "date" ? "❤️ " : big ? "🎉 " : "") + (d.title || "Event");
        out.push(vevent(uid, title, d.date, { time: big ? undefined : d.time || undefined, end: big || !d.time ? undefined : d.end || undefined, place: d.place || undefined, mins: d.kind === "date" ? 150 : 60,
          rule: rrule(d.repeat || "none") || undefined, until: d.until || undefined, ex: d.skip, notes: d.notes, alarm: big ? undefined : (d.time ? 60 : undefined) }));
      }
    }
    if (r.coll === "bills" && isDate(d.due)) {
      for (const day of between(d.anchor || d.due, d.repeat || "none", d.due, addDays(T, 400)).filter((x) => x >= d.due)) {
        out.push(vevent(`${r.path.replace("/", "-")}-${day}@homebase`, `💵 ${d.name} · ${money(d.amount)}${d.autopay ? " (autopay)" : ""}`, day, { notes: d.notes }));
      }
    }
    if (r.coll === "tasks" && d.list !== "grocery" && !d.done && isDate(d.due)) {
      const who = d.who && d.who !== "both" ? ` (${name(d.who)})` : "";
      out.push(vevent(uid, `✓ ${d.title}${who}`, d.due, { notes: d.notes }));
    }
  }
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Homebase//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Homebase", "X-WR-CALDESC:Your shared Homebase plans", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    ...out, "END:VCALENDAR"].join("\r\n") + "\r\n";
  return new Response(body, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store" } });
});
