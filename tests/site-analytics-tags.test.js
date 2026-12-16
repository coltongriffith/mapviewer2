import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// Ahrefs Web Analytics only counts pages that carry its tag, and the CSP
// blocks it unless analytics.ahrefs.com is allowed. Every page the site
// serves, and the two generators that write pages, must carry it once.
const AHREFS_TAG = '<script src="https://analytics.ahrefs.com/analytics.js" data-key="Nj1JOEhHV5bRKYBBoUJVVg" async></script>';
// The app page holds back the automatic first pageview (see below).
const AHREFS_APP_TAG = '<script src="https://analytics.ahrefs.com/analytics.js" data-key="Nj1JOEhHV5bRKYBBoUJVVg" data-no-pageview-on-load async></script>';

function htmlFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) htmlFiles(p, out);
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

describe('Ahrefs Web Analytics', () => {
  const pages = ['index.html', ...htmlFiles('public')];

  it('is on every page exactly once, inside <head>', () => {
    expect(pages.length).toBeGreaterThan(50);
    for (const file of pages) {
      const html = readFileSync(file, 'utf8');
      const head = html.slice(0, html.indexOf('</head>'));
      const tag = file === 'index.html' ? AHREFS_APP_TAG : AHREFS_TAG;
      expect(html.split('analytics.ahrefs.com/analytics.js').length - 1, `${file} carries the tag once`).toBe(1);
      expect(head, `${file} has the tag in <head>`).toContain(tag);
    }
  });

  it('sends the app\'s first pageview only for an address without one-time codes', async () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('<script defer src="/ahrefs-pageview.js"></script>');
    const source = readFileSync('public/ahrefs-pageview.js', 'utf8');
    const sent = (url) => {
      window.history.replaceState({}, '', url);
      const sendEvent = vi.fn();
      window.AhrefsAnalytics = { sendEvent };
      new Function(source)();
      delete window.AhrefsAnalytics;
      return sendEvent.mock.calls.length > 0;
    };
    expect(sent('/')).toBe(true);
    expect(sent('/app?company=star%20copper&utm_source=linkedin')).toBe(true);
    expect(sent('/map/abc123?download=png')).toBe(true);
    // Stripe's checkout return, the connector consent page, sign-in links.
    expect(sent('/?billing=success&session_id=cs_live_abc')).toBe(false);
    expect(sent('/oauth/consent?authorization_id=diof6bw3skq5')).toBe(false);
    expect(sent('/#access_token=eyJ.x.y&refresh_token=r&type=magiclink')).toBe(false);
    expect(sent('/?code=pkce-code')).toBe(false);
    window.history.replaceState({}, '', '/');
  });

  it('is written by the page generators, so regenerated pages keep it', () => {
    for (const file of ['scripts/generate-blog.js', 'scripts/pseo/07_generate_pages.mjs']) {
      expect(readFileSync(file, 'utf8'), file).toContain(AHREFS_TAG);
    }
  });

  it('is allowed by the Content-Security-Policy, to load and to send events', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const csp = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
    const directive = (name) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)).split(/\s+/);
    expect(directive('script-src')).toContain('https://analytics.ahrefs.com');
    expect(directive('connect-src')).toContain('https://analytics.ahrefs.com');
  });
});

