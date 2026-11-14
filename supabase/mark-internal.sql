-- MARK INTERNAL TEST DEVICES
--
-- 1. Add one row per anonymous_id to the VALUES list below.
-- 2. Remove the example row before running this script.
-- 3. Run the whole script in the Supabase SQL Editor.
--
-- Example:
--   ('11111111-1111-4111-8111-111111111111'::uuid),
--   ('22222222-2222-4222-8222-222222222222'::uuid)

begin;

create temporary table candor_internal_ids (
  anonymous_id uuid primary key
) on commit drop;

-- Replace the example UUID. Keeping it unchanged makes the script stop safely.
insert into candor_internal_ids (anonymous_id)
values
  ('00000000-0000-4000-8000-000000000000'::uuid);

do $$
begin
  if exists (
    select 1
    from candor_internal_ids
    where anonymous_id = '00000000-0000-4000-8000-000000000000'::uuid
  ) then
    raise exception 'Replace the example anonymous_id before running this script';
  end if;
end
$$;

-- Show supplied IDs that do not have a users row. They cannot be marked until
-- that device has opened Candor and created its anonymous user.
select requested.anonymous_id as user_not_found
from candor_internal_ids requested
left join public.users existing using (anonymous_id)
where existing.anonymous_id is null;

update public.users users
set is_internal = true
from candor_internal_ids requested
where users.anonymous_id = requested.anonymous_id;

-- Match server-side event behavior: internal is a JSON boolean, not a string.
update public.events events
set properties = jsonb_set(
  coalesce(events.properties, '{}'::jsonb),
  '{internal}',
  'true'::jsonb,
  true
)
from candor_internal_ids requested
where events.anonymous_id = requested.anonymous_id;

-- Confirm the marked users and the number/time range of their existing events.
select
  users.anonymous_id,
  users.is_internal,
  count(events.id) as event_count,
  min(events.created_at) as first_seen_at,
  max(events.created_at) as last_seen_at
from public.users users
join candor_internal_ids requested using (anonymous_id)
left join public.events events using (anonymous_id)
group by users.anonymous_id, users.is_internal
order by last_seen_at desc nulls last;

commit;

-- Discovery query: newest non-internal anonymous IDs, including users that do
-- not yet have an event. Replace 50 if you want a different result limit.
select
  users.anonymous_id,
  coalesce(min(events.created_at), users.created_at) as first_seen_at,
  coalesce(max(events.created_at), users.created_at) as last_seen_at,
  count(events.id) as event_count
from public.users users
left join public.events events using (anonymous_id)
where users.is_internal is not true
group by users.anonymous_id, users.created_at
order by last_seen_at desc
limit 50;
