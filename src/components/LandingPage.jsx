import React, { Suspense, useEffect, useRef, useState } from 'react';
import { trackLandingClick } from '../utils/track';
import { US_CLAIMS_ENABLED } from '../utils/jurisdictions';
import { PRICING, FREE_FEATURES, PRO_FEATURES } from '../utils/pricing';
import { useAuth } from '../hooks/useAuth.jsx';
import AuthModal from './AuthModal';
import BrandMark from './BrandMark';
import { lazyGuarded } from '../utils/preloadGuard';

// Claim-guide links in their own chunk, so the editor and embed bundles
// (which include this component) do not grow with the list.
const LandingClaimGuides = lazyGuarded(() => import('./LandingClaimGuides'));
// Collapsed "Example maps" drawer, also its own chunk (its images load only once opened).
const LandingExamples = lazyGuarded(() => import('./LandingExamples'));

// Social proof under the hero. OFF by default: flip to true only once the named
// companies have agreed to be listed publicly — don't ship customer names to a
// live marketing page without their sign-off.
const SHOW_SOCIAL_PROOF = false;
const SOCIAL_PROOF_COMPANIES = ['Star Copper', 'Discovery Energy Metals'];

const REGISTRIES = ['British Columbia', 'Ontario', 'Québec', 'Manitoba', 'Saskatchewan', 'Newfoundland & Labrador', 'Yukon'];

// The listed companies on the Stewart District map below (public BC Mineral Titles records). Their claim-map pages are
// pre-built (public/companies/*). Colours match the map. Not customers: plain lookups, not a logo row.
const COMPANY_PAGES = [
  { ticker: 'DV', name: 'Dolly Varden Silver', color: '#d0582a' },
  { ticker: 'GOT', name: 'Goliath Resources', color: '#1f8a7e' },
  { ticker: 'SCOT', name: 'Scottie Resources', color: '#5b57b8' },
  { ticker: 'ESK', name: 'Eskay Mining', color: '#b07d1c' },
  { ticker: 'TUD', name: 'Tudor Gold', color: '#3d8a3a' },
  { ticker: 'SKP', name: 'StrikePoint Gold', color: '#a8457a' },
];

// Map types. Each tile opens a real, style-matched demo project (src/assets/galleryDemos.js) or the claim search.
const MAP_TYPES = [
  { id: 'hero', title: 'Exploration & drill', desc: 'For your news release', img: '/landing/tiles/exploration-drill.webp', w: 1200, h: 705,
    alt: 'Exploration map with bedrock geology, classed soil samples, drill collars and intercept callouts' },
  { id: 'district', title: 'Property & neighbours', desc: 'Neighbouring holders, side by side', img: '/landing/tiles/property-neighbours.webp', w: 1200, h: 705,
    alt: 'District map of the claim holders around Stewart, British Columbia, each in its own colour' },
  { id: 'drill_plan', title: 'Investor map', desc: 'For decks and the website', img: '/landing/tiles/investor.webp', w: 1200, h: 705,
    alt: 'Investor map on satellite imagery with the property, drill collars and intercept callouts' },
  { id: 'technical', title: 'Technical report', desc: 'Title block, UTM grid, QP field', img: '/landing/tiles/technical-report.webp', w: 1200, h: 705,
    alt: 'Technical report figure with a UTM frame, grouped legend and a title block with scale, projection and qualified person' },
];

// "Try it now": ChatGPT and Claude accept a prompt in the URL; Gemini has no such link, so the prompt is copied.
// The prompt asks for what the connector's company search returns (all of a holder's claims in one registry).
const AI_PROMPT = "Using the Exploration Maps connector, make an investor map of Dolly Varden Silver's mineral claims in British Columbia, on satellite, with neighbouring holders.";

function formatRelativeDate(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const days = Math.floor(diff / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${days < 14 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// A muted loop that loads nothing until it is near the screen, plays only while visible, and stays on its poster for
// reduced motion.
// srcHi: a sharper encode for large or high-density screens (window width x pixel ratio of 1400 or more).
function LoopVideo({ src, srcHi, poster, className, label, width, height }) {
  const ref = useRef(null);
  const [file] = useState(() => (srcHi && typeof window !== 'undefined' && window.innerWidth * (window.devicePixelRatio || 1) >= 1400 ? srcHi : src));
  useEffect(() => {
    const v = ref.current;
    if (!v || typeof IntersectionObserver === 'undefined' || reducedMotion()) return undefined;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); }, { threshold: 0.2 });
    io.observe(v);
    return () => io.disconnect();
  }, []);
  return <video ref={ref} className={className} src={file} poster={poster} width={width} height={height} muted loop playsInline preload="none" aria-label={label} />;
}

