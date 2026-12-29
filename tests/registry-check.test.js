import { describe, expect, it, vi } from 'vitest';
import { buildEmail, checkAll, probe } from '../scripts/registry-check.mjs';

const reply = (body, status = 200) => async () => ({ ok: status < 300, status, json: async () => body });
const claims = { features: [{}] };
const NOW = Date.parse('2026-12-30T12:00:00Z');
const results = (over = {}) => ['on', 'bc'].map((id) => ({ id, name: { on: 'Ontario', bc: 'British Columbia' }[id], state: over[id] || 'ok', detail: '' }));
const prior = (states, hoursAgo = 1) => ({ states, emailedAt: new Date(NOW - hoursAgo * 3600000).toISOString() });

describe('probe', () => {
  it('counts an error, an empty answer and an unreachable site as down', async () => {
    expect(await probe('/x', reply({ error: 'registry is down' }, 502))).toEqual({ state: 'down', detail: 'registry is down' });
    expect((await probe('/x', reply({ features: [] }))).state).toBe('down');
    expect((await probe('/x', async () => { throw new TypeError('fetch failed'); })).state).toBe('down');
  });
  it('tells a saved copy from the live registry', async () => {
    expect((await probe('/x', reply(claims))).state).toBe('ok');
    expect(await probe('/x', reply({ ...claims, meta: { mirrorStale: true, mirrorRetrievedAt: '2027-01-02' } }))).toMatchObject({ state: 'copy', detail: expect.stringContaining('2027-01-02') });
  });
});

describe('checkAll', () => {
  const registries = [{ id: 'on', name: 'Ontario', paths: ['/a', '/b'] }];
  it('tries a failure again before calling it down', async () => {
    const pause = vi.fn(async () => {});
    let n = 0;
    const flaky = async () => (n++ === 0 ? reply({}, 502)() : reply(claims)());
    expect((await checkAll({ registries, fetchImpl: flaky, pause }))[0].state).toBe('ok');
    expect(pause).toHaveBeenCalledTimes(1);
  });
  it('is down when only one of its searches fails', async () => {
    const half = async (url) => (url.endsWith('/b') ? reply({}, 502)() : reply(claims)());
    expect((await checkAll({ registries, fetchImpl: half, pause: async () => {} }))[0].state).toBe('down');
  });
});

describe('buildEmail', () => {
  it('writes when a registry goes down and when it comes back, not in between', () => {
    expect(buildEmail(results({ on: 'down' }), prior({ on: 'ok', bc: 'ok' }), NOW).subject).toBe('Claims search: Ontario down');
    expect(buildEmail(results({ on: 'down' }), prior({ on: 'down', bc: 'ok' }), NOW)).toBeNull();
    expect(buildEmail(results(), prior({ on: 'down', bc: 'ok' }), NOW).subject).toBe('Claims search: Ontario working again');
    expect(buildEmail(results({ on: 'copy' }), prior({ on: 'down', bc: 'ok' }), NOW).subject).toBe('Claims search: Ontario on saved copy');
  });
  it('writes on the first run and weekly, good or bad', () => {
    expect(buildEmail(results(), null, NOW).subject).toMatch(/all 2 registries working/);
    expect(buildEmail(results(), prior({ on: 'ok', bc: 'ok' }, 167), NOW).subject).toMatch(/all 2/);
    expect(buildEmail(results({ on: 'down' }), prior({ on: 'down', bc: 'ok' }, 168), NOW).subject).toMatch(/1 of 2 registries not working/);
    expect(buildEmail(results(), prior({ on: 'ok', bc: 'ok' }, 100), NOW)).toBeNull();
  });
});
