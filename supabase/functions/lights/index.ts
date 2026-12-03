// Homebase lights. Runs in Supabase's cloud as an Edge Function and talks to Govee's cloud,
// so the lights work from anywhere, with no PC on.
//  - from the Lights tab (signed in): refresh, set, scene, run, routine, routine_remove, layout, devices
//  - type "tick": every minute from pg_cron: reads the lights and runs "turn off after N minutes"
// The rules are in core.ts. The Govee API key is the Supabase secret GOVEE_API_KEY.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { Fail, Home, goveeCloud, type HomeRow, type LightRow, type RoutineRow, type Store } from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const govee = goveeCloud(Deno.env.get("GOVEE_API_KEY") ?? "");
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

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
  };
}

async function load(hh: string) {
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
  });
}

/** Every minute: read the lights and run the off timers, for every household with lights. */
async function tick() {
  const rows = must(await admin.from("lights").select("household")) as { household: string }[];
  const households = [...new Set(rows.map((r) => r.household))];
  for (const hh of households) {
    try {
      const home = await load(hh);
      await home.refresh("tick");
      await home.checkTimers();
    } catch (e) {
      console.error("[lights] tick", hh, e);
    }
  }
  return { households: households.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.type === "tick") {
      if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) return reply({ error: "forbidden" }, 403);
      return reply(await tick());
    }

    // Everything else comes from someone signed in to Homebase.
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = await admin.auth.getUser(jwt);
    if (!data?.user) return reply({ error: "Sign in to Homebase first" }, 401);
    const mem = must(await admin.from("members").select("household").eq("user_id", data.user.id).maybeSingle()) as { household: string } | null;
    if (!mem) return reply({ error: "You're not in this Homebase" }, 403);
    const home = await load(mem.household);

    switch (body.type) {
      case "refresh":
        await home.refresh("open");
        return reply({ ok: true });
      case "set": {
        const l = await home.set(String(body.id), body.patch && typeof body.patch === "object" ? body.patch : {});
        return reply({ id: l.id, on: l.is_on, brightness: l.brightness, color: l.color, kelvin: l.kelvin });
      }
      case "scene":
        return reply(await home.applyScene(String(body.name)));
      case "run":
        return reply(await home.run(String(body.id)));
      case "routine":
        return reply(await home.saveRoutine(body.id ? String(body.id) : null, body.body));
      case "routine_remove":
        return reply(await home.removeRoutine(String(body.id)));
      case "layout":
        return reply(await home.saveLayout(body.layout ?? null, body.from));
      case "devices": {
        // The Govee account's devices, for adding a light.
        const list = await govee.devices();
        const have = new Set(home.lights.map((l) => l.device.toLowerCase()));
        return reply({ devices: list.map((d) => ({ sku: d.sku, device: d.device, name: d.deviceName || d.sku, added: have.has(String(d.device).toLowerCase()) })) });
      }
      default:
        return reply({ error: "unknown type" }, 400);
    }
  } catch (e) {
    if (e instanceof Fail) return reply({ error: e.message }, e.status);
    console.error(e);
    return reply({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
