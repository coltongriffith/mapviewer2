import { describe, it, expect, vi, beforeEach } from 'vitest';

const getUser = vi.fn();
vi.mock('../src/lib/supabase', () => ({ supabase: { auth: { getUser: (...a) => getUser(...a) } } }));

const { listCloudProjects } = await import('../src/utils/cloudStorage.js');

// Offline, auth.getUser fails with a fetch error and no user. A signed-in
// user's autosave used to report "Not authenticated".
describe('cloud storage auth guard', () => {
  beforeEach(() => getUser.mockReset());

  it('reports a network failure, not "Not authenticated"', async () => {
    const err = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 });
    getUser.mockResolvedValue({ data: { user: null }, error: err });
    await expect(listCloudProjects()).rejects.toThrow('Failed to fetch');
  });

  it('says "You are offline" when the browser knows it is', async () => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    getUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error('Failed to fetch'), { status: 0 }) });
    await expect(listCloudProjects()).rejects.toThrow('You are offline');
    spy.mockRestore();
  });

  it('still reports a signed-out user as not authenticated', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError', status: 400 }) });
    await expect(listCloudProjects()).rejects.toThrow('Not authenticated');
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(listCloudProjects()).rejects.toThrow('Not authenticated');
  });
});
