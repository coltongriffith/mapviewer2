import { describe, it, expect } from 'vitest';
import { looksGenerated, enquirySpamReason } from '../api/_lib/enquiry-spam.js';

describe('looksGenerated', () => {
  it('flags the real bot samples', () => {
    expect(looksGenerated('Bsqmdzpxn LLC', 'EzGYwgWfuURBgfbYO')).toBe(true);
    expect(looksGenerated('Kwtvbrhq LLC', 'qWeRtYuIoPaSdFgHj')).toBe(true);
  });

  it('keeps genuine enquiries', () => {
    const real = [
      ['Star Copper', 'Need a claims map for our Red Lake project by Friday'],
      ['Apex Critical Metals', 'Hello'],
      ['Northern Lights LLC', 'Looking for a 3D section of our drill holes'],
      ['Zimtu Capital', ''],
      ['Brynmawr LLC', 'Help'],
      ['Brynmawr LLC', 'Pricing'],
      ['Brynmawr LLC', 'Geochemistryheatmaps'],
      ['Bsqmdzpxn LLC', 'We want maps for the Kenora district program'],
      ['Star Copper', 'EzGYwgWfuURBgfbYO'],
      ['Acme Gold Corp', 'info@acmegold.com'],
    ];
    for (const [c, m] of real) expect(looksGenerated(c, m), `${c} / ${m}`).toBe(false);
  });
});

describe('enquirySpamReason', () => {
  const ok = { honeypot: '', elapsedMs: 20000, company: 'Star Copper', message: 'Need a claims map' };
  it('passes a normal submission', () => expect(enquirySpamReason(ok)).toBeNull());
  it('catches the honeypot', () => expect(enquirySpamReason({ ...ok, honeypot: 'x.com' })).toBe('honeypot'));
  it('catches fast or untimed submissions', () => {
    expect(enquirySpamReason({ ...ok, elapsedMs: 1200 })).toBe('too_fast');
    expect(enquirySpamReason({ ...ok, elapsedMs: undefined })).toBe('too_fast');
    expect(enquirySpamReason({ ...ok, elapsedMs: 3000 })).toBeNull();
  });
  it('catches generated text', () => {
    expect(enquirySpamReason({ ...ok, company: 'Bsqmdzpxn LLC', message: 'EzGYwgWfuURBgfbYO' })).toBe('generated');
  });
});
