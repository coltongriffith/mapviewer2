-- ============================================================
-- QGIS plugin funnel for the admin dashboard ("QGIS plugin" tab,
-- src/components/admin/QgisTab.jsx).
--
-- admin_get_qgis_funnel(p_start, p_end, p_tz) reads qgis_plugin_events
-- (20261215180500_qgis_plugin_events.sql), which only the Vercel functions
-- write. The steps it reports, each a count of distinct installs or accounts
-- inside the window:
--   installs          any request that carried an install id
--   searched          loaded or searched claims
--   connected         an install that sent an API key (pasted or signed in)
--   exported          an account with at least one successful render
--   paid              those accounts on Pro or Company at render time
-- A row with status 'connected' on key_check is the plugin's "Sign in with
-- browser" finishing (api/_lib/qgis/connect.js).
--
-- Admin only, the same pattern as admin_get_summary: SECURITY DEFINER,
-- is_admin(), empty search_path, no execute for public or anon. Admin
-- accounts' own use is left out of the account counts.
--
-- Additive: no table, column or data changes.
--
-- Rollback:
--   drop function public.admin_get_qgis_funnel(timestamptz, timestamptz, text);
-- ============================================================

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
      'exports_failed', (select count(*) from ev where ev.event = 'export' and ev.status is distinct from 'ok')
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
