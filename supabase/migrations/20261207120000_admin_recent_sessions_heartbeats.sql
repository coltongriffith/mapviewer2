-- Keep the admin Sessions tab current when a visitor remains on a visible page
-- without producing another page view or product event. SessionTelemetry writes
-- those visible-page heartbeats to live_pings every 25 seconds.
--
-- Rollback: re-run admin_recent_sessions from
-- 20261203090000_admin_recent_sessions.sql.

create or replace function public.admin_recent_sessions(p_days int default 7, p_limit int default 100)
returns table (
  session_id text,
  first_seen timestamptz,
  last_seen timestamptz,
  duration_s int,
  city text,
  country text,
  device text,
  entry_path text,
  utm_source text,
  utm_campaign text,
  referrer text,
  page_count int,
  event_count int,
  searches text[],
  exports_completed int,
  export_gates int,
  leads int,
  signed_in boolean,
  error_count int,
  problems text[]
)
language sql security definer stable
set search_path = public, pg_catalog as $$
  with bounds as (
    select now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90))) as s,
           now() + interval '1 hour' as e
  ),
  ev as (
    select pv.session_id, pv.created_at as ts from public.page_views pv, bounds b where pv.created_at >= b.s
    union all
    select lp.session_id, lp.created_at from public.live_pings lp, bounds b where lp.created_at >= b.s
    union all
    select pe.session_id, pe.created_at from public.product_events pe, bounds b where pe.created_at >= b.s
    union all
    select se.session_id, se.created_at from public.search_events se, bounds b where se.created_at >= b.s
    union all
    select ee.session_id, ee.created_at from public.export_events ee, bounds b where ee.created_at >= b.s
    union all
    select er.session_id, er.occurred_at from public.error_events er, bounds b where er.occurred_at >= b.s
    union all
    select l.session_id, l.captured_at from public.leads l, bounds b where l.captured_at >= b.s
  ),
  pick as (
    select ev.session_id, min(ev.ts) as first_seen, max(ev.ts) as last_seen
    from ev
    where public.is_admin()
      and coalesce(ev.session_id, '') <> ''
      and ev.session_id not in (select a.session_id from public.admin_session_ids((select s from bounds), (select e from bounds)) a)
    group by ev.session_id
    order by max(ev.ts) desc
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ),
  first_pv as (
    select distinct on (pv.session_id) pv.session_id, pv.city, pv.country, pv.device, pv.path,
           pv.utm_source, pv.utm_campaign, pv.referrer
    from public.page_views pv
    where pv.session_id in (select session_id from pick)
    order by pv.session_id, pv.created_at
  ),
  pv_n as (
    select pv.session_id, count(*)::int as n from public.page_views pv
    where pv.session_id in (select session_id from pick) group by 1
  ),
  pe_n as (
    select pe.session_id,
      count(*)::int as events,
      count(*) filter (where pe.event = 'export_completed')::int as exports_done,
      count(*) filter (where pe.event in ('export_gate_shown', 'pro_gate_shown'))::int as gates,
      count(*) filter (where pe.event = 'signup_link_failed')::int as signup_failed,
      count(*) filter (where pe.event like '%export_failed%')::int as export_failed,
      count(*) filter (where pe.event = 'pro_gate_shown')::int as paywall,
      count(*) filter (where pe.event = 'signup_link_sent')::int as signup_sent,
      bool_or(pe.user_id is not null) as has_user
    from public.product_events pe
    where pe.session_id in (select session_id from pick) group by 1
  ),
  se_n as (
    select se.session_id,
      array_agg(coalesce(upper(se.province), '?') || ':' || coalesce(nullif(left(se.query_text, 40), ''), '(no text)')
        || ' → ' || coalesce(se.result_count, 0) || ' results' order by se.created_at) as lines,
      count(*) filter (where coalesce(se.outcome, 'ok') <> 'ok' or coalesce(se.result_count, 0) = 0)::int as bad
    from public.search_events se
    where se.session_id in (select session_id from pick) group by 1
  ),
  ex_n as (
    select ee.session_id, count(*)::int as n from public.export_events ee
    where ee.session_id in (select session_id from pick) group by 1
  ),
  ld_n as (
    select l.session_id, count(*)::int as n from public.leads l
    where l.session_id in (select session_id from pick) group by 1
  ),
  pvu as (
    select distinct pv.session_id from public.page_views pv
    where pv.user_id is not null and pv.session_id in (select session_id from pick)
  ),
  er_n as (
    select er.session_id, count(*)::int as n,
      (select array_agg(m) from (
         select distinct left(x.message, 120) as m from public.error_events x
         where x.session_id = er.session_id order by 1 limit 3) d) as msgs
    from public.error_events er
    where er.session_id in (select session_id from pick) group by er.session_id
  )
  select p.session_id, p.first_seen, p.last_seen,
    extract(epoch from (p.last_seen - p.first_seen))::int,
    f.city, f.country, f.device, f.path, f.utm_source, f.utm_campaign, f.referrer,
    coalesce(pv_n.n, 0),
    coalesce(pe_n.events, 0),
    coalesce(se_n.lines, '{}'::text[]),
    greatest(coalesce(pe_n.exports_done, 0), coalesce(ex_n.n, 0)),
    coalesce(pe_n.gates, 0),
    coalesce(ld_n.n, 0),
    coalesce(pe_n.has_user, false) or pvu.session_id is not null,
    coalesce(er_n.n, 0),
    array_remove(array[
      case when coalesce(pe_n.signup_failed, 0) > 0 then 'signup email failed' end,
      case when coalesce(pe_n.export_failed, 0) > 0 then 'export failed' end,
      case when coalesce(se_n.bad, 0) > 0 then 'search failed/empty' end
    ], null)
    || coalesce((select array_agg('client error: ' || m) from unnest(er_n.msgs) m), '{}'::text[])
    || array_remove(array[
      case when coalesce(pe_n.paywall, 0) > 0 and coalesce(pe_n.signup_sent, 0) = 0
                and not (coalesce(pe_n.has_user, false) or pvu.session_id is not null)
           then 'hit paywall, left without signing up' end
    ], null)
  from pick p
  left join first_pv f on f.session_id = p.session_id
  left join pv_n on pv_n.session_id = p.session_id
  left join pe_n on pe_n.session_id = p.session_id
  left join se_n on se_n.session_id = p.session_id
  left join ex_n on ex_n.session_id = p.session_id
  left join ld_n on ld_n.session_id = p.session_id
  left join pvu on pvu.session_id = p.session_id
  left join er_n on er_n.session_id = p.session_id
  order by p.last_seen desc;
$$;

revoke all on function public.admin_recent_sessions(int, int) from anon, public;
grant execute on function public.admin_recent_sessions(int, int) to authenticated;
