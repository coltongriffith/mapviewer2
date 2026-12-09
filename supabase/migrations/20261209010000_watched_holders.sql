-- Watched holders: flag new BC claims staked by specific holders.
-- The watch list is data (inserted outside the repo); this file only builds the table and query.

create table if not exists public.watched_holders (
  id bigint generated always as identity primary key,
  pattern text not null unique,          -- ILIKE pattern on tenure_owners.owner_name
  label text not null,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);
alter table public.watched_holders enable row level security;
revoke all on public.watched_holders from public, anon, authenticated;

create table if not exists public.watched_holder_seen (
  tenure_id uuid primary key references public.tenures(id) on delete cascade,
  watched_holder_id bigint references public.watched_holders(id) on delete cascade,
  reported_at timestamptz not null default now()
);
alter table public.watched_holder_seen enable row level security;
revoke all on public.watched_holder_seen from public, anon, authenticated;

-- New, unreported live claims held by an active watched holder, with neighbours and open-ground context.
create or replace function public.watched_holder_new_claims(p_since date default current_date - 3)
returns table (
  tenure_id uuid, tenure_number text, tenure_name text, tenure_type text, area_ha numeric,
  issue_date date, good_to_date date, owner_name text, label text, lon numeric, lat numeric,
  batch_claims bigint, batch_ha numeric, own_live_within_10km bigint,
  companies_within_10km jsonb, staked_12mo_within_10km jsonb
)
language sql stable security definer set search_path = public as $$
  with hits as (
    select distinct on (t.id) t.*, o.owner_name, w.label, w.id wid
    from tenures t
    join tenure_owners o on o.tenure_id = t.id
    join watched_holders w on w.active and o.owner_name ilike w.pattern
    where t.last_observed_at > now() - interval '3 days'
      and (t.issue_date >= p_since or t.created_at >= p_since)
      and not exists (select 1 from watched_holder_seen s where s.tenure_id = t.id)
  )
  select h.id, h.tenure_number, h.tenure_name, h.tenure_type, round(h.area_hectares, 1),
    h.issue_date, h.good_to_date, h.owner_name, h.label,
    round(st_x(st_centroid(h.geom))::numeric, 4), round(st_y(st_centroid(h.geom))::numeric, 4),
    (select count(*) from hits b where b.wid = h.wid and b.issue_date = h.issue_date),
    (select round(sum(b.area_hectares)) from hits b where b.wid = h.wid and b.issue_date = h.issue_date),
    (select count(*) from tenures n join tenure_owners no on no.tenure_id = n.id
      where no.owner_name ilike (select pattern from watched_holders where id = h.wid)
        and n.id <> h.id and n.last_observed_at > now() - interval '3 days'
        and st_dwithin(n.geom, h.geom, 0.1)),
    (select coalesce(jsonb_agg(x order by x.claims desc), '[]') from (
      select no.owner_name company, count(distinct n.id) claims, round(sum(n.area_hectares)) ha,
        bool_or(st_intersects(st_buffer(h.geom, 0.001), n.geom)) touching
      from tenures n join tenure_owners no on no.tenure_id = n.id
      where n.last_observed_at > now() - interval '3 days' and st_dwithin(n.geom, h.geom, 0.1)
        and lapse_watch_is_company(no.owner_name)
        and no.owner_name not ilike (select pattern from watched_holders where id = h.wid)
      group by 1) x),
    (select jsonb_build_object(
        'company_claims', count(*) filter (where lapse_watch_is_company(no.owner_name)),
        'individual_claims', count(*) filter (where not lapse_watch_is_company(no.owner_name)),
        'companies', coalesce(jsonb_agg(distinct no.owner_name) filter (where lapse_watch_is_company(no.owner_name)), '[]'))
      from tenures n join tenure_owners no on no.tenure_id = n.id
      where n.last_observed_at > now() - interval '3 days' and n.issue_date >= current_date - 365
        and st_dwithin(n.geom, h.geom, 0.1) and n.id <> h.id
        and no.owner_name not ilike (select pattern from watched_holders where id = h.wid))
  from hits h
  order by h.issue_date desc, h.tenure_number;
$$;
revoke all on function public.watched_holder_new_claims(date) from public, anon, authenticated;
grant execute on function public.watched_holder_new_claims(date) to service_role;

-- Mark claims as reported so they are not sent twice.
create or replace function public.watched_holder_mark_seen(p_ids uuid[])
returns integer language sql security definer set search_path = public as $$
  with ins as (
    insert into watched_holder_seen (tenure_id, watched_holder_id)
    select t.id, (select w.id from watched_holders w join tenure_owners o on o.owner_name ilike w.pattern
                  where o.tenure_id = t.id and w.active limit 1)
    from tenures t where t.id = any(p_ids)
    on conflict do nothing returning 1)
  select count(*)::int from ins;
$$;
revoke all on function public.watched_holder_mark_seen(uuid[]) from public, anon, authenticated;
grant execute on function public.watched_holder_mark_seen(uuid[]) to service_role;

-- Other jurisdictions. match_terms are substrings matched case-insensitively against each registry's
-- holder text (formats differ: "Jody Dahrouge - 100%", "SURNAME, GIVEN", ...).
alter table public.watched_holders add column if not exists match_terms text[] not null default '{}';

-- Claims already seen per jurisdiction (QC from qc_claims; SK/YT/NU/NL from the registries' ArcGIS
-- services, written by the daily routine). A claim not in this table is new.
create table if not exists public.watched_holder_external_seen (
  jurisdiction text not null,
  claim_id text not null,
  watched_holder_id bigint references public.watched_holders(id) on delete cascade,
  holder_text text,
  staked_on date,
  area_ha numeric,
  lon numeric,
  lat numeric,
  first_seen_at timestamptz not null default now(),
  reported_at timestamptz,
  primary key (jurisdiction, claim_id)
);
alter table public.watched_holder_external_seen enable row level security;
revoke all on public.watched_holder_external_seen from public, anon, authenticated;

-- Quebec: watched holders' claims in the weekly qc_claims copy that are not yet in the seen table.
-- Quebec titles run 3 years, so the staking date is estimated as good_to_date - 3 years.
create or replace function public.watched_holder_new_qc_claims()
returns table (claim_id text, holder_text text, label text, watched_holder_id bigint, area_ha numeric,
  good_to_date date, staked_est date, lon numeric, lat numeric)
language sql stable security definer set search_path = public as $$
  select q.tag_number, q.owner_name, w.label, w.id, round(q.area_hectares, 1), q.good_to_date,
    (q.good_to_date - interval '3 years')::date,
    round(st_x(st_centroid(q.geom))::numeric, 4), round(st_y(st_centroid(q.geom))::numeric, 4)
  from qc_claims q
  join watched_holders w on w.active and exists (select 1 from unnest(w.match_terms) m where q.owner_name ilike '%' || m || '%')
  where not exists (select 1 from watched_holder_external_seen s where s.jurisdiction = 'QC' and s.claim_id = q.tag_number)
  order by q.good_to_date desc;
$$;
revoke all on function public.watched_holder_new_qc_claims() from public, anon, authenticated;
grant execute on function public.watched_holder_new_qc_claims() to service_role;
