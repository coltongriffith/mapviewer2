-- Settings for the lifecycle emails, kept in the database so they can be
-- changed without touching GitHub: the sender's postal address (the two
-- follow-up emails are held until it is set) and a pause switch.
--
--   update public.lifecycle_settings set mailing_address = '...';
--   update public.lifecycle_settings set paused = true;
--
-- One row, service role only (row level security on, no policies). The
-- LIFECYCLE_MAILING_ADDRESS and LIFECYCLE_EMAILS_PAUSED variables on the job
-- still win when they are set.
--
-- Rollback: drop table public.lifecycle_settings.

create table if not exists public.lifecycle_settings (
  id              boolean primary key default true check (id),
  mailing_address text,
  paused          boolean not null default false,
  updated_at      timestamptz not null default now()
);
alter table public.lifecycle_settings enable row level security;
insert into public.lifecycle_settings (id) values (true) on conflict (id) do nothing;
