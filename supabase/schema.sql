-- Homebase database schema for Supabase.
-- One household, shared by the people whose emails are on the invite list.
-- Every record is a JSON document at a path such as "tasks/abc123", which keeps
-- the app's data model the same as the original claude.ai version.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------- tables ----------
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Homebase',
  tz text not null default 'America/New_York',
  created_at timestamptz not null default now()
);

create table if not exists public.invites (
  email text primary key,
  household uuid not null references public.households(id) on delete cascade
);

create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household uuid not null references public.households(id) on delete cascade,
  name text not null default '',
  color text not null default '#0E7469',
  created_at timestamptz not null default now()
);

create table if not exists public.docs (
  household uuid not null references public.households(id) on delete cascade,
  path text not null,
  coll text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (household, path)
);
create index if not exists docs_household_coll on public.docs (household, coll);

create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Alerts already sent, so the 15-minute check never repeats one.
create table if not exists public.sent_log (
  key text primary key,
  at timestamptz not null default now()
);

-- Every alert handed to Apple's push service, with the answer it gave (kept 14 days).
create table if not exists public.push_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  tag text,
  title text,
  status int,
  error text,
  host text
);
alter table public.push_log enable row level security;
grant all on public.push_log to service_role;

-- ---------- helpers ----------
create or replace function public.my_household() returns uuid
language sql stable security definer set search_path = public as $$
  select household from public.members where user_id = auth.uid()
$$;

-- A path under data/users/<id>/ belongs to that one person only.
create or replace function public.can_touch(p_household uuid, p_path text) returns boolean
language sql stable set search_path = public as $$
  select p_household = public.my_household()
     and (p_path not like 'data/users/%' or split_part(p_path, '/', 3) = auth.uid()::text)
$$;

create or replace function public.jsonb_merge_deep(a jsonb, b jsonb) returns jsonb
language plpgsql immutable as $$
declare k text; v jsonb; r jsonb;
begin
  if a is null or jsonb_typeof(a) <> 'object' or b is null or jsonb_typeof(b) <> 'object' then
    return b;
  end if;
  r := a;
  for k, v in select * from jsonb_each(b) loop
    if jsonb_typeof(v) = 'object' and jsonb_typeof(r -> k) = 'object' then
      r := jsonb_set(r, array[k], public.jsonb_merge_deep(r -> k, v));
    else
      r := jsonb_set(r, array[k], v, true);
    end if;
  end loop;
  return r;
end $$;

-- ---------- row level security ----------
alter table public.households enable row level security;
alter table public.invites   enable row level security;
alter table public.members   enable row level security;
alter table public.docs      enable row level security;
alter table public.push_subs enable row level security;
alter table public.sent_log  enable row level security;

drop policy if exists hh_read on public.households;
create policy hh_read on public.households for select using (id = public.my_household());
drop policy if exists hh_update on public.households;
create policy hh_update on public.households for update using (id = public.my_household());

drop policy if exists mem_read on public.members;
create policy mem_read on public.members for select using (household = public.my_household());
drop policy if exists mem_update on public.members;
create policy mem_update on public.members for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists docs_all on public.docs;
create policy docs_all on public.docs for all
  using (public.can_touch(household, path))
  with check (public.can_touch(household, path));

drop policy if exists push_own on public.push_subs;
create policy push_own on public.push_subs for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- document operations the app calls ----------
create or replace function public.doc_set(p_path text, p_data jsonb) returns void
language plpgsql security invoker set search_path = public as $$
declare h uuid := public.my_household();
begin
  if h is null then raise exception 'not a member' using errcode = '42501'; end if;
  insert into public.docs (household, path, coll, data, updated_at)
  values (h, p_path, regexp_replace(p_path, '/[^/]+$', ''), p_data, now())
  on conflict (household, path) do update set data = excluded.data, updated_at = now();
end $$;

create or replace function public.doc_update(p_path text, p_patch jsonb) returns void
language plpgsql security invoker set search_path = public as $$
declare h uuid := public.my_household();
begin
  if h is null then raise exception 'not a member' using errcode = '42501'; end if;
  update public.docs set data = public.jsonb_merge_deep(data, p_patch), updated_at = now()
   where household = h and path = p_path;
  if not found then raise exception 'document does not exist' using errcode = 'P0002'; end if;
end $$;

create or replace function public.doc_delete(p_path text) returns void
language plpgsql security invoker set search_path = public as $$
declare h uuid := public.my_household();
begin
  if h is null then raise exception 'not a member' using errcode = '42501'; end if;
  delete from public.docs where household = h and path = p_path;
