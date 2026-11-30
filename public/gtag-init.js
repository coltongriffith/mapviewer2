window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
gtag('js', new Date());
// Google Ads and GA4. One-time codes in the address or referrer are never sent (see tests/site-analytics-tags.test.js).
(function (k) {
  var p = function (s) { try { return k.test(decodeURIComponent(s.split('=')[0])); } catch (e) { return k.test(s.split('=')[0]); } };
  var c = function (h) {
    try { h = new URL(h); } catch (e) { return null; }
    var q = h.search.slice(1).split('&').filter(Boolean);
    if (!q.some(p) && !h.hash.slice(1).split('&').some(p)) return null;
    q = q.filter(function (s) { return !p(s); });
    return h.origin + h.pathname + (q.length ? '?' + q.join('&') : '');
  };
  var r = document.referrer && c(document.referrer), a = c(location.href), o = r ? { page_referrer: r } : {};
  gtag('config', 'AW-18358773663', a ? { page_location: a, page_referrer: r || document.referrer || a } : o);
  // Every GA4 pageview carries a content group, so app and internal routes can
  // be filtered out of marketing reports (GA4: Reports > Engagement > Pages and
  // screens, dimension "Content group"). /admin is the owner's own page: a
  // direct load sends nothing to GA4.
  var area = function (path) {
    if (/^\/admin(\/|$)/.test(path)) return 'admin';
    if (/^\/(dashboard|workspace|account|tenure-monitor|invite|oauth|map|embed)(\/|$)/.test(path)) return 'app';
    if (/^\/3d(\/|$)/i.test(path)) return '3d';
    if (/^\/blog(\/|$)/.test(path)) return 'blog';
    if (/^\/companies(\/|$)/.test(path)) return 'companies';
    return path === '/' ? 'home' : 'marketing';
  };
  // The app changes routes with pushState/replaceState, which GA4 counts as a
  // pageview. Set the new route's group first, so that pageview carries it.
  ['pushState', 'replaceState'].forEach(function (m) {
    var orig = history[m];
    if (typeof orig !== 'function' || orig.emGroup) return;
    history[m] = function (state, title, url) {
      try { if (url != null) gtag('set', { content_group: area(new URL(String(url), location.href).pathname) }); } catch (e) { /* never block navigation */ }
      return orig.apply(this, arguments);
    };
    history[m].emGroup = true;
  });
  if (!window.emGroupPop) {
    window.emGroupPop = true;
    window.addEventListener('popstate', function () { try { gtag('set', { content_group: area(location.pathname) }); } catch (e) { /* never block navigation */ } });
  }
  // GA4 starts once the app has cleared the codes, so its own history pageviews never see them.
  (function ga() {
    if (c(location.href)) { setTimeout(ga, 500); return; }
    if (area(location.pathname) === 'admin') return;
    var cfg = { content_group: area(location.pathname) };
    for (var key in o) cfg[key] = o[key];
    gtag('config', 'G-6SR34P1CR7', cfg);
  })();
})(/^(session_id|authorization_id|code|token|token_hash|access_token|refresh_token)$/i);
