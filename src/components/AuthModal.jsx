import React, { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import Dialog from './Dialog';

// redirectPath: where the emailed link lands, for a sign-in that must work in
// whichever browser opens the email (a map sent from QGIS carries its id there).
// linkFor(email) works that out when the link is sent, storing the map to carry.
export default function AuthModal({ onClose, context = '', resumeEditor = false, redirectPath = null, linkContext = null, linkFor = null, sentMessage = null }) {
  const { signIn, signUp, signInWithMagicLink, resetPassword } = useAuth();
  // 'magic' is the default: one email, no password, no confirm round-trip.
  const [mode, setMode] = useState('magic'); // 'magic' | 'signin' | 'signup' | 'reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [linkSent, setLinkSent] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    if (mode === 'signup' && password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'magic') {
        const path = linkFor ? await linkFor(email) : redirectPath;
        await signInWithMagicLink(email, { resumeEditor, redirectPath: path, context: linkContext });
        setLinkSent(true);
        setInfo(sentMessage ? sentMessage(email) : `We emailed a sign-in link to ${email}. ${/handoff=/.test(path || '')
          ? 'Open it on any device and your map will be there.'
          : 'Open it on this device — your map will still be here.'}`);
      } else if (mode === 'signin') {
        await signIn(email, password);
        onClose();
      } else if (mode === 'signup') {
        await signUp(email, password, { redirectPath: linkFor ? await linkFor(email) : redirectPath });
        setInfo('Check your email to confirm your account, then sign in.');
        setMode('signin');
      } else if (mode === 'reset') {
        await resetPassword(email, { redirectPath });
        setInfo('Password reset email sent. Check your inbox.');
        setMode('signin');
      }
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }

  const title = mode === 'magic' ? 'Sign in' : mode === 'signin' ? 'Sign in with password' : mode === 'signup' ? 'Create account' : 'Reset password';
  const submitLabel = mode === 'magic' ? (linkSent ? 'Resend link' : 'Email me a sign-in link') : title;

  return (
    <Dialog
      onClose={onClose}
      title={title}
      titleId="auth-modal-title"
      panelClassName="modal-panel auth-modal"
    >
      <>
        <button className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
        {context && !linkSent && (
          <p className="auth-modal-context">{context}</p>
        )}
        {mode === 'magic' && !linkSent && (
          <p className="auth-modal-sub">No password needed — we email you a link that signs you in (and creates your account if you're new).</p>
        )}

        {info && <div className="auth-info-msg">{info}</div>}
        {error && <div className="auth-error-msg">{error}</div>}

        <form onSubmit={handleSubmit} className="auth-form">
          <label className="auth-label">
            Email
            <input
              className="auth-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
          </label>

          {mode !== 'reset' && mode !== 'magic' && (
            <label className="auth-label">
              Password
              <input
                className="auth-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                placeholder="••••••••"
              />
            </label>
          )}

          {mode === 'signup' && (
            <label className="auth-label">
              Confirm password
              <input
                className="auth-input"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                autoComplete="new-password"
                placeholder="••••••••"
              />
            </label>
          )}

          <button className="btn auth-submit-btn" type="submit" disabled={loading}>
            {loading ? 'Please wait…' : submitLabel}
          </button>
        </form>

        <div className="auth-footer-links">
          {mode === 'magic' && (
            <button className="link-btn" onClick={() => { setError(''); setInfo(''); setMode('signin'); }}>
              Use a password instead
            </button>
          )}
          {mode === 'signin' && (
            <>
              <button className="link-btn" onClick={() => { setError(''); setInfo(''); setMode('magic'); }}>
                Email me a link instead
              </button>
              <span className="auth-link-sep">·</span>
              <button className="link-btn" onClick={() => { setError(''); setMode('signup'); }}>
                Create account
              </button>
              <span className="auth-link-sep">·</span>
              <button className="link-btn" onClick={() => { setError(''); setMode('reset'); }}>
                Forgot password?
              </button>
            </>
          )}
          {mode === 'signup' && (
            <button className="link-btn" onClick={() => { setError(''); setMode('signin'); }}>
              Already have an account? Sign in
            </button>
          )}
          {mode === 'reset' && (
            <button className="link-btn" onClick={() => { setError(''); setMode('signin'); }}>
              Back to sign in
            </button>
          )}
        </div>
      </>
    </Dialog>
  );
}
