import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { runCloudMigration, readMigrationState, recordCloudMigrationSource } from '../src/utils/cloudMigration.js';

const USER = 'user-abc';
const proj = (id) => ({ id, name: `Project ${id}`, payload: { layers: [{}], layout: { title: id } } });

beforeEach(() => {
  localStorage.clear();
});

describe('local → cloud migration reliability', () => {
  it('one of three fails: the two successes are recorded, completion is NOT', async () => {
    const upload = vi.fn(async ({ name }) => {
      if (name === 'Project p2') throw new Error('network blip');
      return `cloud-${name}`;
    });
    const result = await runCloudMigration({
      userId: USER,
      localProjects: [proj('p1'), proj('p2'), proj('p3')],
      draft: null,
      uploadProject: upload,
    });
    expect(result).toMatchObject({ migrated: 2, failed: 1, complete: false });
    const state = readMigrationState(USER);
    expect(state.done).toBe(false);
    expect(state.projects.p1.status).toBe('done');
    expect(state.projects.p2.status).toBe('failed');
    expect(state.projects.p3.status).toBe('done');
  });

  // Production, 9 Dec 2026: a ~30 MB anonymous map hit create_cloud_project's
  // 8 MB limit and the user was told it "will retry", which it never can.
  it('counts maps the server refuses as too large apart from other failures', async () => {
    const upload = vi.fn(async ({ name }) => {
      if (name === 'Project big') throw new Error('project payload too large');
      if (name === 'Project p2') throw new Error('network blip');
      return `cloud-${name}`;
    });
    const result = await runCloudMigration({ userId: USER, localProjects: [proj('big'), proj('p2')], draft: null, uploadProject: upload });
    expect(result).toMatchObject({ migrated: 0, failed: 2, tooLarge: 1, complete: false });
  });

  it('on retry, the two successes are NOT duplicated and the failed one retries', async () => {
    const firstUpload = vi.fn(async ({ name }) => {
      if (name === 'Project p2') throw new Error('network blip');
      return `cloud-${name}`;
    });
    await runCloudMigration({ userId: USER, localProjects: [proj('p1'), proj('p2'), proj('p3')], draft: null, uploadProject: firstUpload });

    const secondUpload = vi.fn(async ({ name }) => `cloud-${name}`);
    const retry = await runCloudMigration({ userId: USER, localProjects: [proj('p1'), proj('p2'), proj('p3')], draft: null, uploadProject: secondUpload });

    expect(secondUpload).toHaveBeenCalledTimes(1);                    // ONLY p2
    expect(secondUpload.mock.calls[0][0].name).toBe('Project p2');
    expect(retry).toMatchObject({ migrated: 1, failed: 0, skipped: 2, complete: true });
  });

  it('completion is recorded only after all three succeed, then later runs no-op', async () => {
    const upload = vi.fn(async ({ name }) => `cloud-${name}`);
    const result = await runCloudMigration({ userId: USER, localProjects: [proj('p1'), proj('p2'), proj('p3')], draft: null, uploadProject: upload });
    expect(result.complete).toBe(true);
    expect(readMigrationState(USER).done).toBe(true);

    const again = await runCloudMigration({ userId: USER, localProjects: [proj('p1')], draft: null, uploadProject: upload });
    expect(again).toMatchObject({ attempted: 0, complete: true });
    expect(upload).toHaveBeenCalledTimes(3);
  });

  it('a crash mid-run (state persisted per job) does not re-upload completed projects', async () => {
    // First run "crashes" after p1 by throwing from p2 AND we simulate the tab
    // dying by never reading the result — the per-job persisted state is what
    // the next session sees.
    const upload1 = vi.fn(async ({ name }) => {
      if (name !== 'Project p1') throw new Error('tab closed');
      return 'cloud-p1';
    });
    await runCloudMigration({ userId: USER, localProjects: [proj('p1'), proj('p2')], draft: null, uploadProject: upload1 });

    const upload2 = vi.fn(async () => 'cloud-p2');
    await runCloudMigration({ userId: USER, localProjects: [proj('p1'), proj('p2')], draft: null, uploadProject: upload2 });
    expect(upload2).toHaveBeenCalledTimes(1); // p1 never re-uploaded
  });

  it('users migrated under the legacy single flag are treated as complete (no duplicates)', async () => {
    localStorage.setItem(`em_migrated_${USER}`, '1');
    const upload = vi.fn();
    const result = await runCloudMigration({ userId: USER, localProjects: [proj('p1')], draft: null, uploadProject: upload });
    expect(upload).not.toHaveBeenCalled();
    expect(result.complete).toBe(true);
  });

  it('an unsaved draft with content migrates once under a stable key', async () => {
    const upload = vi.fn(async () => 'cloud-draft');
    const draft = { payload: { layers: [{}], layout: { title: 'WIP' } }, projectId: null };
    await runCloudMigration({ userId: USER, localProjects: [], draft, uploadProject: upload });
    const second = await runCloudMigration({ userId: USER, localProjects: [], draft, uploadProject: upload });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(second.skipped).toBe(0); // done → whole run short-circuits as complete
    expect(second.complete).toBe(true);
  });

  it('does not duplicate a source already saved by the signup handoff', async () => {
    recordCloudMigrationSource(USER, 'draft', 'cloud-handoff');
    const upload = vi.fn();
    const draft = { payload: { layers: [{}], layout: { title: 'WIP' } }, projectId: null };
    const result = await runCloudMigration({ userId: USER, localProjects: [], draft, uploadProject: upload });
    expect(upload).not.toHaveBeenCalled();
    expect(result).toMatchObject({ migrated: 0, skipped: 1, complete: true });
  });

  it("reports where each map landed, so the open one can be re-pointed instead of duplicated", async () => {
    // saveCloudProject resolves {id, revision}; recording that object as the
    // cloudId is what the editor used to get back.
    const upload = vi.fn(async ({ name }) => ({ id: `cloud-${name}`, revision: 1 }));
    const draft = { payload: { layers: [{}], layout: { title: 'WIP' } }, projectId: null };
    const result = await runCloudMigration({ userId: USER, localProjects: [proj('p1')], draft, uploadProject: upload });
    expect(result.uploaded).toEqual({ p1: { id: 'cloud-Project p1', revision: 1 }, draft: { id: 'cloud-WIP', revision: 1 } });
    expect(readMigrationState(USER).projects.p1.cloudId).toBe('cloud-Project p1');
  });
});

