// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 204 })));
vi.mock('../src/lib/supabase', () => ({
  supabase: { auth: { getSession: () => Promise.resolve({ data: { session: null } }) } },
}));
vi.mock('../src/utils/session', () => ({ getSessionId: () => 'sess_test_ga4' }));

const { trackEvent, trackEventOnce, trackSearch } = await import('../src/utils/track');

// The four GA4 events to mark as key events, sent through the gtag that
// /gtag-init.js loads. Only allowlisted parameters reach Google: never a
// project name or id, an email, or the search text.
describe('GA4 events', () => {
  const gtag = vi.fn();
  beforeEach(() => { gtag.mockReset(); window.gtag = gtag; });
  const sent = () => gtag.mock.calls.filter(([kind]) => kind === 'event').map(([, name, params]) => [name, params]);

  it('sends sign_up when a signup is recorded', () => {
    trackEvent('signup_completed', { utm_source: 'google', email: 'a@b.co' });
    expect(sent()).toEqual([['sign_up', { method: 'email' }]]);
  });

  it('sends map_export with the format and where it came from', () => {
    trackEvent('export_completed', { format: 'pdf', output_branding: 'none', entitlement_plan: 'pro' });
    trackEvent('export_completed', { format: 'png', source: 'shared_link', mapId: 'abc' });
    expect(sent()).toEqual([['map_export', { format: 'pdf', source: 'editor' }], ['map_export', { format: 'png', source: 'shared_link' }]]);
  });

  it('sends map_saved for a new and an updated account map, without its name or id', () => {
    trackEvent('project_created', { project_id: 'p1', name: 'Secret Project' });
    trackEventOnce('project_saved', 'p2', { project_id: 'p2', name: 'Secret Project' });
    expect(sent()).toEqual([['map_saved', { save_type: 'new' }], ['map_saved', { save_type: 'update' }]]);
    expect(JSON.stringify(sent())).not.toMatch(/Secret|p1|p2/);
  });

  it('sends claim_search without the search text', () => {
    trackSearch({ kind: 'registry', province: 'on', mode: 'company', query: 'Agnico Eagle', resultCount: 12, outcome: 'ok' });
    expect(sent()).toEqual([['claim_search', { search_kind: 'registry', province: 'on', mode: 'company', outcome: 'ok', result_count: 12 }]]);
  });

  it('sends nothing to GA4 for other events, and never throws without gtag', () => {
    trackEvent('editor_opened', {});
    expect(sent()).toEqual([]);
    delete window.gtag;
    expect(() => trackEvent('export_completed', { format: 'svg' })).not.toThrow();
  });
});
