import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Dialog from '../Dialog';

/** Parse "minLng,minLat,maxLng,maxLat". Returns { value } or { error }. */
export function parseBbox(text) {
  const parts = String(text || '').split(',').map((s) => s.trim());
  if (parts.length !== 4 || parts.some((p) => p === '')) {
    return { error: 'Enter four numbers: minLng,minLat,maxLng,maxLat.' };
  }
  const n = parts.map(Number);
  if (n.some((x) => !Number.isFinite(x))) return { error: 'Each value must be a number.' };
  const [minLng, minLat, maxLng, maxLat] = n;
  if (Math.abs(minLng) > 180 || Math.abs(maxLng) > 180 || Math.abs(minLat) > 90 || Math.abs(maxLat) > 90) {
    return { error: 'Longitude must be within ±180 and latitude within ±90.' };
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return { error: 'Minimum values must be smaller than maximum values.' };
  }
  return { value: n.join(',') };
}

/** In-page replacement for window.prompt() when asking for a bounding box. */
export default function BboxDialog({ initialValue = '', onSubmit, onClose }) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState(null);
  return createPortal(
    <Dialog onClose={onClose} title="Search this extent" titleId="bbox-dialog-title" panelClassName="modal-panel auth-modal name-dialog">
      <form
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          const r = parseBbox(value);
          if (r.error) { setError(r.error); return; }
          onSubmit(r.value);
        }}
      >
        <label className="auth-label" htmlFor="bbox-dialog-input">
          Bounding box (minLng,minLat,maxLng,maxLat)
          <input
            id="bbox-dialog-input"
            className="auth-input"
            value={value}
            onChange={(e) => { setValue(e.target.value); setError(null); }}
            onFocus={(e) => e.target.select()}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'bbox-dialog-error' : undefined}
            autoComplete="off"
          />
        </label>
        {error && <p id="bbox-dialog-error" role="alert" className="tm-error">{error}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="ui-btn" type="button" onClick={onClose}>Cancel</button>
          <button className="ui-btn ui-btn--primary" type="submit">Search</button>
        </div>
      </form>
      <button className="modal-close-btn" type="button" onClick={onClose} aria-label="Close">×</button>
    </Dialog>,
    document.body,
  );
}
