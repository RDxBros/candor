-- Run in the Supabase SQL Editor after analytics-views.sql and play-feedback.sql.
-- Analysis only: these views do not change app behavior or source data.
-- The four views are private to SQL Editor/admin and the service role.

begin;

create or replace view public.play_funnel_by_ref
with (security_invoker = true)
as
select
  coalesce(nullif(properties->>'ref', ''), 'unknown') as ref,
  count(distinct anonymous_id) filter (where event_name = 'play_landing_viewed') as landing_viewed_devices,
  count(distinct anonymous_id) filter (where event_name = 'play_round_started') as round_started_devices,
  count(distinct anonymous_id) filter (where event_name = 'play_round_completed') as round_completed_devices,
  count(distinct anonymous_id) filter (where event_name = 'play_share_tapped') as share_tapped_devices
from public.events_external
where event_name in (
  'play_landing_viewed', 'play_round_started', 'play_round_completed', 'play_share_tapped'
)
group by 1;

create or replace view public.play_returns
with (security_invoker = true)
as
with dated_play_events as (
  select anonymous_id, client_local_date, event_name, properties
  from public.events_external
  where event_name in ('play_landing_viewed', 'play_round_started', 'play_round_completed')
    and client_local_date is not null
), first_play as (
  select anonymous_id, min(client_local_date) as first_play_date,
    min((properties->>'round')::integer)
      filter (where properties->>'round' ~ '^[0-9]+$') as first_play_round
  from dated_play_events
  group by anonymous_id
)
select
  first_play.anonymous_id as device_id,
  first_play.first_play_date,
  count(distinct (e.properties->>'round')::integer)
    filter (where e.event_name = 'play_round_completed'
      and e.properties->>'round' ~ '^[0-9]+$') as distinct_rounds_completed,
  coalesce(bool_or(e.client_local_date > first_play.first_play_date
      and (e.properties->>'round')::integer > first_play.first_play_round)
    filter (where e.event_name = 'play_round_completed'
      and e.properties->>'round' ~ '^[0-9]+$'), false) as completed_later_round_on_later_day
from first_play
join dated_play_events e using (anonymous_id)
group by first_play.anonymous_id, first_play.first_play_date;

create or replace view public.play_daily
with (security_invoker = true)
as
with dated_play_events as (
  select anonymous_id, client_local_date, event_name, properties
  from public.events_external
  where event_name in (
    'play_landing_viewed', 'play_round_started', 'play_round_completed', 'play_share_tapped'
  ) and client_local_date is not null
), first_play as (
  select anonymous_id, min(client_local_date) as first_play_date
  from dated_play_events
  group by anonymous_id
)
select
  e.client_local_date as play_date,
  count(distinct e.anonymous_id)
    filter (where e.client_local_date = first_play.first_play_date) as new_devices,
  count(distinct e.anonymous_id)
    filter (where e.client_local_date > first_play.first_play_date) as returning_devices,
  count(distinct (e.anonymous_id, e.properties->>'round'))
    filter (where e.event_name = 'play_round_completed'
      and e.properties->>'round' ~ '^[0-9]+$') as completions
from dated_play_events e
join first_play using (anonymous_id)
group by e.client_local_date;

-- Keep the existing six columns and their types so existing feedback queries still work.
-- Added metric_type separates feedback rows from the single intent row per round.
create or replace view public.play_feedback_summary
with (security_invoker = true)
as
with feedback as (
  select
    f.round, f.outlet_slug, f.current_lean, f.reason, f.suggested_lean,
    count(*)::integer as submissions
  from public.play_feedback f
  join public.users u on u.anonymous_id = f.device_id
  where coalesce(u.is_internal, false) = false
  group by f.round, f.outlet_slug, f.current_lean, f.reason, f.suggested_lean
), first_intent as (
  select distinct on (anonymous_id, (properties->>'round')::integer)
    anonymous_id, (properties->>'round')::integer as round, properties->>'answer' as answer
  from public.events_external
  where event_name = 'play_intent_answered'
    and properties->>'round' ~ '^[0-9]+$'
    and properties->>'answer' in ('yes', 'maybe', 'no')
  order by anonymous_id, (properties->>'round')::integer, created_at, id
), intent as (
  select
    round,
    count(*) filter (where answer = 'yes')::integer as intent_yes,
    count(*) filter (where answer = 'maybe')::integer as intent_maybe,
    count(*) filter (where answer = 'no')::integer as intent_no
  from first_intent
  group by round
)
select
  f.round, f.outlet_slug, f.current_lean, f.reason, f.suggested_lean,
  f.submissions, 'disagree'::text as metric_type,
  0::integer as intent_yes, 0::integer as intent_maybe, 0::integer as intent_no
from feedback f
union all
select
  i.round, null::text, null::text, null::public.play_feedback_reason, null::text,
  0::integer, 'intent'::text,
  i.intent_yes, i.intent_maybe, i.intent_no
from intent i;

revoke all on table public.play_funnel_by_ref, public.play_returns,
  public.play_daily, public.play_feedback_summary from public, anon, authenticated;
grant select on table public.play_funnel_by_ref, public.play_returns,
  public.play_daily, public.play_feedback_summary to service_role;

do $$
declare view_name text;
begin
  foreach view_name in array array[
    'play_funnel_by_ref', 'play_returns', 'play_daily', 'play_feedback_summary'
  ] loop
    if has_table_privilege('anon', 'public.' || view_name, 'select')
      or has_table_privilege('authenticated', 'public.' || view_name, 'select') then
      raise exception 'Client roles must not read %', view_name;
    end if;
  end loop;
end
$$;

commit;
