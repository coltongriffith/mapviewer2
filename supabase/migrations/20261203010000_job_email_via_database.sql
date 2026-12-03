-- Email jobs that run in GitHub Actions (tenure reminders, lapse watch) send through Resend, but their
-- RESEND_API_KEY secret was never set, so none of their emails went out. The key lives in Supabase Vault
-- ('resend_api_key'), where the signup, feedback and team-enquiry emails already use it from inside the
-- database. These functions let the jobs send the same way: the key is read and used inside Postgres
-- and is never returned to the caller.
--
--   public.send_job_email(to, subject, html, text, from)  queues the email (pg_net), returns a request id
--   public.job_email_result(id)                           Resend's reply once pg_net has it (status, body)
--
-- Service role only. The sender must be an @explorationmaps.com address. Used by
-- scripts/tenure-alerts/send.mjs when the job's environment has no RESEND_API_KEY.
--
-- Rollback:
--   drop function if exists public.send_job_email(text, text, text, text, text);
--   drop function if exists public.job_email_result(bigint);

create or replace function public.send_job_email(
  p_to      text,
  p_subject text,
  p_html    text,
  p_text    text,
  p_from    text default 'Exploration Maps <notifications@explorationmaps.com>'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_api_key text;
begin
  if coalesce(p_to, '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'send_job_email: invalid recipient';
  end if;
  if coalesce(p_from, '') !~* '@explorationmaps\.com>?$' then
    raise exception 'send_job_email: sender must be an @explorationmaps.com address';
  end if;
  if nullif(trim(coalesce(p_subject, '')), '') is null or length(p_subject) > 300 then
    raise exception 'send_job_email: subject missing or too long';
  end if;
  select decrypted_secret into v_api_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if nullif(trim(coalesce(v_api_key, '')), '') is null then
    raise exception 'send_job_email: resend_api_key is not in Vault';
  end if;
  return net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_api_key, 'Content-Type', 'application/json'),
    body := jsonb_build_object('from', p_from, 'to', p_to, 'subject', p_subject, 'html', p_html, 'text', p_text),
    timeout_milliseconds := 15000
  );
end $$;

-- Resend's reply to a queued email: no row until pg_net has made the request (usually under a few seconds).
create or replace function public.job_email_result(p_id bigint)
returns table (status_code integer, body text, error text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.status_code, left(r.content, 2000), r.error_msg from net._http_response r where r.id = p_id;
$$;

revoke all on function public.send_job_email(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.send_job_email(text, text, text, text, text) to service_role;
revoke all on function public.job_email_result(bigint) from public, anon, authenticated;
grant execute on function public.job_email_result(bigint) to service_role;
