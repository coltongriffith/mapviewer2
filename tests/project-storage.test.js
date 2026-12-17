import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  safeSetItem, saveProjectRecord, listProjects, saveDraft, loadDraft,
  getRecoveryInfo, exportRecoveryRecord, discardRecoveryRecord,
  migratePayload, STORAGE_SCHEMA_VERSION,
  draftStaleSince, resolveInitialWorkspace, DRAFT_OWNER_KEY, saveDraftPointer,
} from '../src/utils/projectStorage.js';

const PROJECTS_KEY = 'mapviewer.projects.v1';
const DRAFT_KEY = 'mapviewer.draft.v1';

beforeEach(() => {
  localStorage.clear();
});

function withFailingSetItem(error, fn) {
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = vi.fn(() => { throw error; });
  try { return fn(); } finally { Storage.prototype.setItem = original; }
}

describe('safeSetItem structured results', () => {
  it('reports success', () => {
    expect(safeSetItem('k', 'v')).toEqual({ ok: true });
    expect(localStorage.getItem('k')).toBe('v');
  });

  it('distinguishes quota exhaustion and fires the quota event', () => {
    const err = new DOMException('quota', 'QuotaExceededError');
    const events = [];
    const listener = () => events.push('quota');
    window.addEventListener('storage-quota-exceeded', listener);
    const result = withFailingSetItem(err, () => safeSetItem('k', 'v'));
    window.removeEventListener('storage-quota-exceeded', listener);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('quota');
    expect(events).toHaveLength(1);
  });

  it('distinguishes disabled storage', () => {
    const err = new DOMException('denied', 'SecurityError');
    const result = withFailingSetItem(err, () => safeSetItem('k', 'v'));
    expect(result).toMatchObject({ ok: false, reason: 'disabled' });
  });

  it('reports unknown storage errors', () => {
    const result = withFailingSetItem(new Error('weird'), () => safeSetItem('k', 'v'));
    expect(result).toMatchObject({ ok: false, reason: 'unknown', message: 'weird' });
  });
});

describe('project record round-trip and failure honesty', () => {
  it('saves and lists a project with a success result', () => {
    const saved = saveProjectRecord({ id: 'p1', name: 'Test', payload: { layers: [], layout: {} } });
    expect(saved.storage.ok).toBe(true);
    expect(listProjects().map((p) => p.id)).toEqual(['p1']);
  });

  it('a failed write reports ok:false so the UI cannot claim success', () => {
    const err = new DOMException('quota', 'QuotaExceededError');
    const saved = withFailingSetItem(err, () =>
      saveProjectRecord({ id: 'p1', name: 'Test', payload: { layers: [] } }));
    expect(saved.storage.ok).toBe(false);
    expect(listProjects()).toHaveLength(0);
  });

  it('serialization failures are reported, not thrown', () => {
    const circular = {}; circular.self = circular;
    const saved = saveProjectRecord({ id: 'p1', name: 'Test', payload: circular });
    expect(saved.storage).toMatchObject({ ok: false, reason: 'serialize' });
  });
});

describe('corrupted compressed records', () => {
  it('does not parse corrupted gz1: data as JSON, preserves the original, and keeps the app running', () => {
    const corrupt = 'gz1:!!!!not-actually-deflate!!!!';
    localStorage.setItem(PROJECTS_KEY, corrupt);
    // Read path: returns empty rather than crashing…
    expect(listProjects()).toEqual([]);
    // …and the original bytes are preserved under the recovery key.
    const info = getRecoveryInfo();
    expect(info).toHaveLength(1);
    expect(info[0].key).toBe(PROJECTS_KEY);
    expect(exportRecoveryRecord(PROJECTS_KEY)).toBe(corrupt);
  });

  it('the recovery copy is never overwritten by a second corruption', () => {
    localStorage.setItem(PROJECTS_KEY, 'gz1:first-corruption');
    listProjects();
    localStorage.setItem(PROJECTS_KEY, 'gz1:second-corruption');
    listProjects();
    expect(exportRecoveryRecord(PROJECTS_KEY)).toBe('gz1:first-corruption');
  });

  it('removal is manual and explicit only', () => {
    localStorage.setItem(DRAFT_KEY, 'gz1:corrupt-draft');
    expect(loadDraft()).toBeNull();
    expect(getRecoveryInfo()).toHaveLength(1);
    expect(discardRecoveryRecord(DRAFT_KEY)).toBe(true);
    expect(getRecoveryInfo()).toHaveLength(0);
  });
});

