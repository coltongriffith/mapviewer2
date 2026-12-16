import React, { useEffect, useMemo, useState } from 'react';
import Dialog from './Dialog';
import { loadCloudProject } from '../utils/cloudStorage';
import { downloadBlob } from '../utils/svg';
import { CLAIM_ROLES, defaultClaimRoles } from '../webexport/collect.js';
import { layerCollection } from '../utils/layerDataExport.js';

// "Export → Web 3D (.zip)": a saved map as a web-ready 3D scene package (src/webexport/). Opened from the dashboard
// (a saved map: `project` is its list entry, loaded here) or the editor (`payload` is the map as it stands, saved at
// `savedAt`). Lazy. The map itself is never changed: the claim roles and disclosure text here go into the package only.
const ROLE_LABEL = { primary: 'Property (primary)', neighbour: 'Neighbour', optioned: 'Optioned' };

export default function Web3DExport({ project = null, payload: given = null, mapId = null, mapName = '', savedAt = null, onClose }) {
  const [loaded, setLoaded] = useState(given ? { payload: given, savedAt, name: mapName, id: mapId } : null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [summary, setSummary] = useState(null);
  const [ve, setVe] = useState('1.5');
  const [disclosure, setDisclosure] = useState('');
  const [roles, setRoles] = useState(null);

  useEffect(() => {
    if (given || !project) return undefined;
    let cancelled = false;
    loadCloudProject(project.id).then((r) => {
      if (cancelled) return;
      if (!r?.payload) throw new Error('missing');
      setLoaded({ payload: r.payload, savedAt: r.updated_at || r.updatedAt || project.updatedAt || null, name: r.name || project.name, id: project.id });
    }).catch(() => { if (!cancelled) setError('Could not load this saved map. Check your connection, then try again.'); });
    return () => { cancelled = true; };
  }, [project, given]);

  const claimLayers = useMemo(() => (loaded?.payload?.layers || []).filter((l) => l.role === 'claims' && layerCollection(l)), [loaded]);
  useEffect(() => { if (loaded && !roles) setRoles(defaultClaimRoles(loaded.payload)); }, [loaded, roles]);

  const run = async () => {
    setBusy(true); setError(''); setSummary(null);
    try {
      const { exportWeb3d } = await import('../webexport/exportWeb3d.js');
      const out = await exportWeb3d(loaded.payload, { mapId: loaded.id, mapName: loaded.name, savedAt: loaded.savedAt, ve: Number(ve), disclosure, roles, onStatus: setStatus });
      downloadBlob(out.filename, new Blob([out.bytes], { type: 'application/zip' }));
      setSummary(out.summary); setStatus(`Downloaded ${out.filename}`);
    } catch (e) {
      setError(e?.message || 'The export failed.'); setStatus('');
    } finally { setBusy(false); }
  };

  return (
    <Dialog title="Export to Web 3D" titleId="web3d-title" onClose={busy ? () => {} : onClose} panelClassName="modal-panel auth-modal">
      <p className="dash-muted">
        A 3D scene package of {loaded?.name || project?.name || 'this map'} for a website: terrain with the map&apos;s basemap draped on it,
        claims and targets on the surface, drill holes in 3D, camera presets and a preview page. It uses only what is on the map
        {given ? ' as it is now' : ' as last saved'}; 2D exports are unchanged.
      </p>
      {!loaded && !error && <p role="status">Loading the saved map…</p>}
      {loaded && (
        <>
          {claimLayers.length > 0 && roles && (
            <fieldset className="web3d-roles" disabled={busy} style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
              <legend className="auth-label">Claim layers in the package</legend>
              {claimLayers.map((l) => (
                <label key={l.id} className="auth-label" htmlFor={`web3d-role-${l.id}`} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>{l.displayName || l.name}</span>
                  <select id={`web3d-role-${l.id}`} className="auth-input" style={{ maxWidth: 190 }} value={roles[l.id] || 'primary'} onChange={(e) => setRoles({ ...roles, [l.id]: e.target.value })}>
                    {CLAIM_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                </label>
              ))}
            </fieldset>
          )}
          <label className="auth-label" htmlFor="web3d-ve">Vertical exaggeration</label>
          <input id="web3d-ve" className="auth-input" type="number" min="1" max="10" step="0.1" value={ve} disabled={busy} onChange={(e) => setVe(e.target.value)} />
          <label className="auth-label" htmlFor="web3d-disclosure">Disclosure (shown as HTML on the site, never in the 3D)</label>
          <textarea id="web3d-disclosure" className="auth-input" rows={3} value={disclosure} disabled={busy} onChange={(e) => setDisclosure(e.target.value)} placeholder="QP statement, sources, cautionary language…" />
          <div className="dash-hero-actions">
            <button type="button" className="btn primary" disabled={busy} onClick={run}>{busy ? 'Exporting…' : 'Export Web 3D (.zip)'}</button>
            <button type="button" className="btn" disabled={busy} onClick={onClose}>Close</button>
          </div>
        </>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {summary && (
        <div className="dash-muted" style={{ fontSize: 13 }}>
          <p>Desktop {summary.desktopMB.toFixed(1)} MB · mobile {summary.mobileMB.toFixed(1)} MB{summary.overBudget ? ' (over the 15 / 6 MB target)' : ''}. Open preview.html from the unzipped folder to check it.</p>
          {summary.missing.length > 0 && <p>Not on this map, so left out: {summary.missing.join(', ')}.</p>}
          {summary.notes.map((n) => <p key={n}>{n}</p>)}
        </div>
      )}
    </Dialog>
  );
}
