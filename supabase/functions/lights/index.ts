// Homebase lights for every home: Govee and LIFX (each home pastes its own key), Philips Hue (each home signs in
// to its own Hue account) and Alexa routine buttons (any light Alexa controls). Keys, Hue sign-ins and Alexa links
// stay in the database vault.
//  - From the app (signed in): { action: "list" | "refresh" | "connect" | "disconnect" | "set" | "room" | "edit" | "hide"
//                                | "button_add" | "button_run" | "button_del" | "hue_start"
//                                | "routine_save" | "routine_run" | "routine_off" | "routine_del", ... }
//  - From the once-a-minute database check (with the cron secret, only while a routine timer runs): { type: "tick" }
//  - From Hue's sign-in page (GET, the Hue app's callback URL): ?code=...&state=...
//  - From Siri (the quick function, with the cron secret): { type: "say", household, by, text }
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import Anthropic from "npm:@anthropic-ai/sdk";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Fail extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const errText = (e: unknown) => e instanceof Error ? e.message : String(e);
let cronSecret: string | null = null;
async function getCronSecret() {
  if (cronSecret === null) cronSecret = Deno.env.get("CRON_SECRET") || "";
  if (!cronSecret) { const { data } = await admin.rpc("app_secret", { p_name: "CRON_SECRET" }); cronSecret = (data as string) || ""; }
  return cronSecret;
}

type Caps = { color: boolean; brightness: [number, number]; white?: [number, number] | null };
type Light = { household: string; id: string; provider: string; sku: string; device: string; name: string; room: string; caps: Caps;
  is_on: boolean; brightness: number; color: string | null; reachable: boolean; sort: number };
