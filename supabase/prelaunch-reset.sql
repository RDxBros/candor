-- PRELAUNCH RESET
--
-- This script is intentionally safe by default: it ends with ROLLBACK.
-- Run the complete script once and review the BEFORE and AFTER rows in the
-- single final result set. Only after those counts look correct, change the
-- final ROLLBACK to COMMIT and run the complete script again.
--
-- Kept intact:
--   public.app_config (including current_day)
--
-- This does not clear browser/PWA local storage or browser-managed push
-- subscriptions. Returning test devices can recreate their anonymous user from
-- local state and must re-enable reminders after the committed reset.

begin;

-- Supabase's SQL Editor commonly displays only the final result set, so retain
-- both snapshots in a temporary table and print them together at the end.
create temporary table prelaunch_reset_counts (
  phase text not null,
  table_name text not null,
  row_count bigint not null
) on commit drop;

insert into prelaunch_reset_counts (phase, table_name, row_count)
select 'BEFORE', table_name, row_count
from (
  select 'users'::text as table_name, count(*)::bigint as row_count from public.users
  union all select 'comments', count(*) from public.comments
  union all select 'comment_reports', count(*) from public.comment_reports
  union all select 'game_rounds', count(*) from public.game_rounds
  union all select 'game_attempts', count(*) from public.game_attempts
  union all select 'source_link_clicks', count(*) from public.source_link_clicks
  union all select 'badges', count(*) from public.badges
  union all select 'events', count(*) from public.events
  union all select 'push_subscriptions', count(*) from public.push_subscriptions
  union all select 'reminders_sent', count(*) from public.reminders_sent
  union all select 'app_config', count(*) from public.app_config
) counts;

-- Delete dependants before their parent rows.
delete from public.comment_reports;
delete from public.comments;
delete from public.game_attempts;
delete from public.game_rounds;
delete from public.badges;
delete from public.source_link_clicks;
delete from public.events;
delete from public.reminders_sent;
delete from public.push_subscriptions;
delete from public.users;

insert into prelaunch_reset_counts (phase, table_name, row_count)
select 'AFTER', table_name, row_count
from (
  select 'users'::text as table_name, count(*)::bigint as row_count from public.users
  union all select 'comments', count(*) from public.comments
  union all select 'comment_reports', count(*) from public.comment_reports
  union all select 'game_rounds', count(*) from public.game_rounds
  union all select 'game_attempts', count(*) from public.game_attempts
  union all select 'source_link_clicks', count(*) from public.source_link_clicks
  union all select 'badges', count(*) from public.badges
  union all select 'events', count(*) from public.events
  union all select 'push_subscriptions', count(*) from public.push_subscriptions
  union all select 'reminders_sent', count(*) from public.reminders_sent
  union all select 'app_config', count(*) from public.app_config
) counts;

-- The SQL Editor will show this one result grid with both snapshots.
select phase, table_name, row_count
from prelaunch_reset_counts
order by
  case phase when 'BEFORE' then 1 else 2 end,
  table_name;

-- SAFE DEFAULT. Change only this final word to COMMIT after reviewing counts.
rollback;