end $$;

-- ---------- sign-up: only invited emails join the household ----------
create or replace function public.on_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select household into h from public.invites where lower(email) = lower(new.email);
  if h is not null then
    insert into public.members (user_id, household, name)
    values (new.id, h, coalesce(new.raw_user_meta_data ->> 'name', ''))
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.on_new_user();

-- ---------- live updates ----------
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null; end $$;

-- ---------- instant alerts (new notes, things assigned to someone) ----------
create or replace function public.notify_doc() returns trigger
language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  if new.coll in ('notes', 'tasks', 'events') then
    select decrypted_secret into u from vault.decrypted_secrets where name = 'notify_url';
    select decrypted_secret into s from vault.decrypted_secrets where name = 'cron_secret';
    if u is not null then
      perform net.http_post(
        url := u, timeout_milliseconds := 30000,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s),
        body := jsonb_build_object('type', 'doc', 'household', new.household, 'path', new.path, 'coll', new.coll, 'data', new.data)
      );
    end if;
  end if;
  return new;
end $$;

drop trigger if exists docs_notify on public.docs;
create trigger docs_notify after insert on public.docs
  for each row execute function public.notify_doc();

-- ---------- timed alerts: run the check every 15 minutes ----------
create or replace function public.notify_tick() returns void
language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  select decrypted_secret into u from vault.decrypted_secrets where name = 'notify_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'cron_secret';
  if u is not null then
    perform net.http_post(url := u, timeout_milliseconds := 30000,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s),
      body := '{"type":"tick"}'::jsonb);
  end if;
  delete from public.sent_log where at < now() - interval '30 days';
  delete from public.push_log where at < now() - interval '14 days';
end $$;

select cron.unschedule('homebase-tick') where exists (select 1 from cron.job where jobname = 'homebase-tick');
select cron.schedule('homebase-tick', '*/15 * * * *', $$ select public.notify_tick() $$);

-- ---------- moving data from the claude.ai version ----------
-- Old records name people by their claude.ai ids. When an invited person signs up,
-- every mention of their old id is swapped for their new account id.
create table if not exists public.legacy_ids (
  email text primary key,
  old_id text not null
);
alter table public.legacy_ids enable row level security;

create or replace function public.remap_legacy(p_old text, p_new text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.docs
     set data = replace(data::text, p_old, p_new)::jsonb,
         path = replace(path, p_old, p_new),
         coll = replace(coll, p_old, p_new),
         updated_at = now()
   where data::text like '%' || p_old || '%' or path like '%' || p_old || '%';
end $$;

create or replace function public.on_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select household into h from public.invites where lower(email) = lower(new.email);
  if h is not null then
    insert into public.members (user_id, household, name)
    values (new.id, h, coalesce(new.raw_user_meta_data ->> 'name', ''))
    on conflict (user_id) do nothing;
    perform public.remap_legacy(l.old_id, new.id::text) from public.legacy_ids l where lower(l.email) = lower(new.email);
  end if;
  return new;
end $$;

-- ---------- table access ----------
-- Newer Supabase projects don't expose tables to the API until access is granted.
-- Row-level security above still decides which rows each person sees.
grant usage on schema public to authenticated, service_role;
grant select, update on public.households to authenticated;
grant select, update on public.members to authenticated;
grant select, insert, update, delete on public.docs to authenticated;
grant select, insert, update, delete on public.push_subs to authenticated;
grant all on public.households, public.invites, public.members, public.docs, public.push_subs, public.sent_log, public.legacy_ids to service_role;

-- ---------- per-person alert settings ----------
-- Settings live as documents at alertprefs/<user id>. Alerts that arrive during
-- someone's quiet hours wait here until those hours end.
create table if not exists public.held_alerts (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.held_alerts enable row level security;
grant all on public.held_alerts to service_role;
grant usage, select on sequence public.held_alerts_id_seq to service_role;

-- "Kayla liked your note": fire when a note's likes change.
create or replace function public.notify_like() returns trigger
language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  if (new.data -> 'likes') is distinct from (old.data -> 'likes') then
    select decrypted_secret into u from vault.decrypted_secrets where name = 'notify_url';
    select decrypted_secret into s from vault.decrypted_secrets where name = 'cron_secret';
    if u is not null then
      perform net.http_post(url := u, timeout_milliseconds := 30000,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s),
        body := jsonb_build_object('type', 'like', 'household', new.household, 'path', new.path,
                                   'data', new.data, 'old_likes', coalesce(old.data -> 'likes', '{}'::jsonb)));
    end if;
  end if;
  return new;
end $$;
drop trigger if exists docs_like on public.docs;
create trigger docs_like after update on public.docs
  for each row when (new.coll = 'notes') execute function public.notify_like();

-- ---------- weather location ----------
alter table public.households add column if not exists lat double precision;
alter table public.households add column if not exists lon double precision;
alter table public.households add column if not exists place text;

-- ---------- private links for iPhone Calendar and Siri shortcuts ----------
-- Each person gets two secret tokens: one for their calendar feed, one for shortcuts.
create table if not exists public.user_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cal text not null unique default encode(gen_random_bytes(18), 'hex'),
  quick text not null unique default encode(gen_random_bytes(18), 'hex'),
  created_at timestamptz not null default now()
);
alter table public.user_tokens enable row level security;
grant all on public.user_tokens to service_role;

