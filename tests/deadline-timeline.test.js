import { describe, it, expect } from 'vitest';
import { timelineModel } from '../src/components/tenure/DeadlineTimeline.jsx';

const NOW = new Date('2026-12-03T18:00:00Z');
const row = (id, good_to_date, name = id) => ({ tenure: { id, tenure_number: id, tenure_name: name, good_to_date, status: null } });

describe('DeadlineTimeline model', () => {
  const rows = [
    row('a', '2026-11-28'), row('b', '2026-12-09'), row('c', '2026-12-10'),
    row('d', '2027-06-01'), row('e', '2028-03-27'), row('f', null),
  ];
  const m = timelineModel(rows, NOW);
  it('splits past, next 12 months, later and undated', () => {
    expect(m.overdue.map((d) => d.row.tenure.id)).toEqual(['a']);
    expect(m.markers.map((d) => d.row.tenure.id)).toEqual(['b', 'c', 'd']);
    expect(m.later).toHaveLength(1);
    expect(m.undated).toBe(1);
  });
  it('names the soonest upcoming claim as next', () => {
    expect(m.next.row.tenure.id).toBe('b');
    expect(m.next.days).toBe(6);
  });
  it('stacks markers that would overlap into separate lanes', () => {
    const [b, c] = m.markers;
    expect(b.lane).not.toBe(c.lane);
  });
  it('labels twelve month ticks inside the span', () => {
    expect(m.ticks.length).toBeGreaterThanOrEqual(11);
    expect(m.ticks[0].label).toBe('Jan');
    expect(m.ticks[0].year).toBe(2027);
  });
});
