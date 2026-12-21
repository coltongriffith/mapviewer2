import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const updateUser = vi.fn(async () => ({ data: {}, error: null }));
vi.mock('../src/lib/supabase', () => ({ supabase: { auth: { updateUser } } }));

const {
  queueFreeVectorExport, loadFreeVectorExport, clearFreeVectorExport, freeVectorUsed, markFreeVectorUsed,
  vectorGateMode, FREE_VECTOR_USED_KEY,
} = await import('../src/utils/freeVectorExport.js');

const DAY = 24 * 60 * 60 * 1000;
beforeEach(() => localStorage.clear());

describe('pending free vector export', () => {
  it('survives the email round trip for a week', () => {
    expect(queueFreeVectorExport({ format: 'pdf' }, 1_000)).toBe(true);
    expect(loadFreeVectorExport(1_000 + 6 * DAY)).toEqual({ format: 'pdf', at: 1_000 });
    expect(loadFreeVectorExport(1_000 + 8 * DAY)).toBeNull();
  });

  it('only holds vector formats, and is gone once cleared', () => {
    expect(queueFreeVectorExport({ format: 'png' })).toBe(false);
    expect(loadFreeVectorExport()).toBeNull();
    queueFreeVectorExport({ format: 'svg' });
    clearFreeVectorExport();
    expect(loadFreeVectorExport()).toBeNull();
    localStorage.setItem('mapviewer.pendingFreeVectorExport.v1', '{not json');
    expect(loadFreeVectorExport()).toBeNull();
  });
});

describe('the account\'s one free vector export', () => {
  it('is spent once the account records it', () => {
    expect(freeVectorUsed(null)).toBe(false);
    expect(freeVectorUsed({ user_metadata: {} })).toBe(false);
    expect(freeVectorUsed({ user_metadata: { [FREE_VECTOR_USED_KEY]: '2026-12-16T00:00:00.000Z' } })).toBe(true);
  });

  it('is recorded on the account, not in the browser', async () => {
    await markFreeVectorUsed(new Date('2026-12-16T12:00:00Z'));
    expect(updateUser).toHaveBeenCalledWith({ data: { em_free_vector_export_at: '2026-12-16T12:00:00.000Z' } });
  });

  it('picks the gate: email when anonymous, credit once, then Pro', () => {
    expect(vectorGateMode({ format: 'svg', user: null })).toBe('email');
    expect(vectorGateMode({ format: 'pdf', user: { user_metadata: {} } })).toBe('credit');
    expect(vectorGateMode({ format: 'svg_ai', user: { user_metadata: { [FREE_VECTOR_USED_KEY]: 'x' } } })).toBe('pro');
    expect(vectorGateMode({ format: 'png', user: null })).toBe('pro');
  });
});

describe('editor wiring', () => {
  const app = readFileSync('src/App.jsx', 'utf8');
  it('counts an actual format upgrade prompt, not the free vector offer', () => {
    const branch = app.indexOf("if (!canExportFormat(entitlements, format === 'layers' ? 'png' : format))");
    const offer = app.indexOf('setFreeVectorOffer({ mode: vectorMode, format })', branch);
    const offerReturn = app.indexOf('return;', offer);
    const gate = app.indexOf("trackEvent('pro_gate_shown', { feature: 'export_format'", branch);
    const upgrade = app.indexOf("setUpgradeReason('export')", branch);
    expect(branch).toBeGreaterThan(0);
    expect(offer).toBeGreaterThan(branch);
    expect(offerReturn).toBeGreaterThan(offer);
    expect(gate).toBeGreaterThan(offerReturn);
    expect(upgrade).toBeGreaterThan(gate);
  });
  it('counts a resolution gate only after the free full-resolution offer is unavailable', () => {
    const offer = app.indexOf('setFullResOffer({ mode: user ? \'credit\' : \'email\'');
    const resolutionBranch = app.indexOf('} else if (resolutionClamped && !api) {', offer);
    const upgrade = app.indexOf("setUpgradeReason('export_resolution')", resolutionBranch);
    const gate = app.indexOf("trackEvent('pro_gate_shown', {", upgrade);
    expect(offer).toBeGreaterThan(0);
    expect(resolutionBranch).toBeGreaterThan(offer);
    expect(upgrade).toBeGreaterThan(resolutionBranch);
    expect(gate).toBeGreaterThan(upgrade);
  });
  it('refuses a vector render without the plan or an unspent free export', () => {
    expect(app).toContain('is a Pro format.');
    expect(app).toMatch(/spendingVector = Boolean\(freeVector\)[\s\S]{0,200}!freeVectorUsed\(user\)/);
  });
  it('tracks the offer events the server accepts', () => {
    const track = readFileSync('api/track.js', 'utf8');
    for (const e of ['free_vector_offer_shown', 'free_vector_offer_sent', 'free_vector_export_completed']) expect(track).toContain(`'${e}'`);
  });
});