// Google Analytics 4 and Google Ads run from public/gtag-init.js (one gtag.js serves both). Some app
// addresses carry one-time codes: Stripe's checkout return (?session_id=), the connector consent page
// (?authorization_id=) and sign-in links (?code=, #access_token=). As public/ahrefs-pageview.js does for
// Ahrefs, those never reach Google:
// - Google Ads is configured at once (the purchase conversion fires on the checkout return) with
//   page_location and page_referrer cleaned of the codes;
// - GA4 is configured only once the app has removed the codes from the address (it checks every 500 ms).
//   GA4 records in-app address changes itself and reports the previous address as the referrer, ignoring a
//   configured one, so it must never see an address with codes.
// A referrer carrying codes (the page the app reloads to after a checkout return) is cleaned for both.
// The init file is served to every visitor, so it stays short.
describe('Google Analytics 4 and Google Ads', () => {
  const pages = ['index.html', '3d/index.html', ...htmlFiles('public')];
  const o = window.location.origin;

  // Runs the init at an address (and referrer); returns the config calls, and a step that moves the
  // address and the clock on and returns the config calls made since.
  const run = (url, referrer = '') => {
    vi.useFakeTimers();
    const ref = vi.spyOn(document, 'referrer', 'get').mockReturnValue(referrer);
    window.history.replaceState({}, '', url);
    window.dataLayer = [];
    new Function(readFileSync('public/gtag-init.js', 'utf8'))();
    const configs = () => window.dataLayer.map((a) => Array.from(a)).filter((c) => c[0] === 'config');
    const first = configs();
    const after = (nextUrl, ms = 600) => {
      const n = window.dataLayer.length;
      window.history.replaceState({}, '', nextUrl);
      vi.advanceTimersByTime(ms);
      return window.dataLayer.slice(n).map((a) => Array.from(a)).filter((c) => c[0] === 'config');
    };
    const done = () => { ref.mockRestore(); vi.useRealTimers(); delete window.dataLayer; window.history.replaceState({}, '', '/'); };
    return { ads: first.find((c) => c[1] === 'AW-18358773663'), ga: first.find((c) => c[1] === 'G-6SR34P1CR7'), after, done };
  };

  it('configures both at once on an ordinary address, with nothing overridden', () => {
    const r = run('/app?company=star%20copper&utm_source=linkedin', 'https://www.google.com/');
    expect(r.ads[2]).toEqual({});
    // GA4 adds only the content group, so app routes can be filtered out.
    expect(r.ga[2]).toEqual({ content_group: 'marketing' });
    r.done();
  });

  it('tags every GA4 pageview with a content group and sends nothing from /admin', () => {
    const group = (url) => { const r = run(url); const g = r.ga?.[2]?.content_group; r.done(); return g; };
    expect(group('/')).toBe('home');
    expect(group('/blog/how-to-search-ontario-mining-claims/')).toBe('blog');
    expect(group('/companies/got/')).toBe('companies');
    expect(group('/3d')).toBe('3d');
    expect(group('/dashboard')).toBe('app');
    expect(group('/workspace/abc/maps')).toBe('app');
    expect(group('/map/abc123')).toBe('app');
    expect(group('/drill-results-map/')).toBe('marketing');
    // The owner's admin page: no GA4 at all on a direct load.
    const admin = run('/admin');
    expect(admin.ga).toBeUndefined();
    expect(admin.ads).toBeTruthy();
    admin.done();
  });

  it('sets the next route\'s group before an in-app navigation, so its pageview carries it', () => {
    const r = run('/');
    const n = window.dataLayer.length;
    window.history.pushState({}, '', '/dashboard');
    const sets = window.dataLayer.slice(n).map((a) => Array.from(a)).filter((c) => c[0] === 'set');
    expect(sets).toEqual([['set', { content_group: 'app' }]]);
    r.done();
  });

  it('never sends one-time codes: Ads gets the cleaned address, GA4 waits until the app clears it', () => {
    const cases = [
      ['/?billing=success&session_id=cs_live_abc', `${o}/?billing=success`, '/?billing=success'],
      ['/oauth/consent?authorization_id=diof6bw3skq5', `${o}/oauth/consent`, '/oauth/consent'],
      ['/#access_token=eyJ.x.y&refresh_token=r&type=magiclink', `${o}/`, '/'],
      ['/?code=pkce-code&utm_source=x', `${o}/?utm_source=x`, '/?utm_source=x'],
      ['/?token_hash=abc&type=recovery', `${o}/?type=recovery`, '/?type=recovery'],
      ['/?%E0%A4%A=1&session_id=s', `${o}/?%E0%A4%A=1`, '/?%E0%A4%A=1'],
    ];
    for (const [url, clean, cleared] of cases) {
      const r = run(url);
      expect(r.ads[2], url).toEqual({ page_location: clean, page_referrer: clean });
      expect(r.ga, `${url}: GA4 not started while the codes are in the address`).toBeUndefined();
      expect(r.after(url, 5000), url).toEqual([]);
      const later = r.after(cleared);
      expect(later, url).toEqual([['config', 'G-6SR34P1CR7', { content_group: cleared.startsWith('/oauth') ? 'app' : cleared.split('?')[0] === '/' ? 'home' : 'marketing' }]]);
      expect(JSON.stringify(later), url).not.toMatch(/session_id|authorization_id|code=|token/);
      r.done();
    }
  });

  it('cleans a referrer that carries codes (the page the app reloads to after a checkout return)', () => {
    const r = run('/app', `${o}/?billing=success&session_id=cs_live_abc`);
    expect(r.ads[2]).toEqual({ page_referrer: `${o}/?billing=success` });
    expect(r.ga[2]).toEqual({ content_group: 'marketing', page_referrer: `${o}/?billing=success` });
    r.done();
    const s = run('/?billing=success&session_id=cs_live_abc', 'https://checkout.stripe.com/c/pay/cs_live_abc#fid=x');
    expect(s.ads[2]).toEqual({ page_location: `${o}/?billing=success`, page_referrer: 'https://checkout.stripe.com/c/pay/cs_live_abc#fid=x' });
    s.done();
  });

  it('runs on every page that loads gtag.js', () => {
    for (const file of pages) {
      const html = readFileSync(file, 'utf8');
      if (!html.includes('googletagmanager.com/gtag/js')) continue;
      expect(html, `${file} loads the gtag init`).toContain('/gtag-init.js');
    }
  });

  it('can send hits under the Content-Security-Policy', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
    for (const csp of vercel.headers.flatMap((h) => h.headers).filter((h) => h.key === 'Content-Security-Policy').map((h) => h.value)) {
      const connect = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('connect-src ')).split(/\s+/);
      expect(connect).toEqual(expect.arrayContaining(['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com']));
    }
  });
});
