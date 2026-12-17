// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc: (...a) => rpc(...a) } }));

const { HANDOFF_MAX_BYTES, stashSignupHandoff, handoffRedirectPath, captureHandoffToken, peekPendingHandoff, clearPendingHandoff, heldLocally, claimSignupHandoff, ackSignupHandoff, withHandoffLock } = await import('../src/utils/signupHandoff.js');

const TOKEN = '0be0f3d7-150d-48b6-b764-800b16ea7d9b';
const map = { layers: [{ id: 'claims' }], layout: { title: 'Zamida claim' } };

// Production, 24 Nov 2026: a visitor signed up from the export gate, the link
// opened in another browser, and the account started empty. The map now
// travels with the link.
describe('signup map handoff', () => {
  beforeEach(() => { rpc.mockReset(); localStorage.clear(); sessionStorage.clear(); });

  it('puts the stashed map token in the sign-in link', async () => {
    rpc.mockResolvedValue({ data: TOKEN, error: null });
    const token = await stashSignupHandoff({ email: 'a@b.co', payload: map, projectName: 'Zamida claim' });
    expect(rpc).toHaveBeenCalledWith('stash_signup_handoff', expect.objectContaining({ p_email: 'a@b.co', p_payload: map }));
    expect(handoffRedirectPath(token)).toBe(`/?intent=resume&handoff=${TOKEN}`);
  });

  it('sends a plain link when there is no map or the stash fails', async () => {
    expect(await stashSignupHandoff({ email: 'a@b.co', payload: { layers: [] } })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: null, error: { message: 'try again later' } });
    expect(await stashSignupHandoff({ email: 'a@b.co', payload: map })).toBeNull();
    expect(handoffRedirectPath(null)).toBe('/?intent=resume');
  });

  // Production, 9 Dec 2026: a ~30 MB map was sent to the 2 MB stash, waited out
  // the timeout and fell back to a plain link with nothing said or recorded.
  it('does not send a map the server would refuse, and says why', async () => {
    const big = { layers: [{ id: 'claims', geojson: 'x'.repeat(HANDOFF_MAX_BYTES) }] };
    const onFail = vi.fn();
    expect(await stashSignupHandoff({ email: 'a@b.co', payload: big, onFail })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    expect(onFail).toHaveBeenCalledWith('too_large', expect.any(Number));
  });

  it('reports a refused stash once, and nothing when it succeeds', async () => {
    const onFail = vi.fn();
    rpc.mockResolvedValue({ data: null, error: { message: 'try again later' } });
    await stashSignupHandoff({ email: 'a@b.co', payload: map, onFail });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail).toHaveBeenCalledWith('error', expect.any(Number));
    onFail.mockReset();
    rpc.mockResolvedValue({ data: TOKEN, error: null });
    await stashSignupHandoff({ email: 'a@b.co', payload: map, onFail });
    expect(onFail).not.toHaveBeenCalled();
  });

  it('keeps the token until the claim has an answer', () => {
    captureHandoffToken(new URLSearchParams(`intent=resume&handoff=${TOKEN}`));
    expect(peekPendingHandoff()).toEqual({ token: TOKEN });
    // A failed claim leaves it for the retry after a refresh.
    expect(peekPendingHandoff()).toEqual({ token: TOKEN });
    clearPendingHandoff(TOKEN);
    expect(peekPendingHandoff()).toBeNull();
  });

  it('skips the import only when this browser still holds the same map', () => {
    const mapA = { layers: [{ id: 'a1' }, { id: 'a2' }] };
    // A still open (edited: one more layer) → already kept.
    expect(heldLocally(mapA, [{ layers: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }] }])).toBe(true);
    // The visitor started map B: A must be imported.
    expect(heldLocally(mapA, [{ layers: [{ id: 'b1' }] }])).toBe(false);
    expect(heldLocally({ layers: [] }, [mapA])).toBe(false);
  });

  it('keeps the token across tabs until cleared', () => {
    captureHandoffToken(new URLSearchParams(`handoff=${TOKEN}`));
    sessionStorage.clear();
    expect(peekPendingHandoff()).toEqual({ token: TOKEN });
    clearPendingHandoff(TOKEN);
    expect(peekPendingHandoff()).toBeNull();
  });

  it('reads without deleting, and deletes only on acknowledgement', async () => {
    rpc.mockResolvedValue({ data: { payload: map, project_name: 'Zamida claim', extras: null }, error: null });
    await claimSignupHandoff(TOKEN);
    expect(rpc).toHaveBeenLastCalledWith('peek_signup_handoff', { p_token: TOKEN });
    rpc.mockResolvedValue({ data: true, error: null });
    await ackSignupHandoff(TOKEN);
    expect(rpc).toHaveBeenLastCalledWith('ack_signup_handoff', { p_token: TOKEN });
  });

  it('runs one handoff at a time', async () => {
    const order = [];
    const slow = withHandoffLock(async () => { order.push('a1'); await new Promise((r) => setTimeout(r, 20)); order.push('a2'); });
    const fast = withHandoffLock(async () => { order.push('b'); });
    await Promise.all([slow, fast]);
    expect(order).toEqual(['a1', 'a2', 'b']);
  });

  it('ignores a token that is not a uuid', () => {
    captureHandoffToken(new URLSearchParams("handoff=x');drop"));
    expect(peekPendingHandoff()).toBeNull();
  });

  it('tells a failed request apart from a map that is gone', async () => {
    rpc.mockResolvedValue({ data: { payload: map, project_name: 'Zamida claim', extras: { fullResPx: 2666 } }, error: null });
    expect(await claimSignupHandoff(TOKEN)).toEqual({ status: 'claimed', payload: map, projectName: 'Zamida claim', extras: { fullResPx: 2666 } });
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await claimSignupHandoff(TOKEN)).toEqual({ status: 'gone' });
    rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    expect(await claimSignupHandoff(TOKEN)).toEqual({ status: 'error' });
    rpc.mockRejectedValue(new Error('network'));
    expect(await claimSignupHandoff(TOKEN)).toEqual({ status: 'error' });
  });
});