type Found = Omit<Light, "household" | "sort" | "room"> & { room?: string; state?: boolean };
type Patch = { on?: boolean; brightness?: number; color?: string };
type Provider = { list(): Promise<Found[]>; state?(l: Light): Promise<Partial<Light>>; set(l: Light, p: Patch): Promise<void> };
const PROVIDERS = ["govee", "lifx"];   // pasted keys; Hue connects by signing in
const NAMES: Record<string, string> = { govee: "Govee", lifx: "LIFX", hue: "Hue" };
const APP_URL = Deno.env.get("APP_URL") || "https://tlenk99.github.io/Homebase-friends/";
// A light's colour is "#rrggbb", or a white shade written as kelvin, like "2700K" (warm), "4000K" (neutral), "6500K" (daylight).
const WHITE = /^(\d{4})K$/i;
const kOf = (c: string | null | undefined) => { const m = WHITE.exec(String(c || "")); return m ? Number(m[1]) : 0; };
const isShade = (c: unknown) => typeof c === "string" && (/^#[0-9a-f]{6}$/i.test(c) || (WHITE.test(c) && kOf(c) >= 1500 && kOf(c) <= 9000));
/** The RGB a white shade looks like, for lights that only take colours. */
function kelvinToHex(kelvin: number) {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return "#" + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
}
const shadeLabel = (k: number) => (k < 3300 ? "warm white" : k < 5000 ? "neutral white" : "daylight");
const hex = (n: number) => "#" + Math.max(0, Math.min(0xffffff, Math.round(n))).toString(16).padStart(6, "0");

// ---------- Govee ----------
// Govee allows 10,000 requests a day for each API key. Every request is counted per home (fl_sync.govee_calls);
// near the limit, sync() reads the lights less often so switching them keeps working.
const GOVEE_DAILY = 10000;
async function goveeUsed(household: string, n = 0): Promise<number> {
  try { const { data } = await admin.rpc("fl_govee_add", { p_household: household, n }); return Number(data) || 0; }
  catch (e) { console.warn("[lights] govee usage", errText(e)); return 0; }
}
function govee(key: string, household: string): Provider {
  const BASE = "https://openapi.api.govee.com/router/api/v1";
  async function req(method: string, path: string, body?: unknown, again = false): Promise<any> {
    await goveeUsed(household, 1);
    const res = await fetch(BASE + path, { method, headers: { "Govee-API-Key": key, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    const json = await res.json().catch(() => ({}));
    if (res.status === 429 || json.code === 429) {
      if (!again) { await new Promise((r) => setTimeout(r, 1500)); return req(method, path, body, true); }
      throw new Fail("Govee is busy (too many changes in a minute). Try again in a minute.", 429);
    }
    if (res.status === 401 || res.status === 403 || json.code === 401) throw new Fail("Govee didn't accept that API key. Check you copied all of it.", 400);
    if (!res.ok || (json.code && json.code !== 200)) throw new Fail(`Govee: ${json.msg || json.message || res.status}`, 502);
    return json;
  }
  return {
    async list() {
      const devs: any[] = (await req("GET", "/user/devices")).data || [];
      return devs.filter((d) => (d.capabilities || []).some((c: any) => c.instance === "powerSwitch")).map((d) => {
        const caps: Caps = { color: false, brightness: [1, 100] };
        for (const c of d.capabilities || []) {
          const r = c.parameters && c.parameters.range;
          if (c.instance === "colorRgb") caps.color = true;
          if (c.instance === "brightness" && r) caps.brightness = [Number(r.min) || 0, Number(r.max) || 100];
          if (c.instance === "colorTemperatureK" && r) caps.white = [Number(r.min) || 2000, Number(r.max) || 9000];
        }
        return { id: "govee:" + d.device, provider: "govee", sku: String(d.sku || ""), device: String(d.device), name: String(d.deviceName || d.sku || "Light"),
          caps, is_on: false, brightness: 100, color: null, reachable: true };
      });
    },
    async state(l) {
      const json = await req("POST", "/device/state", { requestId: crypto.randomUUID(), payload: { sku: l.sku, device: l.device } });
      const caps: any[] = (json.payload && json.payload.capabilities) || [];
      const val = (i: string) => { const c = caps.find((x) => x.instance === i); return c && c.state ? c.state.value : undefined; };
      const [lo, hi] = l.caps.brightness || [1, 100];
      const b = Number(val("brightness"));
      const rgb = Number(val("colorRgb")), kel = Number(val("colorTemperatureK"));
      return { reachable: val("online") !== false, is_on: Number(val("powerSwitch")) === 1,
        brightness: Number.isFinite(b) && val("brightness") !== undefined ? Math.max(1, Math.min(100, Math.round(hi === 100 && lo <= 1 ? b : ((b - lo) / (hi - lo)) * 100))) : l.brightness,
        color: Number.isFinite(kel) && kel > 0 ? `${Math.round(kel)}K` : Number.isFinite(rgb) && val("colorRgb") !== undefined && rgb > 0 ? hex(rgb) : l.color };
    },
    async set(l, p) {
      const cap = (type: string, instance: string, value: number) =>
        req("POST", "/device/control", { requestId: crypto.randomUUID(), payload: { sku: l.sku, device: l.device, capability: { type, instance, value } } });
      if (p.on === false) { await cap("devices.capabilities.on_off", "powerSwitch", 0); return; }
      if (p.on === true && !l.is_on) await cap("devices.capabilities.on_off", "powerSwitch", 1);
      if (p.brightness) {
        const [lo, hi] = l.caps.brightness || [1, 100];
        await cap("devices.capabilities.range", "brightness", hi === 100 && lo <= 1 ? p.brightness : Math.round(lo + ((hi - lo) * p.brightness) / 100));
      }
      const k = kOf(p.color);
      if (k && l.caps.white) await cap("devices.capabilities.color_setting", "colorTemperatureK", Math.max(l.caps.white[0], Math.min(l.caps.white[1], k)));
      else if (p.color && l.caps.color) await cap("devices.capabilities.color_setting", "colorRgb", parseInt((k ? kelvinToHex(k) : p.color).slice(1), 16));
    },
  };
}

// ---------- LIFX ----------
function hsbToHex(h: number, s: number) {
  const f = (n: number) => { const k = (n + h / 60) % 6; return 1 - s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return "#" + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
}
function lifx(token: string): Provider {
  async function req(method: string, path: string, body?: unknown) {
    const res = await fetch("https://api.lifx.com/v1" + path, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    if (res.status === 401 || res.status === 403) throw new Fail("LIFX didn't accept that token. Check you copied all of it.", 400);
    if (res.status === 429) throw new Fail("LIFX is busy (too many changes in a minute). Try again in a minute.", 429);
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Fail(`LIFX: ${(json && (json.error || json.message)) || res.status}`, 502);
    return json;
  }
  return {
    async list() {
      const all: any[] = await req("GET", "/lights/all");
      return all.map((d) => {
        const c = d.color || {};
        return { id: "lifx:" + d.id, provider: "lifx", sku: "", device: String(d.id), name: String(d.label || "Light"),
          room: d.group && d.group.name ? String(d.group.name) : "",
          caps: { color: !!(d.product && d.product.capabilities && d.product.capabilities.has_color), brightness: [1, 100] as [number, number],
            white: d.product && d.product.capabilities && d.product.capabilities.has_variable_color_temp
              ? [Number(d.product.capabilities.min_kelvin) || 2500, Number(d.product.capabilities.max_kelvin) || 9000] as [number, number] : null },
          is_on: d.power === "on", brightness: Math.max(1, Math.round((Number(d.brightness) || 0) * 100)),
          color: Number(c.saturation) > 0.05 ? hsbToHex(Number(c.hue) || 0, Number(c.saturation)) : Number(c.kelvin) > 0 ? `${Math.round(Number(c.kelvin))}K` : null,
          reachable: d.connected !== false, state: true };
      });
    },
    async set(l, p) {
      const body: Record<string, unknown> = { duration: 0.3 };
      if (p.on === false) body.power = "off"; else if (p.on === true || p.brightness || p.color) body.power = "on";
      if (p.brightness) body.brightness = Math.max(0.01, Math.min(1, p.brightness / 100));
      const k = kOf(p.color);
      if (k && l.caps.white) body.color = `kelvin:${Math.max(l.caps.white[0], Math.min(l.caps.white[1], k))} saturation:0`;
      else if (p.color && l.caps.color) body.color = k ? kelvinToHex(k) : p.color;
      const out = await req("PUT", `/lights/id:${encodeURIComponent(l.device)}/state`, body);
      const r = out && out.results && out.results[0];
      if (r && r.status && r.status !== "ok") throw new Fail(`${l.name} didn't answer (${r.status}). Is it powered on?`, 502);
    },
  };
}

// ---------- Philips Hue (Remote API: OAuth sign-in, then the bridge's CLIP v2 API through Hue's cloud) ----------
const HUE = "https://api.meethue.com";
type HueTok = { access: string; refresh: string; exp: number; user: string };
function hueApp() {
  const id = Deno.env.get("HUE_CLIENT_ID") || "", secret = Deno.env.get("HUE_CLIENT_SECRET") || "";
  if (!id || !secret) throw new Fail("Hue isn't set up on this Homebase yet. Ask whoever runs it.", 503);
  return { id, secret };
}
async function hueToken(form: Record<string, string>) {
  const { id, secret } = hueApp();
  const res = await fetch(HUE + "/v2/oauth2/token", { method: "POST", body: new URLSearchParams(form), signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Basic " + btoa(id + ":" + secret), "Content-Type": "application/x-www-form-urlencoded" } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    console.warn("[lights] hue token", res.status, JSON.stringify(j).slice(0, 200));
    throw new Fail("Hue sign-in expired. Connect Hue again from the Lights tab.", 409);
  }
  return j as { access_token: string; refresh_token?: string; expires_in?: number };
}
const tokOf = (j: { access_token: string; refresh_token?: string; expires_in?: number }, user: string, old?: HueTok): HueTok =>
  ({ access: j.access_token, refresh: j.refresh_token || (old ? old.refresh : ""), exp: Date.now() + (Number(j.expires_in) || 604800) * 1000, user });
// colours: Hue speaks CIE xy, the app speaks hex
function hexToXy(c: string) {
  const lin = (v: number) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(c.slice(i, i + 2), 16) / 255));
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805, Y = r * 0.2126 + g * 0.7152 + b * 0.0722, Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
  const sum = X + Y + Z;
  return sum ? { x: +(X / sum).toFixed(4), y: +(Y / sum).toFixed(4) } : { x: 0.3127, y: 0.329 };
}
function xyToHex(x: number, y: number): string | null {
  if (!(y > 0)) return null;
  const X = x / y, Z = (1 - x - y) / y;
  let rgb = [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.204 + 1.057 * Z].map((v) => Math.max(0, v));
  const m = Math.max(...rgb); if (!m) return null;
  rgb = rgb.map((v) => v / m);
  if (Math.min(...rgb) > 0.8) return null;                    // white-ish: no colour to show
  const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return "#" + rgb.map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, "0")).join("");
}
// the app's swatches: a Hue light set to one reads back as that swatch, not a near miss
const SWATCHES = ["#ffd9a0", "#ffffff", "#ff0000", "#ff7a00", "#00c853", "#0050ff", "#8a2be2", "#ff4fa3"].map((c) => ({ c, ...hexToXy(c) }));
function hueColor(x: number, y: number) {
  const near = SWATCHES.map((s) => ({ s, d: Math.hypot(s.x - x, s.y - y) })).sort((p, q) => p.d - q.d)[0];
  return near.d < 0.02 ? near.s.c : xyToHex(x, y);
}
function hue(raw: string, household: string): Provider {
  let tok: HueTok;
  try { tok = JSON.parse(raw); } catch { throw new Fail("Hue isn't connected anymore. Connect it again.", 409); }
  async function access() {
    if (Date.now() < tok.exp - 120000) return tok.access;
    tok = tokOf(await hueToken({ grant_type: "refresh_token", refresh_token: tok.refresh }), tok.user, tok);
    await admin.rpc("fl_secret_set", { p_household: household, p_kind: "hue", p_value: JSON.stringify(tok) });
    return tok.access;
  }
  async function req(method: string, path: string, body?: unknown) {
    const res = await fetch(HUE + "/route/clip/v2/resource" + path, { method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + await access(), "hue-application-key": tok.user, "Content-Type": "application/json" } });
    if (res.status === 401 || res.status === 403) throw new Fail("Hue sign-in expired. Connect Hue again from the Lights tab.", 409);
    if (res.status === 429) throw new Fail("Hue is busy (too many changes at once). Try again in a moment.", 429);
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      const why = (j && j.errors && j.errors[0] && j.errors[0].description) || "";
      throw new Fail(res.status === 503 || /bridge/i.test(why) ? "Can't reach your Hue Bridge. Is it plugged in and online?" : `Hue: ${why || res.status}`, 502);
    }
    return j;
  }
  return {
    async list() {
      const [lights, rooms] = await Promise.all([req("GET", "/light"), req("GET", "/room").catch(() => ({ data: [] }))]);
      const roomOf = new Map<string, string>();
      for (const r of rooms.data || []) for (const c of r.children || []) if (c.rtype === "device") roomOf.set(c.rid, String((r.metadata && r.metadata.name) || ""));
      return (lights.data || []).map((d: any) => {
        const xy = d.color && d.color.xy;
        return { id: "hue:" + d.id, provider: "hue", sku: d.dimming ? "" : "nodim", device: String(d.id),
          name: String((d.metadata && d.metadata.name) || "Light"), room: roomOf.get(d.owner && d.owner.rid) || "",
          caps: { color: !!d.color, brightness: [1, 100] as [number, number], white: d.color_temperature ? [2000, 6500] as [number, number] : null },
          is_on: !!(d.on && d.on.on), brightness: Math.max(1, Math.round(Number(d.dimming && d.dimming.brightness) || 100)),
          color: d.color_temperature && d.color_temperature.mirek_valid && d.color_temperature.mirek ? `${Math.round(1e6 / Number(d.color_temperature.mirek) / 50) * 50}K`
            : xy ? hueColor(Number(xy.x), Number(xy.y)) : null,
          reachable: true, state: true };
      });
    },
    async set(l, p) {
      const body: Record<string, unknown> = { dynamics: { duration: 300 } };
      if (p.on === false) body.on = { on: false };
      else if (p.on === true || p.brightness || p.color) body.on = { on: true };
      if (p.brightness && l.sku !== "nodim") body.dimming = { brightness: p.brightness };
      const k = kOf(p.color);
      if (k && l.caps.white) body.color_temperature = { mirek: Math.max(153, Math.min(500, Math.round(1e6 / k))) };
      else if (p.color && l.caps.color) body.color = { xy: hexToXy(k ? kelvinToHex(k) : p.color) };
      await req("PUT", `/light/${encodeURIComponent(l.device)}`, body);
    },
  };
}
// the sign-in round trip carries a signed note of which home asked, good for 15 minutes
async function sign(text: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(await getCronSecret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("hue:" + text)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hueStart(household: string) {
  const { id } = hueApp();
  if (!(await getCronSecret())) throw new Fail("Hue isn't set up on this Homebase yet.", 503);
  const body = `${household}.${Date.now() + 15 * 60000}`;
  const state = `${body}.${await sign(body)}`;
  return `${HUE}/v2/oauth2/authorize?${new URLSearchParams({ client_id: id, response_type: "code", state })}`;
}
async function hueCallback(url: URL): Promise<string> {
  const [household, exp, sig] = String(url.searchParams.get("state") || "").split(".");
  if (!household || !sig || sig !== await sign(`${household}.${exp}`)) return "bad";
  if (!(Number(exp) > Date.now())) return "expired";
  const code = url.searchParams.get("code");
  if (!code) return "cancelled";
  const j = await hueToken({ grant_type: "authorization_code", code });
  const auth = { Authorization: "Bearer " + j.access_token, "Content-Type": "application/json" };
  // let Homebase talk to this bridge: press the link button remotely, then register as an app on it
  await fetch(HUE + "/route/api/0/config", { method: "PUT", headers: auth, body: JSON.stringify({ linkbutton: true }), signal: AbortSignal.timeout(10000) });
  const reg = await fetch(HUE + "/route/api", { method: "POST", headers: auth, body: JSON.stringify({ devicetype: "homebase#friends" }), signal: AbortSignal.timeout(10000) });
  const out = await reg.json().catch(() => null);
  const user = Array.isArray(out) && out[0] && out[0].success && out[0].success.username;
  if (!user) { console.warn("[lights] hue whitelist", reg.status, JSON.stringify(out).slice(0, 200)); return "nobridge"; }
  const tok = tokOf(j, String(user));
  const found = await hue(JSON.stringify(tok), household).list();
  await admin.rpc("fl_secret_set", { p_household: household, p_kind: "hue", p_value: JSON.stringify(tok) });
  const provs = [...new Set([...(await providersOf(household)), "hue"])];
  await admin.from("fl_sync").upsert({ household, providers: provs, state_at: null }, { onConflict: "household" });
  await merge(household, "hue", found);
  await setMode(household);
  return "ok";
}

// ---------- floor plans: Claude reads a photo or drawing of the plan into rooms ----------
const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["width", "depth", "left", "top", "right", "bottom", "rooms"],
  properties: {
    width: { type: "number", description: "Overall width of the plan in metres" },
    depth: { type: "number", description: "Overall depth (top to bottom) of the plan in metres" },
    left: { type: "number", description: "Where the plan's left outer wall is, as a fraction (0 to 1) of the picture's width" },
    top: { type: "number", description: "Where the plan's top outer wall is, as a fraction (0 to 1) of the picture's height" },
    right: { type: "number", description: "Where the plan's right outer edge is, as a fraction (0 to 1) of the picture's width" },
    bottom: { type: "number", description: "Where the plan's bottom outer edge is, as a fraction (0 to 1) of the picture's height" },
    rooms: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "x", "z", "w", "d", "outside"],
        properties: {
          name: { type: "string" },
          x: { type: "number", description: "Metres from the plan's left edge to the room's left edge" },
          z: { type: "number", description: "Metres from the plan's top edge to the room's top edge" },
          w: { type: "number", description: "Room width in metres (left to right)" },
          d: { type: "number", description: "Room depth in metres (top to bottom)" },
          outside: { type: "boolean", description: "True for balconies, patios, porches, decks, yards" },
        },
      },
    },
  },
};
async function readPlan(image: string, lightRooms: string[]) {
  if (!Deno.env.get("ANTHROPIC_API_KEY")) throw new Fail("ai_off", 503);
  if (!/^[A-Za-z0-9+/=]+$/.test(image) || image.length > 2_500_000) throw new Fail("That picture is too big or not a picture. Try a smaller one.");
  const client = new Anthropic();
  const prompt = `This is a floor plan of someone's home. Map it as axis-aligned rectangles, in metres.
Coordinates: origin at the top-left corner of the whole plan, x to the right, z downward (towards the bottom of the picture).
Use dimensions printed on the plan when there are any (convert feet and inches to metres). Otherwise estimate from doors (about 0.8 m wide) and typical furniture.
One rectangle per room; for an L-shaped or odd room, use its largest rectangle, and keep rooms from overlapping. Leave out closets smaller than about 1.5 square metres.
Name each room as the plan does, in plain words (e.g. "Living room", "Bedroom 2", "Primary bath").${lightRooms.length ? `
This home's smart lights are in rooms named: ${lightRooms.map((r) => JSON.stringify(r)).join(", ")}. When one of those is clearly a room on the plan, use exactly that name for it.` : ""}
If the picture isn't a floor plan, return an empty rooms list.`;
  const res = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { format: { type: "json_schema", schema: PLAN_SCHEMA } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
      { type: "text", text: prompt },
    ] }],
  } as any);
  if (res.stop_reason === "refusal") throw new Fail("Couldn't read that picture. Try a clearer floor plan.", 422);
  if (res.stop_reason === "max_tokens") throw new Fail("That plan has too much in it to read. Try a simpler picture.", 422);
  const text = (res.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("");
  let out: any;
  try { out = JSON.parse(text); } catch { throw new Fail("Couldn't read that picture. Try a clearer floor plan.", 422); }
  const num = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || 0));
  const rooms = (Array.isArray(out.rooms) ? out.rooms : []).slice(0, 40).map((r: any) => ({
    name: String(r.name || "Room").replace(/\s+/g, " ").trim().slice(0, 30) || "Room",
    x: num(r.x, 0, 80), z: num(r.z, 0, 80), w: num(r.w, 0.6, 40), d: num(r.d, 0.6, 40), outside: !!r.outside,
  })).filter((r: any) => r.w * r.d >= 0.8);
  if (!rooms.length) throw new Fail("That doesn't look like a floor plan. Try a picture of the plan itself.", 422);
  // the same name twice gets a number
  const seen = new Map<string, number>();
  for (const r of rooms) { const n = (seen.get(r.name) || 0) + 1; seen.set(r.name, n); if (n > 1) r.name = `${r.name} ${n}`; }
  const crop = { l: num(out.left, 0, 1), t: num(out.top, 0, 1), r: num(out.right, 0, 1), b: num(out.bottom, 0, 1) };
  return { width: num(out.width, 1, 80), depth: num(out.depth, 1, 80), rooms,
    crop: crop.r - crop.l > 0.2 && crop.b - crop.t > 0.2 ? crop : null };
}