const HERO_LABEL = 'Live 3D tour of an illustrative deposit: the ground turns to glass and drill holes drill down into a glowing grade shell';
const webglOk = () => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } };

// The hero's 3D tour. Desktop: drawn live (WebGL at the screen's own resolution, so the grade shell and holes stay
// sharp, which a compressed video cannot do), loaded after the page so the headline and search paint first; the
// poster shows until the first frame. Phones, or no WebGL: the looping video. Reduced motion: the poster.
function HeroTour() {
  const canvas = useRef(null);
  const [mode, setMode] = useState('poster'); // poster | live | video
  useEffect(() => {
    if (reducedMotion()) return undefined;
    // Automated browsers (tests, crawlers, render scripts) and software-only WebGL get the video: a live loop on a
    // CPU renderer would starve the page.
    if (navigator.webdriver || !window.matchMedia?.('(min-width: 900px)').matches || !webglOk()) { setMode('video'); return undefined; }
    let scene = null, gone = false;
    const start = async () => {
      try {
        const mod = await import('../three-d/landing-scene.js');
        await Promise.race([mod.loadTerrain().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
        if (gone) return;
        // Shown on the first frame; if frames then average over 45 ms (a slow device), hand over to the video.
        let shown = false, n = 0, t0 = 0;
        scene = mod.createLandingScene(canvas.current, { mode: 'loop', onFrame: () => {
          if (gone) return;
          if (!shown) { shown = true; setMode('live'); }
          n += 1;
          if (n === 10) t0 = performance.now();
          if (n === 70 && (performance.now() - t0) / 60 > 45) { scene?.dispose(); scene = null; setMode('video'); }
        } });
      } catch { if (!gone) setMode('video'); }
    };
    const kick = () => (window.requestIdleCallback ? window.requestIdleCallback(start, { timeout: 1500 }) : setTimeout(start, 200));
    if (document.readyState === 'complete') kick(); else window.addEventListener('load', kick, { once: true });
    return () => { gone = true; window.removeEventListener('load', kick); scene?.dispose(); };
  }, []);
  if (mode === 'video') {
    return <LoopVideo className="lm2-hero-video" src="/landing/hero-3d.mp4" srcHi="/landing/hero-3d-1920.mp4" poster="/landing/hero-3d.webp" width={960} height={666} label={HERO_LABEL} />;
  }
  return (
    <>
      <img className={`lm2-hero-video lm2-hero-poster${mode === 'live' ? ' is-hidden' : ''}`} src="/landing/hero-3d.webp" width="1440" height="1000" alt="" decoding="async" />
      <canvas ref={canvas} className={`lm2-hero-video lm2-hero-canvas${mode === 'live' ? ' is-live' : ''}`} role="img" aria-label={HERO_LABEL} />
    </>
  );
}

// The 3D band: the /3d landing's tour, running live and a little faster than on /3d. The poster shows first; the
// scene (three.js and the terrain, ~300 KB) loads only when the band comes near the screen, and never for reduced
// motion or without WebGL, where the poster stays.
function LiveTour() {
  const box = useRef(null), canvas = useRef(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || reducedMotion() || typeof IntersectionObserver === 'undefined') return undefined;
    let scene = null, gone = false;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting || scene) return;
      io.disconnect();
      try {
        const mod = await import('../three-d/landing-scene.js');
        await Promise.race([mod.loadTerrain().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
        if (gone) return;
        let shown = false;
        scene = mod.createLandingScene(canvas.current, { mode: 'hero', speed: 1.6, offset: false, zoom: 1.12, onFrame: () => { if (!shown && !gone) { shown = true; setLive(true); } } });
      } catch { /* no WebGL: the poster stays */ }
    }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => { gone = true; io.disconnect(); scene?.dispose(); };
  }, []);
  return (
    <div className={`lm2-3d-media lm2-live${live ? ' is-live' : ''}`} ref={box} data-track="3D band: live tour">
      <img src="/3d/landing-poster.webp" alt="3D block model with drill holes coloured by grade inside a glowing grade shell" width="1600" height="1000" loading="lazy" decoding="async" />
      <canvas ref={canvas} aria-hidden="true" />
      <span className="lm2-live-tag">Live 3D tour · drag to look around</span>
    </div>
  );
}

