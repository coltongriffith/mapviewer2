-- Claim sim fix: when an individual let a claim lapse and re-staked it themselves, claim_sim_step called it
-- "the same company" and counted it as a sell-back buyer ('origin wanted it back'). Only a company re-staking
-- its own dropped ground is a sell-back buyer; an individual's own re-stake counts as 'an individual'.
-- Same function otherwise (20261203020000_claim_opportunities.sql). Re-run claim_sim_step after applying.
--
-- Rollback: re-apply claim_sim_step from 20261203020000_claim_opportunities.sql.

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
      (select string_agg(distinct case when no.normalized_owner_name = s.own and public.lapse_watch_is_company(no.owner_name) then 'the same company'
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

revoke all on function public.claim_sim_step(integer) from public, anon, authenticated;
grant execute on function public.claim_sim_step(integer) to service_role;

select public.claim_sim_step(1);
