// Exploration Maps 3D: is this page a shared figure? /3d/share/<id> opens the
// read-only viewer and /3d/embed/<id> its minimal version for iframes
// (src/three-d/share.js). Runs in <head>, before the page paints, so the
// editor never flashes on a shared link, and keeps viewer pages out of search.
(function () {
  var m = /^\/3d\/(share|embed)(?:\/([^/]*))?\/?$/i.exec(location.pathname);
  if (!m) return;
  var h = document.documentElement, embed = m[1].toLowerCase() === 'embed' || /[?&]embed=1(?:&|$)/.test(location.search);
  h.classList.add('em3d-viewer');
  if (embed) h.classList.add('em3d-embed');
  h.setAttribute('data-share', /^[0-9a-f]{32}$/.test(m[2] || '') ? m[2] : '');
  var robots = document.createElement('meta');
  robots.name = 'robots'; robots.content = 'noindex, nofollow';
  document.head.appendChild(robots);
  var canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.parentNode.removeChild(canonical);
})();

// First-time visitors to /3d see the landing (src/three-d/landing.js) before the editor. Decided here, before the page
// paints, so neither the landing nor the editor flashes. Skipped for any link that opens something (a query or hash),
// signed-in or returning visitors, and automated browsers (the editor's own tests and render scripts).
// ?landing=1 forces it; ?landing=0 skips it.
(function () {
  if (!/^\/3d\/?$/i.test(location.pathname)) return;
  var q = location.search, force = /[?&]landing=1(?:&|$)/.test(q);
  if (/[?&]landing=0(?:&|$)/.test(q)) return;
  if (!force) {
    if (q.length > 1 || location.hash.length > 1 || navigator.webdriver) return;
    try {
      if (localStorage.getItem('em3d.landing.v1') || localStorage.getItem('em3d.pendingSave.v1') || localStorage.getItem('em3d.pendingSave.v1.flag') || localStorage.getItem('em_share_key')) return;
      for (var i = 0; i < localStorage.length; i++) if (/^sb-.+-auth-token$/.test(localStorage.key(i) || '')) return;
    } catch (e) { /* storage blocked: show it */ }
  }
  document.documentElement.classList.add('em3d-landing');
})();

// Simple editor (src/three-d/simple-run.js): three steps (Add data, Look, Publish) with every other setting behind
// "Fine-tune". On for people unless they chose "All settings" (remembered); off in automated browsers, whose specs
// drive the full editor. ?simple=1 / ?simple=0 override. Decided before paint so the steps never flash.
(function () {
  if (!/^\/3d\/?$/i.test(location.pathname)) return;
  var q = location.search, on;
  if (/[?&]simple=1(?:&|$)/.test(q)) on = true;
  else if (/[?&]simple=0(?:&|$)/.test(q)) on = false;
  else {
    try { var v = localStorage.getItem('em3d.simple'); on = v ? v === '1' : !navigator.webdriver; } catch (e) { on = !navigator.webdriver; }
  }
  if (on) document.documentElement.classList.add('em3d-simple');
})();
