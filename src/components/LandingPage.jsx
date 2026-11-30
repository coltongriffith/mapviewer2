import React, { Suspense, useEffect, useRef, useState } from 'react';
import { trackLandingClick } from '../utils/track';
import { US_CLAIMS_ENABLED } from '../utils/jurisdictions';
import { PRICING, FREE_FEATURES, PRO_FEATURES } from '../utils/pricing';
import { useAuth } from '../hooks/useAuth.jsx';
import AuthModal from './AuthModal';
import BrandMark from './BrandMark';
import { lazyGuarded } from '../utils/preloadGuard';

// Guarded like the app's other lazy parts: a chunk gone after a deploy is retried, then recovered, never thrown.
const LandingNew = lazyGuarded(() => import('./LandingNew'));
// Claim-guide links in their own chunk too, so the editor and embed bundles
// (which include this component) do not grow with the list.
const LandingClaimGuides = lazyGuarded(() => import('./LandingClaimGuides'));

const SHOWCASE = [
  {
    id: 'target',
    label: 'Target map with soil geochemistry',
    desc: 'Classed soil copper on hillshade with drill traces, intercept callouts, a UTM grid and a grouped legend.',
    img: '/gallery/target.png',
    webp: '/gallery/target.webp',
    webp2x: '/gallery/target@2x.webp',
    tags: ['Soil Cu ppm', 'Drill traces', 'UTM frame'],
  },
  {
    id: 'geology',
    label: 'Bedrock geology map',
    desc: 'One geology file coloured by unit, with the claim boundary, target areas and collars over it.',
    img: '/gallery/geology.png',
    webp: '/gallery/geology.webp',
    webp2x: '/gallery/geology@2x.webp',
    tags: ['Geology units', 'Target areas', 'Drill collars'],
  },
  {
    id: 'regional',
    label: 'Regional project location map',
    desc: 'Property location in district context — district roads, the claim block and a province inset.',
    img: '/gallery/regional.png',
    webp: '/gallery/regional.webp',
    webp2x: '/gallery/regional@2x.webp',
    tags: ['Project boundary', 'District roads', 'Location inset'],
  },
];

// Social proof under the hero. OFF by default: flip to true only once the named
// companies have agreed to be listed publicly — don't ship customer names to a
// live marketing page without their sign-off. Both maps below were made in the
// product (Star Copper published 2; Discovery Energy Metals' Crystal Lake map).
const SHOW_SOCIAL_PROOF = false;
const SOCIAL_PROOF_COMPANIES = ['Star Copper', 'Discovery Energy Metals'];

// A handful of recognizable TSXV juniors whose claim-map pages are pre-built
// (public/companies/*), shown as plain-text lookups. Not logos: a logo row reads
// as a client list, and these companies are not customers. Full directory lives
// at /companies/.
const COMPANY_PAGES = [
  { ticker: 'DV', name: 'Dolly Varden Silver' },
  { ticker: 'GOT', name: 'Goliath Resources' },
  { ticker: 'ESK', name: 'Eskay Mining' },
  { ticker: 'BBB', name: 'Brixton Metals' },
  { ticker: 'SCOT', name: 'Scottie Resources' },
  { ticker: 'TUD', name: 'Tudor Gold' },
];

// What actually goes on these maps. Stated as capabilities with the nouns a
// geologist would use, not as feature-card headlines.
const CAPABILITIES = [
  ['Mineral claims', 'Search the public registries by claim number, property name or owner, and drop the boundaries straight onto the map.'],
  ['Drill collars and intercepts', <>Import a collar table as CSV and label the holes that matter with their intercepts. For a 3D drill figure and section, try <a href="/3d" data-track="Features: 3D drill figures">Exploration&nbsp;Maps&nbsp;3D</a> (beta).</>],
  ['Targets and anomalies', 'Draw target outlines, geochemical anomalies and structural trends over the claim block.'],
  ['Infrastructure and access', 'Roads, rail, transmission corridors, ports and the nearest town — show project access and nearby infrastructure at a glance.'],
  ['Your own data', 'CSV, KML, KMZ, GeoJSON and multi-file shapefiles, with coordinates in the projection they came in.'],
  ['Export maps for reports and presentations', 'Export PNG, SVG, Illustrator-ready SVG and PDF from the same editable layout. Technical templates include coordinate frames, scales and title blocks for use in reports.'],
];

