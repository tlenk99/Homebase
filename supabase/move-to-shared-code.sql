-- One-time move of the owner's own app onto the shared app code (Homebase-friends), run at go-live.
-- 1. First run, in this order: schema.sql, lights-friends.sql, solo.sql (all safe to re-run). schema.sql also
--    stops the old every-minute 'lights-tick' job; lights-friends.sql starts 'fl-lights-tick' (it only calls the
--    lights function while a routine timer is running).
-- 2. Then this file: the lights, their routines and a starting 3D layout move from the old light tables into
--    the shared ones. The old tables are left as they are (a backup until the owner has checked everything).
--    The Govee key moves from the function secret GOVEE_API_KEY into the vault the first time it's used.
begin;
update public.site_settings set allow_new_homes = false;
insert into public.fl_sync (household, providers, layout)
select h.id, '{govee}', null /* the apartment's 3D layout was copied in at go-live (2026-12-07) and lives only in the database; it is not kept in this public repo */::jsonb from public.households h
on conflict (household) do update set providers = excluded.providers, layout = coalesce(excluded.layout, public.fl_sync.layout);

insert into public.fl_lights (household, id, provider, sku, device, name, room, caps, is_on, brightness, color, reachable, sort)
select l.household, 'govee:' || l.device, 'govee', l.sku, l.device, l.name,
  case l.room when 'living' then 'Living Room' when 'kitchen' then 'Kitchen' when 'entry' then 'Entry' when 'hallway' then 'Hallway' when 'primary' then 'Primary Bedroom' when 'primary-closet' then 'Closet' when 'primary-bath' then 'Primary Bath' when 'mech' then 'Mech' when 'balcony' then 'Balcony' when 'bedroom2' then 'Bedroom 2' when 'bedroom2-closet' then 'Closet' when 'bath2' then 'Bedroom 2 Bath' when 'hall-bath' then 'Hall Bath' when 'bedroom3' then 'Bedroom 3' when 'laundry' then 'Laundry' when 'bedroom3-closet' then 'Closet' else coalesce(l.room, '') end,
  jsonb_build_object('color', coalesce((l.caps->>'color')::boolean, false), 'brightness', coalesce(l.caps->'brightness', '[1,100]'::jsonb),
    'white', l.caps->'kelvin'),
  l.is_on, l.brightness, case when l.kelvin > 0 then l.kelvin || 'K' else l.color end, coalesce(l.reachable, true), l.sort
from public.lights l
on conflict (household, id) do update set name = excluded.name, room = excluded.room, caps = excluded.caps, sort = excluded.sort;

-- routines: the old ones name lights by their own id; the shared ones by govee:<device>
insert into public.fl_routines (household, id, name, icon, action, lights, auto_off, off_at, sort)
select r.household, 'rt_' || r.id, r.name, r.icon, 'lights',
  coalesce((select jsonb_object_agg('govee:' || l.device,
      jsonb_strip_nulls(jsonb_build_object('on', coalesce((e.value->>'on')::boolean, true), 'brightness', e.value->'brightness',
        'color', case when (e.value->>'kelvin') is not null then to_jsonb((e.value->>'kelvin') || 'K') else e.value->'color' end)))
    from jsonb_each(r.lights) e join public.lights l on l.household = r.household and l.id = e.key), '{}'::jsonb),
  r.auto_off, null, r.sort
from public.light_routines r where r.action = 'lights'
on conflict (household, id) do update set name = excluded.name, icon = excluded.icon, lights = excluded.lights, auto_off = excluded.auto_off, sort = excluded.sort;
commit;
