// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

let db;

const original = readFileSync('supabase/migrations/20261124120000_signup_map_handoff.sql', 'utf8');
const restrictClaim = readFileSync('supabase/migrations/20261130110504_restrict_signup_handoff_claim.sql', 'utf8');

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  await db.exec(original);
  await db.exec(restrictClaim);
}, 30000);

afterAll(async () => { await db?.close(); });

describe('signup handoff SQL access', () => {
  it('keeps anonymous stash available but requires authentication to claim', async () => {
    const { rows: [privileges] } = await db.query(`select
      has_function_privilege('anon', 'public.stash_signup_handoff(text,jsonb,text,jsonb)', 'execute') anon_stash,
      has_function_privilege('anon', 'public.claim_signup_handoff(uuid)', 'execute') anon_claim,
      has_function_privilege('authenticated', 'public.claim_signup_handoff(uuid)', 'execute') auth_claim`);
    expect(privileges).toEqual({ anon_stash: true, anon_claim: false, auth_claim: true });
  });

  it('keeps the payload table private with RLS enabled', async () => {
    const { rows: [access] } = await db.query(`select
      c.relrowsecurity rls,
      has_table_privilege('anon', 'public.signup_handoffs', 'select') anon_select,
      has_table_privilege('authenticated', 'public.signup_handoffs', 'select') auth_select
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'signup_handoffs'`);
    expect(access).toEqual({ rls: true, anon_select: false, auth_select: false });
  });
});
