// Homebase lights. Runs in Supabase's cloud as an Edge Function and talks to Govee's cloud,
// so the lights work from anywhere, with no PC on.
//  - from the Lights tab (signed in): refresh, set, scene, run, routine, routine_remove, layout,
//    devices, add_light, remove_light
//  - type "tick": every minute from pg_cron: reads the lights and runs "turn off after N minutes"
//  - type "say": from the quick function, what someone said to Siri ("Nightlights", "lights off")
// The rules are in core.ts. The Govee API key is the Supabase secret GOVEE_API_KEY.
// Every Govee request is counted in light_usage (Govee allows 10,000 a day), and the lights are
// read less often as the count gets close.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { Fail, Home, goveeCloud, type HomeRow, type LightRow, type RoutineRow, type Store } from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const KEEP_EVENTS = 30; // lines kept in each household's activity list

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function must<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data;
}

/** Govee, counting its requests. */
function countedGovee() {
  const count = { n: 0 };
  const govee = goveeCloud(Deno.env.get("GOVEE_API_KEY") ?? "", () => count.n++);
  return { govee, count };
}

/** Adds n to today's Govee request count and gives the new total (n = 0 just reads it). */
async function usage(n: number): Promise<number> {
  try {
    return Number(must(await admin.rpc("light_usage_add", { n }))) || 0;
  } catch (e) {
    console.warn("[lights] usage:", e);
    return 0;
  }
}

function storeFor(hh: string): Store {
  return {
    async light(id, fields, onlyIfNotHeld) {
      let q = admin.from("lights").update(fields).eq("household", hh).eq("id", id);
      if (onlyIfNotHeld) q = q.or(`hold_until.is.null,hold_until.lt."${new Date().toISOString()}"`);
      must(await q);
    },
    async routine(id, fields, ifOffAtIs) {
      let q = admin.from("light_routines").update(fields).eq("household", hh).eq("id", id);
      if (ifOffAtIs !== undefined) q = ifOffAtIs === null ? q.is("off_at", null) : q.eq("off_at", ifOffAtIs);
      return (must(await q.select("id")) || []).length > 0;
    },
    async addRoutine(row) {
      must(await admin.from("light_routines").insert({ household: hh, ...row }));
    },
    async removeRoutine(id) {
      must(await admin.from("light_routines").delete().eq("household", hh).eq("id", id));
    },
    async link(routineId, url) {
      if (url) must(await admin.from("light_links").upsert({ household: hh, routine_id: routineId, url }));
      else must(await admin.from("light_links").delete().eq("household", hh).eq("routine_id", routineId));
    },
    async getLink(routineId) {
      const row = must(await admin.from("light_links").select("url").eq("household", hh).eq("routine_id", routineId).maybeSingle());
      return row ? (row as { url: string }).url : null;
    },
    async home(fields) {
      must(await admin.from("light_home").upsert({ household: hh, ...fields, updated_at: new Date().toISOString() }));
    },
    async addLight(row) {
      must(await admin.from("lights").insert({ household: hh, ...row }));
    },
    async removeLight(id) {
      must(await admin.from("lights").delete().eq("household", hh).eq("id", id));
    },
    async event(text) {
      must(await admin.from("light_events").insert({ household: hh, text }));
      // Keep the newest few.
      const old = must(await admin.from("light_events").select("id").eq("household", hh).order("id", { ascending: false }).range(KEEP_EVENTS, KEEP_EVENTS + 50)) as { id: number }[];
      if (old?.length) must(await admin.from("light_events").delete().eq("household", hh).in("id", old.map((r) => r.id)));
    },
  };
}

async function load(hh: string, govee: ReturnType<typeof goveeCloud>, used: number, by = "") {
  const [lights, routines, home] = await Promise.all([
    admin.from("lights").select("*").eq("household", hh),
    admin.from("light_routines").select("*").eq("household", hh),
    admin.from("light_home").select("*").eq("household", hh).maybeSingle(),
  ]);
  return new Home({
    lights: (must(lights) || []) as LightRow[],
    routines: (must(routines) || []) as RoutineRow[],
    home: (must(home) as HomeRow | null) ?? { scenes: [], layout: null, layout_from: null, caps_at: null },
    govee,
    store: storeFor(hh),
    used,
    by,
  });
}

