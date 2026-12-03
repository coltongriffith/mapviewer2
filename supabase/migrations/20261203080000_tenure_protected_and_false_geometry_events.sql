-- ============================================================
-- 1. Protected B.C. claims, 2. false "Boundary changed" events.
--
-- 1. The registry flags some live tenures PROTECTED_IND = 'Y'. Those claims are
--    not forfeited at their good-to date: 913 live tenures carry the flag, 799
--    of them are past their date and the registry still lists them (unprotected
--    past-date claims mostly drop out). The date is on hold while protection
--    applies, so the monitor must not show them as past due. We expose the flag
--    as a stored generated column so the client can select it and the summary
--    RPC can filter on it. The flag is read straight from the source record; no
--    legal basis is asserted here or in the UI.
--
--    Access: tenures has a table-level `grant select ... to anon, authenticated`
--    (20260801000006), not column-level grants, so the new column is readable
--    through the existing path with no extra grant.
--
-- 2. 15,438 GEOMETRY_CHANGED events from import run
--    1ee2c056-0aae-446b-ba62-27ee0cf8c86e (detected 2026-11-05) were produced
--    by a geometry-hash change with current_area = previous_area, not by real
--    boundary changes. They make "Last change" read "Boundary changed" on
--    unchanged claims. Deleted below.
--    The only table referencing tenure_change_events is tenure_alert_instances
--    (change_event_id, ON DELETE CASCADE). CHANGE alert instances for these
--    events are derived from them, so the cascade removes them. Events that
--    already produced a sent/sending alert are kept, so delivery history is
--    never erased.
--
-- Rollback: alter table public.tenures drop column is_protected; restore
-- tenure_portfolio_summary from 20260801000003. Deleted events are not
-- recoverable except by re-running the importer's change detection.
-- ============================================================

alter table public.tenures
  add column if not exists is_protected boolean
  generated always as ((raw_source_data->>'PROTECTED_IND') = 'Y') stored;

-- Summary: protected claims past their date are not "expired".
create or replace function public.tenure_portfolio_summary(p_portfolio_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'America/Vancouver')::date;
  v_result jsonb;
begin
  if not public.owns_portfolio(p_portfolio_id) then
    raise exception 'portfolio not found' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total_tenures', count(*),
    'total_hectares', coalesce(sum(t.area_hectares), 0),
    'expiring_30', count(*) filter (
      where t.good_to_date is not null and t.good_to_date - v_today between 0 and 30),
    'expiring_90', count(*) filter (
      where t.good_to_date is not null and t.good_to_date - v_today between 0 and 90),
    'expiring_365', count(*) filter (
      where t.good_to_date is not null and t.good_to_date - v_today between 0 and 365),
    'expired', count(*) filter (
      where t.good_to_date is not null and t.good_to_date < v_today
        and not coalesce(t.is_protected, false)),
    'protected_past_date', count(*) filter (
      where t.good_to_date is not null and t.good_to_date < v_today
        and coalesce(t.is_protected, false)),
    'missing_date', count(*) filter (where t.good_to_date is null),
    'needs_review', count(*) filter (
      where mpt.maintenance_decision in ('REVIEW', 'NEEDS_VERIFICATION', 'UNDECIDED')),
    'not_observed', count(*) filter (where t.missing_run_count >= 2),
    'changed_recently', (
      select count(distinct ce.tenure_id)
      from public.tenure_change_events ce
      join public.monitored_portfolio_tenures m2 on m2.tenure_id = ce.tenure_id
      where m2.portfolio_id = p_portfolio_id and m2.removed_at is null
        and ce.detected_at > now() - interval '30 days'
    )
  )
  into v_result
  from public.monitored_portfolio_tenures mpt
  join public.tenures t on t.id = mpt.tenure_id
  where mpt.portfolio_id = p_portfolio_id and mpt.removed_at is null;

  return coalesce(v_result, jsonb_build_object('total_tenures', 0, 'total_hectares', 0));
end;
$$;

revoke all on function public.tenure_portfolio_summary(uuid) from public, anon;
grant execute on function public.tenure_portfolio_summary(uuid) to authenticated;

-- False boundary-change events.
delete from public.tenure_change_events e
where e.event_type = 'GEOMETRY_CHANGED'
  and e.import_run_id = '1ee2c056-0aae-446b-ba62-27ee0cf8c86e'
  and (e.metadata->>'current_area') = (e.metadata->>'previous_area')
  and not exists (
    select 1 from public.tenure_alert_instances a
    where a.change_event_id = e.id and a.status in ('sent', 'sending')
  );
