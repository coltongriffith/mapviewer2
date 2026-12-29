-- ============================================================
-- Ontario mining claims: a saved copy for when MLAS is down.
--
-- WHY
--   Ontario's map service stopped answering queries on 2026-12-28 and every
--   Ontario search failed. /api/claims can answer from this copy when the live
--   service cannot. Live MLAS always goes first.
--
-- NOT LOADED YET, ON PURPOSE
--   Ontario's terms allow non-commercial copying only (docs/qgis-plugin.md,
--   docs/ontario-claims-copy.md). The loader refuses to run until the repo
--   variable ONTARIO_CLAIMS_COPY is "on". Empty tables mean "no copy".
--
-- HOW A LOAD WORKS (scripts/update-on-claims.mjs)
--   Rows are written under a new load_id beside the current ones, then
--   publish_on_claims() points on_claims_state at them in one statement.
--   Readers go through on_claims_v, which shows the published load only, so
--   nobody sees half a load. Old rows are then pruned in batches.
--
-- ACCESS: service role only, like qc_claims since 20261217170000.
--
-- Additive only. Rollback:
--   drop view if exists public.on_claims_v cascade;
--   drop function if exists public.on_claims_in_bbox(double precision, double precision, double precision, double precision),
--     public.load_on_claims(uuid, jsonb), public.publish_on_claims(uuid, integer, date), public.prune_on_claims(integer);
--   drop table if exists public.on_claims, public.on_claims_state;
-- ============================================================

create table if not exists public.on_claims (
  id               bigint generated always as identity primary key,
  load_id          uuid not null,
  number           text not null,   -- TENURE_NUMBER_ID
  holder           text,            -- HOLDER, as MLAS spells it
  title_type       text,
  status           text,
  issue_date       date,
  anniversary_date date,
  due_date         date,
  geom             geometry(Geometry, 4326) not null
);
create index if not exists on_claims_number_idx on public.on_claims (number);
create index if not exists on_claims_load_idx on public.on_claims (load_id);
create index if not exists on_claims_holder_trgm on public.on_claims using gin (holder gin_trgm_ops);
create index if not exists on_claims_geom_gist on public.on_claims using gist (geom);

create table if not exists public.on_claims_state (
  singleton    boolean primary key default true check (singleton),
  load_id      uuid,
  row_count    integer,
  retrieved_on date
);
insert into public.on_claims_state (singleton) values (true) on conflict do nothing;

alter table public.on_claims enable row level security;
alter table public.on_claims_state enable row level security;
revoke all on public.on_claims, public.on_claims_state from public, anon, authenticated;
grant all on public.on_claims, public.on_claims_state to service_role;
grant usage, select on sequence public.on_claims_id_seq to service_role;

create or replace view public.on_claims_v with (security_invoker = true) as
  select c.id, c.number, c.holder, c.title_type, c.status, c.issue_date, c.anniversary_date, c.due_date,
         st_asgeojson(c.geom, 6)::jsonb as geometry
  from public.on_claims c
  where c.load_id = (select s.load_id from public.on_claims_state s where s.singleton);
revoke all on public.on_claims_v from public, anon, authenticated;
grant select on public.on_claims_v to service_role;

create or replace function public.on_claims_in_bbox(
  min_lng double precision, min_lat double precision, max_lng double precision, max_lat double precision
) returns setof public.on_claims_v
language sql stable security invoker set search_path = public, pg_temp as $$
  select v.* from public.on_claims_v v
  where v.id in (
    select c.id from public.on_claims c
    where c.geom && st_makeenvelope(min_lng, min_lat, max_lng, max_lat, 4326)
  );
$$;

create or replace function public.load_on_claims(p_load_id uuid, p_rows jsonb) returns integer
language plpgsql security invoker set search_path = public, pg_temp as $$
declare n integer;
begin
  if p_load_id is null or p_load_id = (select load_id from public.on_claims_state where singleton) then
    raise exception 'Load id is missing or already published';
  end if;
  insert into public.on_claims (load_id, number, holder, title_type, status, issue_date, anniversary_date, due_date, geom)
    select p_load_id, r.number, r.holder, r.title_type, r.status, r.issue_date, r.anniversary_date, r.due_date,
           st_setsrid(st_geomfromgeojson(r.geometry::text), 4326)
    from jsonb_to_recordset(p_rows) as r(number text, holder text, title_type text, status text,
      issue_date date, anniversary_date date, due_date date, geometry jsonb);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.publish_on_claims(p_load_id uuid, p_expected_rows integer, p_retrieved_on date) returns integer
language plpgsql security invoker set search_path = public, pg_temp as $$
declare s public.on_claims_state; n integer;
begin
  select * into s from public.on_claims_state where singleton for update;
  select count(*) into n from public.on_claims where load_id = p_load_id;
  if n = 0 or n is distinct from p_expected_rows then raise exception 'Incomplete load: % of % rows', n, p_expected_rows; end if;
  if s.row_count is not null and n < s.row_count * 0.8 then
    raise exception 'Claim count fell by more than 20 percent (% to %)', s.row_count, n;
  end if;
  update public.on_claims_state set load_id = p_load_id, row_count = n, retrieved_on = p_retrieved_on where singleton;
  return n;
end $$;

-- Deletes up to p_limit rows that are not in the published load; call until 0.
create or replace function public.prune_on_claims(p_limit integer default 20000) returns integer
language plpgsql security invoker set search_path = public, pg_temp as $$
declare n integer;
begin
  delete from public.on_claims where id in (
    select c.id from public.on_claims c
    where c.load_id is distinct from (select s.load_id from public.on_claims_state s where s.singleton)
    limit p_limit);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.on_claims_in_bbox(double precision, double precision, double precision, double precision),
  public.load_on_claims(uuid, jsonb), public.publish_on_claims(uuid, integer, date), public.prune_on_claims(integer)
  from public, anon, authenticated;
grant execute on function public.on_claims_in_bbox(double precision, double precision, double precision, double precision),
  public.load_on_claims(uuid, jsonb), public.publish_on_claims(uuid, integer, date), public.prune_on_claims(integer)
  to service_role;
