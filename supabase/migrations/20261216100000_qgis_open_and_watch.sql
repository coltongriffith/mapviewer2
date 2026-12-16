-- ============================================================
-- QGIS plugin: "Open in ExplorationMaps" and "Watch these claims".
--
-- 1. qgis_plugin_events takes two more events, open_map and watch
--    (api/_lib/qgis/open.js, watch.js).
-- 2. qgis_watch_claims(p_user, p_numbers): adds B.C. claims to the tenure
--    monitor of the account behind a plugin API key. It does not reimplement
--    the monitor: it sets the caller identity for this transaction and calls
--    create_monitored_portfolio and add_portfolio_tenures, so plan limits,
--    the owner recipient, alert offsets and the audit log are exactly what
--    the web app produces. Service role only; the Vercel function has already
--    authenticated the key and passes its user id.
--    Claims are added soonest good-to date first, so a plan that cannot take
--    them all watches the ones that expire first.
-- 3. admin_get_qgis_funnel reports the two new events.
--
-- Additive. Rollback:
--   drop function public.qgis_watch_claims(uuid, text[]);
--   re-run 20261216090000_admin_qgis_funnel.sql;
--   delete from public.qgis_plugin_events where event in ('open_map','watch');
--   restore the three-event check below.
-- ============================================================

alter table public.qgis_plugin_events drop constraint if exists qgis_plugin_events_event_check;
alter table public.qgis_plugin_events add constraint qgis_plugin_events_event_check
  check (event in ('claims_search', 'key_check', 'export', 'open_map', 'watch'));

