-- Sell-back play: a staking budget and a research step.
--
-- Budget: a candidate must cost under $1,000 to stake (BC registration fee), unless it is rated 9+ AND research
-- confirmed the company is actively exploring it. Small claims are the cheaper, easier wins.
--
-- Research: every candidate is looked up before its ground opens (company news releases, presentations, project
-- maps: targets, geophysical anomalies, recent work on or next to the claim). The finding is stored in
-- public.sellback_research and moves the rating: active +1.5, some +0.5, none -1.5, unclear 0.
--
--   public.sellback_watch       candidates the lapse watch flagged (the research queue), upserted each run
--   public.sellback_research    the finding per claim
--   public.sellback_in_budget() the budget rule, used by the email (scripts/lapse-watch/run.mjs) and the sim
--
-- Rollback: drop table public.sellback_watch, public.sellback_research; drop function public.sellback_in_budget(numeric, numeric, text);
--   re-apply sellback_rating and claim_sim_step from 20261203040000_sellback_rating.sql.

create table if not exists public.sellback_research (
  tenure_id      uuid primary key,
  tenure_number  text not null,
  company        text not null,
  verdict        text not null check (verdict in ('active', 'some', 'none', 'unclear')),
  summary        text not null,
  sources        jsonb not null default '[]'::jsonb,   -- [{title, url, date}]
  researched_at  timestamptz not null default now()
);

create table if not exists public.sellback_watch (
  tenure_id      uuid primary key,
  tenure_number  text not null,
  tenure_name    text,
  tenure_type    text,
  company        text not null,
  website        text,
  area_ha        numeric,
  good_to_date   date,
  stake_cost     numeric,
  score          numeric,
  rating         jsonb,
  lon            numeric,
  lat            numeric,
  first_flagged  timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.sellback_research enable row level security;
alter table public.sellback_watch enable row level security;
revoke all on table public.sellback_research, public.sellback_watch from public, anon, authenticated;
grant all on table public.sellback_research, public.sellback_watch to service_role;

create or replace function public.sellback_in_budget(p_score numeric, p_cost numeric, p_verdict text)
returns boolean
language sql
immutable
as $$
  select coalesce(p_cost, 0) < 1000 or (coalesce(p_score, 0) >= 9 and p_verdict = 'active');
$$;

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
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.id <> t.id and a.first_observed_at <= p_at
          and a.last_observed_at >= p_at - interval '2 days' and st_intersects(st_buffer(a.geom, 0.001), t.geom)) as touching,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.first_observed_at between p_at - interval '90 days' and p_at
          and a.first_observed_at > '2026-08-06') as staked_90d,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.good_to_date = t.good_to_date
          and a.last_observed_at >= t.good_to_date - 30) as same_day_batch,
      (select verdict from rs) as verdict
    from t left join h on true
  ),
  p as (
    select f.*,
      case when touching > 0 then 3 else 0 end as p_block,
      case when staked_90d > 0 then 2.5 else 0 end as p_active,
      case when coalesce(work_event_count, 0) >= 3 then 1.5 when coalesce(work_event_count, 0) >= 1 then 0.75 else 0 end as p_work,
      case when coalesce(transfer_event_count, 0) > 0 then 0.5 else 0 end as p_deal,
      case when same_day_batch <= 2 then 1.5 when same_day_batch <= 4 then 0.5 else -2 end as p_lone,
      case when area_hectares < 20 then -1 when area_hectares >= 100 then 0.5 else 0 end as p_size,
      case verdict when 'active' then 1.5 when 'some' then 0.5 when 'none' then -1.5 else 0 end as p_research,
      round(area_hectares * case when tenure_type ilike '%placer%' then 5 else 1.75 end) as cost
    from f
  )
  select jsonb_build_object(
    'score', case when not is_co then 0
                  else greatest(0, least(10, round((p_block + p_active + p_work + p_deal + p_lone + p_size + p_research)::numeric, 1))) end,
    'company', case when is_co then owner_name end,
    'touching', touching, 'staked_90d', staked_90d, 'same_day_batch', same_day_batch,
    'work_events', coalesce(work_event_count, 0), 'transfers', coalesce(transfer_event_count, 0),
    'stake_cost', cost,
    'research', verdict,
    'research_summary', (select summary from rs),
    'in_budget', public.sellback_in_budget(
      case when not is_co then 0 else greatest(0, least(10, round((p_block + p_active + p_work + p_deal + p_lone + p_size + p_research)::numeric, 1))) end,
      cost, verdict),
    'reasons', to_jsonb(array_remove(array[
      case when not is_co then 'dropped by an individual, not a company' end,
      case when touching > 0 then format('touches %s of the company''s other claims', touching) end,
      case when staked_90d > 0 then format('the company staked %s new claims in the last 90 days', staked_90d) end,
      case when coalesce(work_event_count, 0) > 0 then format('%s work filings on it', work_event_count) end,
      case when same_day_batch > 4 then format('%s of its claims run out the same day: looks deliberate', same_day_batch)
           when same_day_batch <= 2 then 'a lone claim running out, not a block drop' end,
      case when area_hectares < 20 then 'small (under 20 ha)' end,
      case verdict when 'active' then 'research: actively explored' when 'some' then 'research: some exploration'
                   when 'none' then 'research: no sign of exploration' end
    ], null))
  )
  from p;
