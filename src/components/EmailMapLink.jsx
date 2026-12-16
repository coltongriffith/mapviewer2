import React, { useId, useState } from 'react';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EMAIL_LINK_DISCLOSURE = 'We’ll email the link and a few tips. Unsubscribe anytime.';

// One email field that sends a sign-in link reopening the map on screen. Used
// where a visitor has an answer but no reason to export: the lookup result
// card and the phone banner. The parent's onSend does the work (lead +
// handoff + magic link) and rejects on failure; onEvent reports
// email_link_submitted | email_link_sent | email_link_failed for analytics.
// With a known email (a lead left earlier in this browser) there is no field,
// just the button, plus a way to use another address.
export default function EmailMapLink({
  title, helper, knownHelper, buttonLabel, sentMessage,
  knownEmail = '', onSend, onEvent, className = '', autoFocus = false,
}) {
  const uid = useId();
  const inputId = `${uid}-email`;
  const helpId = `${uid}-help`;
  const [email, setEmail] = useState(knownEmail || '');
  const [editing, setEditing] = useState(!knownEmail);
  const [state, setState] = useState('idle'); // idle | sending | sent | failed
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (state === 'sending') return;
    const address = email.trim();
    if (!EMAIL_RE.test(address)) {
      setEditing(true);
      setError('Enter a valid email address.');
      return;
    }
    setError('');
    setState('sending');
    onEvent?.('email_link_submitted');
    try {
      await onSend(address);
      setState('sent');
      onEvent?.('email_link_sent');
    } catch {
      setState('failed');
      onEvent?.('email_link_failed');
    }
  };

  const helpText = editing || !knownHelper ? helper : knownHelper(email.trim());
  const status = state === 'sending' ? 'Sending…'
    : state === 'sent' ? sentMessage
      : '';
  const failed = state === 'failed' ? 'The email could not be sent. Check your connection and try again.' : '';

  return (
    <form className={`email-link ${className}`.trim()} onSubmit={submit} noValidate>
      {state !== 'sent' && (
        <>
          {editing
            ? <label className="email-link-title" htmlFor={inputId}>{title}</label>
            : <strong className="email-link-title">{title}</strong>}
          {(helpText || !editing) && (
            <p id={helpId} className="email-link-help">
              {helpText}
              {!editing && (
                <>
                  {' '}
                  <button type="button" className="link-btn email-link-change" onClick={() => setEditing(true)}>
                    Use another email
                  </button>
                </>
              )}
            </p>
          )}
          <div className="email-link-row">
            {editing && (
              <input
                id={inputId}
                className={`export-hd-input email-link-input${error ? ' has-error' : ''}`}
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                autoFocus={autoFocus}
                aria-describedby={helpText ? helpId : undefined}
                aria-invalid={error ? true : undefined}
                onChange={(e) => { setEmail(e.target.value); setError(''); }}
              />
            )}
            <button type="submit" className="ui-btn ui-btn--primary email-link-submit" disabled={state === 'sending'}>
              {state === 'sending' ? 'Sending…' : state === 'failed' ? 'Try again' : buttonLabel}
            </button>
          </div>
          {(error || failed) && <p className="email-link-error" role="alert">{error || failed}</p>}
          <p className="email-link-small">{EMAIL_LINK_DISCLOSURE}</p>
        </>
      )}
      <p className="email-link-status" role="status" aria-live="polite">
        {state === 'sent' ? <strong>{status}</strong> : status}
        {state === 'sent' && (
          <>
            {' '}
            <button type="button" className="link-btn email-link-change" onClick={() => { setState('idle'); setEditing(true); }}>
              Use another email
            </button>
          </>
        )}
      </p>
    </form>
  );
}
