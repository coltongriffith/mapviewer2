-- Sell-back rating: how likely a company dropped a BC claim by mistake and will want it back, so that staking it
-- the moment the ground opens and selling it back (for cash or shares) could work. 0-10, companies only.
--
-- Built from what the company that dropped it did with lapsed claims between Sep and Nov 2026:
--   * It came back for the ground only when it was still actively staking (new claims in the last 90 days) AND
--     the claim touched its other claims. Without both, no company came back for its claim in three months.
--   * Some come-backs are planned resets: the company re-stakes a batch of its own claims on or before the
--     day they run out. Nobody can beat those and the company does not need a buyer. A big batch running out
--     on the same date marks one.
--   * A real mistake is a company coming back for the ground days or weeks later, after it noticed.
--
--   public.sellback_rating(tenure, at)  rating jsonb: score, reasons, the parts, stake cost
--   public.claim_sim_step(days)         the paper trades now open only on company drops rated 7+, scored on
--                                       whether the company came back AFTER we would have staked
--
-- Rollback: drop function public.sellback_rating(uuid, timestamptz); drop function public.sellback_ratings(uuid[]);
--   re-apply claim_sim_step from 20261203030000_claim_sim_individual_restake.sql;
--   alter table public.claim_sim_positions drop column if exists sellback, drop column if exists origin_back_days;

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
  f as (
    select t.*, h.own, h.owner_name, coalesce(h.is_co, false) as is_co,
      -- its other claims touching this one, still held at the time
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.id <> t.id and a.first_observed_at <= p_at
          and a.last_observed_at >= p_at - interval '2 days' and st_intersects(st_buffer(a.geom, 0.001), t.geom)) as touching,
      -- new claims it staked anywhere in the 90 days before
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.first_observed_at between p_at - interval '90 days' and p_at
          and a.first_observed_at > '2026-08-06') as staked_90d,
      -- its claims running out on the same date and not renewed: a big batch is a deliberate drop or a reset
      (select count(*) from public.tenures a join public.tenure_owners ao on ao.tenure_id = a.id
        where ao.normalized_owner_name = h.own and a.good_to_date = t.good_to_date
          and a.last_observed_at >= t.good_to_date - 30) as same_day_batch
    from t left join h on true
  ),
  p as (
    select f.*,
      case when touching > 0 then 3 else 0 end as p_block,
      case when staked_90d > 0 then 2.5 else 0 end as p_active,
      case when coalesce(work_event_count, 0) >= 3 then 1.5 when coalesce(work_event_count, 0) >= 1 then 0.75 else 0 end as p_work,
      case when coalesce(transfer_event_count, 0) > 0 then 0.5 else 0 end as p_deal,
      case when same_day_batch <= 2 then 1.5 when same_day_batch <= 4 then 0.5 else -2 end as p_lone,
      case when area_hectares < 20 then -1 when area_hectares >= 100 then 0.5 else 0 end as p_size
    from f
  )
  select jsonb_build_object(
    'score', case when not is_co then 0
                  else greatest(0, least(10, round((p_block + p_active + p_work + p_deal + p_lone + p_size)::numeric, 1))) end,
    'company', case when is_co then owner_name end,
    'touching', touching, 'staked_90d', staked_90d, 'same_day_batch', same_day_batch,
    'work_events', coalesce(work_event_count, 0), 'transfers', coalesce(transfer_event_count, 0),
    'stake_cost', round(area_hectares * case when tenure_type ilike '%placer%' then 5 else 1.75 end),
    'reasons', to_jsonb(array_remove(array[
      case when not is_co then 'dropped by an individual, not a company' end,
      case when touching > 0 then format('touches %s of the company''s other claims', touching) end,
      case when staked_90d > 0 then format('the company staked %s new claims in the last 90 days', staked_90d) end,
      case when coalesce(work_event_count, 0) > 0 then format('%s work filings on it', work_event_count) end,
      case when same_day_batch > 4 then format('%s of its claims run out the same day: looks deliberate', same_day_batch)
           when same_day_batch <= 2 then 'a lone claim running out, not a block drop' end,
      case when area_hectares < 20 then 'small (under 20 ha)' end
    ], null))
  )
  from p;
$$;

create or replace function public.sellback_ratings(p_ids uuid[])
returns table (tenure_id uuid, rating jsonb)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id, public.sellback_rating(id, now()) from unnest(p_ids) as id;
$$;

alter table public.claim_sim_positions
  add column if not exists sellback jsonb,
  add column if not exists origin_back_days integer;   -- days after the good-to date the dropping company re-staked it

-- The paper trades: company drops rated 7+ on the sell-back rating, staked the day the ground opens
-- (good-to + 1). The play works when the company comes back for it after that (2+ days after good-to);
-- coming back on or before the day it opens means it planned the re-stake and would have beaten us.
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
  from cand where (sb->>'score')::numeric >= 7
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
      when r.back_days >= 2 then 'origin wanted it back'          -- came back after we would have staked: the sell-back
      when r.back_days is not null then 'origin beat us'           -- planned re-stake on or before the day it opened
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
revoke all on function public.sellback_ratings(uuid[]) from public, anon, authenticated;
grant execute on function public.sellback_ratings(uuid[]) to service_role;
revoke all on function public.claim_sim_step(integer) from public, anon, authenticated;
grant execute on function public.claim_sim_step(integer) to service_role;

-- Restart the paper trades on the sell-back rule (the first run held individuals' drops and a generic rating).
delete from public.claim_sim_positions;
update public.lapse_watch_settings set last_sim_summary = null;