$$;

-- The sim opens only in-budget candidates; positions already open over budget are dropped.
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
  from cand where (sb->>'score')::numeric >= 7 and (sb->>'in_budget')::boolean
  on conflict (tenure_id) do nothing;
  get diagnostics v_opened = row_count;

  with s as (
    select p.tenure_id, t.geom, p.opened_on, p.good_to_date,
      (select o.normalized_owner_name from public.tenure_owners o where o.tenure_id = p.tenure_id order by o.ownership_percentage desc nulls last limit 1) as own
    from public.claim_sim_positions p join public.tenures t on t.id = p.tenure_id
  ), r as (
    select s.tenure_id,
      (select string_agg(distinct case when no.normalized_owner_name = s.own and public.lapse_watch_is_company(no.owner_name) then 'the same company'
                                       when public.lapse_watch_is_company(no.owner_name) then no.owner_name else 'an individual' end, '; ')
         from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where n.first_observed_at >= s.opened_on - 4 and st_intersects(n.geom, s.geom)
           and st_area(st_intersection(n.geom, s.geom)::geography) > 0.25 * st_area(s.geom::geography)) as restaked_by,
      (select min(n.first_observed_at)::date from public.tenures n
         where n.first_observed_at >= s.opened_on - 4 and st_intersects(n.geom, s.geom)
           and st_area(st_intersection(n.geom, s.geom)::geography) > 0.25 * st_area(s.geom::geography)) as restaked_on,
      (select min(n.first_observed_at)::date - s.good_to_date from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where no.normalized_owner_name = s.own and n.first_observed_at >= s.opened_on - 4 and st_intersects(n.geom, s.geom)
           and st_area(st_intersection(n.geom, s.geom)::geography) > 0.25 * st_area(s.geom::geography)) as back_days,
      (select count(*) from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where no.normalized_owner_name = s.own and n.first_observed_at >= s.opened_on - 4
           and st_dwithin(n.geom, s.geom, 0.02) and not st_intersects(n.geom, s.geom)) as origin_new,
      (select count(*) from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where no.normalized_owner_name is distinct from s.own and public.lapse_watch_is_company(no.owner_name)
           and n.first_observed_at >= s.opened_on - 4 and st_dwithin(n.geom, s.geom, 0.02) and not st_intersects(n.geom, s.geom)) as rivals_new
    from s
  )
  update public.claim_sim_positions p set
    restaked_by = r.restaked_by, restaked_on = r.restaked_on, origin_back_days = r.back_days,
    origin_nearby_new = r.origin_new, rivals_nearby_new = r.rivals_new,
    buyer_signal = case
      when r.back_days >= 2 then 'origin wanted it back'
      when r.back_days is not null then 'origin beat us'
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

delete from public.claim_sim_positions where stake_cost >= 1000;
update public.lapse_watch_settings set last_sim_summary = null;
