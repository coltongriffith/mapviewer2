-- Crawler sessions: tolerate the events a script-running crawler now fires.
--
-- admin_automated_session_ids already treats a no-referrer, single-page visit
-- from Singapore or China as a crawler, provided it did nothing a person does.
-- "Nothing" was a list of the events the editor fires by itself on load. Since
-- then pages gained more events that fire with no person present, and each one
-- moved these visits back into the customer numbers: in the 30 days to
-- 2026-12-15, 103 of 381 such sessions escaped the rule, 86 of them on
-- page_engaged alone.
--
--   page_engaged      meant to mark a real reader (first scroll, pointer move
--                     or key), but these crawlers scroll
--   explorer_open     an explorer page loading
--   three_d_landing   the /3d landing page loading
--   onboarding_step   only the map-type nudge being shown, which is automatic
--
-- These are tolerated for Singapore and China only. For the other half of the
-- rule (an internal blog or company link opened in a fresh tab) page_engaged
-- still counts as a person, because there it usually is one.
--
-- The cost: a real visitor from Singapore or China who arrives with no
-- referrer, reads one page and does nothing else is counted as a crawler.
-- Searching, exporting, clicking the landing page, staying past 20 seconds
-- with the tab alive or viewing a second page all still count as a person.
--
-- Rollback: re-run 20261019120000_admin_crawler_sessions.sql's definition.

create or replace function public.admin_automated_session_ids(p_start timestamptz, p_end timestamptz)
returns table (session_id text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select f.session_id
    from (
      select distinct on (pv.session_id) pv.session_id, pv.created_at, pv.utm_source, pv.referrer, pv.country
        from public.page_views pv
        where pv.created_at >= p_start and pv.created_at < p_end and pv.session_id is not null
        order by pv.session_id, pv.created_at
    ) f
    where coalesce(f.referrer, '') = ''
      -- An internal blog or company link opened straight into a fresh tab, or
      -- any page from where the crawler traffic comes from.
      and (rtrim(coalesce(f.utm_source, ''), '/') in ('blog', 'companies') or coalesce(f.country, '') in ('SG', 'CN'))
      and (select count(*) from public.page_views v where v.session_id = f.session_id) = 1
      and not exists (select 1 from public.live_pings l
        where l.session_id = f.session_id and l.created_at >= f.created_at + interval '20 seconds')
      and not exists (select 1 from public.landing_clicks c where c.session_id = f.session_id)
      and not exists (select 1 from public.search_events s where s.session_id = f.session_id)
      and not exists (select 1 from public.export_events x where x.session_id = f.session_id)
      -- Only what a page does by itself on load: open, show a demo or the
      -- deep-linked claims, and note a "Claim this page" arrival. /3d's open
      -- event is the same kind of thing.
      and not exists (select 1 from public.product_events e
        where e.session_id = f.session_id
          and e.event not in ('editor_opened', 'first_map_checklist_shown', 'first_layer_added',
            'mobile_editor_banner_shown', 'claim_intent', 'three_d_opened')
          and not (e.event = 'layer_added' and coalesce(e.props->>'source', '') in ('demo', 'deeplink'))
          and not (coalesce(f.country, '') in ('SG', 'CN') and (
            e.event in ('page_engaged', 'explorer_open', 'three_d_landing')
            or (e.event = 'onboarding_step' and e.props->>'step' = 'map_type_nudge' and e.props->>'action' = 'shown'))))
$$;
