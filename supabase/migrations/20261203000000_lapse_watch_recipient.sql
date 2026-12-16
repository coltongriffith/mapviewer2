-- Where the lapse-watch email goes, when no LAPSE_WATCH_TO / TENURE_ADMIN_EMAIL secret is set
-- (scripts/lapse-watch/run.mjs). One row, service role only, so the address is never in the repo.
--
-- Set or change it (service role / SQL editor):
--   insert into public.lapse_watch_settings (recipient) values ('name@example.com')
--     on conflict (id) do update set recipient = excluded.recipient, updated_at = now();
-- Rollback: drop table if exists public.lapse_watch_settings;

create table if not exists public.lapse_watch_settings (
  id         boolean primary key default true check (id),
  recipient  text not null check (recipient ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  updated_at timestamptz not null default now()
);
alter table public.lapse_watch_settings enable row level security;   -- no policies: service role only
revoke all on table public.lapse_watch_settings from public, anon, authenticated;
grant all on table public.lapse_watch_settings to service_role;
