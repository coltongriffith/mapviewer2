import React, { useEffect, useRef, useState } from 'react';
import { trackEvent } from '../utils/track';
import { getLastLeadEmail } from '../utils/leadCapture';
import EmailMapLink from './EmailMapLink';

// Load the phone-specific controls only when the editor detects a small touch device.
// "Email me a link" (Dec 2026: 47 phone sessions saw this banner, none signed
// up) sends the same sign-in link as the phone viewer's "Edit on desktop"
// sheet, carrying this map, so it opens on the visitor's computer. It starts
// as a link inside the sentence, so the banner covers no more of the map
// until it is used (a fourth button wrapped to a new row at 360px).
export default function MobileEditorBanner({ preview, hasData, signedIn, onPreview, onSave, onDismiss, onEmailLink = null }) {
  const [emailOpen, setEmailOpen] = useState(false);
  const [knownEmail] = useState(() => getLastLeadEmail() || '');
  const canEmail = Boolean(onEmailLink) && hasData && !signedIn;
  const showEmail = canEmail && emailOpen;
  const toggleRef = useRef(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !emailOpen) toggleRef.current?.focus();
    wasOpen.current = emailOpen;
  }, [emailOpen]);

  return (
    <div className={`mobile-editor-banner${showEmail ? ' mobile-editor-banner--email' : ''}`} role="region" aria-label="Editing on a phone">
      {showEmail ? (
        <EmailMapLink
          className="mobile-editor-banner-email"
          title="Your email"
          knownHelper={(address) => `We’ll send it to ${address}.`}
          buttonLabel="Email me a link for desktop"
          sentMessage="Check your inbox on your computer. The link opens this map."
          knownEmail={knownEmail}
          autoFocus={!knownEmail}
          onSend={onEmailLink}
          onEvent={(action) => trackEvent('mobile_continue_clicked', { action, via: 'email' })}
        />
      ) : canEmail ? (
        <span>
          Preview your map here. To edit in detail, save it to an account or{' '}
          <button ref={toggleRef} type="button" className="mobile-editor-banner-link" aria-expanded={false} onClick={() => {
            trackEvent('mobile_continue_clicked', { action: 'email_open', via: 'email' });
            setEmailOpen(true);
          }}>email me a link</button>{' '}
          for desktop.
        </span>
      ) : (
        <span>Preview your map here. For detailed editing, save to your account on this device, then open it on desktop.</span>
      )}
      <button type="button" onClick={() => { onPreview(); trackEvent('mobile_continue_clicked', { action: 'preview' }); }}>{preview ? 'Edit map' : 'Preview map'}</button>
      {hasData && <button type="button" onClick={() => {
        onSave();
        trackEvent('mobile_continue_clicked', { action: 'save', signed_in: signedIn });
      }}>{signedIn ? 'Save map' : 'Save to an account'}</button>}
      {showEmail && <button type="button" onClick={() => setEmailOpen(false)}>Cancel</button>}
      <button type="button" onClick={() => {
        onDismiss();
        try { sessionStorage.setItem('em_mobile_banner_dismissed', '1'); } catch { /* noop */ }
      }} aria-label="Dismiss">✕</button>
    </div>
  );
}
