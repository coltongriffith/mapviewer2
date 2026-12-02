-- Lapse watch: BC claims a still-active company appears to have let expire by mistake.
-- Read by scripts/lapse-watch/run.mjs (daily, .github/workflows/lapse-watch.yml), which emails the
-- result to the admin. Service role only: it names claim holders.
--
-- A claim counts as LAPSED when the monitor stopped seeing it (TENURE_NO_LONGER_OBSERVED or
-- TENURE_TERMINATED) between 30 days and 3 days after its good-to date, i.e. it ran out recently rather
-- than being merged or abandoned early. Only company holders are reported (private individuals never are,
-- here or as re-stakers). A company looks STILL ACTIVE when it holds active claims and either has
-- active claims within 2 km of the lapsed one or extended good-to dates in the last 60 days.
--
-- Also: public.lapse_watch_expiring(p_days), company claims about to run out (the useful warning: re-stakers
-- usually take lapsed ground within a day), and public.lapse_watch_sent, which records what was emailed so
-- the job can run after every tenure sync without repeating itself.
--
-- Rollback:
--   drop function if exists public.lapse_watch(timestamptz, timestamptz);
--   drop function if exists public.lapse_watch_expiring(integer);
--   drop function if exists public.lapse_watch_is_company(text);
--   drop table if exists public.lapse_watch_sent;

-- Company holders only: corporate words, numbered companies ("1163915 B.C. LTD."), or partnerships.
create or replace function public.lapse_watch_is_company(p_name text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_name, '') ~* '\m(ltd|limited|inc|incorporated|corp|corporation|co|company|ulc|llc|llp|lp|partnership|resources|mining|mines|minerals|metals|exploration|explorations|ventures|holdings|capital|gold corp|copper corp)\M'
$$;

create or replace function public.lapse_watch(p_from timestamptz, p_to timestamptz)
returns table (
  company            text,
  tenure_id          uuid,
  tenure_number      text,
  tenure_name        text,
  tenure_type        text,
  area_ha            numeric,
  good_to_date       date,
  gone_on            date,
  active_claims      integer,
  active_ha          numeric,
  own_claims_2km     integer,
  renewals_60d       integer,
  restaked_pct       integer,
  restaked_by        text,
  restaked_on        date,
  likely_mistake     boolean
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with gone as (
    select distinct on (e.tenure_id) e.tenure_id, e.detected_at
    from public.tenure_change_events e
    where e.detected_at >= p_from and e.detected_at < p_to
      and e.event_type in ('TENURE_NO_LONGER_OBSERVED', 'TENURE_TERMINATED')
    order by e.tenure_id, e.detected_at desc
  ),
  lapsed as (
    select t.id, t.tenure_number, t.tenure_name, t.tenure_type, t.area_hectares, t.good_to_date, t.geom,
           g.detected_at, o.owner_name, o.normalized_owner_name as own
    from gone g
    join public.tenures t on t.id = g.tenure_id
    join public.tenure_owners o on o.tenure_id = t.id
    where t.good_to_date is not null and t.good_to_date <= g.detected_at::date + 3
      and t.good_to_date >= g.detected_at::date - 30   -- ran out recently, not an old lapse being cleaned up
      and public.lapse_watch_is_company(o.owner_name)
  ),
  scored as (
    select l.*,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = l.own and a.last_observed_at > p_to - interval '5 days')::int as active_claims,
      (select sum(a.area_hectares) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = l.own and a.last_observed_at > p_to - interval '5 days') as active_ha,
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = l.own and a.last_observed_at > p_to - interval '5 days'
          and a.id <> l.id and st_dwithin(a.geom::geography, l.geom::geography, 2000))::int as own_claims_2km,
      (select count(*) from public.tenure_change_events e join public.tenure_owners eo on eo.tenure_id = e.tenure_id
        where eo.normalized_owner_name = l.own and e.event_type = 'GOOD_TO_DATE_CHANGED'
          and e.detected_at > p_to - interval '60 days')::int as renewals_60d,
      r.pct as restaked_pct, r.holders as restaked_by, r.first_on as restaked_on
    from lapsed l
    left join lateral (
      select round(100 * sum(st_area(st_intersection(n.geom, l.geom)::geography)) / nullif(st_area(l.geom::geography), 0))::int as pct,
             string_agg(distinct case
               when no.normalized_owner_name = l.own then 'the same company'
               when public.lapse_watch_is_company(no.owner_name) then no.owner_name
               else 'an individual' end, '; ') as holders,
             min(n.first_observed_at)::date as first_on
      from public.tenures n
      join public.tenure_owners no on no.tenure_id = n.id
      where n.first_observed_at > l.detected_at - interval '3 days'
        and n.last_observed_at > p_to - interval '5 days'
        and st_intersects(n.geom, l.geom)
    ) r on true
  )
  select owner_name, id, tenure_number, tenure_name, tenure_type, round(area_hectares, 1), good_to_date, detected_at::date,
         active_claims, round(active_ha), own_claims_2km, renewals_60d, restaked_pct, restaked_by, restaked_on,
         active_claims > 0 and (own_claims_2km > 0 or renewals_60d > 0)
           and coalesce(restaked_by, '') not like '%the same company%'
  from scored
  order by (active_claims > 0 and (own_claims_2km > 0 or renewals_60d > 0)) desc, area_hectares desc nulls last;
