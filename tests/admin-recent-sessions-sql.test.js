// @vitest-environment node
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

let db;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated;
    create table public.page_views (session_id text, user_id uuid, city text, country text, device text, path text,
      utm_source text, utm_campaign text, referrer text, created_at timestamptz);
    create table public.live_pings (session_id text primary key, created_at timestamptz);
    create table public.product_events (session_id text, user_id uuid, event text, props jsonb, created_at timestamptz);
    create table public.search_events (session_id text, province text, query_text text, result_count int, outcome text, created_at timestamptz);
    create table public.export_events (session_id text, created_at timestamptz);
    create table public.error_events (session_id text, message text, occurred_at timestamptz);
    create table public.leads (session_id text, captured_at timestamptz);
    create function public.is_admin() returns boolean language sql as $$ select current_setting('test.admin', true) = 'yes' $$;
    create function public.admin_session_ids(p_start timestamptz, p_end timestamptz)
      returns table(session_id text) language sql as $$ select null::text where false $$;
  `);
  await db.exec(readFileSync('supabase/migrations/20261207120000_admin_recent_sessions_heartbeats.sql', 'utf8'));
}, 30000);

afterAll(async () => { await db?.close(); });

describe('admin_recent_sessions heartbeat recency', () => {
  it('uses the latest visible-page heartbeat for recency and duration', async () => {
    await db.exec("set test.admin = 'yes'");
    const { rows: fixtureRows } = await db.query(`
      with fixture as (
        select now() - interval '10 minutes' as page_at,
               now() - interval '5 minutes' as ping_at
      ),
      page_insert as (
        insert into public.page_views (session_id, path, created_at)
        select 'active', '/', page_at from fixture
      )
      insert into public.live_pings (session_id, created_at)
      select 'active', ping_at from fixture
      returning created_at
    `);

    const { rows } = await db.query("select * from public.admin_recent_sessions(90, 10) where session_id='active'");
    expect(rows).toHaveLength(1);
    expect(new Date(rows[0].last_seen).toISOString()).toBe(new Date(fixtureRows[0].created_at).toISOString());
    expect(rows[0].duration_s).toBe(300);
  });

  it('keeps the function admin-only and unavailable to anon', async () => {
    await db.exec("reset role; set test.admin = 'no'");
    const privilege = await db.query("select has_function_privilege('anon', 'public.admin_recent_sessions(int, int)', 'EXECUTE') as ok");
    expect(privilege.rows[0].ok).toBe(false);
    await db.exec('set role anon');
    await expect(db.query('select * from public.admin_recent_sessions(7, 10)')).rejects.toThrow();
    await db.exec('reset role');
  });
});