describe('schema versioning', () => {
  it('legacy unversioned records (bare array) still open', () => {
    // Simulates a pre-versioning store: bare array, uncompressed JSON.
    localStorage.setItem(PROJECTS_KEY, JSON.stringify([
      { id: 'old1', name: 'Legacy', updatedAt: '2025-01-01T00:00:00Z', payload: { layers: [], layout: { title: 'Legacy' } } },
    ]));
    const projects = listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0].payload.layout.title).toBe('Legacy');
  });

  it('legacy unversioned drafts still open', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      payload: { layers: [], layout: { title: 'Old draft' } }, projectId: null, projectName: 'Old draft',
    }));
    expect(loadDraft().payload.layout.title).toBe('Old draft');
  });

  it('new writes are stamped with the current schema version', () => {
    saveDraft({ payload: { layers: [] }, projectId: null, projectName: 'X' });
    const draft = loadDraft();
    expect(draft.schemaVersion).toBe(STORAGE_SCHEMA_VERSION);
  });

  it('migratePayload chains deterministically and rejects unknown versions', () => {
    const payload = { layers: [] };
    expect(migratePayload(payload, 0)).toEqual(payload);
    expect(() => migratePayload(payload, -3)).toThrow(/no migration/i);
  });
});

// docs/state-machines.md, ED-5: a restored draft carries the revision it was
// edited from, never the browser-wide revision another tab may have moved on.
describe('draft base revision', () => {
  it('restores the base revision stored with the draft, not the remembered one', async () => {
    const storage = await import('../src/utils/projectStorage');
    storage.saveDraft({ payload: { layers: [], layout: { title: 'B edits' } }, projectId: 'P', projectName: 'P', baseRevision: 5 });
    // Tab A saved revision 6 after tab B's draft was written.
    storage.rememberCloudRevision('P', 6);
    expect(storage.resolveInitialWorkspace({ layers: [] }).baseRevision).toBe(5);
  });

  it('a draft written before base revisions existed reports none, so the caller falls back', async () => {
    const storage = await import('../src/utils/projectStorage');
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ schemaVersion: STORAGE_SCHEMA_VERSION, payload: { layers: [] }, projectId: 'P' }));
    const ws = storage.resolveInitialWorkspace({ layers: [] });
    expect(ws.projectId).toBe('P');
    expect(ws.baseRevision).toBeUndefined();
  });

  it('a landed save moves the base of that project draft only', async () => {
    const storage = await import('../src/utils/projectStorage');
    storage.saveDraft({ payload: { layers: [], layout: { title: 'x' } }, projectId: 'P', projectName: 'P', baseRevision: 5 });
    storage.updateDraftBaseRevision('Q', 9);
    expect(storage.resolveInitialWorkspace({ layers: [] }).baseRevision).toBe(5);
    storage.updateDraftBaseRevision('P', 6);
    const ws = storage.resolveInitialWorkspace({ layers: [] });
    expect(ws.baseRevision).toBe(6);
    expect(ws.project.layout.title).toBe('x');
  });

  it('a local map has no base revision', async () => {
    const storage = await import('../src/utils/projectStorage');
    storage.saveDraft({ payload: { layers: [] }, projectId: null, projectName: 'x', baseRevision: 7 });
    expect(storage.resolveInitialWorkspace({ layers: [] }).baseRevision).toBeNull();
  });
});

