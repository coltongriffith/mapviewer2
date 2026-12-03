-- ============================================================
-- Free plan: monitor 3 B.C. claims (was 10).
--
-- Why: the free tier now monitors 3 claims, then asks the owner to upgrade
-- (Pro 50, Company 500, both unchanged). The cap is read by
-- tenure_plan_limits() for the client and enforced server-side by
-- add_portfolio_tenures, which compares the running total to
-- max_monitored_tenures.
--
-- Existing watches over the cap are kept: nothing is deleted or paused here.
-- add_portfolio_tenures only blocks NEW adds once the total reaches the cap, so
-- a free owner who already watches 4-10 claims keeps them (and the alert
-- scheduler keeps reminding for them, see scripts/tenure-alerts/plan.mjs) but
-- cannot add more until they remove some or upgrade.
--
-- Only the free max_monitored_tenures value changes; the rest of the function
-- and its grants are identical to 20261106110000_plan_resolution_consistency.sql.
--
-- Rollback: re-apply the tenure_plan_limits_for definition in
-- 20261106110000_plan_resolution_consistency.sql (free max_monitored_tenures 10).
-- ============================================================

create or replace function public.tenure_plan_limits_for(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan text;
  v_source text;
  v_effective text;
begin
  if p_user is null then
    return jsonb_build_object(
      'plan', 'anonymous',
      'max_monitored_tenures', 0,
      'max_portfolios', 0,
      'max_alert_recipients', 0,
      'alert_offsets', jsonb_build_array()
    );
  end if;

  select plan, source into v_plan, v_source
  from public.user_plans where user_id = p_user;

  -- Fail closed on an unresolved plan: a missing row is a free account.
  if v_plan = 'company' then
    v_effective := 'company';
  elsif coalesce(v_source, '') in ('grandfathered', 'admin') then
    v_effective := 'pro';
  else
    v_effective := coalesce(v_plan, 'free');
  end if;

  if v_effective = 'company' then
    return jsonb_build_object(
      'plan', 'company',
      'max_monitored_tenures', 500,
      'max_portfolios', null,
      'max_alert_recipients', 10,
      'alert_offsets', jsonb_build_array(180, 120, 90, 60, 30, 14, 7, 3, 1)
    );
  elsif v_effective = 'pro' then
    return jsonb_build_object(
      'plan', 'pro',
      'max_monitored_tenures', 50,
      'max_portfolios', null,
      'max_alert_recipients', 2,
      'alert_offsets', jsonb_build_array(90, 30, 7, 1)
    );
  end if;

  return jsonb_build_object(
    'plan', 'free',
    'max_monitored_tenures', 3,
    'max_portfolios', 1,
    'max_alert_recipients', 1,
    'alert_offsets', jsonb_build_array(90, 30, 1)
  );
end;
$$;

revoke all on function public.tenure_plan_limits_for(uuid) from public, anon, authenticated;
grant execute on function public.tenure_plan_limits_for(uuid) to service_role;
