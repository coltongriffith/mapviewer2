-- The hosted project grants new functions directly to both API roles through
-- default privileges.  The original handoff migration revoked PUBLIC, which
-- does not remove that direct anon grant.  The function still returned null
-- without auth.uid(), but keep the claim endpoint off the anonymous API
-- entirely: only the authenticated account named by the signed-in JWT may
-- redeem a handoff.
revoke execute on function public.claim_signup_handoff(uuid) from anon;
grant execute on function public.claim_signup_handoff(uuid) to authenticated;
