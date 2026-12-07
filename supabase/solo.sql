-- ============ "Just me": a home for one person, no partner ============
alter table public.households add column if not exists solo boolean not null default false;
grant update (solo) on public.households to authenticated;

-- Nobody can join a home that's set to "Just me".
create or replace function public.solo_no_join() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.households h where h.id = new.household and h.solo)
     and exists (select 1 from public.members m where m.household = new.household and m.user_id <> new.user_id) then
    raise exception 'This home is set to just one person. Ask them to turn off "Just me" first.';
  end if;
  return new;
end $$;
revoke execute on function public.solo_no_join() from public, anon, authenticated;
drop trigger if exists solo_no_join on public.members;
create trigger solo_no_join before insert on public.members for each row execute function public.solo_no_join();

-- Only a home with one person can switch to "Just me".
create or replace function public.solo_only_alone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.solo and not old.solo and (select count(*) from public.members m where m.household = new.id) > 1 then
    raise exception 'Only a home with one person can be set to "Just me".';
  end if;
  return new;
end $$;
revoke execute on function public.solo_only_alone() from public, anon, authenticated;
drop trigger if exists solo_only_alone on public.households;
create trigger solo_only_alone before update of solo on public.households for each row execute function public.solo_only_alone();