/** Every minute: read the lights and run the off timers, for every household with lights. */
async function tick() {
  const rows = must(await admin.from("lights").select("household")) as { household: string }[];
  const households = [...new Set(rows.map((r) => r.household))];
  const { govee, count } = countedGovee();
  const used = await usage(0);
  try {
    for (const hh of households) {
      try {
        const home = await load(hh, govee, used);
        await home.refresh("tick");
        await home.checkTimers();
      } catch (e) {
        console.error("[lights] tick", hh, e);
      }
    }
  } finally {
    if (count.n) await usage(count.n);
  }
  return { households: households.length, requests: count.n };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.type === "tick") {
      if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) return reply({ error: "forbidden" }, 403);
      return reply(await tick());
    }
    if (body.type === "say") {
      // From the Siri function ("Update Homebase"), which has already checked who is speaking.
      if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) return reply({ error: "forbidden" }, 403);
      const hh = String(body.household ?? "");
      if (!hh) return reply({ handled: false });
      const { govee, count } = countedGovee();
      try {
        const home = await load(hh, govee, await usage(0), String(body.by ?? "").trim().slice(0, 30));
        if (!home.lights.length) return reply({ handled: false });
        return reply(await home.voice(String(body.text ?? "")));
      } finally {
        if (count.n) await usage(count.n);
      }
    }

    // Everything else comes from someone signed in to Homebase.
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = await admin.auth.getUser(jwt);
    if (!data?.user) return reply({ error: "Sign in to Homebase first" }, 401);
    const mem = must(await admin.from("members").select("household,name").eq("user_id", data.user.id).maybeSingle()) as
      | { household: string; name: string | null }
      | null;
    if (!mem) return reply({ error: "You're not in this Homebase" }, 403);
    const by = String(mem.name ?? "").trim().split(/\s+/)[0].slice(0, 30);
    const { govee, count } = countedGovee();
    try {
      const home = await load(mem.household, govee, body.type === "refresh" ? await usage(0) : 0, by);
      return reply(await handle(home, body));
    } finally {
      if (count.n) await usage(count.n);
    }
  } catch (e) {
    if (e instanceof Fail) return reply({ error: e.message }, e.status);
    console.error(e);
    return reply({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

async function handle(home: Home, body: any) {
  switch (body.type) {
    case "refresh":
      await home.refresh("open");
      return { ok: true };
    case "set": {
      const l = await home.set(String(body.id), body.patch && typeof body.patch === "object" ? body.patch : {});
      return { id: l.id, on: l.is_on, brightness: l.brightness, color: l.color, kelvin: l.kelvin };
    }
    case "scene":
      return home.applyScene(String(body.name));
    case "run":
      return home.run(String(body.id));
    case "routine":
      return home.saveRoutine(body.id ? String(body.id) : null, body.body);
    case "routine_remove":
      return home.removeRoutine(String(body.id));
    case "layout":
      return home.saveLayout(body.layout ?? null, body.from);
    case "devices": {
      // The Govee account's lights, for adding one.
      const list = await home.govee.devices();
      const norm = (s: unknown) => String(s ?? "").replace(/[^0-9a-f]/gi, "").toLowerCase();
      const have = new Set(home.lights.map((l) => norm(l.device)));
      return {
        devices: list
          .filter((d) => (d.capabilities || []).some((c: any) => c?.instance === "powerSwitch"))
          .map((d) => ({ device: d.device, sku: d.sku, name: d.deviceName || d.sku, added: have.has(norm(d.device)) })),
      };
    }
    case "add_light":
      return home.addLight(body.light);
    case "remove_light":
      return home.removeLight(String(body.id));
    default:
      throw new Fail("unknown type", 400);
  }
}
