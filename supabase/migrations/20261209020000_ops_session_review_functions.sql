-- Read-only copies of the admin session-review functions for the scheduled
-- daily review. They skip the is_admin() check, so they can be run as the
-- service role without impersonating the admin user. They are SECURITY
-- INVOKER and executable only by service_role (never anon/authenticated).
-- The timeline copy leaves visitor emails out of lead rows.

do $mig$
declare
  d text;
begin
  -- ops_recent_sessions: same output as admin_recent_sessions
  select pg_get_functiondef('public.admin_recent_sessions(integer, integer)'::regprocedure) into d;
  d := replace(d, 'FUNCTION public.admin_recent_sessions(', 'FUNCTION public.ops_recent_sessions(');
  d := replace(d, 'STABLE SECURITY DEFINER', 'STABLE SECURITY INVOKER');
  d := replace(d, 'where public.is_admin()', 'where true');
  if position('is_admin()' in d) > 0 then raise exception 'unexpected is_admin() left in ops_recent_sessions'; end if;
  execute d;

  -- ops_session_timeline: same output as admin_get_session_timeline, emails removed
  select pg_get_functiondef('public.admin_get_session_timeline(text)'::regprocedure) into d;
  d := replace(d, 'FUNCTION public.admin_get_session_timeline(', 'FUNCTION public.ops_session_timeline(');
  d := replace(d, 'STABLE SECURITY DEFINER', 'STABLE SECURITY INVOKER');
  d := replace(d, ' and is_admin()', '');
  d := replace(d, '''Email captured: '' || l.email', '''Email captured''::text');
  if position('is_admin()' in d) > 0 then raise exception 'unexpected is_admin() left in ops_session_timeline'; end if;
  if position('l.email' in d) > 0 then raise exception 'email still present in ops_session_timeline'; end if;
  execute d;
end
$mig$;

revoke all on function public.ops_recent_sessions(integer, integer) from public, anon, authenticated;
revoke all on function public.ops_session_timeline(text) from public, anon, authenticated;
grant execute on function public.ops_recent_sessions(integer, integer) to service_role;
grant execute on function public.ops_session_timeline(text) to service_role;
