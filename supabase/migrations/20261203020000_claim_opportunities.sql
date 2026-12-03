-- Claim opportunities: a 0-10 "stake rating" for BC claims that are running out or have lapsed, and a
-- paper-trading simulation of staking the best ones to sell (back to the dropping company or a neighbour)
-- or explore. Read by scripts/lapse-watch/run.mjs (ratings in the daily email, the daily simulation step,
-- a weekly simulation summary). Service role only.
--
-- The rating uses only what is known at the moment a claim lapses (no hindsight):
--   work filed on it (money spent), whether a company dropped it and how many claims that company holds,
--   how many companies hold active claims within ~5 km (likely buyers), whether it has been transferred
--   before (deal history), new staking within ~5 km in the previous 90 days, and a size adjustment.
-- Backtest on the 1,071 claims that ran out between Aug and Oct 2026: claims rated 7-10 were re-staked
-- within 30 days 78% of the time (17% by another company), against 37% (3%) for those rated under 3.
--
-- Rollback:
--   drop function if exists public.claim_rating(uuid, timestamptz);
--   drop function if exists public.claim_ratings(uuid[]);
--   drop function if exists public.claim_sim_step(integer);
--   drop table if exists public.claim_sim_positions;

-- One claim's rating at a moment, with the parts that make it up and the likely buyers nearby.
create or replace function public.claim_rating(p_tenure uuid, p_at timestamptz default now())
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (select * from public.tenures where id = p_tenure),
  holder as (
    select o.normalized_owner_name as own, public.lapse_watch_is_company(o.owner_name) as is_co
    from public.tenure_owners o where o.tenure_id = p_tenure order by o.ownership_percentage desc nulls last limit 1
  ),
  f as (
    select t.*, h.own, coalesce(h.is_co, false) as is_co,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.first_observed_at <= p_at and a.last_observed_at >= p_at - interval '2 days') as holder_claims,
      (select count(*) from public.tenures a
        where a.first_observed_at between p_at - interval '90 days' and p_at - interval '1 day'
          and a.first_observed_at > '2026-08-06' and st_dwithin(a.geom, t.geom, 0.05)) as nb_new
    from t left join holder h on true
  ),
  buyers as (
    select ao.owner_name, round(sum(a.area_hectares)) as ha
    from f, public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
    where a.id <> f.id and a.first_observed_at <= p_at and a.last_observed_at >= p_at - interval '2 days'
      and st_dwithin(a.geom, f.geom, 0.05) and public.lapse_watch_is_company(ao.owner_name)
      and ao.normalized_owner_name is distinct from f.own
    group by ao.owner_name order by sum(a.area_hectares) desc
  ),
  parts as (
    select f.*,
      least(2.5, ln(1 + coalesce(f.work_event_count, 0)) * 0.9) as p_work,
      (case when f.is_co then 1 else 0 end + case when f.holder_claims >= 10 then 1 else 0 end) as p_holder,
      least(2.5, (select count(*) from buyers) * 0.5) as p_buyers,
      case when coalesce(f.transfer_event_count, 0) > 0 then 1 else 0 end as p_deals,
      least(1.5, f.nb_new * 0.3) as p_activity,
      - case when f.area_hectares < 20 then 1 when f.area_hectares > 2000 then 0.5 else 0 end as p_size
    from f
  )
  select jsonb_build_object(
    'score', greatest(0, least(10, round((p_work + p_holder + p_buyers + p_deals + p_activity + p_size)::numeric, 1))),
    'work', round(p_work::numeric, 1), 'holder', p_holder, 'buyers', p_buyers, 'deals', p_deals,
    'activity', round(p_activity::numeric, 1), 'size', p_size,
    'work_events', coalesce(work_event_count, 0), 'transfers', coalesce(transfer_event_count, 0),
    'buyer_count', (select count(*) from buyers),
    'top_buyers', (select coalesce(jsonb_agg(owner_name), '[]'::jsonb) from (select owner_name from buyers limit 3) b),
    'stake_cost', round(area_hectares * case when tenure_type ilike '%placer%' then 5 else 1.75 end),
    'play', case when (select count(*) from buyers) >= 2 then 'sell'
                 when coalesce(work_event_count, 0) >= 5 then 'explore' else 'pass' end
  )
  from parts;
$$;

-- Ratings for many claims at once (the daily email), as of now.
create or replace function public.claim_ratings(p_ids uuid[])
returns table (tenure_id uuid, rating jsonb)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id, public.claim_rating(id, now()) from unnest(p_ids) as id;
$$;