create or replace function public.my_tokens() returns table (cal text, quick text)
language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.my_household() is null then raise exception 'not a member' using errcode = '42501'; end if;
  insert into public.user_tokens (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  return query select t.cal, t.quick from public.user_tokens t where t.user_id = auth.uid();
end $$;
grant execute on function public.my_tokens() to authenticated;
-- What the last "Update Homebase" changed, so saying "undo" can put it back.
alter table public.user_tokens add column if not exists last_voice jsonb;

create or replace function public.reset_my_tokens() returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  delete from public.user_tokens where user_id = auth.uid();
end $$;
grant execute on function public.reset_my_tokens() to authenticated;

-- ---------- full-quality photos ----------
-- Private bucket; each household can only reach files inside its own folder.
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_household()::text);
drop policy if exists photos_write on storage.objects;
create policy photos_write on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_household()::text);
drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_household()::text);

-- ---------- tighter table permissions ----------
-- The app only ever reads, and changes a few columns. Nothing else is granted.
revoke all on public.households, public.invites, public.members, public.docs, public.push_subs,
  public.sent_log, public.legacy_ids, public.held_alerts, public.user_tokens, public.push_log from anon, authenticated;
grant select on public.households, public.members, public.docs, public.push_subs to authenticated;
grant update (name, tz, lat, lon, place) on public.households to authenticated;
grant update (name, color) on public.members to authenticated;
grant insert, update, delete on public.docs to authenticated;
grant insert, update, delete on public.push_subs to authenticated;
-- Only the new-user trigger and the alerts job call these; nobody should reach them through the API.
revoke execute on function public.remap_legacy(text, text) from public, anon, authenticated;
revoke execute on function public.notify_tick() from public, anon, authenticated;

