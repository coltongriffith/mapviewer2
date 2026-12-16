import React, { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import AuthModal from './AuthModal';

// The QGIS plugin's "Sign in with browser" opens this page with the port it is
// listening on, a state value and a PKCE challenge. Sign in if needed, then
// Allow: the server answers with a short-lived code and this page hands it to
// the plugin on 127.0.0.1. The API key itself never passes through the browser
// (api/_lib/qgis/connect.js).
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const STATE_RE = /^[A-Za-z0-9._~-]{8,128}$/;

export function readConnectRequest(search) {
  const params = new URLSearchParams(search);
  const port = Number(params.get('port'));
  const state = params.get('state') || '';
  const challenge = params.get('challenge') || '';
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !STATE_RE.test(state) || !CHALLENGE_RE.test(challenge)) return null;
  return { port, state, challenge, install: params.get('install') || '' };
}

export default function QgisConnectPage() {
  const { user, loading, signOut } = useAuth();
  const [request] = useState(() => readConnectRequest(window.location.search));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  async function allow() {
    setBusy(true);
    setError('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) throw new Error('Sign in again, then allow the connection.');
      const res = await fetch('/api/qgis/v1/connect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.redirect_url) throw new Error(body?.error?.message || 'That did not go through. Start again from the plugin.');
      setDone('allowed');
      window.location.assign(body.redirect_url);
    } catch (e) {
      setBusy(false);
      setError(e.message || 'That did not go through. Start again from the plugin.');
    }
  }

  function deny() {
    setDone('denied');
    window.location.assign(`http://127.0.0.1:${request.port}/callback?error=denied&state=${encodeURIComponent(request.state)}`);
  }

  let body;
  if (!request) {
    body = <p>This page connects the ExplorationMaps QGIS plugin to your account. Start from <strong>Settings → Sign in with browser</strong> in the plugin.</p>;
  } else if (done) {
    body = <p role="status">{done === 'allowed' ? 'Connected. Returning you to QGIS…' : 'Cancelled. You can close this tab.'}</p>;
  } else if (loading) {
    body = <p role="status">Loading…</p>;
  } else if (!user) {
    body = (
      <>
        <p>Sign in to ExplorationMaps to connect the QGIS plugin. A free account works and includes 20 figure exports a day.</p>
        <button className="btn primary" type="button" onClick={() => setSigningIn(true)}>Sign in or create an account</button>
      </>
    );
  } else {
    body = (
      <>
        <p>Connect the <strong>ExplorationMaps QGIS plugin</strong> on this computer to your account ({user.email})?</p>
        <ul>
          <li>The plugin can export figures on your plan: 20 a day on Free, 400 on Pro.</li>
          <li>It gets its own API key, which you can revoke under Account → Agent Connections.</li>
          <li>Only allow this if you just clicked Sign in with browser in QGIS.</li>
        </ul>
        {error && <p role="alert">{error}</p>}
        <div className="oauth-consent-actions">
          <button className="btn primary" type="button" disabled={busy} onClick={allow}>Allow</button>
          <button className="secondary-btn" type="button" disabled={busy} onClick={deny}>Deny</button>
        </div>
        <p className="oauth-consent-switch">
          Not you? <button type="button" className="link-btn" disabled={busy} onClick={() => signOut()}>Sign out</button>
        </p>
      </>
    );
  }

  return (
    <main className="oauth-consent">
      <section className="oauth-consent-card">
        <h1>Connect QGIS to ExplorationMaps</h1>
        {body}
      </section>
      {signingIn && !user && <AuthModal onClose={() => setSigningIn(false)} />}
    </main>
  );
}