// ---------- a home's lights ----------
async function keyFor(household: string, provider: string) {
  const { data } = await admin.rpc("fl_secret_get", { p_household: household, p_kind: provider });
  if (data) return data as string;
  // The owner's own app used to keep its one Govee key as a function secret: the first time it's needed,
  // move it into that home's vault entry like every other key (never shown or sent to the app).
  const old = provider === "govee" ? Deno.env.get("GOVEE_API_KEY") : "";
  if (old && (await providersOf(household)).includes("govee")) {
    await admin.rpc("fl_secret_set", { p_household: household, p_kind: "govee", p_value: old });
    return old;
  }
  return "";
}
function make(provider: string, key: string, household: string): Provider {
  if (provider === "govee") return govee(key, household);
  if (provider === "lifx") return lifx(key);
  if (provider === "hue") return hue(key, household);
  throw new Fail("That brand isn't supported yet.");
}
async function providersOf(household: string): Promise<string[]> {
  const { data } = await admin.from("fl_sync").select("providers").eq("household", household).maybeSingle();
  return (data?.providers as string[]) || [];
}
/** The home's lights. Lights someone hid (a device on the brand's account that isn't in the home) are left out,
    so nothing switches, reads or counts them, unless withHidden. */
async function loadLights(household: string, withHidden = false): Promise<Light[]> {
  let q = admin.from("fl_lights").select("*").eq("household", household);
  if (!withHidden) q = q.eq("hidden", false);
  const { data } = await q.order("sort");
  return (data || []) as Light[];
}
async function setMode(household: string) {
  const [{ count: n1 }, { count: n2 }, { count: n3 }] = await Promise.all([
    admin.from("fl_lights").select("id", { count: "exact", head: true }).eq("household", household),
    admin.from("fl_buttons").select("id", { count: "exact", head: true }).eq("household", household),
    admin.from("fl_routines").select("id", { count: "exact", head: true }).eq("household", household)]);
  const provs = await providersOf(household);
  await admin.from("households").update({ lights_mode: provs.length || (n1 || 0) + (n2 || 0) + (n3 || 0) ? "simple" : "" }).eq("id", household);
}
/** Adds lights the brand has that we don't know yet, keeping names and rooms people chose. */
async function merge(household: string, provider: string, found: Found[]) {
  const cur = (await loadLights(household, true));
  const mine = new Map(cur.filter((l) => l.provider === provider).map((l) => [l.id, l]));
  let sort = Math.max(0, ...cur.map((l) => l.sort + 1));
  const rows = found.slice(0, 60).map((f) => {
    const old = mine.get(f.id);
    const { state: _s, ...rest } = f;
    return { ...rest, household, name: old ? old.name : f.name, room: old ? old.room : (f.room || ""), sort: old ? old.sort : sort++,
      ...(old && !f.state ? { is_on: old.is_on, brightness: old.brightness, color: old.color } : {}) };
  });
  if (rows.length) { const { error } = await admin.from("fl_lights").upsert(rows, { onConflict: "household,id" }); if (error) throw error; }
  const keep = new Set(found.map((f) => f.id));
  const gone = [...mine.keys()].filter((id) => !keep.has(id));
  if (gone.length) await admin.from("fl_lights").delete().eq("household", household).in("id", gone);
}
/** Reads the lights' current state, at most every 20 seconds per home. */
async function sync(household: string, force = false) {
  const { data: s } = await admin.from("fl_sync").select("state_at,providers").eq("household", household).maybeSingle();
  if (!s || (!force && s.state_at && Date.now() - Date.parse(s.state_at) < 20000)) return;
  const lastRead = s.state_at ? Date.parse(s.state_at) : 0;
  await admin.from("fl_sync").update({ state_at: new Date().toISOString() }).eq("household", household);
  const lights = await loadLights(household);
  for (const p of (s.providers as string[]) || []) {
    const key = await keyFor(household, p); if (!key) continue;
    if (p === "govee" && !force) {     // near Govee's daily limit: read every 5 minutes, then only when asked
      const used = await goveeUsed(household);
      if (used > GOVEE_DAILY * 0.95 || (used > GOVEE_DAILY * 0.8 && Date.now() - lastRead < 300000)) continue;
    }
    const pv = make(p, key, household);
    try {
      if (p !== "govee" || force) await merge(household, p, await pv.list());
      if (pv.state) {
        const mine = lights.filter((l) => l.provider === p).slice(0, 25);
        const states = await Promise.all(mine.map((l) => pv.state!(l).then((st) => ({ id: l.id, st }), () => ({ id: l.id, st: { reachable: false } }))));
        for (const { id, st } of states) await admin.from("fl_lights").update(st).eq("household", household).eq("id", id);
      }
    } catch (e) { console.warn("[lights] sync", p, errText(e)); }
  }
}
async function snapshot(household: string) {
  const [lights, { data: buttons }, { data: sync }, routines, { data: hidden }] = await Promise.all([loadLights(household),
    admin.from("fl_buttons").select("id,name,room").eq("household", household).order("created_at"),
    admin.from("fl_sync").select("providers,layout").eq("household", household).maybeSingle(), loadRoutines(household),
    admin.from("fl_lights").select("id,name").eq("household", household).eq("hidden", true).order("sort")]);
  return { lights: lights.map(({ household: _h, sku: _s, device: _d, ...l }) => l), buttons: buttons || [],
    routines: routines.map(({ household: _h, matching: _m, misses: _x, ...r }) => r), now: new Date().toISOString(),
    providers: (sync?.providers as string[]) || [], layout: sync?.layout ?? null, ai: !!Deno.env.get("ANTHROPIC_API_KEY"),
    hidden: hidden || [] };
}
async function setLight(household: string, l: Light, p: Patch) {
  const key = await keyFor(household, l.provider);
  if (!key) throw new Fail(`${NAMES[l.provider] || "That brand"} isn't connected anymore.`, 409);
  const patch: Patch = {};
  if (typeof p.on === "boolean") patch.on = p.on;
  if (Number.isFinite(p.brightness)) { patch.brightness = Math.max(1, Math.min(100, Math.round(p.brightness!))); if (patch.on === undefined) patch.on = true; }
  if (isShade(p.color)) { patch.color = kOf(p.color) ? `${kOf(p.color)}K` : p.color!.toLowerCase(); if (patch.on === undefined) patch.on = true; }
  await make(l.provider, key, household).set(l, patch);
  const next: Partial<Light> = { reachable: true };
  if (patch.on !== undefined) next.is_on = patch.on;
  if (patch.brightness) next.brightness = patch.brightness;
  if (patch.color && (l.caps.color || (kOf(patch.color) && l.caps.white))) next.color = patch.color;
  await admin.from("fl_lights").update(next).eq("household", household).eq("id", l.id);
  Object.assign(l, next);
}
async function setMany(household: string, ls: Light[], p: Patch) {
  const errs = (await Promise.all(ls.map((l) => setLight(household, l, { ...p }).then(() => null, (e) => `${l.name}: ${errText(e)}`)))).filter(Boolean);
  return errs as string[];
}

