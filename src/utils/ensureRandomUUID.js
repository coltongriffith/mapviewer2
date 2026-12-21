// crypto.randomUUID is missing on Safari < 15.4 and in non-secure contexts.
// Fall back to getRandomValues (RFC 4122 v4). Importing this module installs it.
export function randomUUIDFallback(c = globalThis.crypto) {
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function ensureRandomUUID() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID !== 'function' && typeof c.getRandomValues === 'function') {
    c.randomUUID = () => randomUUIDFallback(c);
  }
}

ensureRandomUUID();
