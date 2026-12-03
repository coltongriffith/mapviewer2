import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { urgencyBand, URGENCY_BANDS } from '../src/utils/tenureDates.js';
import { timelineModel } from '../src/components/tenure/DeadlineTimeline.jsx';
import { buildScheduleCsv } from '../src/utils/tenureCsv.js';

const NOW = new Date('2026-12-03T18:00:00Z');

describe('protected band', () => {
  it('is registered', () => {
    expect(URGENCY_BANDS.some((b) => b.id === 'protected' && b.label === 'Protected')).toBe(true);
  });
  it('protected past date -> protected', () => {
    expect(urgencyBand(-25, 'Good Standing', true).id).toBe('protected');
  });
  it('protected future date keeps the normal band', () => {
    expect(urgencyBand(20, 'Good Standing', true).id).toBe('urgent');
    expect(urgencyBand(400, 'Good Standing', true).id).toBe('ok');
  });
  it('unprotected past date -> expired', () => {
    expect(urgencyBand(-25, 'Good Standing', false).id).toBe('expired');
    expect(urgencyBand(-25, 'Good Standing').id).toBe('expired');
  });
  it('inactive status still wins', () => {
    expect(urgencyBand(-25, 'Cancelled', true).id).toBe('expired');
  });
});

describe('timeline overdue', () => {
  const row = (id, good_to_date, is_protected) => ({
    tenure: { id, tenure_number: id, tenure_name: id, good_to_date, status: null, is_protected },
  });
  it('excludes protected past-date claims from overdue', () => {
    const m = timelineModel([row('p', '2026-11-08', true), row('u', '2026-11-08', false)], NOW);
    expect(m.overdue.map((d) => d.row.tenure.id)).toEqual(['u']);
    expect(m.markers).toHaveLength(0);
  });
});

describe('CSV', () => {
  it('reports Protected as the urgency', () => {
    const csv = buildScheduleCsv([{ tenure: { tenure_number: '1', good_to_date: '2026-11-08', status: 'Good Standing', is_protected: true }, owners: [] }], { now: NOW });
    expect(csv).toContain('"Protected"');
  });
});

describe('20261203080000 migration', () => {
  const sql = readFileSync('supabase/migrations/20261203080000_tenure_protected_and_false_geometry_events.sql', 'utf8');
  it('adds the generated column', () => {
    expect(sql).toContain("generated always as ((raw_source_data->>'PROTECTED_IND') = 'Y') stored");
    expect(sql).toMatch(/add column if not exists is_protected boolean/);
  });
  it('excludes protected claims from the summary expired count', () => {
    expect(sql).toMatch(/'expired', count\(\*\) filter \(\s*where t\.good_to_date is not null and t\.good_to_date < v_today\s*and not coalesce\(t\.is_protected, false\)\)/);
  });
  it('deletes only the false geometry events', () => {
    expect(sql).toContain('delete from public.tenure_change_events e');
    expect(sql).toContain("e.event_type = 'GEOMETRY_CHANGED'");
    expect(sql).toContain("e.import_run_id = '1ee2c056-0aae-446b-ba62-27ee0cf8c86e'");
    expect(sql).toContain("(e.metadata->>'current_area') = (e.metadata->>'previous_area')");
  });
});