-- Paper positions: claims rated 7+ "staked" at their good-to date, then watched for buyer signals.
create table if not exists public.claim_sim_positions (
  tenure_id          uuid primary key,
  tenure_number      text not null,
  tenure_name        text,
  tenure_type        text,
  area_ha            numeric,
  good_to_date       date,
  opened_on          date not null default current_date,
  prior_holder       text,          -- company that let it lapse (individuals are never named)
  rating             jsonb not null,
  stake_cost         numeric not null,
  restaked_by        text,          -- who actually took the ground ('the same company', a company, 'an individual')
  restaked_on        date,
  origin_nearby_new  integer not null default 0,  -- new claims the prior holder staked within ~2 km since
  rivals_nearby_new  integer not null default 0,  -- new claims other companies staked within ~2 km since
  buyer_signal       text,          -- 'origin wanted it back', 'company took it', 'origin staked nearby', 'rivals active nearby', 'individual took it'
  first_signal_on    date,
  updated_at         timestamptz not null default now()
);
alter table public.claim_sim_positions enable row level security;   -- no policies: service role only
revoke all on table public.claim_sim_positions from public, anon, authenticated;
grant all on table public.claim_sim_positions to service_role;

-- One simulation day: open positions for claims rated 7+ that ran out in the last p_days days, then refresh the
-- signals of every open position. Idempotent. Returns counts.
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
    select t.*, g.detected_at, public.claim_rating(t.id, g.detected_at) as rating,
      (select o.owner_name from public.tenure_owners o where o.tenure_id = t.id order by o.ownership_percentage desc nulls last limit 1) as holder
    from gone g join public.tenures t on t.id = g.tenure_id
    where t.good_to_date <= g.detected_at::date + 3 and t.good_to_date >= g.detected_at::date - 30 and t.geom is not null
      and not exists (select 1 from public.claim_sim_positions p where p.tenure_id = t.id)
  )
  insert into public.claim_sim_positions (tenure_id, tenure_number, tenure_name, tenure_type, area_ha, good_to_date, opened_on, prior_holder, rating, stake_cost)
  select id, tenure_number, tenure_name, tenure_type, round(area_hectares, 1), good_to_date, good_to_date + 1,
         case when public.lapse_watch_is_company(holder) then holder else 'an individual' end,
         rating, (rating->>'stake_cost')::numeric
  from cand where (rating->>'score')::numeric >= 7
  on conflict (tenure_id) do nothing;
  get diagnostics v_opened = row_count;

  with s as (
    select p.tenure_id, t.geom, p.opened_on,
      (select o.normalized_owner_name from public.tenure_owners o where o.tenure_id = p.tenure_id order by o.ownership_percentage desc nulls last limit 1) as own
    from public.claim_sim_positions p join public.tenures t on t.id = p.tenure_id
  ), r as (
    select s.tenure_id,
      (select string_agg(distinct case when no.normalized_owner_name = s.own then 'the same company'
                                       when public.lapse_watch_is_company(no.owner_name) then no.owner_name else 'an individual' end, '; ')
         from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where n.first_observed_at >= s.opened_on - 3 and st_intersects(n.geom, s.geom)
           and st_area(st_intersection(n.geom, s.geom)::geography) > 0.25 * st_area(s.geom::geography)) as restaked_by,
      (select min(n.first_observed_at)::date from public.tenures n
         where n.first_observed_at >= s.opened_on - 3 and st_intersects(n.geom, s.geom)
           and st_area(st_intersection(n.geom, s.geom)::geography) > 0.25 * st_area(s.geom::geography)) as restaked_on,
      (select count(*) from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where no.normalized_owner_name = s.own and n.first_observed_at >= s.opened_on - 3
           and st_dwithin(n.geom, s.geom, 0.02) and not st_intersects(n.geom, s.geom)) as origin_new,
      (select count(*) from public.tenures n join public.tenure_owners no on no.tenure_id = n.id
         where no.normalized_owner_name is distinct from s.own and public.lapse_watch_is_company(no.owner_name)
           and n.first_observed_at >= s.opened_on - 3 and st_dwithin(n.geom, s.geom, 0.02) and not st_intersects(n.geom, s.geom)) as rivals_new
    from s
  )
  update public.claim_sim_positions p set
    restaked_by = r.restaked_by, restaked_on = r.restaked_on,
    origin_nearby_new = r.origin_new, rivals_nearby_new = r.rivals_new,
    -- Had we held it: the origin re-staking it means it wanted it back (sell-back); another company taking it
    -- means a buyer; activity next door means interest. An individual re-staking it is competition only.
    buyer_signal = case
      when r.restaked_by like '%the same company%' then 'origin wanted it back'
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

revoke all on function public.claim_rating(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_rating(uuid, timestamptz) to service_role;
revoke all on function public.claim_ratings(uuid[]) from public, anon, authenticated;
grant execute on function public.claim_ratings(uuid[]) to service_role;
revoke all on function public.claim_sim_step(integer) from public, anon, authenticated;
grant execute on function public.claim_sim_step(integer) to service_role;

-- When the weekly simulation summary was last emailed (scripts/lapse-watch/run.mjs sends one every 7 days).
alter table public.lapse_watch_settings add column if not exists last_sim_summary date;
