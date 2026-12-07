// Homebase account help.
//  - POST { action: "signup", email, password, name }: makes an account that's ready to use. The free plan's email
//    only reaches the project's own team, so accounts are made here instead of waiting for a confirmation email.
//  - POST { email, code, password }: set a new password with a reset code from your partner (or the host). The code is checked in the database (check_reset_code), which allows
// 5 tries per code and 15 minutes; only then is the password changed. No email is ever sent.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return reply({ error: "Bad request." }, 400); }
  const email = String(b.email ?? "").trim(), code = String(b.code ?? ""), password = String(b.password ?? "");
  if (b.action === "signup") {
    const name = String(b.name ?? "").trim().slice(0, 40);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return reply({ error: "Enter a real email address." }, 400);
    if (!name) return reply({ error: "Add your first name." }, 400);
    if (password.length < 8) return reply({ error: "Use a password with at least 8 characters." }, 400);
    // A ceiling on accounts so an open link can't be flooded.
    const { data: room } = await admin.rpc("signup_room");
    if (room === false) return reply({ error: "This Homebase is full right now. Ask the person who shared it." }, 403);
    const { error: e3 } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
    if (e3) {
      if (/already|registered|exists/i.test(e3.message)) return reply({ error: "That email already has an account. Sign in instead." }, 409);
      console.error(e3); return reply({ error: "Couldn't make the account. Try again in a moment." }, 500);
    }
    return reply({ ok: true });
  }
  if (!email || !code) return reply({ error: "Enter your email and the reset code." }, 400);
  if (password.length < 8) return reply({ error: "Use a password with at least 8 characters." }, 400);
  const { data: uid, error } = await admin.rpc("check_reset_code", { p_email: email, p_code: code });
  if (error) { console.error(error); return reply({ error: "Couldn't check the code. Try again in a moment." }, 500); }
  if (!uid) return reply({ error: "That code didn't work. It may have expired (15 minutes) or been used. Ask for a new one." }, 400);
  const { error: e2 } = await admin.auth.admin.updateUserById(uid as string, { password });
  if (e2) { console.error(e2); return reply({ error: "Couldn't change the password. Ask for a new code and try again." }, 500); }
  return reply({ ok: true });
});
