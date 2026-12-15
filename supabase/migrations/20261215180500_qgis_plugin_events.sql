-- ============================================================
-- QGIS plugin usage log.
--
-- One row per thing the plugin did against /api/qgis/v1/*: a registry claim
-- search, an API key check, an export render. It answers three questions:
-- how many installs are active (distinct install_id), who is exporting
-- (email_domain of the account behind the key, never the address), and how
-- many renders an account has used in the last 24 hours — the export rate
-- limit counts rows here (api/_lib/qgis/usage.js).
--
-- install_id is a random UUID the plugin generates on first run. It is not
-- tied to a person unless that install later sends an API key.
--
-- Written only by the Vercel functions with the service role; anon and
-- authenticated callers have no access.
--
-- Rollback:
--   drop table if exists public.qgis_plugin_events;
-- ============================================================

create table if not exists public.qgis_plugin_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  event text not null check (event in ('claims_search', 'key_check', 'export')),
  status text check (status is null or char_length(status) <= 24),
  install_id text check (install_id is null or char_length(install_id) <= 64),
  api_key_id uuid references public.agent_api_keys(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  email_domain text check (email_domain is null or char_length(email_domain) <= 120),
  tier text check (tier is null or tier in ('free', 'pro', 'company')),
  province text check (province is null or char_length(province) <= 8),
  format text check (format is null or format in ('png', 'pdf')),
  plugin_version text check (plugin_version is null or char_length(plugin_version) <= 24),
  qgis_version text check (qgis_version is null or char_length(qgis_version) <= 40),
  detail jsonb
);

-- The export limit: successful renders by one account in the window.
create index if not exists qgis_plugin_events_user_export_idx
  on public.qgis_plugin_events (user_id, created_at desc)
  where event = 'export' and status = 'ok';
create index if not exists qgis_plugin_events_created_idx
  on public.qgis_plugin_events (created_at desc);
create index if not exists qgis_plugin_events_install_idx
  on public.qgis_plugin_events (install_id)
  where install_id is not null;

alter table public.qgis_plugin_events enable row level security;
revoke all on table public.qgis_plugin_events from anon, authenticated;
