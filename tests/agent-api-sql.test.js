import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/20260918223000_agent_api_foundation.sql'), 'utf8');

describe('agent API migration security contract', () => {
  it('keeps API credentials and run logs behind RLS', () => {
    expect(sql).toMatch(/alter table public\.agent_api_keys enable row level security/i);
    expect(sql).toMatch(/alter table public\.agent_runs enable row level security/i);
    expect(sql).toMatch(/revoke all on table public\.agent_api_keys from anon, authenticated/i);
  });

  it('restricts agent creation RPCs to service_role', () => {
    expect(sql).toMatch(/grant execute on function public\.create_agent_project_and_share\([^)]+\) to service_role/i);
    expect(sql).toMatch(/revoke execute on function public\.create_agent_project_and_share\([^)]+\) from anon, authenticated/i);
  });

  it('stores token hashes rather than plaintext API keys', () => {
    expect(sql).toMatch(/token_hash text not null unique/i);
    expect(sql).not.toMatch(/token_secret|plaintext_token/i);
  });
});

describe('agent map save uses the editor saved-map limit', () => {
  const dir = path.join(process.cwd(), 'supabase/migrations');
  const file = '20261216110000_agent_project_limit_matches_editor.sql';
  const fix = fs.readFileSync(path.join(dir, file), 'utf8');
  const fn = fix.slice(fix.indexOf('create or replace function'), fix.indexOf('\n$$;'));
  const definedIn = (name) => fs.readdirSync(dir).sort()
    .filter((f) => new RegExp(`create or replace function public\\.${name}\\(`, 'i').test(fs.readFileSync(path.join(dir, f), 'utf8')));

  it('is the last migration to define the function', () => {
    expect(definedIn('create_agent_project_and_share').at(-1)).toBe(file);
    expect(fn).toMatch(/create_agent_project_and_share\(\s*p_user_id uuid,\s*p_name text,\s*p_payload jsonb,\s*p_api_key_id uuid\s*\)/i);
  });

  it('gives the Company plan the unlimited limit through ws_personal_map_limit', () => {
    expect(fn).toMatch(/v_limit := public\.ws_personal_map_limit\(p_user_id\)/i);
    // No private plan rule left to drift from the editor's.
    expect(fn).not.toMatch(/user_plans|'pro'|'grandfathered'/i);

    const limitFile = definedIn('ws_personal_map_limit').at(-1);
    const limitSql = fs.readFileSync(path.join(dir, limitFile), 'utf8');
    const limitFn = limitSql.slice(limitSql.indexOf('create or replace function public.ws_personal_map_limit('));
    expect(limitFn.slice(0, limitFn.indexOf('$$;'))).toMatch(/in \('pro', 'company'\)/i);
  });

  it('counts only personal, non-trashed projects', () => {
    expect(fn).toMatch(/from public\.projects\s+where user_id = p_user_id\s+and org_id is null\s+and deleted_at is null;/i);
  });

  it('keeps the lock, rate limit, error strings and service_role grant', () => {
    expect(fn).toMatch(/pg_advisory_xact_lock\(hashtextextended\(p_user_id::text, 0\)\)/i);
    expect(fn).toMatch(/interval '1 hour'[\s\S]*v_recent >= 60/i);
    expect(fn).toMatch(/'PROJECT_LIMIT: free plan allows % cloud projects'/);
    expect(fn).toMatch(/'MAP_TOO_COMPLEX: feature limit exceeded'/);
    expect(fn).toMatch(/'SHARE_RATE_LIMIT: too many agent shares created recently'/);
    expect(fix).toMatch(/revoke execute on function public\.create_agent_project_and_share\(uuid, text, jsonb, uuid\) from anon, authenticated/i);
    expect(fix).toMatch(/grant execute on function public\.create_agent_project_and_share\(uuid, text, jsonb, uuid\) to service_role/i);
  });
});
