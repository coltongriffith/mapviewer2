// Spam screening for the Teams enquiry form (kind 'team_enquiry' in api/track.js).
//
// Three invisible layers, none of which tells the sender they were caught:
//  * honeypot: a field real people never see, so any value means a bot;
//  * time-to-submit: a person takes longer than a few seconds to fill the form;
//  * generated text: the bot's company and message are both random strings.
// Callers answer a dropped submission with the normal success response and
// store nothing, so no owner notification fires.

export const MIN_FILL_MS = 3000;

// "Bsqmdzpxn LLC": one capitalised word of 5-13 letters plus a legal suffix.
const GENERATED_COMPANY = /^[A-Z][a-z]{4,12} LLC$/;
// "EzGYwgWfuURBgfbYO": a single letters-only token with erratic capitals.
const SINGLE_TOKEN = /^[A-Za-z]{12,60}$/;

function caseSwitches(s) {
  let n = 0;
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1] === s[i - 1].toUpperCase();
    const b = s[i] === s[i].toUpperCase();
    if (a !== b) n += 1;
  }
  return n;
}

// True only when BOTH the company and the message look generated. A short or
// odd real enquiry, or an empty message, is never dropped here.
export function looksGenerated(company, message) {
  const c = String(company || '').trim();
  const m = String(message || '').trim();
  if (!GENERATED_COMPANY.test(c)) return false;
  return SINGLE_TOKEN.test(m) && caseSwitches(m) >= 4;
}

// Returns a reason string when the submission should be silently dropped.
export function enquirySpamReason({ honeypot, elapsedMs, company, message }) {
  if (typeof honeypot === 'string' ? honeypot.trim() : honeypot) return 'honeypot';
  const t = Number(elapsedMs);
  if (!Number.isFinite(t) || t < MIN_FILL_MS) return 'too_fast';
  if (looksGenerated(company, message)) return 'generated';
  return null;
}