const AUDIENCES = [
  ['Investor decks and news releases', 'A property map that matches the deck it sits in, re-exported when the claims change.'],
  ['Technical reports', 'Figures with a coordinate grid, scale, projection and a title block that names the qualified person.'],
  ['Website project pages', 'The same map at web resolution, updated without going back to a contractor.'],
  ['Exploration planning', 'Claims, targets, collars and access in one view while you decide where the next holes go.'],
];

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

  const closeMenu = () => { if (menuRef.current) menuRef.current.open = false; };
  const menuAction = (action) => () => { closeMenu(); action?.(); };
  const navigationLinks = <>
    <button type="button" onClick={menuAction(() => scrollTo('examples'))} data-track="Nav: Examples">Examples</button>
    <a href="/3d" onClick={closeMenu} data-track="Nav: 3D">3D</a>
    <button type="button" onClick={menuAction(() => scrollTo('features'))} data-track="Nav: Features">Features</button>
    <button type="button" onClick={menuAction(() => scrollTo('pricing'))} data-track="Nav: Pricing">Pricing</button>
    <a href="/teams/" onClick={closeMenu} data-track="Nav: Teams">Teams</a>
    {onOpenTenureMonitor && <button type="button" onClick={menuAction(onOpenTenureMonitor)} data-track="Nav: Tenure Monitor">Tenure Monitor</button>}
    {user
      ? <button type="button" onClick={menuAction(onOpenAccount)} data-track="Nav: Dashboard">Dashboard</button>
      : <button type="button" onClick={menuAction(() => setShowAuth(true))} data-track="Nav: Sign up free">Sign in / Sign up free</button>}
  </>;

  return (
    <div className="lm-shell" ref={rootRef} onClick={handleLandingClick}>
      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}

      {/* ── Header ─────────────────────────────────────────────── */}
      <header className="lm-nav">
        <div className="lm-nav-inner">
          <div className="lm-wordmark">
            <BrandMark size={26} />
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
        {/* ── Hero ───────────────────────────────────────────────── */}
        <section className="lm-hero" data-section="hero">
          <picture className="lm-hero-landscape" aria-hidden="true">
            <source
              type="image/webp"
              srcSet="/landing/hero-valley.webp 1280w, /landing/hero-valley@2x.webp 1920w"
              sizes="(max-width: 1000px) 100vw, 80vw"
            />
            <img src="/landing/hero-valley.jpg" width="1920" height="800" alt="" decoding="async" />
          </picture>
          <div className="lm-hero-inner">
          <div className="lm-hero-copy">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />Mapping for mineral exploration</p>
            <h1 className="lm-h1">
              Create professional exploration maps.
            </h1>
            <p className="lm-hero-sub">
              Find mineral claims, add your project data, and export a finished map—without GIS
              software.
            </p>

            <div className="lm-hero-ctas">
              <button className="lm-btn lm-btn-primary" type="button" onClick={onOpenEditor} data-track="Hero: Start Mapping">
                Start a map <span aria-hidden="true">↗</span>
              </button>
              <button className="lm-btn lm-btn-ghost" type="button" onClick={() => scrollTo('examples')} data-track="Hero: View an example">
                View an example
              </button>
            </div>

            {/* Lead with the lookup: the thing most visitors arrive wanting. */}
            <form className="lm-lookup" onSubmit={submitLookup}>
              <label className="lm-lookup-label" htmlFor="lm-lookup-input">
                Search mineral claims
              </label>
              <div className="lm-lookup-row">
                <input
                  id="lm-lookup-input"
                  className="lm-lookup-input"
                  type="search"
                  value={lookup}
                  onChange={(e) => setLookup(e.target.value)}
                  placeholder="Claim number, holder name, map sheet or coordinates"
                  autoComplete="off"
                />
                <button className="lm-btn lm-btn-primary" type="submit" data-track="Hero: Search BC Claims">
                  Search
                </button>
              </div>
              {/* One line above the fold; the jurisdiction list is real detail
                  a few visitors need, so it sits in a disclosure rather than
                  crowding the hero. */}
              <details className="lm-coverage">
                <summary>
                  Registry search is available across seven Canadian jurisdictions
                  {US_CLAIMS_ENABLED ? ' and for U.S. federal mining claims in 11 western states' : ''}.
                  <span className="lm-coverage-more">Available regions</span>
                </summary>
                <p>
                  Canadian coverage includes B.C., Ontario, Saskatchewan, Manitoba, Newfoundland and
                  Labrador, Yukon and Quebec.
                  {US_CLAIMS_ENABLED
                    ? ' U.S. coverage includes federal BLM MLRS claims only. State-managed tenure, including Alaska state claims, is not yet available.'
                    : ''}
                </p>
              </details>
            </form>


          </div>

          <figure className="lm-hero-showcase" data-section="hero-mockup">
            <button
              type="button"
              className="lm-map-preview"
              onClick={() => (onLoadSampleStyle ? onLoadSampleStyle('hero') : onOpenEditor())}
              data-track="Hero mockup: open live demo"
              aria-label="Open this map as a live demo"
            >
              <span className="lm-map-preview-bar" aria-hidden="true">
                <span className="lm-map-preview-title">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
                  </svg>
                  Cedar Ridge Project
                </span>
                <span className="lm-map-preview-badge">Example map</span>
              </span>
              <picture className="lm-map-preview-image">
                <source
                  type="image/webp"
                  srcSet="/gallery/hero-exploration.webp 640w, /gallery/hero-exploration@2x.webp 1336w"
                  sizes="(max-width: 600px) calc(100vw - 40px), (max-width: 1000px) 560px, 520px"
                />
                <img className="lm-mock-img" src="/gallery/hero-exploration.webp" width="870" height="653" fetchpriority="high" decoding="async" alt="Aurora Ridge’s Cedar Ridge map: shaded terrain, bedrock geology, classified copper soil samples, drill results, target areas and a BC location inset" />
              </picture>
              <span className="lm-map-preview-footer" aria-hidden="true">
                <span><span className="lm-map-status" />Made in Exploration Maps</span>
                <span className="lm-map-open">Explore this map <span className="lm-map-arrow">↗</span></span>
              </span>
            </button>
            <figcaption className="lm-hero-caption">
              Open the example. Edit the layers. Make it yours.
            </figcaption>
          </figure>
          </div>
        </section>

        {/* ── Workflow, as a strip under the hero ────────────────── */}
        <section className="lm-flow lm-reveal" data-section="workflow">
          <ol className="lm-flow-inner">
            <li>
              <span className="lm-flow-n">1</span>
              <div>
                <h2>Search or upload</h2>
                <p>Claims by claim number, property name or owner. CSV, KML, GeoJSON and shapefiles.</p>
                <button type="button" className="lm-inline-link" onClick={onUploadFile} data-track="Hero: Upload data">Upload a CSV or shapefile →</button>
              </div>
            </li>
            <li>
              <span className="lm-flow-n">2</span>
              <div>
                <h2>Style the map</h2>
                <p>Layers, labels, legend, locator, scale bar and your project branding.</p>
              </div>
            </li>
            <li>
              <span className="lm-flow-n">3</span>
              <div>
                <h2>Export and share</h2>
                <p>PNG, SVG, Illustrator-ready SVG and PDF — or a link that opens the same map.</p>
              </div>
            </li>
          </ol>
        </section>

        {/* ── Company claim lookups, immediately under the hero ─── */}
        <section className="lm-proof-strip lm-reveal" id="companies" data-section="companies">
          <div className="lm-section-inner">
            <div className="lm-company-heading">
              <div>
                <h2 className="lm-company-title">Look up any listed company&rsquo;s claims</h2>
                <p className="lm-proof-lead">
                  Example maps built automatically from public registry records.
                  These companies are not affiliated with or endorsed by Exploration Maps.
                </p>
              </div>
              <a className="lm-company-all" href="/companies/" data-track="Company: See all">Browse all companies <span aria-hidden="true">→</span></a>
            </div>
            <ul className="lm-ticker-list">
              {COMPANY_PAGES.map((c) => (
                <li key={c.ticker}>
                  <a href={`/companies/${c.ticker.toLowerCase()}/`} data-track={`Company: ${c.ticker}`}>
                    <span className="lm-company-name">{c.name}</span>
                    <span className="lm-company-meta">TSXV: {c.ticker} · claim map</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Claim search guides, one per jurisdiction (shared/claimGuides.json,
             the same list the blog's guides link to each other with) ─── */}
        <Suspense fallback={null}>
          <LandingClaimGuides />
        </Suspense>

        {SHOW_SOCIAL_PROOF && (
          <section className="lm-proof lm-reveal" data-section="social-proof">
            <div className="lm-proof-inner">
              <span className="lm-proof-label">Maps built here have been published in junior-mining investor materials</span>
              <div className="lm-proof-names">
                {SOCIAL_PROOF_COMPANIES.map((name) => (
                  <span className="lm-proof-name" key={name}>{name}</span>
                ))}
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

        {/* ── New: 3D figures, Studio, sharing, workspace ────────── */}
        <section className="lm-section lm-reveal" id="new" data-section="new">
          <div className="lm-section-inner">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />New in Exploration Maps</p>
            <h2 className="lm-h2">3D figures, Studio maps and a workspace for the whole team.</h2>
            <p className="lm-section-sub">Each figure here was made in the app from its sample projects, with illustrative data.</p>
            {/* Figures and blurbs in their own chunk (LandingNew.jsx), so the homepage's first JS stays as it was. */}
            <Suspense fallback={<div className="lm-new-placeholder" />}>
              <LandingNew />
            </Suspense>
          </div>
        </section>

        {/* ── Capabilities ───────────────────────────────────────── */}
        <section className="lm-section lm-reveal" id="features" data-section="features">
          <div className="lm-section-inner">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />What you can map</p>
            <h2 className="lm-h2">Everything you need to make a project map</h2>
            <p className="lm-section-sub">
              Search public mineral-claim records, upload your own data, and add roads, power,
              targets, drill holes and labels. Export the finished map for presentations, news
              releases and technical reports.
            </p>
            <dl className="lm-deflist">
              {CAPABILITIES.map(([term, desc]) => (
                <div className="lm-def" key={term}>
                  <dt>{term}</dt>
                  <dd>{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ── Use cases ──────────────────────────────────────────── */}
        <section className="lm-section lm-section-rule lm-reveal" id="use-cases" data-section="use-cases">
          <div className="lm-section-inner">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />Where these maps end up</p>
            <h2 className="lm-h2">Built for the documents exploration teams actually ship.</h2>
            <dl className="lm-deflist lm-deflist-2">
              {AUDIENCES.map(([term, desc]) => (
                <div className="lm-def" key={term}>
                  <dt>{term}</dt>
                  <dd>{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ── Example showcase ───────────────────────────────────── */}
        <section className="lm-section lm-section-rule lm-reveal" id="examples" data-section="examples">
          <div className="lm-section-inner">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />Examples</p>
            <h2 className="lm-h2">Three maps, exported from this app.</h2>
            <p className="lm-section-sub">Open one to load it with sample data and take it apart.</p>
            <div className="lm-showcase">
              {SHOWCASE.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  className="lm-show-card"
                  onClick={() => (onLoadSampleStyle ? onLoadSampleStyle(ex.id) : onLoadSample?.())}
                  data-track={`Showcase: ${ex.label}`}
                >
                  <div className="lm-show-img">
                    {/* Below the fold, so these stay lazy — but they were still
                        640 kB–1 MB PNGs each, which is real money on mobile
                        data whether or not it moves the score. */}
                    <picture>
                      <source
                        type="image/webp"
                        srcSet={`${ex.webp} 640w, ${ex.webp2x} 1280w`}
                        sizes="(max-width: 900px) 100vw, 640px"
                      />
                      {/* The <h3> below names the map; repeating it here makes
                          a screen reader announce the same words twice. */}
                      <img src={ex.img} alt="" loading="lazy" decoding="async" width="640" height="400" />
                    </picture>
                  </div>
                  <div className="lm-show-body">
                    <h3>{ex.label}</h3>
                    <p>{ex.desc}</p>
                    <p className="lm-show-tags">{ex.tags.join(' · ')}</p>
                    <span className="lm-show-cta">Open this example →</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* ── Comparison ─────────────────────────────────────────── */}
        <section className="lm-section lm-section-rule lm-reveal" data-section="comparison">
          <div className="lm-section-inner">
            <p className="lm-eyebrow"><span className="lm-eyebrow-tick" aria-hidden="true" />Why teams switch</p>
            <h2 className="lm-h2">Keep map revisions in the same workflow.</h2>
            <div className="lm-compare">
              <div className="lm-compare-col">
                <h3>Traditional workflow</h3>
                <ol>
                  <li>Send data to a GIS or design contractor</li>
                  <li>Wait for a draft</li>
                  <li>Mark up the draft</li>
                  <li>Wait again, then re-export static files</li>
                  <li>Repeat when the claims or the collars change</li>
                </ol>
              </div>
              <div className="lm-compare-col lm-compare-col-new">
                <h3>In Exploration Maps</h3>
                <ol>
                  <li>Search the registry or upload the file</li>
                  <li>Edit the layers and the layout directly</li>
                  <li>Export PNG, SVG, Illustrator-ready SVG or PDF</li>
                  <li>Reopen the same project when the data changes</li>
                  <li>Share a link instead of emailing an image</li>
                </ol>
                <button className="lm-btn lm-btn-primary" type="button" onClick={onOpenEditor} data-track="Comparison: Start Mapping">
                  Start a map
                </button>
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

        {/* ── Final CTA ──────────────────────────────────────────── */}
        <section className="lm-cta lm-reveal" data-section="bottom-cta">
          <div className="lm-section-inner">
            <h2 className="lm-h2">Put your claims on a map.</h2>
            <div className="lm-hero-ctas">
              <button className="lm-btn lm-btn-primary" type="button" onClick={onOpenEditor} data-track="Bottom CTA: Start Mapping">
                Start a map
              </button>
              <button className="lm-btn lm-btn-ghost" type="button" onClick={() => scrollTo('examples')} data-track="Bottom CTA: View Example Maps">
                View example maps
              </button>
            </div>
            <p className="lm-cta-pricing">
              A free account saves your projects and your brand kit. Pro removes the watermark and
              unlocks HD, SVG and PDF export.
            </p>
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
            <button type="button" onClick={() => scrollTo('features')}>Features</button>
            <button type="button" onClick={() => scrollTo('examples')}>Examples</button>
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
            <a href="/3d">3D drill figures (beta)</a>
          </div>
          <div className="lm-footer-col">
            <h3>Company</h3>
            <a href="/teams/">Exploration Maps for Teams</a>
            <a href="/about/">About</a>
            <a href="/blog/">Guides</a>
            <a href="/contact/">Contact</a>
            <a href="/mcp/">Claude connector</a>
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
