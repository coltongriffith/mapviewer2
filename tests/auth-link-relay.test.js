import { describe, it, expect, vi } from 'vitest';
import { isUnreachable, sendLinkViaServer } from '../src/utils/authLinkRelay.js';
import { safeRedirect, validEmail, boundedAttribution } from '../api/_lib/auth-link.js';

describe('isUnreachable', () => {
  it('treats fetch failures and 5xx as unreachable', () => {
    expect(isUnreachable({ name: 'AuthRetryableFetchError', status: 0 })).toBe(true);
    expect(isUnreachable({ name: 'AuthUnknownError' })).toBe(true);
    expect(isUnreachable({ status: 503 })).toBe(true);
  });
  it('leaves real refusals alone (rate limit, bad email)', () => {
    expect(isUnreachable({ name: 'AuthApiError', status: 429, code: 'over_email_send_rate_limit' })).toBe(false);
    expect(isUnreachable({ name: 'AuthApiError', status: 400 })).toBe(false);
    expect(isUnreachable(null)).toBe(false);
  });
});

describe('sendLinkViaServer', () => {
  it('posts to the relay and reports success', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await expect(sendLinkViaServer({ email: 'a@b.co', redirectTo: 'https://www.explorationmaps.com/' }, fetchImpl)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledWith('/api/auth-link', expect.objectContaining({ method: 'POST' }));
  });
  it('returns the server code on failure and never throws', async () => {
    const bad = vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({ code: 'over_email_send_rate_limit' }) });
    await expect(sendLinkViaServer({ email: 'a@b.co' }, bad)).resolves.toEqual({ ok: false, code: 'over_email_send_rate_limit' });
    const down = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(sendLinkViaServer({ email: 'a@b.co' }, down)).resolves.toEqual({ ok: false, code: 'relay_unreachable' });
  });
});

describe('api/auth-link guards', () => {
  it('only redirects back to this site', () => {
    expect(safeRedirect('https://www.explorationmaps.com/?intent=resume')).toBe('https://www.explorationmaps.com/?intent=resume');
    expect(safeRedirect('https://evil.example/?x')).toBeNull();
    expect(safeRedirect('http://www.explorationmaps.com/')).toBeNull();
    expect(safeRedirect('javascript:alert(1)')).toBeNull();
  });
  it('validates email and bounds metadata', () => {
    expect(validEmail(' Someone@Example.com ')).toBe('someone@example.com');
    expect(validEmail('not-an-email')).toBeNull();
    expect(boundedAttribution({ em_acquisition: { utm_source: 'blog' }, role: 'admin' })).toEqual({ em_acquisition: { utm_source: 'blog' } });
    expect(boundedAttribution({ em_acquisition: { x: 'y'.repeat(2000) } })).toEqual({});
  });
});