create or replace function public.qgis_watch_claims(p_user uuid, p_numbers text[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_numbers text[];
  v_ids uuid[];
  v_found int;
  v_portfolio uuid;
  v_created boolean := false;
  v_result jsonb;
  v_limits jsonb;
  v_email text;
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  select array_agg(distinct btrim(n)) into v_numbers
    from unnest(coalesce(p_numbers, '{}'::text[])) n where btrim(n) <> '';
  if v_numbers is null then
    raise exception 'no claim numbers' using errcode = '22023';
  end if;
  if array_length(v_numbers, 1) > 1000 then
    raise exception 'too many claims in one request' using errcode = '22023';
  end if;

  -- Act as this user for the rest of the transaction only (is_local = true):
  -- auth.uid() is what the monitor's own functions and guards key on.
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);

  select array_agg(t.id order by t.good_to_date asc nulls last, t.tenure_number), count(*)
    into v_ids, v_found
    from public.tenures t
    where t.jurisdiction = 'BC' and t.tenure_number = any(v_numbers);

  select p.id into v_portfolio
    from public.monitored_portfolios p
    where p.user_id = p_user
    order by p.created_at
    limit 1;
  if v_portfolio is null then
    v_portfolio := public.create_monitored_portfolio('QGIS watchlist', null);
    v_created := true;
  end if;

  v_result := public.add_portfolio_tenures(v_portfolio, coalesce(v_ids, '{}'::uuid[]));
  v_limits := public.tenure_plan_limits();

  select r.email into v_email
    from public.monitored_portfolios p
    join public.tenure_alert_recipients r on r.policy_id = p.alert_policy_id
    where p.id = v_portfolio and r.bounced_at is null
    order by (r.role = 'owner') desc, r.created_at
    limit 1;

  return v_result || jsonb_build_object(
    'portfolio_id', v_portfolio,
    'portfolio_created', v_created,
    'requested', array_length(v_numbers, 1),
    'not_in_registry', array_length(v_numbers, 1) - coalesce(v_found, 0),
    'max_monitored_tenures', v_limits->'max_monitored_tenures',
    'alert_offsets', (select ap.expiry_offsets from public.monitored_portfolios p
                        join public.tenure_alert_policies ap on ap.id = p.alert_policy_id where p.id = v_portfolio),
    'alerts_paused', (select p.alerts_paused from public.monitored_portfolios p where p.id = v_portfolio),
    'has_recipient', v_email is not null
  );
end;
$$;

revoke all on function public.qgis_watch_claims(uuid, text[]) from public, anon, authenticated;
grant execute on function public.qgis_watch_claims(uuid, text[]) to service_role;

create or replace function public.admin_get_qgis_funnel(
  p_start timestamptz, p_end timestamptz, p_tz text default 'America/Vancouver')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare result jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  with
  admins as (select a.user_id from public.admin_users a),
  ev as (
    select e.*, (e.created_at at time zone p_tz)::date as d
      from public.qgis_plugin_events e
      where e.created_at >= p_start and e.created_at < p_end
        and (e.user_id is null or e.user_id not in (select user_id from admins))
  ),
  day_series as (
    select gs::date as d
      from generate_series((p_start at time zone p_tz)::date, ((p_end - interval '1 second') at time zone p_tz)::date, interval '1 day') gs
  ),
  ok_exports as (select * from ev where ev.event = 'export' and ev.status = 'ok')
  select jsonb_build_object(
    'tracking_since', (select min(e.created_at) from public.qgis_plugin_events e),
    'totals', jsonb_build_object(
      'installs', (select count(distinct ev.install_id) from ev where ev.install_id is not null),
      'searched', (select count(distinct ev.install_id) from ev where ev.event = 'claims_search' and ev.install_id is not null),
      'searches', (select count(*) from ev where ev.event = 'claims_search'),
      'connected', (select count(distinct ev.install_id) from ev where ev.api_key_id is not null and ev.install_id is not null),
      'browser_signins', (select count(*) from ev where ev.event = 'key_check' and ev.status = 'connected'),
      'accounts', (select count(distinct ev.user_id) from ev where ev.user_id is not null),
      'exported', (select count(distinct o.user_id) from ok_exports o),
      'paid', (select count(distinct o.user_id) from ok_exports o where o.tier in ('pro', 'company')),
      'exports', (select count(*) from ok_exports),
      'exports_failed', (select count(*) from ev where ev.event = 'export' and ev.status is distinct from 'ok'),
      'maps_opened', (select count(*) from ev where ev.event = 'open_map' and ev.status = 'ok'),
      'opened_accounts', (select count(distinct ev.user_id) from ev where ev.event = 'open_map' and ev.status = 'ok'),
      'open_blocked', (select count(*) from ev where ev.event = 'open_map' and ev.status = 'project_limit'),
      'watching_accounts', (select count(distinct ev.user_id) from ev where ev.event = 'watch' and ev.status = 'ok'),
      'watch_capped', (select count(*) from ev where ev.event = 'watch' and ev.status = 'capped')
    ),
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'd', ds.d,
        'installs', (select count(distinct ev.install_id) from ev where ev.d = ds.d and ev.install_id is not null),
        'searches', (select count(*) from ev where ev.d = ds.d and ev.event = 'claims_search'),
        'exports', (select count(*) from ok_exports o where o.d = ds.d)
      ) order by ds.d), '[]'::jsonb)
      from day_series ds
    ),
    'exports_by_format', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'n', t.n) order by t.n desc, t.kind), '[]'::jsonb)
      from (select coalesce(o.format, 'unknown') as kind, count(*) as n from ok_exports o group by 1) t
    ),
    'exports_by_tier', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'n', t.n, 'accounts', t.accounts) order by t.n desc, t.kind), '[]'::jsonb)
      from (select coalesce(o.tier, 'free') as kind, count(*) as n, count(distinct o.user_id) as accounts from ok_exports o group by 1) t
    ),
    'export_statuses', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'n', t.n) order by t.n desc, t.kind), '[]'::jsonb)
      from (select coalesce(ev.status, 'unknown') as kind, count(*) as n from ev where ev.event = 'export' group by 1) t
    ),
    'searches_by_province', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'n', t.n) order by t.n desc, t.kind), '[]'::jsonb)
      from (select coalesce(ev.province, 'unknown') as kind, count(*) as n from ev where ev.event = 'claims_search' group by 1) t
    ),
    'domains', (
      select coalesce(jsonb_agg(jsonb_build_object('domain', t.domain, 'accounts', t.accounts, 'exports', t.exports, 'tier', t.tier, 'last_seen', t.last_seen)
        order by t.exports desc, t.last_seen desc), '[]'::jsonb)
      from (
        select ev.email_domain as domain, count(distinct ev.user_id) as accounts,
               count(*) filter (where ev.event = 'export' and ev.status = 'ok') as exports,
               max(ev.tier) filter (where ev.tier is not null) as tier, max(ev.created_at) as last_seen
          from ev where ev.email_domain is not null
          group by 1 order by 3 desc, 5 desc limit 25
      ) t
    ),
    'versions', (
      select coalesce(jsonb_agg(jsonb_build_object('plugin', t.plugin, 'qgis', t.qgis, 'installs', t.installs) order by t.installs desc, t.plugin desc), '[]'::jsonb)
      from (
        select coalesce(ev.plugin_version, 'unknown') as plugin, coalesce(split_part(ev.qgis_version, '-', 1), 'unknown') as qgis,
               count(distinct ev.install_id) as installs
          from ev where ev.install_id is not null group by 1, 2 order by 3 desc limit 15
      ) t
    )
  ) into result;
  return result;
end;
$$;

revoke all on function public.admin_get_qgis_funnel(timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.admin_get_qgis_funnel(timestamptz, timestamptz, text) to authenticated;