// ---------- Alexa routine buttons ----------
const ALEXA_HOSTS = ["www.virtualsmarthome.xyz", "virtualsmarthome.xyz", "api.voicemonkey.io", "api-v2.voicemonkey.io"];
function cleanUrl(raw: unknown) {
  const text = String(raw ?? "").trim(); let u: URL;
  try { u = new URL(text); } catch { throw new Fail("Paste the whole trigger link (it starts with https://)."); }
  if (u.protocol !== "https:" || u.username || u.password || text.length > 2048) throw new Fail("That doesn't look like a trigger link.");
  if (!ALEXA_HOSTS.includes(u.hostname)) throw new Fail("Use a link from virtualsmarthome.xyz (URL Routine Trigger) or Voice Monkey.");
  return u.toString();
}
async function pressAlexa(household: string, kind: string, name: string) {
  const url = await keyFor(household, kind);
  if (!url) throw new Fail(`"${name}" has no Alexa link. Change it and paste the link again.`, 409);
  let res: Response;
  try { res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) }); }
  catch (e) { throw new Fail(`Couldn't reach Alexa (${e instanceof Error && e.name === "TimeoutError" ? "no answer" : errText(e)}).`, 502); }
  const text = await res.text().catch(() => "");
  if (!res.ok) throw new Fail(`Alexa didn't start "${name}" (error ${res.status}). Check the trigger link.`, 502);
  const st = /"triggerActivationStatus"\s*:\s*"([^"]+)"/.exec(text);
  if (st && st[1].toLowerCase() !== "success") throw new Fail(`Alexa didn't start "${name}" (${st[1]}).`, 502);
  return {};
}
async function runButton(household: string, id: string) {
  if (id.startsWith("rt_")) return (await runRoutine(household, id)).name;
  const { data: b } = await admin.from("fl_buttons").select("name").eq("household", household).eq("id", id).maybeSingle();
  if (!b) throw new Fail("That button is gone.", 404);
  await pressAlexa(household, "alexa:" + id, b.name);
  return b.name as string;
}

