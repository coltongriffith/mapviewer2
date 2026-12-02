-- us_claims stored every claim's shape twice: as GeoJSON (jsonb, ~320 bytes a row, ~172 MB for the
-- 565k claims) and as the PostGIS `geom` column generated from it (~140 bytes, indexed). Keep only `geom`
-- and produce GeoJSON from it on read with st_asgeojson(geom, 6): a 3,000-claim sample of production
-- round-tripped identically (same shapes, same types) before this was written.
--
--   public.us_claims_v        what the API selects by REST (same columns as before, `geometry` computed)
--   public.us_claims_in_bbox  returns the same columns, `geometry` computed
--   public.publish_us_import  writes `geom` directly from each staged row's GeoJSON
--
-- The space comes back when the table is next rewritten: the weekly import TRUNCATEs and reloads it
-- (or run "Update US claims" by hand). If the API and this migration are briefly out of step, the
-- mirror read fails and api/claims.js answers from BLM live instead; no search fails.
--
-- Rollback (re-adds the jsonb copy; the next weekly import fills it):
--   alter table public.us_claims add column geometry jsonb;
--   update public.us_claims set geometry = st_asgeojson(geom, 6)::jsonb;
--   then restore publish_us_import and us_claims_in_bbox from 20261031100000_us_claims_mirror.sql.

-- 1. geom becomes a plain column (keeps its values and its GiST index).
alter table public.us_claims alter column geom drop expression;

-- 2. GeoJSON on read, for the REST path. security_invoker: anon reads it under us_claims' RLS.
create or replace view public.us_claims_v with (security_invoker = true) as
  select id, serial, legacy_serial, claim_name, states, state_source, admin_office, claim_type, disposition,
         case_type_nr, acres, location_date, source_updated_at, st_asgeojson(geom, 6)::jsonb as geometry
  from public.us_claims;
revoke all on table public.us_claims_v from public, anon, authenticated;
grant select on table public.us_claims_v to anon, authenticated, service_role;

-- 3. The bbox lookup returns the same columns, GeoJSON computed.
create or replace function public.us_claims_in_bbox(
  min_lng double precision,
  min_lat double precision,
  max_lng double precision,
  max_lat double precision,
  p_state text default null,
  p_limit integer default 10000
)
returns table (
  id            bigint,
  serial        text,
  legacy_serial text,
  claim_name    text,
  states        text[],
  state_source  text,
  claim_type    text,
  disposition   text,
  case_type_nr  text,
  acres         numeric,
  location_date date,
  geometry      jsonb,
  source_updated_at date
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select c.id, c.serial, c.legacy_serial, c.claim_name, c.states, c.state_source,
         c.claim_type, c.disposition, c.case_type_nr, c.acres, c.location_date,
         st_asgeojson(c.geom, 6)::jsonb, c.source_updated_at
  from public.us_claims c
  where c.geom && st_makeenvelope(min_lng, min_lat, max_lng, max_lat, 4326)
    and (p_state is null or c.states @> array[upper(p_state)])
  order by c.id
  limit least(greatest(coalesce(p_limit, 10000), 1), 10000);
$$;

-- 4. Publication writes geom from the staged GeoJSON (same parser the generated column used).
create or replace function public.publish_us_import(p_run_id uuid) returns integer
language plpgsql security invoker set search_path = public, pg_temp set lock_timeout = '5s' as $$
declare s public.us_import_state; n integer; batches integer;
begin
  select * into s from public.us_import_state where singleton for update;
  if p_run_id is null or s.run_id is distinct from p_run_id then raise exception 'Stale import'; end if;
  select coalesce(sum(jsonb_array_length(rows)), 0), count(*) into n, batches from public.us_import_batches where run_id = p_run_id;
  if n <> s.expected_rows or batches <> ceil(s.expected_rows / 1000.0) then raise exception 'Incomplete staged import'; end if;
  -- TRUNCATE + INSERT is one transaction. Any failure rolls both back.
  -- Continue the sequence: service_role may insert/truncate but does not own it.
  truncate public.us_claims continue identity;
  insert into public.us_claims (serial, legacy_serial, claim_name, states, state_source, admin_office, claim_type,
                                disposition, case_type_nr, acres, location_date, geom, source_updated_at)
    select r.serial, nullif(r.legacy_serial, ''), r.claim_name,
           coalesce(array(select jsonb_array_elements_text(r.states)), '{}'), r.state_source, r.admin_office,
           r.claim_type, r.disposition, r.case_type_nr, r.acres, r.location_date,
           public.us_geom_from_geojson(r.geometry), r.source_updated_at
    from public.us_import_batches b
    cross join lateral jsonb_to_recordset(b.rows) as r(
      serial text, legacy_serial text, claim_name text, states jsonb, state_source text, admin_office text,
      claim_type text, disposition text, case_type_nr text, acres numeric, location_date date,
      geometry jsonb, source_updated_at date)
    where b.run_id = p_run_id;
  get diagnostics n = row_count;
  -- Every geometry parsed, and every claim sits in the western U.S.
  if n <> s.expected_rows or exists (
    select 1 from public.us_claims
    where geom is null or not st_coveredby(geom, st_makeenvelope(-126, 30, -100, 50, 4326))
  ) then
    raise exception 'Publication validation failed';
  end if;
  perform public.us_discard_import_batches();
  update public.us_import_state set run_id = null, expected_rows = null, started_at = null, baseline_rows = n where singleton;
  return n;
end $$;

-- 5. Drop the duplicate copy.
alter table public.us_claims drop column geometry;

-- Verify:
--   select count(*) from public.us_claims_v where geometry is null;   -- 0
--   select (select count(*) from public.us_claims_in_bbox(-116.1, 39.9, -115.9, 40.1, 'NV', 5));