function BeforeAfter() {
  const [x, setX] = useState(50);
  return (
    <div className="lm2-ba" style={{ '--x': `${x}%` }}>
      <img src="/landing/before-registry.webp" alt="Before: Dolly Varden Silver's main claim block as the BC Mineral Titles download gives it, one outline and tenure number per claim" width="1600" height="1000" loading="lazy" decoding="async" />
      <img className="lm2-ba-after" src="/landing/after-registry.webp" alt="After: the same claims merged into one property on a relief map, with neighbouring holders, a BC locator and a legend" width="1600" height="1000" loading="lazy" decoding="async" />
      <span className="lm2-ba-lab" style={{ left: 12 }}>BC Mineral Titles download</span>
      <span className="lm2-ba-lab" style={{ left: 'calc(var(--x) + 12px)' }}>Exploration Maps</span>
      <span className="lm2-ba-bar" aria-hidden="true" /><span className="lm2-ba-knob" aria-hidden="true">↔</span>
      <input type="range" min="0" max="100" value={x} onChange={(e) => setX(+e.target.value)} aria-label="Compare the registry export with the finished map" />
    </div>
  );
}

function TryItNow() {
  const [copied, setCopied] = useState(false);
  const q = encodeURIComponent(AI_PROMPT);
  const copy = async () => {
    try { await navigator.clipboard.writeText(AI_PROMPT); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <div className="lm2-try">
      <p className="lm2-try-lab">Try it now</p>
      <p className="lm2-prompt">{AI_PROMPT}</p>
      <div className="lm2-try-btns">
        <a className="lm-btn lm2-btn-dark" href={`https://chatgpt.com/?q=${q}`} target="_blank" rel="noopener noreferrer" data-track="AI: Open in ChatGPT">Open in ChatGPT</a>
        <a className="lm-btn lm2-btn-dark" href={`https://claude.ai/new?q=${q}`} target="_blank" rel="noopener noreferrer" data-track="AI: Open in Claude">Open in Claude</a>
        <button className="lm-btn lm-btn-ghost" type="button" onClick={copy} data-track="AI: Copy prompt for Gemini">{copied ? 'Copied. Paste it into Gemini' : 'Copy prompt for Gemini'}</button>
      </div>
      <p className="lm2-try-note">First time? <a href="/mcp/" data-track="AI: Add the connector">Add the Exploration Maps connector</a> (about a minute), then ask.</p>
    </div>
  );
}

export default function LandingPage({ onOpenEditor, onLoadSample, onLoadSampleStyle, recentProjects = [], onOpenProject, onShowHelp, onSearchBCClaims, onUploadFile, onOpenAccount, onOpenTenureMonitor }) {
  const { user } = useAuth();
  const [showAuth, setShowAuth] = useState(false);
  const [lookup, setLookup] = useState('');
  const clickThrottleRef = useRef(0);
  const rootRef = useRef(null);
  const menuRef = useRef(null);

  // Gentle fade-in on scroll for sections tagged with .lm-reveal
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !('IntersectionObserver' in window)) return undefined;
    const els = root.querySelectorAll('.lm-reveal');
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('lm-vis'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  function handleLandingClick(e) {
    const now = Date.now();
    if (now - clickThrottleRef.current < 500) return;
    clickThrottleRef.current = now;
    const tracked = e.target.closest('[data-track]');
    const interactive = e.target.closest('button, a');
    let element = null;
    if (tracked) {
      element = tracked.dataset.track;
    } else if (interactive) {
      const firstStrong = interactive.querySelector('strong');
      element = interactive.getAttribute('aria-label')
        || (firstStrong ? firstStrong.textContent.trim() : null)
        || interactive.textContent.trim().slice(0, 50);
    } else {
      const section = e.target.closest('[data-section]');
      element = section ? section.dataset.section : null;
    }
    const x_pct = Math.round((e.clientX / window.innerWidth) * 100);
    const y_pct = Math.round(((e.clientY + window.scrollY) / Math.max(document.body.scrollHeight, 1)) * 100);
    trackLandingClick({ xPct: x_pct, yPct: y_pct, element, viewportW: window.innerWidth, pageH: document.body.scrollHeight });
  }

  const scrollTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // The hero's primary action is a lookup, so it hands the editor the term the
  // visitor typed instead of dropping them at an empty search box.
  const submitLookup = (e) => {
    e.preventDefault();
    onSearchBCClaims?.(lookup);
  };
  const openType = (t) => (t.search ? onOpenEditor?.() : (onLoadSampleStyle ? onLoadSampleStyle(t.id) : onLoadSample?.()));

  const closeMenu = () => { if (menuRef.current) menuRef.current.open = false; };
  const menuAction = (action) => () => { closeMenu(); action?.(); };
  const navigationLinks = <>
    <button type="button" onClick={menuAction(() => scrollTo('map-types'))} data-track="Nav: Map types">Map types</button>
    <a href="/3d" onClick={closeMenu} data-track="Nav: 3D">3D</a>
    <button type="button" onClick={menuAction(() => scrollTo('companies'))} data-track="Nav: Companies">Companies</button>
    <button type="button" onClick={menuAction(() => scrollTo('ai'))} data-track="Nav: AI">Claude &amp; ChatGPT</button>
    <a href="/teams/" onClick={closeMenu} data-track="Nav: Teams">Teams</a>
    <button type="button" onClick={menuAction(() => scrollTo('pricing'))} data-track="Nav: Pricing">Pricing</button>
    {onOpenTenureMonitor && <button type="button" onClick={menuAction(onOpenTenureMonitor)} data-track="Nav: Tenure Monitor">Tenure Monitor</button>}
    {user
      ? <button type="button" onClick={menuAction(onOpenAccount)} data-track="Nav: Dashboard">Dashboard</button>
      : <button type="button" onClick={menuAction(() => setShowAuth(true))} data-track="Nav: Sign up free">Sign in</button>}
  </>;

  return (
    <div className="lm-shell lm2" ref={rootRef} onClick={handleLandingClick}>
      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}

      {/* ── Header (sits on the dark hero) ─────────────────────── */}
      <header className="lm-nav">
        <div className="lm-nav-inner">
          <div className="lm-wordmark">
            <BrandMark size={26} reversed />
            <span className="em-wordmark">Exploration&nbsp;<b>Maps</b></span>
          </div>
          <nav className="lm-nav-links" aria-label="Main">
            {navigationLinks}
          </nav>
          <details className="lm-nav-menu" ref={menuRef}>
            <summary>Menu</summary>
            <nav aria-label="Mobile main">{navigationLinks}</nav>
          </details>
          <button className="lm-btn lm-btn-primary lm-nav-cta" type="button" onClick={onOpenEditor} data-track="Nav: Start Mapping">
            Start a map
          </button>
        </div>
      </header>

      <main>
        {/* ── Hero: the claim search visitors come for, beside a live 3D tour blended into the valley ── */}
        <section className="lm2-hero" data-section="hero">
          <picture className="lm2-hero-bg" aria-hidden="true">
            <source type="image/webp" srcSet="/landing/hero-valley.webp 1280w, /landing/hero-valley@2x.webp 1920w" sizes="100vw" />
            <img src="/landing/hero-valley.jpg" width="1920" height="800" alt="" decoding="async" fetchpriority="high" />
          </picture>
          <div className="lm2-hero-inner">
            <div className="lm2-hero-copy">
              <h1 className="lm2-h1">Find any claim.<br />Map it in minutes.</h1>
              <p className="lm2-lede">
                Search official registries across Canada{US_CLAIMS_ENABLED ? ' and the U.S.' : ''} by company, claim number or place.
                Get a map for your deck, a figure for your release and a 3D tour for your website.
              </p>
              <form className="lm2-search" onSubmit={submitLookup} role="search">
                <label className="lm2-sr" htmlFor="lm-lookup-input">Search mineral claims</label>
                <input
                  id="lm-lookup-input"
                  className="lm2-search-input"
                  type="search"
                  value={lookup}
                  onChange={(e) => setLookup(e.target.value)}
                  placeholder="Company, claim number, map sheet or coordinates"
                  autoComplete="off"
                />
                <button className="lm-btn lm-btn-primary" type="submit" data-track="Hero: Search BC Claims">Map it</button>
              </form>
              <p className="lm2-alt">
                Have your own data? <button type="button" className="lm2-link" onClick={onUploadFile} data-track="Hero: Upload data">Upload a CSV, KML or shapefile →</button>
              </p>
            </div>
            <div className="lm2-hero-visual">
              <HeroTour />
              <a className="lm2-hero-tag" href="/3d" data-track="Hero: 3D tour"><b>Live 3D tour</b><span>Example Ridge · illustrative data</span></a>
            </div>
          </div>
          <div className="lm2-reg">
            <div className="lm2-reg-inner">
              <span>Official registries</span>
              {REGISTRIES.map((r) => <b key={r}>{r}</b>)}
              {US_CLAIMS_ENABLED && <b>11 U.S. states (BLM)</b>}
            </div>
          </div>
        </section>

        {/* ── At a glance ─────────────────────────────────────────── */}
        <section className="lm2-facts" aria-label="At a glance">
          <div className="lm2-facts-inner">
            <div><b>{US_CLAIMS_ENABLED ? 18 : 7}</b><span>official claim registries{US_CLAIMS_ENABLED ? ': 7 in Canada, 11 U.S. states' : ' across Canada'}</span></div>
            <div><b>5</b><span>ready map types, from investor maps to 43-101 figures</span></div>
            <div><b>PNG · SVG · PDF</b><span>sized for slides, news releases and print</span></div>
            <div><b>3D</b><span>live drill tours for your website, from the same data</span></div>
          </div>
        </section>

        {SHOW_SOCIAL_PROOF && (
          <section className="lm-proof lm-reveal" data-section="social-proof">
            <div className="lm-proof-inner">
              <span className="lm-proof-label">Maps built here have been published in junior-mining investor materials</span>
              <div className="lm-proof-names">
                {SOCIAL_PROOF_COMPANIES.map((name) => <span className="lm-proof-name" key={name}>{name}</span>)}
              </div>
            </div>
          </section>
        )}

        {recentProjects.length > 0 && (
          <section className="lm-section lm-reveal" data-section="recent">
            <div className="lm-section-inner">
              <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />Your maps</p>
              <ul className="lm-recent">
                {recentProjects.slice(0, 3).map((entry) => (
                  <li key={entry.id}>
                    <button type="button" onClick={() => onOpenProject(entry)}>
                      <span>{entry.name || 'Untitled map'}</span>
                      <span className="lm-recent-date">{formatRelativeDate(entry.updatedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {/* ── Map types: the 3D tour leads; each tile opens a ready layout ── */}
        <section className="lm2-band lm-reveal" id="map-types" data-section="map-types">
          <div className="lm2-inner">
            <div className="lm2-head">
              <h2 className="lm2-h2">Pick the map you need.<br />We set it up.</h2>
              <p className="lm2-intro">Every type opens as a ready layout with the right layers, legend and locator. Swap in your claims and export.</p>
            </div>
            <div className="lm2-bento">
              <a className="lm2-tile lm2-tile-big" href="/3d?landing=1" data-track="Map type: 3D drill tour">
                <LoopVideo src="/gallery/3d-live-tour.mp4" poster="/gallery/3d-live-tour.jpg" width={1080} height={720}
                  label="3D tour clip: holes drill down into the deposit" />
                <span className="lm2-lbl"><b>3D drill tour</b><small>Holes drill down as the ground turns to glass. Embed it on your project page.</small></span>
              </a>
              {MAP_TYPES.map((t) => (
                <button key={t.id} type="button" className="lm2-tile" onClick={() => openType(t)} data-track={`Map type: ${t.title}`}>
                  <img src={t.img} alt={t.alt} width={t.w} height={t.h} loading="lazy" decoding="async" />
                  <span className="lm2-lbl"><b>{t.title}</b><small>{t.desc}</small></span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <Suspense fallback={null}>
          <LandingExamples />
        </Suspense>

        {/* ── Before / after ──────────────────────────────────────── */}
        <section className="lm2-band lm2-band-tight lm-reveal" data-section="before-after">
          <div className="lm2-inner lm2-split">
            <div>
              <h2 className="lm2-h2">214 claim boxes in.<br />One clear property map out.</h2>
              <p className="lm2-intro">Dolly Varden Silver's main claim block exactly as BC Mineral Titles hands it over, and the same claims in Exploration Maps. Drag the handle to compare.</p>
              <ul className="lm2-ticks">
                <li>Claims merged into one property outline, not hundreds of boxes</li>
                <li>Neighbouring holders, relief and a locator added for you</li>
                <li>The registry and fetch date on every map</li>
              </ul>
              <button type="button" className="lm-btn lm-btn-primary lm2-mt" onClick={() => { document.getElementById('lm-lookup-input')?.focus(); window.scrollTo({ top: 0, behavior: 'smooth' }); }} data-track="Before/after: Map a company">Map a company's claims</button>
            </div>
            <BeforeAfter />
          </div>
        </section>

        {/* ── 3D ──────────────────────────────────────────────────── */}
        <section className="lm2-dark lm-reveal" id="three-d" data-section="3d">
          <div className="lm2-inner lm2-split lm2-split-media">
            <LiveTour />
            <div>
              <h2 className="lm2-h2">Put investors inside your drill program.</h2>
              <p className="lm2-intro">Upload collars, surveys and assays. The holes drill down as the ground turns to glass.</p>
              <ul className="lm2-ticks lm2-ticks-light">
                <li>Live tour to embed on your project page</li>
                <li>Release figures and a cross-section A–A′ from the same data</li>
                <li>Three steps: add data, pick a look, publish</li>
              </ul>
              <a className="lm-btn lm-btn-primary lm2-mt" href="/3d?landing=1" data-track="3D band: See the 3D tour">See the 3D tour</a>
            </div>
          </div>
        </section>

        {/* ── Companies, anchored by a real district map ──────────── */}
        <section className="lm2-band lm-reveal" id="companies" data-section="companies">
          <div className="lm2-inner lm2-split lm2-split-co">
            <figure className="lm2-district">
              <img src="/gallery/stewart-district.webp" srcSet="/gallery/stewart-district-600.webp 600w, /gallery/stewart-district.webp 1200w" sizes="(max-width: 900px) 100vw, 520px"
                alt="Stewart District, British Columbia: claims of Dolly Varden Silver, Goliath Resources, Scottie Resources, Eskay Mining, Tudor Gold and StrikePoint Gold, from BC Mineral Titles"
                width="1200" height="1789" loading="lazy" decoding="async" />
            </figure>
            <div>
              <h2 className="lm2-h2">Look up any listed company&rsquo;s claims.</h2>
              <p className="lm2-intro">
                Claim maps for TSX-V and CSE explorers, built from the official registries. Six of them share the Stewart district.
                These companies are not affiliated with or endorsed by Exploration Maps.
              </p>
              <ul className="lm2-cos">
                {COMPANY_PAGES.map((c) => (
                  <li key={c.ticker}>
                    <a href={`/companies/${c.ticker.toLowerCase()}/`} data-track={`Company: ${c.ticker}`}>
                      <span className="lm2-sw" style={{ background: c.color }} aria-hidden="true" /><b>{c.ticker}</b><span>{c.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
              <a className="lm2-more" href="/companies/" data-track="Company: See all">Browse all companies →</a>
            </div>
          </div>
        </section>

        {/* ── Claim search guides, one per jurisdiction (shared/claimGuides.json) ─── */}
        <Suspense fallback={null}>
          <LandingClaimGuides />
        </Suspense>

        {/* ── Claude, ChatGPT and Gemini ──────────────────────────── */}
        <section className="lm2-band lm2-band-soft lm-reveal" id="ai" data-section="ai">
          <div className="lm2-inner lm2-split">
            <div>
              <h2 className="lm2-h2">Ask for a map in Claude or ChatGPT.</h2>
              <p className="lm2-intro">Connect Exploration Maps once. Ask for a company&rsquo;s claims in plain words and get a saved, editable map back with a share link.</p>
              <TryItNow />
            </div>
            <div className="lm2-win">
              <div className="lm2-win-bar" aria-hidden="true"><i /><i /><i /><span>Exploration Maps connector</span></div>
              <div className="lm2-chat">
                <p className="lm2-msg lm2-msg-u">Show Scottie Resources&rsquo; claims north of Stewart, with roads and who holds the ground around them.</p>
                <div className="lm2-msg lm2-msg-c">
                  <span className="lm2-tool">preview_exploration_map · BC Mineral Titles</span>
                  Here&rsquo;s a location and access map: 13 claims, with roads, settlements and neighbouring holders. It&rsquo;s saved to your account.
                  <img src="/gallery/connector-access-map.webp" alt="Location and access map of 13 Scottie Resources claims north of Stewart, made by the connector" width="1200" height="726" loading="lazy" decoding="async" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Pricing ────────────────────────────────────────────── */}
        <section className="lm-section lm-section-rule lm-reveal" id="pricing" data-section="pricing">
          <div className="lm-section-inner">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />Pricing</p>
            <h2 className="lm-h2">Free to make a map. Pro to publish it at full size.</h2>
            <div className="lm-pricing-grid">
              <div className="lm-price-col">
                <h3>Free</h3>
                <p className="lm-price-amount">$0</p>
                <ul>
                  {FREE_FEATURES.map((f) => <li key={f}>{f}</li>)}
                </ul>
                <button className="lm-btn lm-btn-ghost" type="button" onClick={onOpenEditor} data-track="Pricing: Start Free">
                  Start free
                </button>
              </div>
              <div className="lm-price-col lm-price-col-pro">
                <h3>Pro</h3>
                <p className="lm-price-amount">
                  ${PRICING.monthly}<span className="lm-price-per">/month</span>
                </p>
                <p className="lm-price-alt">or ${PRICING.yearly}/year — two months free</p>
                <ul>
                  {PRO_FEATURES.map((f) => <li key={f}>{f}</li>)}
                </ul>
                <button className="lm-btn lm-btn-primary" type="button" onClick={onOpenEditor} data-track="Pricing: Go Pro">
                  Start free, upgrade in-app
                </button>
              </div>
            </div>
            <p className="lm-cta-pricing">
              Every account created before paid plans launched keeps full Pro access, permanently.
              Checkout by Stripe; cancel anytime.
            </p>
          </div>
        </section>

        {/* ── Closing call to action, back on the valley ─────────── */}
        <section className="lm2-closer" data-section="bottom-cta">
          <div className="lm2-inner">
            <h2 className="lm2-closer-h">Your claims on a map,<br />this afternoon.</h2>
            <p>Free to start. Search a registry or upload your own data.</p>
            <div className="lm2-closer-btns">
              <button className="lm-btn lm-btn-primary" type="button" onClick={onOpenEditor} data-track="Bottom CTA: Start Mapping">Start a map</button>
              <button className="lm-btn lm2-btn-ghost-light" type="button" onClick={() => scrollTo('pricing')} data-track="Bottom CTA: See pricing">See pricing</button>
            </div>
          </div>
        </section>
      </main>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <footer className="lm-footer" data-section="footer">
        <div className="lm-footer-inner">
          <div className="lm-footer-brand">
            <div className="lm-wordmark">
              <BrandMark size={24} />
              <span className="em-wordmark">Exploration&nbsp;<b>Maps</b></span>
            </div>
            <p>Claim, drill and infrastructure maps for mineral exploration teams.</p>
          </div>
          <div className="lm-footer-col">
            <h3>Product</h3>
            <button type="button" onClick={() => scrollTo('map-types')}>Map types</button>
            <a href="/3d">3D drill tours</a>
            <button type="button" onClick={() => scrollTo('pricing')}>Pricing</button>
            {onShowHelp && <button type="button" onClick={onShowHelp}>How to use</button>}
          </div>
          <div className="lm-footer-col">
            <h3>Popular tools</h3>
            <a href="/mining-map-software/">Mining map software</a>
            <a href="/bc-mineral-claims-map/">B.C. claims map</a>
            <a href="/mining-claim-search-by-company-name/">Claim search by company</a>
            <a href="/drill-results-map/">Drill results map</a>
            <a href="/companies/">Claim maps by company</a>
          </div>
          <div className="lm-footer-col">
            <h3>Company</h3>
            <a href="/teams/">Exploration Maps for Teams</a>
            <a href="/about/">About</a>
            <a href="/blog/">Guides</a>
            <a href="/contact/">Contact</a>
            <a href="/mcp/">Claude, ChatGPT &amp; Gemini connector</a>
            {onOpenTenureMonitor && (
              <button type="button" onClick={onOpenTenureMonitor}>Tenure Monitor</button>
            )}
            {user ? (
              <button type="button" onClick={onOpenAccount}>Dashboard</button>
            ) : (
              <button type="button" onClick={() => setShowAuth(true)}>Sign in / Sign up free</button>
            )}
          </div>
        </div>
        <div className="lm-footer-base">
          © {new Date().getFullYear()} Exploration Maps · <a href="/privacy/">Privacy</a>
        </div>
      </footer>
    </div>
  );
}
