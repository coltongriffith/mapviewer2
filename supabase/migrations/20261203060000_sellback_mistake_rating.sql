-- Sell-back rating, rebuilt on real mistakes.
--
-- The first version scored the company "coming back" by the day our sync first SAW its new claim, which runs 1-2 days
-- behind. Measured by the claim's ISSUE date instead, every earlier "win" was the company re-staking on the very day
-- the ground opened: a planned lapse-and-re-stake (a race we would be in), not a mistake it noticed later.
--
-- Sep-Nov 2026, 177 company drops, by when the company re-took the ground (issue date minus good-to date):
--   never 142 · renewed/re-staked before it opened 21 · the day it opened (planned) 8 · 2-62 days later (mistakes) 6
-- What the 6 mistakes share, against the rest:
--   * first-anniversary lapse (claim under ~400 days old): 5 of 6, vs 16% of never and 10% of planned
--   * a lone claim running out (2 or fewer of the holder's claims that day): 6 of 6, vs 42% and 21%
--   * a busy holder (median 137 live claims, all 5 first-year cases 50+), vs a median of 18 for never
-- Six cases is a small sample: the weights below are a rough fit, to be re-checked as the sim collects more.
--
--   public.sellback_rating(tenure, at)  0-10, companies only; same output keys as before plus age_days, active_claims
--   public.claim_sim_step(days)         wins now judged on the issue date: the company re-took the ground 2+ days
--                                       after it opened ("origin wanted it back"); on or before opening day is
--                                       "origin beat us" (planned)
--
-- Rollback: re-apply sellback_rating and claim_sim_step from 20261203050000_sellback_budget_research.sql.

create or replace function public.sellback_rating(p_tenure uuid, p_at timestamptz default now())
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (select * from public.tenures where id = p_tenure),
  h as (
    select o.normalized_owner_name as own, o.owner_name, public.lapse_watch_is_company(o.owner_name) as is_co
    from public.tenure_owners o where o.tenure_id = p_tenure order by o.ownership_percentage desc nulls last limit 1
  ),
  rs as (select verdict, summary from public.sellback_research where tenure_id = p_tenure),
  f as (
    select t.*, h.own, h.owner_name, coalesce(h.is_co, false) as is_co,
      (t.good_to_date - t.issue_date::date) as age_days,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.id <> t.id and a.first_observed_at <= p_at
          and a.last_observed_at >= p_at - interval '2 days' and st_intersects(st_buffer(a.geom, 0.001), t.geom)) as touching,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.first_observed_at <= p_at
          and a.last_observed_at >= p_at - interval '2 days') as active_claims,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.good_to_date = t.good_to_date
          and a.last_observed_at >= t.good_to_date - 30) as same_day_batch,
      (select verdict from rs) as verdict
    from t left join h on true
  ),
  p as (
    select f.*,
      case when age_days is not null and age_days < 400 then 4 else 0 end as p_first_year,
      case when same_day_batch <= 2 then 2 when same_day_batch <= 4 then 0.5 else -2 end as p_lone,
      case when active_claims >= 50 then 2.5 when active_claims >= 20 then 1.5 else 0 end as p_busy,
      case when touching > 0 then 0.5 else 0 end as p_block,
      case verdict when 'active' then 1 when 'some' then 0.5 when 'none' then -1 else 0 end as p_research,
      round(area_hectares * case when tenure_type ilike '%placer%' then 5 else 1.75 end) as cost
    from f
  ),
  s as (
    select p.*, case when not is_co then 0
      else greatest(0, least(10, round((p_first_year + p_lone + p_busy + p_block + p_research)::numeric, 1))) end as score
    from p
  )
  select jsonb_build_object(
    'score', score,
    'company', case when is_co then owner_name end,
    'age_days', age_days, 'active_claims', active_claims, 'touching', touching, 'same_day_batch', same_day_batch,
    'work_events', coalesce(work_event_count, 0), 'transfers', coalesce(transfer_event_count, 0),
    'stake_cost', cost,
    'research', verdict,
    'research_summary', (select summary from rs),
    'in_budget', public.sellback_in_budget(score, cost, verdict),
    'reasons', to_jsonb(array_remove(array[
      case when not is_co then 'dropped by an individual, not a company' end,
      case when age_days < 400 then 'first-anniversary lapse: the first renewal is the one companies forget' end,
      case when same_day_batch > 4 then format('%s of its claims run out the same day: looks deliberate', same_day_batch)
           when same_day_batch <= 2 then 'a lone claim running out, not a block drop' end,
      case when active_claims >= 20 then format('busy holder: %s live claims', active_claims) end,
      case when touching > 0 then format('touches %s of the company''s other claims', touching) end,
      case verdict when 'active' then 'research: actively explored' when 'some' then 'research: some exploration'
                   when 'none' then 'research: no sign of exploration' end
    ], null))
  )
  from s;
$$;