-- ---------- lights (Govee, through Govee's cloud) ----------
-- The Lights tab shows these and changes them only through the "lights" function, which talks to
-- Govee's cloud, so the lights work from anywhere with no PC on. A job every minute reads the lights
-- and runs each routine's "turn off after N minutes". Device ids live here, never in the repository.
create table if not exists public.lights (
  household uuid not null references public.households(id) on delete cascade,
  id text not null,                         -- e.g. primary-nightstand-trev (matches lights/floorplan.js)
  name text not null,
  room text not null default 'living',
  kind text not null default 'lamp',        -- ceiling, lamp, pendant, strip, bars
  sku text not null default '',             -- Govee model, e.g. H6008
  device text not null default '',          -- Govee device id
  sort int not null default 0,
  caps jsonb not null default '{}'::jsonb,  -- what Govee says it can do: color, kelvin range, brightness range
  is_on boolean not null default false,
  brightness int not null default 100,
  color text,
  kelvin int,
  reachable boolean,
  error text,
  state_at timestamptz,                     -- last time Govee was asked
  hold_until timestamptz,                   -- right after a change Govee may still report the old state
  primary key (household, id)
);

create table if not exists public.light_home (
  household uuid primary key references public.households(id) on delete cascade,
  scenes jsonb not null default '[]'::jsonb,  -- [{ "name": "Cozy", "set": { "*": { "on": true, "brightness": 40 } } }]
  layout jsonb,                               -- furniture and light positions (Edit layout)
  layout_from text,                           -- the screen that saved it, so it ignores its own save
  caps_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.light_routines (
  household uuid not null references public.households(id) on delete cascade,
  id text not null,
  name text not null,
  icon text not null default 'sparkle',
  action text not null default 'lights',     -- lights, scene or alexa
  scene text,
  lights jsonb not null default '{}'::jsonb, -- { "light id": { "on": true, "brightness": 3, "color": "#ff0000" } }
  auto_off int not null default 0,           -- minutes; 0 = no off timer
  off_at timestamptz,
  matching boolean,                          -- did the lights look like the routine at the last check
  misses int not null default 0,             -- checks in a row where they didn't (one stale reading is ignored)
  sort int not null default 0,
  created_at timestamptz not null default now(),
  primary key (household, id)
);

-- Alexa trigger links work like passwords: only the lights function can read them.
create table if not exists public.light_links (
  household uuid not null,
  routine_id text not null,
  url text not null,
  primary key (household, routine_id),
  foreign key (household, routine_id) references public.light_routines(household, id) on delete cascade
);

alter table public.lights enable row level security;
alter table public.light_home enable row level security;
alter table public.light_routines enable row level security;
alter table public.light_links enable row level security;

drop policy if exists lights_read on public.lights;
create policy lights_read on public.lights for select using (household = public.my_household());
drop policy if exists light_home_read on public.light_home;
create policy light_home_read on public.light_home for select using (household = public.my_household());
drop policy if exists light_routines_read on public.light_routines;
create policy light_routines_read on public.light_routines for select using (household = public.my_household());

-- The app only reads; every change goes through the lights function.
revoke all on public.lights, public.light_home, public.light_routines, public.light_links from anon, authenticated;
grant select on public.lights, public.light_home, public.light_routines to authenticated;
grant all on public.lights, public.light_home, public.light_routines, public.light_links to service_role;

do $$ begin
  alter publication supabase_realtime add table public.lights;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.light_home;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.light_routines;
exception when duplicate_object then null; end $$;

-- What happened, for the line under the title ("Nightlights turned off at 11:42 PM").
-- The lights function writes it and keeps the newest 30 per household.
create table if not exists public.light_events (
  id bigint generated always as identity primary key,
  household uuid not null references public.households(id) on delete cascade,
  at timestamptz not null default now(),
  text text not null
);
create index if not exists light_events_household on public.light_events (household, id desc);
alter table public.light_events enable row level security;
drop policy if exists light_events_read on public.light_events;
create policy light_events_read on public.light_events for select using (household = public.my_household());
revoke all on public.light_events from anon, authenticated;
grant select on public.light_events to authenticated;
grant all on public.light_events to service_role;
do $$ begin
  alter publication supabase_realtime add table public.light_events;
exception when duplicate_object then null; end $$;

-- Govee requests a day (one API key allows 10,000). The lights function counts them and reads
-- the lights less often as the count gets close. Nobody else reads or writes it.
create table if not exists public.light_usage (
  day date primary key,
  calls integer not null default 0
);
alter table public.light_usage enable row level security;
revoke all on public.light_usage from anon, authenticated;
grant all on public.light_usage to service_role;

-- Adds n to today's count and gives the total (n = 0 just reads it). Keeps 60 days.
create or replace function public.light_usage_add(n integer) returns integer
language plpgsql security definer set search_path = public as $$
declare total integer;
begin
  insert into public.light_usage as u (day, calls) values (current_date, greatest(n, 0))
  on conflict (day) do update set calls = u.calls + greatest(n, 0)
  returning calls into total;
  if n > 0 and random() < 0.01 then delete from public.light_usage where day < current_date - 60; end if;
  return total;
end $$;
revoke execute on function public.light_usage_add(integer) from public, anon, authenticated;
grant execute on function public.light_usage_add(integer) to service_role;

-- Every minute: read the lights from Govee and run the off timers (same secret as the alerts).
create or replace function public.lights_tick() returns void
language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  if not exists (select 1 from public.lights) then return; end if;
  select decrypted_secret into u from vault.decrypted_secrets where name = 'notify_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'cron_secret';
  if u is not null then
    perform net.http_post(url := replace(u, '/functions/v1/notify', '/functions/v1/lights'), timeout_milliseconds := 30000,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s),
      body := '{"type":"tick"}'::jsonb);
  end if;
  -- the every-minute job would otherwise keep a log line per run forever
  begin
    delete from cron.job_run_details where end_time < now() - interval '2 days';
  exception when others then null; end;
end $$;
-- Only the job runs it.
revoke execute on function public.lights_tick() from public, anon, authenticated;

select cron.unschedule('lights-tick') where exists (select 1 from cron.job where jobname = 'lights-tick');
select cron.schedule('lights-tick', '* * * * *', $$ select public.lights_tick() $$);
