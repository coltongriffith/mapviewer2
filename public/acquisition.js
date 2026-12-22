// Shared by static SEO pages and the app. No email, map data, or auth tokens.
(function () {
  if (typeof window === 'undefined' || window.emAcquisition) return;
  var KEY = 'em_acquisition_v2';
  var TTL = 90 * 24 * 60 * 60 * 1000;
  var fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'claim', 'referrer', 'landing_path', 'acquisition_session'];
  function clean(value) {
    var out = {};
    fields.forEach(function (key) {
      if (value && typeof value[key] === 'string' && value[key]) out[key] = value[key].slice(0, 160);
    });
    return out;
  }
  function read() {
    try {
      var saved = JSON.parse(localStorage.getItem(KEY));
      if (saved && saved.expires > Date.now()) return clean(saved.data);
      localStorage.removeItem(KEY);
    } catch (_) { /* storage is optional */ }
    return {};
  }
  function session() {
    try {
      var id = sessionStorage.getItem('em_live_sid');
      if (!id) {
        id = Date.now() + '-' + Math.random().toString(36).slice(2);
        sessionStorage.setItem('em_live_sid', id);
      }
      return id;
    } catch (_) { return null; }
  }
  var params = new URLSearchParams(window.location.search);
  var referrer = '';
  try { referrer = new URL(document.referrer).hostname; } catch (_) { /* direct visit */ }
  var external = referrer && referrer !== window.location.hostname;
  var current = { landing_path: window.location.pathname, acquisition_session: session() };
  fields.slice(0, 7).forEach(function (key) { if (params.get(key)) current[key] = params.get(key); });
  if (params.get('claims')) current.claim = params.get('claims');
  if (external) current.referrer = referrer;
  var saved = read();
  // Internal CTAs describe navigation, not a new acquisition channel.
  var internalSource = /^(blog\/?|companies)$/.test(current.utm_source || '');
  if (!Object.keys(saved).length && (external || current.utm_source || current.gclid || current.gbraid || current.wbraid || current.claim)) {
    saved = clean(current);
    if (external && internalSource) {
      delete saved.utm_source;
      delete saved.utm_medium;
      delete saved.utm_campaign;
    }
    try { localStorage.setItem(KEY, JSON.stringify({ data: saved, expires: Date.now() + TTL })); } catch (_) { /* optional */ }
  }
  // The owner's browser can be kept out of customer reports even while signed
  // out. The marker is persistent per browser and emitted once per tab.
  function setInternal(on) {
    try {
      if (on) localStorage.setItem('em_internal', '1');
      else if (on === false) localStorage.removeItem('em_internal');
      var sid = session();
      if (!sid || localStorage.getItem('em_internal') !== '1' || sessionStorage.getItem('em_internal_sent') === sid) return;
      sessionStorage.setItem('em_internal_sent', sid);
      fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'event', session_id: sid, event: 'internal_session' }) }).catch(function () { /* optional */ });
    } catch (_) { /* storage and analytics are optional */ }
  }
  setInternal({ 1: true, 0: false }[params.get('em_internal')]);
  window.emAcquisition = {
    get: function () { return clean(saved); },
    clean: clean,
    setInternal: setInternal,
    entry: { path: window.location.pathname, referrer: referrer, utm_source: params.get('utm_source'), utm_medium: params.get('utm_medium'), utm_campaign: params.get('utm_campaign') }
  };
  // Static documents do not execute React. Use the same tab id as the editor.
  if (!document.getElementById('root')) {
    // Record the actual CTA click without replacing the visitor's first touch.
    // Only fixed navigation context is sent, never raw queries or the full URL.
    document.addEventListener('click', function (event) {
      var anchor = event.target.closest && event.target.closest('a[href]');
      if (!anchor) return;
      try {
        var target = new URL(anchor.href, window.location.origin);
        // A plugin or package download (the QGIS plugin ZIP): the file name only.
        if (target.origin === window.location.origin && /\.zip$/i.test(target.pathname)) {
          fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'event', session_id: session(), event: 'file_download_clicked', props: { path: window.location.pathname, file: target.pathname.split('/').pop().slice(0, 80) }, automated: navigator.webdriver === true || undefined })
          }).catch(function () { /* optional */ });
          return;
        }
        if (target.origin !== window.location.origin || !target.searchParams.has('utm_campaign')) return;
        if (!['blog', 'companies'].includes(target.searchParams.get('utm_source'))) return;
        var props = { path: window.location.pathname, campaign: target.searchParams.get('utm_campaign'),
          position: target.searchParams.get('utm_content') || 'unspecified', intent: target.searchParams.get('intent') || (target.searchParams.has('claims') ? 'company_map' : 'navigation') };
        fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'event', session_id: session(), event: 'content_cta_clicked', props: props, automated: navigator.webdriver === true || undefined })
        }).catch(function () { /* optional */ });
      } catch (_) { /* never block navigation */ }
    });
    // A real reader scrolls, moves the pointer, types or touches; a crawler that runs JavaScript does not.
    // One page_engaged event per page per tab lets reports count readers, not page loads.
    (function () {
      var engagedPath = window.location.pathname, engagedKey = 'em_engaged:' + engagedPath, kinds = ['scroll', 'pointermove', 'keydown', 'touchstart'];
      try { if (sessionStorage.getItem(engagedKey)) return; } catch (_) { /* optional */ }
      function engaged() {
        kinds.forEach(function (k) { window.removeEventListener(k, engaged, true); });
        try { if (sessionStorage.getItem(engagedKey)) return; sessionStorage.setItem(engagedKey, '1'); } catch (_) { /* optional */ }
        fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'event', session_id: session(), event: 'page_engaged', props: { path: engagedPath }, automated: navigator.webdriver === true || undefined })
        }).catch(function () { /* optional */ });
      }
      kinds.forEach(function (k) { window.addEventListener(k, engaged, { capture: true, passive: true }); });
    })();
    var sid = session();
    var visitKey = 'em_pageview:' + window.location.pathname;
    try { if (sessionStorage.getItem(visitKey)) return; } catch (_) { /* optional */ }
    if (!sid) return;
    fetch('/api/track', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ kind: 'pageview', session_id: sid, device: /Mobi|Android/i.test(navigator.userAgent) ? 'mobile' : 'desktop', automated: navigator.webdriver === true || undefined }, window.emAcquisition.entry))
    }).then(function (res) {
      if (res.ok) try { sessionStorage.setItem(visitKey, '1'); } catch (_) { /* optional */ }
    }).catch(function () { /* analytics never blocks navigation */ });
  }
})();
