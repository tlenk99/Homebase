#!/usr/bin/env bash
# One-time Supabase setup for Homebase, through the Supabase Management API.
# Usage: PROJECT_REF=abcd1234 APP_URL=https://you.github.io/homebase/ INVITES="a@x.com b@y.com" ./setup.sh
# Needs a Supabase personal access token in SUPABASE_ACCESS_TOKEN (or one injected by a proxy).
set -euo pipefail
cd "$(dirname "$0")"
: "${PROJECT_REF:?set PROJECT_REF}" "${APP_URL:?set APP_URL}"; INVITES="${INVITES:-}"
API="https://api.supabase.com/v1/projects/$PROJECT_REF"
AUTH="Authorization: Bearer ${SUPABASE_ACCESS_TOKEN:-placeholder}"

sql() { # run SQL from stdin, print the JSON result
  python3 -c 'import json,sys; print(json.dumps({"query": sys.stdin.read()}))' |
    curl -sS --fail-with-body -X POST "$API/database/query" -H "$AUTH" -H "Content-Type: application/json" --data-binary @-
  echo
}

echo "== 1. Schema"
sql < schema.sql

echo "== 2. Household and invite list"
EMAILS_SQL=$(python3 - "$INVITES" <<'PY'
import sys
emails=[e.strip().lower() for e in sys.argv[1].split() if e.strip()]
print(",".join("('"+e.replace("'","''")+"')" for e in emails) or "(null)")
PY
)
sql <<SQL
with h as (
  insert into public.households (name) select 'Homebase' where not exists (select 1 from public.households) returning id
), hh as (select id from h union all select id from public.households limit 1)
insert into public.invites (email, household)
select e.email, (select id from hh) from (values $EMAILS_SQL) as e(email) where e.email is not null
on conflict (email) do nothing;
SQL

echo "== 3. Alert keys and secrets"
if [ ! -f .vapid.json ]; then npx --yes web-push@3.6.7 generate-vapid-keys --json > .vapid.json; fi
VAPID_PUBLIC=$(python3 -c 'import json;print(json.load(open(".vapid.json"))["publicKey"])')
VAPID_PRIVATE=$(python3 -c 'import json;print(json.load(open(".vapid.json"))["privateKey"])')
if [ ! -f .cron_secret ]; then python3 -c 'import secrets;print(secrets.token_urlsafe(32))' > .cron_secret; fi
CRON_SECRET=$(cat .cron_secret)
NOTIFY_URL="https://$PROJECT_REF.supabase.co/functions/v1/notify"
sql <<SQL
delete from vault.secrets where name in ('notify_url','cron_secret');
select vault.create_secret('$NOTIFY_URL', 'notify_url');
select vault.create_secret('$CRON_SECRET', 'cron_secret');
SQL
python3 - "$CRON_SECRET" "$VAPID_PUBLIC" "$VAPID_PRIVATE" "$APP_URL" <<'PY' |
import json,sys
c,pub,priv,url=sys.argv[1:]
print(json.dumps([{"name":"CRON_SECRET","value":c},{"name":"VAPID_PUBLIC_KEY","value":pub},
  {"name":"VAPID_PRIVATE_KEY","value":priv},{"name":"APP_URL","value":url},{"name":"VAPID_SUBJECT","value":url}]))
PY
  curl -sS --fail-with-body -X POST "$API/secrets" -H "$AUTH" -H "Content-Type: application/json" --data-binary @-
echo

echo "== 4. Deploy the alert function"
curl -sS --fail-with-body -X POST "$API/functions/deploy?slug=notify" -H "$AUTH" \
  -F 'metadata={"entrypoint_path":"index.ts","name":"notify","verify_jwt":false};type=application/json' \
  -F "file=@functions/notify/index.ts;filename=index.ts;type=application/typescript"
echo

echo "== 5. Sign-in settings (no confirmation email; only invited emails can join anyway)"
python3 -c 'import json,sys; print(json.dumps({"site_url":sys.argv[1],"uri_allow_list":sys.argv[1]+"**","mailer_autoconfirm":True,"password_min_length":8}))' "$APP_URL" |
  curl -sS --fail-with-body -X PATCH "$API/config/auth" -H "$AUTH" -H "Content-Type: application/json" --data-binary @- > /dev/null
echo ok

echo "== 6. Public keys for config.js"
ANON=$(curl -sS --fail-with-body "$API/api-keys" -H "$AUTH" | python3 -c 'import json,sys; print(next(k["api_key"] for k in json.load(sys.stdin) if k["name"]=="anon"))')
python3 - "https://$PROJECT_REF.supabase.co" "$ANON" "$VAPID_PUBLIC" <<'PY' > ../config.js
import json,sys
url,anon,vapid=sys.argv[1:]
print("""/* Public settings. These are safe to publish: the anon key only works together with
   the database's row-level security, and the VAPID key is the public half. */
window.HOMEBASE_CONFIG = {
  supabaseUrl: %s,
  supabaseAnonKey: %s,
  vapidPublicKey: %s,
  aiEnabled: false,
};""" % (json.dumps(url), json.dumps(anon), json.dumps(vapid)))
PY
echo "config.js written"
