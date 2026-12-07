-- ---------- lights for every home (Govee, LIFX, Alexa routine buttons) ----------
-- Each home connects its own account. Keys and Alexa links stay in the vault; only the lights
-- function reads them. The app reads the lights and buttons (no secrets) and changes them only
-- through the lights function.
create table if not exists public.fl_lights (
  household uuid not null references public.households(id) on delete cascade,
  id text not null,                      -- provider:device
  provider text not null,                -- govee | lifx
  sku text not null default '',
  device text not null,
  name text not null default '',
  room text not null default '',
  caps jsonb not null default '{}'::jsonb,   -- { color: bool, brightness: [min,max] }
  is_on boolean not null default false,
  brightness int not null default 100,
  color text,
  reachable boolean not null default true,
  sort int not null default 0,
  primary key (household, id)
);
create table if not exists public.fl_buttons (
  household uuid not null references public.households(id) on delete cascade,
  id text not null,
  name text not null,
  room text not null default '',
  created_at timestamptz not null default now(),
  primary key (household, id)
);
-- When each home last read its lights' state, so phones don't ask the brands too often.
create table if not exists public.fl_sync (
  household uuid primary key references public.households(id) on delete cascade,
  state_at timestamptz,
  providers text[] not null default '{}'
);
alter table public.fl_lights enable row level security;
alter table public.fl_buttons enable row level security;
alter table public.fl_sync enable row level security;
drop policy if exists fl_lights_read on public.fl_lights;
create policy fl_lights_read on public.fl_lights for select using (household = public.my_household());
drop policy if exists fl_buttons_read on public.fl_buttons;
create policy fl_buttons_read on public.fl_buttons for select using (household = public.my_household());
drop policy if exists fl_sync_read on public.fl_sync;
create policy fl_sync_read on public.fl_sync for select using (household = public.my_household());
revoke all on public.fl_lights, public.fl_buttons, public.fl_sync from anon, authenticated;
grant select on public.fl_lights, public.fl_buttons, public.fl_sync to authenticated;
grant all on public.fl_lights, public.fl_buttons, public.fl_sync to service_role;
grant update (lights_mode) on public.households to service_role;

-- A home's light keys and Alexa links, in the vault under "light:<household>:<kind>".
create or replace function public.fl_secret_set(p_household uuid, p_kind text, p_value text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare n text := 'light:' || p_household || ':' || p_kind; sid uuid;
begin
  select id into sid from vault.secrets where name = n;
  if sid is null then perform vault.create_secret(p_value, n); else perform vault.update_secret(sid, p_value); end if;
end $$;
create or replace function public.fl_secret_get(p_household uuid, p_kind text) returns text
language sql stable security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'light:' || p_household || ':' || p_kind limit 1
$$;
create or replace function public.fl_secret_del(p_household uuid, p_kind text) returns void
language sql security definer set search_path = public, vault as $$
  delete from vault.secrets where name = 'light:' || p_household || ':' || p_kind
$$;
revoke execute on function public.fl_secret_set(uuid, text, text), public.fl_secret_get(uuid, text), public.fl_secret_del(uuid, text) from public, anon, authenticated;
grant execute on function public.fl_secret_set(uuid, text, text), public.fl_secret_get(uuid, text), public.fl_secret_del(uuid, text) to service_role;

-- A home that is deleted takes its keys with it.
create or replace function public.fl_forget_home() returns trigger
language plpgsql security definer set search_path = public, vault as $$
begin
  delete from vault.secrets where name like 'light:' || old.id || ':%';
  return old;
end $$;
drop trigger if exists fl_forget_home on public.households;
create trigger fl_forget_home after delete on public.households for each row execute function public.fl_forget_home();

-- the 3D home on the Lights tab: where each room and light sits (saved by the lights function)
alter table public.fl_sync add column if not exists layout jsonb;
alter table public.fl_sync add column if not exists plan_image text;   -- a small copy of the floor plan picture

-- ---------- light routines (added 2026-12-06) ----------
-- Tiles on the Lights tab. "lights" routines set the lights they name (on or off, brightness, colour) and can
-- turn them off after auto_off minutes; "alexa" routines open a trigger link kept in the vault as
-- "light:<household>:alexa:<id>". Everyone in a home can make, change and run them, through the lights function.
create table if not exists public.fl_routines (
  household uuid not null references public.households(id) on delete cascade,
  id text not null,
  name text not null,
  icon text not null default 'sparkle',
  action text not null default 'lights' check (action in ('lights', 'alexa')),
  lights jsonb not null default '{}'::jsonb,      -- { "<light id>": { on, brightness?, color? } }
  auto_off int not null default 0 check (auto_off between 0 and 720),
  off_at timestamptz,                            -- when the timer turns them off (null: no timer running)
  matching boolean,                              -- did the lights look like the routine at the last check
  misses int not null default 0,                 -- readings in a row that didn't (2 stops the timer)
  sort int not null default 0,
  created_at timestamptz not null default now(),
  primary key (household, id)
);
create index if not exists fl_routines_timer on public.fl_routines (off_at) where off_at is not null;
alter table public.fl_routines enable row level security;
drop policy if exists fl_routines_read on public.fl_routines;
create policy fl_routines_read on public.fl_routines for select using (household = public.my_household());
revoke all on public.fl_routines from anon, authenticated;
grant select on public.fl_routines to authenticated;
grant all on public.fl_routines to service_role;

-- Once a minute, but it only calls the lights function while some home has a routine timer running,
-- so homes without timers cost nothing.
create or replace function public.fl_lights_tick() returns void
language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  if not exists (select 1 from public.fl_routines where off_at is not null) then return; end if;
  select decrypted_secret into u from vault.decrypted_secrets where name = 'notify_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'cron_secret';
  if u is not null and s is not null then
    perform net.http_post(url := replace(u, '/functions/v1/notify', '/functions/v1/lights'), timeout_milliseconds := 30000,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s),
      body := '{"type":"tick"}'::jsonb);
  end if;
end $$;
revoke execute on function public.fl_lights_tick() from public, anon, authenticated;
select cron.unschedule('fl-lights-tick') where exists (select 1 from cron.job where jobname = 'fl-lights-tick');
select cron.schedule('fl-lights-tick', '* * * * *', $$ select public.fl_lights_tick() $$);

-- ---------- Govee daily usage (added 2026-12-07) ----------
-- Govee allows 10,000 requests a day per API key. Each home counts its own; near the limit the lights
-- are read less often, so switching them keeps working.
alter table public.fl_sync add column if not exists govee_day date;
alter table public.fl_sync add column if not exists govee_calls integer not null default 0;
create or replace function public.fl_govee_add(p_household uuid, n integer) returns integer
language plpgsql security definer set search_path = public as $$
declare total integer;
begin
  update public.fl_sync set govee_calls = case when govee_day = current_date then govee_calls + greatest(n, 0) else greatest(n, 0) end,
    govee_day = current_date where household = p_household returning govee_calls into total;
  return coalesce(total, 0);
end $$;
revoke execute on function public.fl_govee_add(uuid, integer) from public, anon, authenticated;
grant execute on function public.fl_govee_add(uuid, integer) to service_role;

-- Hidden lights (2026-12-07): a device on the brand's account that isn't in the home can be hidden,
-- so it doesn't show, switch or count. Refreshing the brand's list keeps it hidden.
alter table public.fl_lights add column if not exists hidden boolean not null default false;
