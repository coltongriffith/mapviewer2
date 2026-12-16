-- ============================================================
-- Agent and QGIS map saves use the editor's saved-map limit.
--
-- create_agent_project_and_share (20260918223000_agent_api_foundation.sql)
-- resolved the limit itself: unlimited only for plan = 'pro' or a protected
-- source. So plan = 'company' got the free limit of 2 and was refused with
-- PROJECT_LIMIT on POST /api/agent/v1/maps and POST /api/qgis/v1/open. It also
-- counted every project row, including trashed maps (deleted_at) and maps
-- owned by a workspace (org_id), which the editor does not count.
--
-- Now the limit comes from ws_personal_map_limit (as redefined in
-- 20261106110000_plan_resolution_consistency.sql) and the count matches
-- create_cloud_project: personal, non-trashed maps. Nothing else changes:
-- same advisory lock, share rate limit, error strings and grants.
--
-- Rollback: re-apply the function from 20260918223000_agent_api_foundation.sql.
-- ============================================================

create or replace function public.create_agent_project_and_share(
  p_user_id uuid,
  p_name text,
  p_payload jsonb,
  p_api_key_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer;
  v_count integer;
  v_project_id uuid;
  v_share_id text;
  v_features integer;
  v_recent integer;
begin
  if p_user_id is null or p_api_key_id is null then
    raise exception 'AGENT_INVALID_IDENTITY' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.agent_api_keys k
    where k.id = p_api_key_id
      and k.user_id = p_user_id
      and k.revoked_at is null
      and (k.expires_at is null or k.expires_at > now())
  ) then
    raise exception 'AGENT_KEY_INVALID' using errcode = '42501';
  end if;

  if p_name is null or char_length(btrim(p_name)) = 0 or char_length(p_name) > 200 then
    raise exception 'invalid project name' using errcode = '22023';
  end if;

  if p_payload is null
     or jsonb_typeof(p_payload) <> 'object'
     or not (p_payload ? 'layout' and p_payload ? 'layers')
     or pg_column_size(p_payload) > 2 * 1024 * 1024 then
    raise exception 'MAP_TOO_COMPLEX: invalid or oversized agent map payload' using errcode = 'P0001';
  end if;

  select coalesce(sum(jsonb_array_length(coalesce(l->'geojson'->'features', '[]'::jsonb))), 0)
  into v_features
  from jsonb_array_elements(coalesce(p_payload->'layers', '[]'::jsonb)) l
  where jsonb_typeof(coalesce(l->'geojson'->'features', '[]'::jsonb)) = 'array';

  if v_features > 50000 then
    raise exception 'MAP_TOO_COMPLEX: feature limit exceeded' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  -- The editor's resolution: Pro, Company and protected sources are unlimited.
  v_limit := public.ws_personal_map_limit(p_user_id);

  if v_limit is not null then
    -- Personal, non-trashed maps only, as create_cloud_project counts them.
    select count(*) into v_count
    from public.projects
    where user_id = p_user_id
      and org_id is null
      and deleted_at is null;
    if v_count >= v_limit then
      raise exception 'PROJECT_LIMIT: free plan allows % cloud projects', v_limit
        using errcode = 'P0001';
    end if;
  end if;

  select count(*) into v_recent
  from public.shared_maps
  where user_id = p_user_id
    and created_at > now() - interval '1 hour';

  if v_recent >= 60 then
    raise exception 'SHARE_RATE_LIMIT: too many agent shares created recently' using errcode = 'P0001';
  end if;

  insert into public.projects (user_id, name, payload, updated_at)
  values (p_user_id, btrim(p_name), p_payload, now())
  returning id into v_project_id;

  v_share_id := replace(gen_random_uuid()::text, '-', '');
  insert into public.shared_maps (id, state, user_id, creator_key, expires_at)
  values (v_share_id, p_payload, p_user_id, null, null);

  return jsonb_build_object(
    'project_id', v_project_id,
    'share_id', v_share_id
  );
end;
$$;

revoke all on function public.create_agent_project_and_share(uuid, text, jsonb, uuid) from public;
revoke execute on function public.create_agent_project_and_share(uuid, text, jsonb, uuid) from anon, authenticated;
grant execute on function public.create_agent_project_and_share(uuid, text, jsonb, uuid) to service_role;
