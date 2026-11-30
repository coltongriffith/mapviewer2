-- Two-phase handoff claim (follow-up to 20261124120000_signup_map_handoff.sql).
--
-- claim_signup_handoff deleted the stashed map as it returned it. If the
-- client then failed to keep it (account save refused, browser storage full)
-- the map was gone for good. The client now reads the map with
-- peek_signup_handoff, saves it, and only then deletes the server copy with
-- ack_signup_handoff. Until acknowledged the map stays retrievable by the same
-- account for the original 7 days. claim_signup_handoff is kept for clients
-- still running the old bundle.

create or replace function public.peek_signup_handoff(p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_row public.signup_handoffs;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null or v_email = '' then return null; end if;
  select * into v_row from public.signup_handoffs
   where token = p_token
     and lower(email) = v_email
     and created_at > now() - interval '7 days';
  if v_row.token is null then return null; end if;
  return jsonb_build_object('payload', v_row.payload, 'project_name', v_row.project_name, 'extras', v_row.extras);
end;
$$;

create or replace function public.ack_signup_handoff(p_token uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_count int;
begin
  if auth.uid() is null or v_email = '' then return false; end if;
  delete from public.signup_handoffs where token = p_token and lower(email) = v_email;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

-- The hosted project grants new functions to anon by default privileges;
-- revoking PUBLIC alone does not remove that (see 20261130110504).
revoke all on function public.peek_signup_handoff(uuid) from public, anon;
revoke all on function public.ack_signup_handoff(uuid) from public, anon;
grant execute on function public.peek_signup_handoff(uuid) to authenticated;
grant execute on function public.ack_signup_handoff(uuid) to authenticated;