describe('draft that fell behind (storage full)', () => {
  // Fails only the big draft write; the tiny marker write still succeeds.
  function withFailingDraftWrite(fn) {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = vi.fn(function (key, value) {
      if (key === DRAFT_KEY) throw new DOMException('quota', 'QuotaExceededError');
      return original.call(this, key, value);
    });
    try { return fn(); } finally { Storage.prototype.setItem = original; }
  }

  it('keeps the older draft, flags it, and clears the flag on the next good write', () => {
    saveDraft({ payload: { layers: [], v: 1 }, projectId: null, projectName: 'A' });
    expect(draftStaleSince()).toBeNull();

    const result = withFailingDraftWrite(() => saveDraft({ payload: { layers: [], v: 2 }, projectId: null, projectName: 'A' }));
    expect(result.ok).toBe(false);
    expect(loadDraft().payload.v).toBe(1);
    const since = draftStaleSince();
    expect(since).toBeTruthy();

    // A second failure keeps the time of the first.
    withFailingDraftWrite(() => saveDraft({ payload: { layers: [], v: 3 }, projectId: null, projectName: 'A' }));
    expect(draftStaleSince()).toBe(since);

    const ws = resolveInitialWorkspace({ layers: [] });
    expect(ws.project.v).toBe(1);
    expect(ws.staleSince).toBe(since);
    expect(ws.draftUpdatedAt).toBeTruthy();

    expect(saveDraft({ payload: { layers: [], v: 4 }, projectId: null, projectName: 'A' }).ok).toBe(true);
    expect(draftStaleSince()).toBeNull();
    expect(resolveInitialWorkspace({ layers: [] }).staleSince).toBeNull();
  });

  it('records which tab wrote the draft', () => {
    saveDraft({ payload: { layers: [] }, projectId: null, projectName: 'A', tabId: 'tab-1' });
    expect(localStorage.getItem(DRAFT_OWNER_KEY)).toBe('tab-1');
    saveDraft({ payload: { layers: [] }, projectId: null, projectName: 'A' });
    expect(localStorage.getItem(DRAFT_OWNER_KEY)).toBe('tab-1');
  });
});

describe('a saved local map is not stored twice', () => {
  // Pseudo-random padding, so compression can't shrink it.
  let seed = 7;
  const noise = Array.from({ length: 3000 }, () => { seed = (seed * 48271) % 2147483647; return String.fromCharCode(33 + (seed % 90)); }).join('');
  const bigMap = (v) => ({ layers: [], v, pad: noise });

  it('a draft pointer restores the saved record', () => {
    const saved = saveProjectRecord({ id: 'p1', name: 'Saved', payload: bigMap(1) });
    expect(saved.storage.ok).toBe(true);
    expect(saveDraftPointer({ localProjectId: 'p1', projectName: 'Saved' }).ok).toBe(true);
    expect(localStorage.getItem(DRAFT_KEY).length).toBeLessThan(400);
    const ws = resolveInitialWorkspace({ layers: [] });
    expect(ws.project.v).toBe(1);
    expect(ws.projectId).toBe('p1');
  });

  it('a pointer to a deleted record falls back to a new map', () => {
    saveDraftPointer({ localProjectId: 'gone', projectName: 'x' });
    expect(loadDraft()).toBeNull();
    expect(resolveInitialWorkspace({ layers: [], fallback: true }).project.fallback).toBe(true);
  });

  it('when the draft fills storage, saving drops it and points it at the record', () => {
    saveDraft({ payload: bigMap(1), projectId: null, projectName: 'Map' });
    // Room for one copy of the map, not two.
    const LIMIT = Math.round(localStorage.getItem(DRAFT_KEY).length * 1.6);
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = vi.fn(function (key, value) {
      let used = 0;
      for (let i = 0; i < this.length; i++) { const k = this.key(i); if (k !== key) used += this.getItem(k).length; }
      if (used + value.length > LIMIT) throw new DOMException('quota', 'QuotaExceededError');
      return original.call(this, key, value);
    });
    try {
      const without = saveProjectRecord({ id: 'p2', name: 'Map', payload: bigMap(1) });
      expect(without.storage.ok).toBe(false);
      expect(loadDraft().payload.v).toBe(1); // untouched

      const saved = saveProjectRecord({ id: 'p2', name: 'Map', payload: bigMap(1) }, { draftCanPoint: true });
      expect(saved.storage.ok).toBe(true);
    } finally { Storage.prototype.setItem = original; }
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    expect(draft.localRef).toBe('p2');
    expect(resolveInitialWorkspace({ layers: [] }).project.v).toBe(1);
  });

  it('puts the draft back when the record still does not fit', () => {
    saveDraft({ payload: bigMap(1), projectId: null, projectName: 'Map' });
    const before = localStorage.getItem(DRAFT_KEY);
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = vi.fn(function (key, value) {
      if (key === 'mapviewer.projects.v1') throw new DOMException('quota', 'QuotaExceededError');
      return original.call(this, key, value);
    });
    try {
      const saved = saveProjectRecord({ id: 'p3', name: 'Map', payload: bigMap(1) }, { draftCanPoint: true });
      expect(saved.storage.ok).toBe(false);
    } finally { Storage.prototype.setItem = original; }
    expect(localStorage.getItem(DRAFT_KEY)).toBe(before);
  });
});