// ---------- routines: tiles on the Lights tab that set several lights at once, or start an Alexa routine ----------
// "Set my lights" saves how each chosen light looks right now (on or off, brightness, colour). An optional timer
// turns them off after some minutes; if someone changes those lights first, the timer stops instead.
type RPatch = { on: boolean; brightness?: number; color?: string };
type Routine = { household: string; id: string; name: string; icon: string; action: string; lights: Record<string, RPatch>;
  auto_off: number; off_at: string | null; matching: boolean | null; misses: number; sort: number };
const MAX_ROUTINES = 24;
const ROUTINE_ICONS = new Set(["sparkle", "sun", "moon", "bulb", "sofa", "film", "bed", "coffee", "book", "music", "door", "home", "power", "alexa"]);
const msOf = (t: string | null) => (t ? Date.parse(t) : 0);
async function loadRoutines(household: string): Promise<Routine[]> {
  const { data } = await admin.from("fl_routines").select("*").eq("household", household).order("sort");
  return (data || []) as Routine[];
}
/** How the chosen lights look now, as what the routine sets them back to. */
function capture(lights: Light[], ids: string[]): Record<string, RPatch> {
  const out: Record<string, RPatch> = {};
  for (const l of lights) {
    if (!ids.includes(l.id)) continue;
    if (!l.is_on) { out[l.id] = { on: false }; continue; }
    const p: RPatch = { on: true, brightness: l.brightness || 100 };
    if (l.caps && (l.caps.color || l.caps.white) && l.color) p.color = l.color;
    out[l.id] = p;
  }
  return out;
}
async function applyRoutine(household: string, r: Routine) {
  const lights = await loadLights(household);
  const errs = await Promise.all(Object.entries(r.lights || {}).map(([id, p]) => {
    const l = lights.find((x) => x.id === id);
    if (!l) return null;
    const patch: Patch = p.on === false ? { on: false } : { on: true, brightness: p.brightness, color: p.color };
    return setLight(household, l, patch).then(() => null, (e) => `${l.name}: ${errText(e)}`);
  }));
  return errs.filter(Boolean) as string[];
}
/** Saves timer fields only if nobody ran or changed the routine meanwhile. */
async function saveTimer(r: Routine, fields: Partial<Routine>) {
  let q = admin.from("fl_routines").update(fields).eq("household", r.household).eq("id", r.id);
  q = r.off_at ? q.eq("off_at", r.off_at) : q.is("off_at", null);
  const { data } = await q.select("id");
  const ok = !!(data && data.length);
  if (ok) Object.assign(r, fields);
  return ok;
}
async function runRoutine(household: string, id: string) {
  const { data } = await admin.from("fl_routines").select("*").eq("household", household).eq("id", id).maybeSingle();
  const r = data as Routine | null;
  if (!r) throw new Fail("That routine is gone.", 404);
  if (r.action === "alexa") { await pressAlexa(household, "alexa:" + r.id, r.name); return { name: r.name, alexa: true, errors: [] as string[] }; }
  if (r.auto_off) {      // running it again restarts the timer
    const fields = { off_at: new Date(Date.now() + r.auto_off * 60000).toISOString(), matching: true, misses: 0 };
    await admin.from("fl_routines").update(fields).eq("household", household).eq("id", id);
    Object.assign(r, fields);
  }
  return { name: r.name, alexa: false, errors: await applyRoutine(household, r) };
}
async function routineOff(household: string, id: string) {
  const { data } = await admin.from("fl_routines").select("*").eq("household", household).eq("id", id).maybeSingle();
  const r = data as Routine | null;
  if (!r) throw new Fail("That routine is gone.", 404);
  const lights = await loadLights(household);
  const ls = lights.filter((l) => r.lights && r.lights[l.id] && r.lights[l.id].on !== false);
  const errors = await setMany(household, ls, { on: false });
  await admin.from("fl_routines").update({ off_at: null, matching: false, misses: 2 }).eq("household", household).eq("id", id);
  return { name: r.name, errors };
}
/** Do the lights look the way the routine left them? */
function looksLike(lights: Light[], want: Record<string, RPatch>) {
  return Object.entries(want).every(([id, p]) => {
    const l = lights.find((x) => x.id === id);
    if (!l) return true;
    if (p.on === false) return !l.is_on;
    if (!l.is_on) return false;
    if (p.brightness && Math.abs((l.brightness || 100) - p.brightness) > 4) return false;
    if (p.color && l.caps && (l.caps.color || l.caps.white) && l.color) {
      const a = kOf(p.color), b = kOf(l.color);
      if (a || b ? !(a && b && Math.abs(a - b) <= 150) : l.color.toLowerCase() !== p.color.toLowerCase()) return false;
    }
    return true;
  });
}
// The timer starts when the routine runs, or when the lights start looking like it some other way (noticed
// while the app is open). Changing those lights cancels it. A once-a-minute database check calls this only for
// homes with a timer running, so homes without one cost nothing.
async function checkTimers(household: string) {
  const routines = (await loadRoutines(household)).filter((r) => r.action === "lights");
  if (!routines.length) return;
  const lights = await loadLights(household);
  const now = Date.now();
  for (const r of routines) {
    if (!r.auto_off) { if (r.off_at) await saveTimer(r, { off_at: null, matching: null, misses: 0 }); continue; }
    const ids = Object.keys(r.lights || {}).filter((id) => lights.some((l) => l.id === id));
    const onIds = ids.filter((id) => r.lights[id].on !== false);
    if (!onIds.length) { if (r.off_at) await saveTimer(r, { off_at: null }); continue; }
    if (!ids.every((id) => lights.find((l) => l.id === id)!.reachable)) continue;     // wait until they answer
    if (!looksLike(lights, r.lights)) {
      // someone changed them: leave them alone (one odd reading doesn't count)
      const misses = Math.min(2, (r.misses || 0) + 1);
      const fields: Partial<Routine> = { matching: false, misses };
      if (r.off_at && misses >= 2) fields.off_at = null;
      if (r.matching !== false || r.misses !== misses || fields.off_at !== undefined) await saveTimer(r, fields);
      continue;
    }
    const fields: Partial<Routine> = { matching: true, misses: 0 };
    let offAt = r.off_at;
    if (!offAt && r.matching !== true) offAt = fields.off_at = new Date(now + r.auto_off * 60000).toISOString();
    if (offAt && now >= msOf(offAt)) {
      fields.off_at = null;
      if (await saveTimer(r, fields)) {
        const errs = await setMany(household, lights.filter((l) => onIds.includes(l.id)), { on: false });
        if (errs.length) console.warn("[lights] off timer:", errs.join(" · "));
      }
      continue;
    }
    if (r.matching !== true || r.misses || fields.off_at !== undefined) await saveTimer(r, fields);
  }
}
async function saveRoutine(household: string, b: Record<string, any>) {
  const routines = await loadRoutines(household);
  const old = b.id ? routines.find((r) => r.id === String(b.id)) : null;
  if (b.id && !old) throw new Fail("That routine is gone.", 404);
  if (!old && routines.length >= MAX_ROUTINES) throw new Fail(`That's the most routines a home can have (${MAX_ROUTINES}). Delete one first.`);
  const name = String(b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) throw new Fail("Give the routine a name, like Nightlights.");
  if (routines.some((r) => r.id !== old?.id && norm(r.name) === norm(name))) throw new Fail("There's already a routine with that name.");
  const action = b.does === "alexa" ? "alexa" : "lights";
  const icon = ROUTINE_ICONS.has(String(b.icon)) ? String(b.icon) : action === "alexa" ? "alexa" : "sparkle";
  const row: Partial<Routine> = { name, icon, action, off_at: null, matching: null, misses: 0 };
  let url: string | null = null;
  if (action === "lights") {
    const lights = await loadLights(household);
    const only: string[] = (Array.isArray(b.only) ? b.only : []).map(String).filter((id: string) => lights.some((l) => l.id === id));
    if (!only.length) throw new Fail("Pick at least one light.");
    const now = capture(lights, only);
    // keep how a light was saved unless asked to save how it looks now
    row.lights = Object.fromEntries(only.map((id) => [id, !b.recapture && old && old.action === "lights" && old.lights[id] ? old.lights[id] : now[id]]));
    const min = Math.round(Number(b.autoOff) || 0);
    if (min < 0 || min > 720) throw new Fail("Turn them off after 1 to 720 minutes.");
    row.auto_off = min;
  } else {
    row.lights = {}; row.auto_off = 0;
    if (String(b.url ?? "").trim()) url = cleanUrl(b.url);
    else if (!old || old.action !== "alexa") throw new Fail("Paste the trigger link for the Alexa routine.");
  }
  const id = old ? old.id : "rt_" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  if (old) await admin.from("fl_routines").update(row).eq("household", household).eq("id", id);
  else {
    const { error } = await admin.from("fl_routines").insert({ ...row, household, id, sort: Math.max(0, ...routines.map((r) => r.sort + 1)) });
    if (error) throw error;
  }
  if (url) await admin.rpc("fl_secret_set", { p_household: household, p_kind: "alexa:" + id, p_value: url });
  else if (action !== "alexa") await admin.rpc("fl_secret_del", { p_household: household, p_kind: "alexa:" + id });
  await admin.from("fl_sync").upsert({ household }, { onConflict: "household", ignoreDuplicates: true });
  await setMode(household);
  return id;
}

