import { describe, expect, it } from 'vitest';
import { qcArchiveLabel, qcDatePassed, qcRecordedDate } from '../src/utils/qcRegistryStatus.js';

describe('Québec recorded date versus status', () => {
  const q = { TAG_NUMBER: 2588331, STATUS: 'Active', GOOD_TO_DATE: '2026-11-21' };
  it('flags both audited active/archive date discrepancies without asserting expiry', () => {
    for (const id of [2588331, 2588332]) {
      const properties = { ...q, TAG_NUMBER: id };
      expect(qcDatePassed(properties, '2026-12-22')).toBe(true);
      expect(qcRecordedDate(properties, '2026-12-22')).toBe('recorded expiry date: 2026-11-21 (verify current status)');
      expect(properties.STATUS).toBe('Active');
    }
  });
  it('does not flag today, a future date or missing data as past', () => {
    expect(qcDatePassed(q, '2026-11-21')).toBe(false);
    expect(qcDatePassed(q, '2026-11-20')).toBe(false);
    expect(qcDatePassed({}, '2026-12-22')).toBe(false);
  });
  it('only displays the archive retrieval date when it is present and uniform', () => {
    const item = (date) => ({ properties: { SOURCE_ARCHIVE_RETRIEVED: date } });
    expect(qcArchiveLabel([item('2026-12-21'), item('2026-12-21')])).toContain('archive fetched 2026-12-21');
    for (const set of [[], [item()], [item('2026-12-21'), item('2026-12-14')]]) {
      expect(qcArchiveLabel(set)).toContain('retrieval date unavailable or mixed');
    }
  });
});

describe('Québec title co-owner archive provenance', () => {
  const row = (fields={}) => ({ type:'Feature', geometry:null,properties:{TAG_NUMBER:'2588331',OWNER_NAME:'Holder A',STATUS:'Active',GOOD_TO_DATE:'2026-11-21',SOURCE_ARCHIVE_RETRIEVED:'2026-12-22',...fields}});
  const merged = async (...rows) => {
    const { mergeQcCoOwners } = await import('../api/claims.js');
    return mergeQcCoOwners({ features:rows, meta:{} }).features;
  };
  it('retains precise retrieval only for co-owner rows with the same date', async()=>{
    const [f] = await merged(row(),row({OWNER_NAME:'Holder B'}));
    expect(f.properties).toMatchObject({SOURCE_ARCHIVE_RETRIEVED:'2026-12-22',STATUS:'Active',GOOD_TO_DATE:'2026-11-21',OWNERS:['Holder A','Holder B']});
    expect(qcArchiveLabel([f])).toContain('archive fetched 2026-12-22');
  });
  it.each(['2026-12-21',undefined,null])('never restores precise date after a conflicting/missing co-owner date %s', async (date)=>{
    for(const rows of [
      [row(),row({SOURCE_ARCHIVE_RETRIEVED:date}),row()],
      [row({SOURCE_ARCHIVE_RETRIEVED:date}),row(),row()],
    ]) {
      const [f] = await merged(...rows);
      expect(f.properties.SOURCE_ARCHIVE_RETRIEVED).toBeUndefined();
      expect(qcArchiveLabel([f])).toContain('retrieval date unavailable or mixed');
    }
  });
  it('retains all status and expiry observations and refuses a single value when rows disagree',async()=>{
    const [f] = await merged(row(),row({STATUS:'Inactive',GOOD_TO_DATE:undefined,OWNER_NAME:'Holder B'}),row({STATUS:'Active',GOOD_TO_DATE:'2026-12-24'}));
    expect(f.properties.STATUS).toBeUndefined();
    expect(f.properties.GOOD_TO_DATE).toBeUndefined();
    expect(f.properties.QC_ARCHIVE_STATUSES).toEqual(['Active','Inactive']);
    expect(f.properties.QC_RECORDED_DATES).toEqual(['2026-11-21',null,'2026-12-24']);
    const { qcArchiveStatus } = await import('../src/utils/qcRegistryStatus.js');
    expect(qcArchiveStatus(f.properties)).toContain('Active / Inactive (conflicting archive rows');
    expect(qcRecordedDate(f.properties)).toContain('2026-11-21 / unavailable / 2026-12-24');
    expect(qcDatePassed(f.properties,'2026-12-22')).toBe(false);
  });
});
