import React, { useEffect, useId, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getLastLeadEmail } from '../utils/leadCapture';
import { sendClaimRequest, trackEvent } from '../utils/track';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Requests sent during this visit, so the same empty search shown again (in
// the search dialog, then on the lookup card) says it was sent instead of
// asking twice. key → email.
const sentThisVisit = new Map();
const requestKey = (query, province, mode) => `${province}|${mode || ''}|${(query || '').trim().toLowerCase()}`;

// Under an empty claim search. Registries hold owners and claim numbers, not
// project names, so "Torrance" finds nothing even though Neotech Metals holds
// it. The request lands in public.claim_search_requests for a person to answer.
// Shown open, with what was searched already filled in: behind a link it was
// never submitted once (Dec 2026). The email stays required, since a request
// nobody can reply to is no use.
export default function ClaimRequestForm({ query, province, provinceLabel, mode }) {
  const uid = useId();
  const [what, setWhat] = useState(query || '');
  const [email, setEmail] = useState(() => getLastLeadEmail() || '');
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [state, setState] = useState(() => (sentThisVisit.has(requestKey(query, province, mode)) ? 'sent' : 'idle')); // idle | sending | sent | failed
  const [sentTo, setSentTo] = useState(() => sentThisVisit.get(requestKey(query, province, mode)) || '');
  const [error, setError] = useState('');
  const engagedRef = useRef(false);

  useEffect(() => {
    const key = requestKey(query, province, mode);
    setWhat(query || '');
    setState(sentThisVisit.has(key) ? 'sent' : 'idle');
    setSentTo(sentThisVisit.get(key) || '');
    setError('');
    engagedRef.current = false;
  }, [query, province, mode]);

  useEffect(() => {
    if (email || !supabase) return;
    supabase.auth.getSession()
      .then(({ data }) => { const known = data?.session?.user?.email; if (known) setEmail((e) => e || known); })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Counted once per search, when the visitor starts on the form (it used to
  // be counted when the link that opened it was clicked).
  const engaged = () => {
    if (engagedRef.current) return;
    engagedRef.current = true;
    trackEvent('search_recovery_clicked', { province, mode, action: 'request' });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (state === 'sending') return;
    engaged();
    if (!what.trim()) { setError('Tell us the company or project.'); return; }
    if (!EMAIL_RE.test(email.trim())) { setError('Enter your email so we can reply.'); return; }
    setError('');
    setState('sending');
    const ok = await sendClaimRequest({ email: email.trim(), query: what.trim(), province, mode, note: note.trim() });
    setState(ok ? 'sent' : 'failed');
    if (ok) {
      sentThisVisit.set(requestKey(query, province, mode), email.trim());
      setSentTo(email.trim());
      trackEvent('search_recovery_clicked', { province, mode, action: 'request_sent' });
    }
  };

  const whatId = `${uid}-what`;
  const emailId = `${uid}-email`;
  const noteId = `${uid}-note`;
  const sent = state === 'sent';
  return (
    <div className="claims-request">
      <p className="claims-request-line" role="status" aria-live="polite">
        {sent ? `Thanks. We’ll look up “${what.trim() || query}” in ${provinceLabel} and email ${sentTo || email.trim()}.`
          : state === 'sending' ? 'Sending your request…' : ''}
      </p>
      {!sent && (
        <form className="claims-request-form" onSubmit={submit} noValidate aria-labelledby={`${uid}-title`}>
          <p id={`${uid}-title`} className="claims-request-title">
            <strong>Can’t find it?</strong> Tell us the company or project. We’ll look up the claims and email you the map.
          </p>
          <div className="claims-request-fields">
            <div className="claims-request-field">
              <label htmlFor={whatId}>Company or project</label>
              <input id={whatId} className="export-hd-input" value={what} onFocus={engaged} onChange={(e) => setWhat(e.target.value)} maxLength={200} />
            </div>
            <div className="claims-request-field">
              <label htmlFor={emailId}>Your email</label>
              <input id={emailId} className={`export-hd-input${error && !EMAIL_RE.test(email.trim()) ? ' has-error' : ''}`} type="email"
                value={email} onFocus={engaged} onChange={(e) => { setEmail(e.target.value); setError(''); }} autoComplete="email" inputMode="email"
                placeholder="you@company.com" required />
            </div>
          </div>
          {showNote ? (
            <div className="claims-request-field">
              <label htmlFor={noteId}>Anything that helps (optional)</label>
              <textarea id={noteId} className="export-hd-input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}
                placeholder="Nearby town or lake, claim numbers" />
            </div>
          ) : (
            <button type="button" className="link-btn claims-request-more" onClick={() => setShowNote(true)}>Add a detail (optional)</button>
          )}
          {(error || state === 'failed') && (
            <p className="claims-error" role="alert">{error || 'We could not send that. Try again.'}</p>
          )}
          <button type="submit" className="ui-btn ui-btn--primary" disabled={state === 'sending'}>
            {state === 'sending' ? 'Sending…' : 'Send'}
          </button>
          <p className="claims-request-small">We’ll look it up in {provinceLabel} and reply by email.</p>
        </form>
      )}
    </div>
  );
}