// ---------- Siri ----------
const COLORS: Record<string, string> = { red: "#ff0000", orange: "#ff7a00", yellow: "#ffd000", green: "#00c853", blue: "#0050ff", purple: "#8a2be2",
  pink: "#ff4fa3", teal: "#00b3a4", white: "#ffffff", "warm white": "2700K", warm: "2700K", "soft white": "2700K", "neutral white": "4000K",
  "cool white": "6500K", daylight: "6500K" };
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9%' ]+/g, " ").replace(/\s+/g, " ").trim();
/** "Start the Night Lights routine" and "nightlights" read the same. */
function routineKey(t: string) {
  let w = t.replace(/^(?:(?:please|hey|ok|okay|can you|could you|run|start|do|activate|turn on|switch on|put on|set)\s+)+/, "")
    .replace(/(?:\s+(?:routine|mode|scene|please|now))+$/, "");
  w = w.replace(/\b(?:the|my|our|a)\b/g, " ").replace(/\s+/g, "");
  return w.replace(/s$/, "");
}
async function say(household: string, raw: string): Promise<string | null> {
  const t = norm(raw);
  // a routine by its name ("Nightlights", "start nightlights"), or "turn off nightlights"
  const routines = await loadRoutines(household);
  if (routines.length) {
    const said = routineKey(t);
    const r = routines.find((x) => routineKey(norm(x.name)) === said);
    if (r) {
      const out = await runRoutine(household, r.id);
      if (out.alexa) return `OK, Alexa is starting ${r.name}.`;
      const n = Object.keys(r.lights || {}).length;
      if (out.errors.length && out.errors.length >= n) return `${r.name} didn't work. ${out.errors[0]}`;
      return `OK, ${r.name}.${r.auto_off ? ` Off in ${r.auto_off >= 60 && r.auto_off % 60 === 0 ? `${r.auto_off / 60} hour${r.auto_off === 60 ? "" : "s"}` : `${r.auto_off} minutes`}.` : ""}${out.errors.length ? ` (${out.errors.length} didn't answer.)` : ""}`;
    }
    const off = /^(?:turn|switch|shut) off (.+)$/.exec(t) || /^(?:stop|end|cancel) (.+)$/.exec(t) || /^(?:turn|switch) (.+) off$/.exec(t);
    const ro = off && routines.find((x) => x.action === "lights" && routineKey(norm(x.name)) === routineKey(off[1]));
    if (ro) { const o = await routineOff(household, ro.id); return o.errors.length ? `Couldn't turn off all of ${ro.name}: ${o.errors[0]}` : `OK, ${ro.name} off.`; }
  }
  const lights = await loadLights(household);
  const { data: buttons } = await admin.from("fl_buttons").select("id,name,room").eq("household", household);
  const btn = (buttons || []).filter((b) => b.name && new RegExp(`\\b${norm(b.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const lightWord = /\b(lights?|lamps?|bulbs?|everything)\b/.test(t);
  if (btn && (!lightWord || norm(btn.name).length > 3)) return `Done: ${await runButton(household, btn.id)}.`;
  if (!lightWord && !lights.some((l) => t.includes(norm(l.name)))) return null;
  if (!lights.length) return "No lights are connected yet. Connect them in Homebase on the Lights tab.";
  // which lights: a light's name, else a room, else all of them
  const byName = lights.filter((l) => l.name && t.includes(norm(l.name)));
  const rooms = [...new Set(lights.map((l) => l.room).filter(Boolean))].filter((r) => t.includes(norm(r)));
  const target = byName.length ? byName : rooms.length ? lights.filter((l) => rooms.includes(l.room)) : lights;
  const label = byName.length ? byName.map((l) => l.name).join(" and ") : rooms.length ? `the ${rooms.join(" and ")} lights` : "all the lights";
  if (/\?\s*$/.test(raw) || /^(are|is|which|what|any|did i leave)\b/.test(t)) {
    await sync(household);
    const fresh = (await loadLights(household)).filter((l) => target.some((x) => x.id === l.id));
    const on = fresh.filter((l) => l.is_on);
    return on.length ? `${on.length} of ${fresh.length} on: ${on.map((l) => l.name).slice(0, 8).join(", ")}.` : `${byName.length === 1 ? byName[0].name + " is" : "They're all"} off.`;
  }
  const p: Patch = {};
  const pct = /\b(\d{1,3})\s*(%|percent)\b/.exec(t) || /\bto (\d{1,3})\b/.exec(t);
  if (/\boff\b/.test(t)) p.on = false;
  else {
    if (pct) p.brightness = Math.max(1, Math.min(100, Number(pct[1])));
    else if (/\b(dim|dimmer|low)\b/.test(t)) p.brightness = 25;
    else if (/\b(bright|brighter|full|max)\b/.test(t)) p.brightness = 100;
    const c = Object.keys(COLORS).sort((a, b) => b.length - a.length).find((k) => new RegExp(`\\b${k}\\b`).test(t));
    if (c) p.color = COLORS[c];
    if (/\bon\b/.test(t) || (!p.brightness && !p.color)) p.on = true;
  }
  const errs = await setMany(household, target, p);
  if (errs.length === target.length) return `Couldn't change ${label}: ${errs[0]}`;
  const what = p.on === false ? "off" : p.color ? `${kOf(p.color) ? shadeLabel(kOf(p.color)) : Object.keys(COLORS).find((k) => COLORS[k] === p.color)}${p.brightness ? ` at ${p.brightness}%` : ""}` : p.brightness ? `to ${p.brightness}%` : "on";
  return `Turned ${label} ${what}.${errs.length ? ` (${errs.length} didn't answer.)` : ""}`;
}

// ---------- requests ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method === "GET") {         // back from Hue's sign-in page
    const url = new URL(req.url);
    if (!url.searchParams.has("state")) return reply({ ok: true, hue: !!(Deno.env.get("HUE_CLIENT_ID") && Deno.env.get("HUE_CLIENT_SECRET")), ai: !!Deno.env.get("ANTHROPIC_API_KEY") });
    let result = "error";
    try { result = await hueCallback(url); } catch (e) { console.warn("[lights] hue callback", errText(e)); }
    return new Response(null, { status: 302, headers: { Location: `${APP_URL}?hue=${result}#lights` } });
  }
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);
  let b: Record<string, any> = {};
  try { b = await req.json(); } catch { return reply({ error: "Bad request." }, 400); }
  try {
    if (b.type === "say") {
      const secret = await getCronSecret();
      if (!secret || req.headers.get("x-cron-secret") !== secret) return reply({ error: "forbidden" }, 403);
      const out = await say(String(b.household), String(b.text || ""));
      return reply(out ? { handled: true, reply: out } : { handled: false });
    }
    if (b.type === "tick") {      // the once-a-minute check, only sent while some home has a timer running
      const secret = await getCronSecret();
      if (!secret || req.headers.get("x-cron-secret") !== secret) return reply({ error: "forbidden" }, 403);
      const { data } = await admin.from("fl_routines").select("household").not("off_at", "is", null).limit(200);
      const homes = [...new Set((data || []).map((x) => x.household as string))];
      for (const hh of homes) {
        try { await sync(hh, false); await checkTimers(hh); } catch (e) { console.warn("[lights] tick", errText(e)); }
      }
      return reply({ ok: true, homes: homes.length });
    }
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u || !u.user) return reply({ error: "Sign in again." }, 401);
    const { data: mem } = await admin.from("members").select("household").eq("user_id", u.user.id).maybeSingle();
    if (!mem) return reply({ error: "You're not in a home." }, 403);
    const hh = mem.household as string;
    const a = String(b.action || "list");

    if (a === "list" || a === "refresh") {
      await sync(hh, a === "refresh");
      await checkTimers(hh).catch((e) => console.warn("[lights] timers", errText(e)));
      return reply(await snapshot(hh));
    }
    if (a === "routine_save") {
      if (b.does !== "alexa") await sync(hh, true);       // save how the lights look right now
      const id = await saveRoutine(hh, b);
      return reply({ ...(await snapshot(hh)), id });
    }
    if (a === "routine_run") {
      const out = await runRoutine(hh, String(b.id));
      return reply({ ...(await snapshot(hh)), errors: out.errors, ran: out.name });
    }
    if (a === "routine_off") {
      const out = await routineOff(hh, String(b.id));
      return reply({ ...(await snapshot(hh)), errors: out.errors });
    }
    if (a === "routine_del") {
      await admin.rpc("fl_secret_del", { p_household: hh, p_kind: "alexa:" + String(b.id) });
      await admin.from("fl_routines").delete().eq("household", hh).eq("id", String(b.id));
      await setMode(hh);
      return reply(await snapshot(hh));
    }

    if (a === "connect") {
      const provider = String(b.provider || ""), key = String(b.key || "").trim();
      if (!PROVIDERS.includes(provider)) throw new Fail("That brand isn't supported yet.");
      if (key.length < 10 || key.length > 400 || /\s/.test(key)) throw new Fail("That doesn't look like a key. Copy the whole thing.");
      const found = await make(provider, key, hh).list();          // proves the key works
      await admin.rpc("fl_secret_set", { p_household: hh, p_kind: provider, p_value: key });
      const provs = [...new Set([...(await providersOf(hh)), provider])];
      await admin.from("fl_sync").upsert({ household: hh, providers: provs, state_at: null }, { onConflict: "household" });
      await merge(hh, provider, found);
      await setMode(hh); await sync(hh, false);
      return reply({ ...(await snapshot(hh)), found: found.length });
    }
    if (a === "disconnect") {
      const provider = String(b.provider || "");
      await admin.rpc("fl_secret_del", { p_household: hh, p_kind: provider });
      await admin.from("fl_lights").delete().eq("household", hh).eq("provider", provider);
      await admin.from("fl_sync").upsert({ household: hh, providers: (await providersOf(hh)).filter((p) => p !== provider) }, { onConflict: "household" });
      await setMode(hh);
      return reply(await snapshot(hh));
    }
    if (a === "set") {
      const l = (await loadLights(hh)).find((x) => x.id === b.id);
      if (!l) throw new Fail("That light is gone.", 404);
      await setLight(hh, l, b);
      return reply(await snapshot(hh));
    }
    if (a === "room") {
      const all = await loadLights(hh);
      const ls = b.room == null ? all : all.filter((l) => l.room === String(b.room));
      const errors = await setMany(hh, ls, { on: !!b.on });
      return reply({ ...(await snapshot(hh)), errors });
    }
    if (a === "edit") {
      const name = String(b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40), room = String(b.room ?? "").replace(/\s+/g, " ").trim().slice(0, 30);
      if (!name) throw new Fail("Give it a name.");
      const table = String(b.id || "").startsWith("btn_") ? "fl_buttons" : "fl_lights";
      await admin.from(table).update({ name, room }).eq("household", hh).eq("id", String(b.id));
      return reply(await snapshot(hh));
    }
    if (a === "hide") {           // hide a light that isn't in the home, or show it again
      await admin.from("fl_lights").update({ hidden: !!b.hidden }).eq("household", hh).eq("id", String(b.id || "")).neq("id", "");
      return reply(await snapshot(hh));
    }
    if (a === "button_add") {
      const name = String(b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40), room = String(b.room ?? "").trim().slice(0, 30);
      if (!name) throw new Fail("Give the button a name, like Bedroom on.");
      const url = cleanUrl(b.url);
      const { count } = await admin.from("fl_buttons").select("id", { count: "exact", head: true }).eq("household", hh);
      if ((count || 0) >= 30) throw new Fail("That's the most buttons a home can have (30).");
      const id = "btn_" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
      await admin.rpc("fl_secret_set", { p_household: hh, p_kind: "alexa:" + id, p_value: url });
      await admin.from("fl_buttons").insert({ household: hh, id, name, room });
      await admin.from("fl_sync").upsert({ household: hh }, { onConflict: "household", ignoreDuplicates: true });
      await setMode(hh);
      return reply(await snapshot(hh));
    }
    if (a === "layout") {          // the 3D home's layout
      const text = JSON.stringify(b.layout ?? null);
      if (text.length > 30000) throw new Fail("That layout is too big to save.");
      await admin.from("fl_sync").upsert({ household: hh, layout: b.layout ?? null }, { onConflict: "household" });
      return reply({ ok: true });
    }
    if (a === "plan_read") {
      const rooms = Array.isArray(b.rooms) ? b.rooms.map((r: unknown) => String(r).slice(0, 30)).slice(0, 40) : [];
      return reply(await readPlan(String(b.image || ""), rooms));
    }
    if (a === "plan_save") {      // the plan picture shown under the 3D home while editing
      const img = b.image == null ? null : String(b.image);
      if (img && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 600_000)) throw new Fail("That picture is too big to keep.");
      await admin.from("fl_sync").upsert({ household: hh, plan_image: img }, { onConflict: "household" });
      return reply({ ok: true });
    }
    if (a === "plan_get") {
      const { data } = await admin.from("fl_sync").select("plan_image").eq("household", hh).maybeSingle();
      return reply({ image: data?.plan_image ?? null });
    }
    if (a === "hue_start") return reply({ url: await hueStart(hh) });
    if (a === "button_run") return reply({ ok: true, name: await runButton(hh, String(b.id)) });
    if (a === "button_del") {
      await admin.rpc("fl_secret_del", { p_household: hh, p_kind: "alexa:" + String(b.id) });
      await admin.from("fl_buttons").delete().eq("household", hh).eq("id", String(b.id));
      await setMode(hh);
      return reply(await snapshot(hh));
    }
    return reply({ error: "Unknown action." }, 400);
  } catch (e) {
    if (e instanceof Fail) return reply({ error: e.message }, e.status);
    console.error("[lights]", e);
    return reply({ error: "Something went wrong with the lights. Try again." }, 500);
  }
});
