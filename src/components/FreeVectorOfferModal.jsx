import React, { useState } from 'react';
import { formatLabel } from '../utils/freeVectorExport';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Shown when a free or anonymous exporter picks SVG or PDF. Modes:
//   • email   → anonymous: an email creates the account and buys one free
//     vector export, delivered as a sign-in link back to this map.
//   • credit  → a signed-in free account that has not used its one export.
// `returning` is the credit mode after the sign-in link brought them back.
export default function FreeVectorOfferModal({
  mode, format, returning = false, defaultEmail = '', link = null,
  onSendLink, onUseCredit, onSeePro, onClose,
}) {
  const [email, setEmail] = useState(defaultEmail);
  const [error, setError] = useState('');
  const label = formatLabel(format);

  const submit = (e) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!EMAIL_RE.test(trimmed)) { setError('Enter a valid email address.'); return; }
    onSendLink(trimmed);
  };

  let title;
  let body;
  if (mode === 'credit') {
    title = returning ? `Your ${label} is ready` : `Download this map as ${label}`;
    body = (
      <>
        <p className="export-hd-desc">
          {returning
            ? `You're signed in. Download this map as ${label}: your account's one free vector export.`
            : `${label} is a Pro format. Your account includes one free vector export (SVG or PDF). Use it on this map.`}
        </p>
        <div className="export-hd-actions">
          <button className="btn primary export-hd-btn-primary" type="button" onClick={onUseCredit} autoFocus>
            Download {label}
          </button>
          <button className="export-hd-skip" type="button" onClick={onSeePro}>See Pro plans</button>
        </div>
      </>
    );
  } else if (link?.state === 'sent') {
    title = 'Check your email';
    body = (
      <>
        <p className="export-hd-desc">
          We sent a sign-in link to <strong>{link.email}</strong>. Open it in this browser and download your map as {label}.
        </p>
        <div className="export-hd-actions">
          <button className="btn primary export-hd-btn-primary" type="button" onClick={onClose} autoFocus>Done</button>
        </div>
      </>
    );
  } else {
    title = `Get this map as ${label}, free`;
    body = (
      <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
        <p className="export-hd-desc">
          SVG and PDF are Pro formats. Create a free account and your first one is on us.
          Enter your email and we'll send a sign-in link. Open it in this browser to download this map as {label}. No password.
        </p>
        <div className="export-hd-field">
          <label htmlFor="freevector-email" className="export-hd-label">Work email</label>
          <input
            id="freevector-email"
            type="email"
            className={`export-hd-input${error ? ' has-error' : ''}`}
            placeholder="you@company.com"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError(''); }}
            autoComplete="email"
            autoFocus
          />
          {(error || link?.state === 'failed') && (
            <div className="export-hd-error" role="alert">{error || 'We could not send the email. Try again.'}</div>
          )}
          <p className="export-hd-small">Creates a free account. No card required. PNG export stays free.</p>
        </div>
        <div className="export-hd-actions">
          <button className="btn primary export-hd-btn-primary" type="submit" disabled={link?.state === 'sending'}>
            {link?.state === 'sending' ? 'Sending…' : 'Email me the link'}
          </button>
          <button className="export-hd-skip" type="button" onClick={onSeePro}>See Pro plans</button>
        </div>
      </form>
    );
  }

  return (
    <div className="export-hd-overlay" role="dialog" aria-modal="true" aria-labelledby="freevector-title" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="export-hd-card">
        <button className="export-hd-close" type="button" onClick={onClose} aria-label="Close">✕</button>
        <h3 id="freevector-title" className="export-hd-title">{title}</h3>
        {body}
      </div>
    </div>
  );
}
