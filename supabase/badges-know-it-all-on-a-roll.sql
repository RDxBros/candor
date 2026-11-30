-- Run once in the Supabase SQL Editor before deploying code that awards these badges.
-- The existing badge primary key and RLS policies remain unchanged.
begin;

alter table public.badges drop constraint if exists badges_badge_id_check;
alter table public.badges add constraint badges_badge_id_check
  check (badge_id in ('explorer', 'sharp_eye', 'know_it_all', 'on_a_roll'));

-- Credit existing completed scored rounds. Practice attempts never qualify.
insert into public.badges (anonymous_id, badge_id)
select rounds.anonymous_id, 'know_it_all'
from public.game_rounds as rounds
join public.game_attempts as attempts
  on attempts.round_id = rounds.id
  and attempts.anonymous_id = rounds.anonymous_id
  and attempts.game_type = 'fact_opinion'
  and attempts.mode = 'scored'
where rounds.game_type = 'fact_opinion'
  and rounds.mode = 'scored'
  and rounds.completed_at is not null
group by rounds.anonymous_id, rounds.id
having count(*) = max(jsonb_array_length(rounds.card_pairs))
  and bool_and(attempts.is_correct)
on conflict (anonymous_id, badge_id) do nothing;

-- Credit users who already have a current three-day reading streak.
insert into public.badges (anonymous_id, badge_id)
select anonymous_id, 'on_a_roll'
from public.users
where streak_count >= 3
on conflict (anonymous_id, badge_id) do nothing;

commit;
