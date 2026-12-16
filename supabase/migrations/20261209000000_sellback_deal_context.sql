-- Sell-back deal context: who would buy the ground back, how, and what to watch.
--
-- The 0-10 rating says how likely a drop was a mistake. It does not say who pays or how. The LINFRED1 review
-- (Ximen Mining, Dec 2026) showed what else decides it:
--   * the holder's money: cash and it looks like a mistake = a cash buy-back (best); short of cash but it needs the
--     ground = shares plus a royalty; researched per company and stored on public.sellback_research.finances
--   * a second buyer: other companies whose claims touch the ground (Stinger Resources touched LINFRED1 both sides)
--   * staking in the area over the last 12 months (a rush raises the odds someone wants the ground)
--   * the holder's next good-to date nearby: whether it renews or drops the rest says whether it is still a buyer
--   * what work has been done on the claim itself vs. nearby (research)
--
--   public.sellback_context(tenure)     jsonb: other_buyers, staking_12mo, holder_next, finances, work
--   public.sellback_contexts(uuid[])    batch form for the lapse watch
--
-- Additive only. Rollback: drop function public.sellback_contexts(uuid[]); drop function public.sellback_context(uuid);
--   alter table public.sellback_research drop column if exists finances, drop column if exists finances_note,
--   drop column if exists work_on_claim, drop column if exists nearby_work;

alter table public.sellback_research
  add column if not exists finances      text not null default 'unknown' check (finances in ('cash', 'tight', 'unknown')),
  add column if not exists finances_note text,      -- market cap, cash, debt, last financing, going-concern note, with dates
  add column if not exists work_on_claim text,      -- documented work on the claim itself (ARIS, drilling), or 'none found'
  add column if not exists nearby_work   text;      -- the nearest real work (drill holes, showings) and how far away

create or replace function public.sellback_context(p_tenure uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (select * from public.tenures where id = p_tenure),
  h as (
    select o.normalized_owner_name as own from public.tenure_owners o
    where o.tenure_id = p_tenure order by o.ownership_percentage desc nulls last limit 1
  ),
  live as (
    select a.id, a.geom, a.issue_date, a.good_to_date, a.area_hectares, o.normalized_owner_name as own, o.owner_name,
           public.lapse_watch_is_company(o.owner_name) as is_co
    from t join public.tenures a on a.id <> t.id and a.last_observed_at >= now() - interval '3 days'
      and st_dwithin(a.geom, t.geom, 0.05)
    join public.tenure_owners o on o.tenure_id = a.id
  ),
  buyers as (
    select l.owner_name as company,
      (select count(*) from public.tenure_owners o2 join public.tenures a2 on a2.id = o2.tenure_id
        where o2.normalized_owner_name = l.own and a2.last_observed_at >= now() - interval '3 days') as live_claims
    from live l, t
    where l.is_co and l.own is distinct from (select own from h) and st_intersects(st_buffer(l.geom, 0.001), t.geom)
    group by l.owner_name, l.own
  ),
  staked as (select * from live where issue_date >= current_date - 365),
  nxt as (
    select min(good_to_date) as d from live
    where own = (select own from h) and good_to_date >= current_date
  )
  select jsonb_build_object(
    'other_buyers', coalesce((select jsonb_agg(jsonb_build_object('company', company, 'live_claims', live_claims) order by live_claims desc) from buyers), '[]'::jsonb),
    'staking_12mo', jsonb_build_object(
      'companies', coalesce((select jsonb_agg(distinct owner_name) from staked where is_co), '[]'::jsonb),
      'company_claims', (select count(distinct id) from staked where is_co),
      'individual_claims', (select count(distinct id) from staked where not is_co)),
    'holder_next', (select jsonb_build_object('date', nxt.d,
        'claims', (select count(distinct id) from live where own = (select own from h) and good_to_date = nxt.d),
        'ha', (select round(sum(area_hectares)) from (select distinct id, area_hectares from live where own = (select own from h) and good_to_date = nxt.d) z))
      from nxt where nxt.d is not null),
    'finances', coalesce((select finances from public.sellback_research where tenure_id = p_tenure), 'unknown'),
    'finances_note', (select finances_note from public.sellback_research where tenure_id = p_tenure),
    'work_on_claim', (select work_on_claim from public.sellback_research where tenure_id = p_tenure),
    'nearby_work', (select nearby_work from public.sellback_research where tenure_id = p_tenure)
  );
$$;

create or replace function public.sellback_contexts(p_ids uuid[])
returns table (tenure_id uuid, context jsonb)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id, public.sellback_context(id) from unnest(p_ids) as id;
$$;

revoke all on function public.sellback_context(uuid), public.sellback_contexts(uuid[]) from public, anon, authenticated;
grant execute on function public.sellback_context(uuid), public.sellback_contexts(uuid[]) to service_role;
