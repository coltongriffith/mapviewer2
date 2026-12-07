import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  filterSessions, hasProblems, sessionPlace, sessionEntry, sessionActions, formatDuration,
} from '../src/components/admin/sessions';
import { parseTimelineDetail } from '../src/components/admin/timelineDetail';

const rows = [
  { session_id: 'a', problems: ['export failed'] },
  { session_id: 'b', problems: [] },
  { session_id: 'c' },
];

describe('sessions helpers', () => {
  it('filters to sessions with problems', () => {
    expect(filterSessions(rows, true).map((r) => r.session_id)).toEqual(['a']);
    expect(filterSessions(rows, false)).toHaveLength(3);
    expect(filterSessions(null, true)).toEqual([]);
    expect(hasProblems(rows[2])).toBe(false);
  });

  it('formats place, entry and actions', () => {
    expect(sessionPlace({ city: 'Toronto', country: 'CA', device: 'mobile' })).toEqual({ place: 'Toronto, CA', device: 'mobile' });
    expect(sessionPlace({}).place).toBe('Unknown');
    expect(sessionEntry({ entry_path: '/blog', utm_campaign: 'spring', utm_source: 'x' })).toEqual({ path: '/blog', tag: 'spring' });
    expect(sessionEntry({}).path).toBe('/');
    expect(sessionActions({ page_count: 1, searches: ['BC:x → 0 results', 'ON:y → 3 results'], exports_completed: 1, export_gates: 0, leads: 0 }))
      .toEqual(['1 page', '2 searches', '1 export']);
  });

  it('formats duration', () => {
    expect(formatDuration(0)).toBe('<1s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(125)).toBe('2m');
    expect(formatDuration(3900)).toBe('1h 5m');
  });

  it('splits product timeline props', () => {
    expect(parseTimelineDetail({ kind: 'product', detail: 'export failed · format=png, reason=oom' }))
      .toEqual({ text: 'export failed', props: [['format', 'png'], ['reason', 'oom']] });
    expect(parseTimelineDetail({ kind: 'search', detail: 'registry search · BC · "a · b=c"' }).props).toEqual([]);
    expect(parseTimelineDetail({ kind: 'product', detail: 'editor opened' })).toEqual({ text: 'editor opened', props: [] });
  });
});

describe('admin_recent_sessions migration', () => {
  const sql = readFileSync('supabase/migrations/20261203090000_admin_recent_sessions.sql', 'utf8');
  it('gates on is_admin, is definer with fixed search_path, never public', () => {
    expect(sql).toMatch(/security definer/i);
    expect(sql).toMatch(/set search_path = public, pg_catalog/);
    expect(sql).toMatch(/public\.is_admin\(\)/);
    expect(sql).toMatch(/revoke all on function public\.admin_recent_sessions\(int, int\) from anon, public/);
    const body = sql.slice(0, sql.indexOf('create or replace function public.admin_get_session_timeline'));
    expect(body.replace(/^--.*$/gm, '')).not.toMatch(/\.email\b/i);
  });
});
