-- Lifecycle emails: welcome on lead capture or signup, then two follow-ups.
--
-- Until now the only automatic mail to a visitor was the sign-in link. The
-- send-welcome edge function in the repository was never deployed, so no lead
-- was ever welcomed (leads.welcomed_at is null on every row).
--
-- This adds:
--   lifecycle_emails          one row per (address, step): the send log, and the
--                             unique index that makes every sender idempotent
--   email_preferences         unsubscribe token and state, one row per address
--   send_lifecycle_email()    send through Resend with the key kept in Vault,
--                             like send_job_email, plus Reply-To and headers
--                             (List-Unsubscribe needs them)
--   lifecycle_recipients()    who is in the sequence, and the account facts the
--                             templates and skip rules need
--
-- Everything is service-role only. Row level security is on with no policies,
-- so the anon and authenticated roles can read and write nothing.
--
-- Rollback: drop the two functions and the two tables. Nothing else refers to
-- them.

create table if not exists public.lifecycle_emails (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  step        text not null,
  -- sending  claimed by a sender, not yet handed to the provider
  -- queued   handed to pg_net; the reply is read back on the next run
  -- sent     the provider accepted it
  -- failed   the provider refused it, or the request failed; retried
  -- skipped  deliberately not sent (unsubscribed, already Pro, too late)
  status      text not null check (status in ('sending', 'queued', 'sent', 'failed', 'skipped')),
  attempts    integer not null default 0,
  net_request_id bigint,
  provider_id text,
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  sent_at     timestamptz,
  unique (email, step)
);
create index if not exists lifecycle_emails_status_idx on public.lifecycle_emails (status, updated_at);
alter table public.lifecycle_emails enable row level security;

create table if not exists public.email_preferences (
  email           text primary key,
  unsub_token     uuid not null unique default gen_random_uuid(),
  unsubscribed_at timestamptz,
  -- Set when the provider says the address cannot receive mail.
  bounced_at      timestamptz,
  created_at      timestamptz not null default now()
);
alter table public.email_preferences enable row level security;

create or replace function public.send_lifecycle_email(
  p_to       text,
  p_subject  text,
  p_html     text,
  p_text     text,
  p_from     text default 'Exploration Maps <hello@explorationmaps.com>',
  p_reply_to text default null,
  p_headers  jsonb default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_api_key text;
  v_body jsonb;
begin
  if coalesce(p_to, '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'send_lifecycle_email: invalid recipient';
  end if;
  if coalesce(p_from, '') !~* '@explorationmaps\.com>?$' then
    raise exception 'send_lifecycle_email: sender must be an @explorationmaps.com address';
  end if;
  if p_reply_to is not null and p_reply_to !~* '^[^@[:space:]]+@explorationmaps\.com$' then
    raise exception 'send_lifecycle_email: reply-to must be an @explorationmaps.com address';
  end if;
  if nullif(trim(coalesce(p_subject, '')), '') is null or length(p_subject) > 300 then
    raise exception 'send_lifecycle_email: subject missing or too long';
  end if;
  if p_headers is not null and (jsonb_typeof(p_headers) <> 'object' or length(p_headers::text) > 2000) then
    raise exception 'send_lifecycle_email: headers must be a small JSON object';
  end if;
  select decrypted_secret into v_api_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if nullif(trim(coalesce(v_api_key, '')), '') is null then
    raise exception 'send_lifecycle_email: resend_api_key is not in Vault';
  end if;
  v_body := jsonb_build_object('from', p_from, 'to', p_to, 'subject', p_subject, 'html', p_html, 'text', p_text);
  if p_reply_to is not null then v_body := v_body || jsonb_build_object('reply_to', p_reply_to); end if;
  if p_headers is not null then v_body := v_body || jsonb_build_object('headers', p_headers); end if;
  return net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_api_key, 'Content-Type', 'application/json'),
    body := v_body,
    timeout_milliseconds := 15000
  );
end $$;

revoke all on function public.send_lifecycle_email(text, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.send_lifecycle_email(text, text, text, text, text, text, jsonb) to service_role;

-- Everyone who gave an address since p_since, through the export gate (leads)
-- or by creating an account, one row per address. first_seen is the earlier of
-- the two and is what the follow-up delays count from. Site admins are left out.
create or replace function public.lifecycle_recipients(p_since timestamptz)
returns table (
  email        text,
  first_seen   timestamptz,
  has_account  boolean,
  is_pro       boolean,
  has_project  boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with l as (
    select lower(trim(ld.email)) as email, min(ld.captured_at) as seen
    from public.leads ld
    where ld.email is not null
    group by 1
  ),
  u as (
    select lower(trim(au.email)) as email, au.id, au.created_at as seen
    from auth.users au
    where au.email is not null and au.deleted_at is null
  ),
  joined as (
    select coalesce(u.email, l.email) as email,
           least(coalesce(l.seen, u.seen), coalesce(u.seen, l.seen)) as first_seen,
           u.id as user_id
    from l full outer join u on u.email = l.email
  )
  select j.email,
         j.first_seen,
         j.user_id is not null,
         exists (select 1 from public.user_plans p
                 where p.user_id = j.user_id and p.plan <> 'free' and p.status = 'active'),
         exists (select 1 from public.projects pr
                 where pr.user_id = j.user_id and pr.deleted_at is null)
  from joined j
  where j.first_seen >= p_since
    and j.email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    and not exists (select 1 from public.admin_users a where a.user_id = j.user_id);
$$;

revoke all on function public.lifecycle_recipients(timestamptz) from public, anon, authenticated;
grant execute on function public.lifecycle_recipients(timestamptz) to service_role;