// docs/state-machines.md, ED-6.
describe('migration passes are bounded but complete', () => {
  it('uploads at most maxUploads per pass and finishes the rest on the next pass', async () => {
    const { runCloudMigration } = await import('../src/utils/cloudMigration');
    const projects = Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, name: `Map ${i}`, payload: { layers: [] } }));
    let n = 0;
    const uploadProject = async () => ({ id: `c${n++}` });
    const first = await runCloudMigration({ userId: 'u-many', localProjects: projects, draft: null, uploadProject, maxUploads: 10 });
    expect(first.migrated).toBe(10);
    expect(first.complete).toBe(false);
    const second = await runCloudMigration({ userId: 'u-many', localProjects: projects, draft: null, uploadProject, maxUploads: 10 });
    expect(second.migrated).toBe(3);
    expect(second.complete).toBe(true);
    expect(n).toBe(13);
  });

  it('a second tab skips the pass while one is running', async () => {
    const { runCloudMigrationExclusive } = await import('../src/utils/cloudMigration');
    const held = new Set();
    const original = navigator.locks;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (name, opts, fn) => {
      if (held.has(name)) return fn(null);
      held.add(name);
      try { return await fn({ name }); } finally { held.delete(name); }
    } } });
    try {
      let release; const gate = new Promise((r) => { release = r; });
      let uploads = 0;
      const uploadProject = async () => { uploads += 1; await gate; return { id: 'c' }; };
      const opts = { userId: 'u-tabs', localProjects: [{ id: 'a', name: 'A', payload: { layers: [] } }], draft: null, uploadProject };
      const tabA = runCloudMigrationExclusive(opts);
      const tabB = await runCloudMigrationExclusive(opts);
      expect(tabB.busy).toBe(true);
      release();
      await tabA;
      expect(uploads).toBe(1);
    } finally {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: original });
    }
  });
});

// docs/state-machines.md, ED-8.
describe('the plan limit stops a pass and backs off', () => {
  const projects = Array.from({ length: 4 }, (_, i) => ({ id: `m${i}`, name: `Map ${i}`, payload: { layers: [] } }));
  const limit = () => Object.assign(new Error('The free plan saves up to 2 cloud projects'), { code: 'PROJECT_LIMIT' });

  it('stops at the first limit refusal and skips uploads on the next sign-ins', async () => {
    const { runCloudMigration } = await import('../src/utils/cloudMigration');
    let calls = 0;
    const uploadProject = async () => { calls += 1; if (calls > 2) throw limit(); return { id: `c${calls}` }; };
    const t0 = Date.parse('2026-11-06T12:00:00Z');
    const first = await runCloudMigration({ userId: 'u-limit', localProjects: projects, draft: null, uploadProject, now: t0 });
    expect([first.migrated, first.failed, calls]).toEqual([2, 1, 3]);
    const next = await runCloudMigration({ userId: 'u-limit', localProjects: projects, draft: null, uploadProject, now: t0 + 86_400_000 });
    expect(calls).toBe(3);
    expect(next.complete).toBe(false);
  });

  it('retries after the back-off, or at once on an unlimited plan', async () => {
    const { runCloudMigration } = await import('../src/utils/cloudMigration');
    let calls = 0;
    const t0 = Date.parse('2026-11-06T12:00:00Z');
    await runCloudMigration({ userId: 'u-up', localProjects: projects, draft: null, now: t0,
      uploadProject: async () => { calls += 1; if (calls > 1) throw limit(); return { id: 'c1' }; } });
    const upgraded = await runCloudMigration({ userId: 'u-up', localProjects: projects, draft: null, now: t0 + 1000, unlimited: true,
      uploadProject: async () => ({ id: `u${++calls}` }) });
    expect(upgraded.complete).toBe(true);
  });
});


describe('the editor starts migration with resolved entitlements', () => {
  it('waits for the plan and reruns when the tier changes', () => {
    const source = readFileSync('src/App.jsx', 'utf8');
    const start = source.indexOf('// Local → cloud migration on sign-in');
    const end = source.indexOf('// Funnel: editor_opened', start);
    const effect = source.slice(start, end);

    expect(effect).toContain('if (!user || !supabase || !planReady) return;');
    expect(effect).toContain('}, [user?.id, planReady, tier]);');
  });
});