$$;

-- Company claims that run out within p_days, with signs the company is still active.
create or replace function public.lapse_watch_expiring(p_days integer default 14)
returns table (
  company        text,
  tenure_id      uuid,
  tenure_number  text,
  tenure_name    text,
  tenure_type    text,
  area_ha        numeric,
  good_to_date   date,
  days_left      integer,
  active_claims  integer,
  active_ha      numeric,
  renewals_60d   integer
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select o.owner_name, t.id, t.tenure_number, t.tenure_name, t.tenure_type, round(t.area_hectares, 1), t.good_to_date,
         (t.good_to_date - current_date)::int,
         (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
           where ao.normalized_owner_name = o.normalized_owner_name and a.last_observed_at > now() - interval '5 days')::int,
         (select round(sum(a.area_hectares)) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
           where ao.normalized_owner_name = o.normalized_owner_name and a.last_observed_at > now() - interval '5 days'),
         (select count(*) from public.tenure_change_events e join public.tenure_owners eo on eo.tenure_id = e.tenure_id
           where eo.normalized_owner_name = o.normalized_owner_name and e.event_type = 'GOOD_TO_DATE_CHANGED'
             and e.detected_at > now() - interval '60 days')::int
  from public.tenures t
  join public.tenure_owners o on o.tenure_id = t.id
  where t.last_observed_at > now() - interval '2 days'
    and t.good_to_date between current_date and current_date + greatest(coalesce(p_days, 14), 0)
    and public.lapse_watch_is_company(o.owner_name)
  order by t.good_to_date, t.area_hectares desc;
$$;

-- What has been emailed, once per claim per stage: 14 days out, 3 days out, on the good-to date, lapsed.
create table if not exists public.lapse_watch_sent (
  tenure_id uuid not null,
  kind      text not null check (kind in ('lapsed', 'expiring_14', 'expiring_3', 'expiring_0')),
  sent_at   timestamptz not null default now(),
  primary key (tenure_id, kind)
);
alter table public.lapse_watch_sent enable row level security;   -- no policies: service role only
revoke all on table public.lapse_watch_sent from public, anon, authenticated;
grant all on table public.lapse_watch_sent to service_role;

revoke all on function public.lapse_watch_expiring(integer) from public, anon, authenticated;
grant execute on function public.lapse_watch_expiring(integer) to service_role;

revoke all on function public.lapse_watch(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.lapse_watch(timestamptz, timestamptz) to service_role;
revoke all on function public.lapse_watch_is_company(text) from public, anon, authenticated;
grant execute on function public.lapse_watch_is_company(text) to service_role;

-- Verify (service role):
--   select company, tenure_name, likely_mistake from public.lapse_watch(now() - interval '30 days', now());
