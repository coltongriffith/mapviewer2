-- ============================================================
-- qc_claims: readable by the server only
-- ============================================================
-- WHY
--   Quebec's Centre de services des mines authorised use of GESTIM mining
--   title data on 2026-12-17 on condition that it is not redistributed in
--   raw, whole, unprocessed form (docs/qgis-plugin.md, "Quebec in the web
--   app"). qc_claims granted select to anon under a `using (true)` policy,
--   and the anon key ships in the client bundle, so anyone could page the
--   whole table (about 240,000 rows, 1,000 per request) straight out of
--   PostgREST, past /api/claims and its caps. qc_claims_in_bbox was
--   executable by anon too, with no cap on the box.
--
-- WHAT
--   anon and authenticated lose select on the table and execute on the bbox
--   function, and the public-read policy goes. RLS stays on with no policy,
--   so only service_role (which bypasses RLS) reads the table. /api/claims
--   reads with the service-role key (qcReadCreds in api/claims.js); the
--   weekly loader and watched_holder_new_qc_claims already do.
--
-- ORDER
--   Apply only after the api/claims.js change is live in production. Applied
--   first, Quebec search and nearby claims fail until it is.
--
-- NOT CHANGED
--   suggest_claim_holders (in production since 20260921192803, not in this
--   repo, security invoker) reads qc_claims for province 'qc'. Nothing calls
--   it; an anon call for Quebec now fails with permission denied.
--
-- Rollback: grant select on public.qc_claims to anon, authenticated; recreate
--   the policy "qc_claims public read" for select using (true); grant execute
--   on the function to anon, authenticated.
-- ============================================================

drop policy if exists "qc_claims public read" on public.qc_claims;
revoke all on table public.qc_claims from public, anon, authenticated;
grant select on table public.qc_claims to service_role;

revoke execute on function public.qc_claims_in_bbox(double precision, double precision, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.qc_claims_in_bbox(double precision, double precision, double precision, double precision)
  to service_role;