create or replace function public.claim_sim_step(p_days integer default 7)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_opened integer; v_updated integer;
begin
  with gone as (
    select distinct on (e.tenure_id) e.tenure_id, e.detected_at
    from public.tenure_change_events e
    where e.detected_at > now() - make_interval(days => greatest(coalesce(p_days, 7), 1))
      and e.event_type in ('TENURE_NO_LONGER_OBSERVED', 'TENURE_TERMINATED')
    order by e.tenure_id, e.detected_at desc
  ), cand as (
    select t.*, public.sellback_rating(t.id, (t.good_to_date - 1)::timestamptz) as sb
    from gone g join public.tenures t on t.id = g.tenure_id
    where t.good_to_date <= g.detected_at::date + 3 and t.good_to_date >= g.detected_at::date - 30 and t.geom is not null
      and not exists (select 1 from public.claim_sim_positions p where p.tenure_id = t.id)
  )
  insert into public.claim_sim_positions (tenure_id, tenure_number, tenure_name, tenure_type, area_ha, good_to_date, opened_on,
                                          prior_holder, rating, sellback, stake_cost)
  select id, tenure_number, tenure_name, tenure_type, round(area_hectares, 1), good_to_date, good_to_date + 1,
         sb->>'company', sb, sb, (sb->>'stake_cost')::numeric
  from cand where (sb->>'score')::numeric >= 8 and (sb->>'in_budget')::boolean
  on conflict (tenure_id) do nothing;
  get diagnostics v_opened = row_count;

  -- New claims covering 25%+ of the dropped ground, dated by issue date (when they were taken, not when we saw them).
  with s as (
    select p.tenure_id, t.geom, p.opened_on, p.good_to_date,
      (select o.normalized_owner_name from public.tenure_owners o where o.tenure_id = p.tenure_id order by o.ownership_percentage desc nulls last limit 1) as own
    from public.claim_sim_positions p join public.tenures t on t.id = p.tenure_id
  ), n as (
    select s.tenure_id, s.own, nt.issue_date::date as taken_on, no.normalized_owner_name as taker, no.owner_name as taker_name
    from s join public.tenures nt on nt.issue_date::date >= s.good_to_date - 3 and nt.first_observed_at > '2026-08-06'
      and st_intersects(nt.geom, s.geom) and st_area(st_intersection(nt.geom, s.geom)::geography) > 0.25 * st_area(s.geom::geography)
    join public.tenure_owners no on no.tenure_id = nt.id
  ), r as (
    select s.tenure_id,
      (select string_agg(distinct case when n.taker = s.own and public.lapse_watch_is_company(n.taker_name) then 'the same company'
                                       when public.lapse_watch_is_company(n.taker_name) then n.taker_name else 'an individual' end, '; ')
         from n where n.tenure_id = s.tenure_id) as restaked_by,
      (select min(n.taken_on) from n where n.tenure_id = s.tenure_id) as restaked_on,
      (select min(n.taken_on) - s.good_to_date from n where n.tenure_id = s.tenure_id and n.taker = s.own) as back_days,
      (select count(*) from public.tenures nt join public.tenure_owners no on no.tenure_id = nt.id
         where no.normalized_owner_name = s.own and nt.issue_date::date >= s.good_to_date - 3 and nt.first_observed_at > '2026-08-06'
           and st_dwithin(nt.geom, s.geom, 0.02) and not st_intersects(nt.geom, s.geom)) as origin_new,
      (select count(*) from public.tenures nt join public.tenure_owners no on no.tenure_id = nt.id
         where no.normalized_owner_name is distinct from s.own and public.lapse_watch_is_company(no.owner_name)
           and nt.issue_date::date >= s.good_to_date - 3 and nt.first_observed_at > '2026-08-06'
           and st_dwithin(nt.geom, s.geom, 0.02) and not st_intersects(nt.geom, s.geom)) as rivals_new
    from s
  )
  update public.claim_sim_positions p set
    restaked_by = r.restaked_by, restaked_on = r.restaked_on, origin_back_days = r.back_days,
    origin_nearby_new = r.origin_new, rivals_nearby_new = r.rivals_new,
    buyer_signal = case
      when r.back_days >= 2 then 'origin wanted it back'          -- re-took it after we would have staked: a mistake it noticed
      when r.back_days is not null then 'origin beat us'           -- re-staked on or before opening day: planned
      when r.restaked_by is not null and r.restaked_on <= p.opened_on then 'taken the day it opened'
      when r.restaked_by is not null and trim(both '; ' from replace(r.restaked_by, 'an individual', '')) <> '' then 'company took it'
      when r.origin_new > 0 then 'origin staked nearby'
      when r.rivals_new > 0 then 'rivals active nearby'
      when r.restaked_by is not null then 'individual took it' end,
    first_signal_on = coalesce(p.first_signal_on, case when r.restaked_by is not null or r.origin_new > 0 or r.rivals_new > 0 then current_date end),
    updated_at = now()
  from r where r.tenure_id = p.tenure_id;
  get diagnostics v_updated = row_count;

  return jsonb_build_object('opened', v_opened, 'updated', v_updated,
    'positions', (select count(*) from public.claim_sim_positions),
    'with_signal', (select count(*) from public.claim_sim_positions where buyer_signal is not null));
end $$;

revoke all on function public.sellback_rating(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.sellback_rating(uuid, timestamptz) to service_role;
revoke all on function public.claim_sim_step(integer) from public, anon, authenticated;
grant execute on function public.claim_sim_step(integer) to service_role;

-- Restart the paper trades on the new rating; the next lapse-watch run's claim_sim_step(7) only looks back a week,
-- so the Sep-Nov history is re-seeded by hand after this applies (claim_sim_step(100)).
delete from public.claim_sim_positions;
update public.lapse_watch_settings set last_sim_summary = null;
