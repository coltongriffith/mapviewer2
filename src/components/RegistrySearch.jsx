import React, { useMemo, useState, useEffect, useRef } from 'react';
import { lazyGuarded } from '../utils/preloadGuard';
import { useClaims, NETWORK_ERROR } from '../hooks/useClaims';
import { trackSearch, trackEvent } from '../utils/track';
import {
  US_CLAIMS_ENABLED, US_STATES, US_GROUP_LABEL,
  US_CLAIM_TYPES, isUsJurisdiction,
} from '../utils/jurisdictions';
import { bestJurisdictionHit, autoAdoptionNotice } from '../utils/claimRanking';
import { scopingWarning, emptyResultMessage, officialRegistry } from '../utils/scopingNotice';
import { parseClaimNumbers, MAX_CLAIM_NUMBERS } from '../../shared/claimNumbers.js';
import { relaxationNotice } from '../utils/relaxationNotice';
import { searchProgressMessage } from '../utils/searchProgress';
import { claimNamePrefix, sourceCredit, CLAIM_NAME_CAVEAT } from '../utils/claimProvenance';
import QuebecRegistryNotice from './RegistryNotice.jsx';
import { qcArchiveLabel, qcClaimDetails, qcConflict, qcDatePassed } from '../utils/qcRegistryStatus.js';
import { claimNotices } from '../utils/claimNotices';
import ClaimNoticeStrip from './ClaimNoticeStrip';
import ClaimRequestForm from './ClaimRequestForm';
const ClaimSearchHelp = lazyGuarded(() => import('./FeedbackModal'));
import { clusterFeatures, clusterLabels } from '../utils/featureClusters.js';
import { readSearchQuery } from '../utils/searchIntent.js';
// Suggestions + the matcher (and its index) load on first use, never with the route.
const HolderSuggest = lazyGuarded(() => import('./HolderSuggest'));

// ── Spatial clustering helpers ─────────────────────────────────────────────
//
// The union-find core, the distance function and the centroid live in
// utils/featureClusters.js, which label anchoring also uses. Only the parts
// specific to a claim SEARCH stay here: the province-flavoured names, and the
// area and expiry roll-ups shown on each group card.
//
// The 50 km threshold is passed explicitly and is not the shared default. It
// answers a different question — "is this the same project?" across a province
// — than label anchoring does, where the reader is deciding whether they are
// looking at one block or two, and 20 km is plainly two.
const SEARCH_CLUSTER_KM = 50;

function bcRegionLabel([lng, lat]) {
  if (lat > 58) return 'Northwest BC';
  if (lat > 56) return lng < -124 ? 'Northern Interior' : 'Northeast BC';
  if (lat > 54) return lng < -126 ? 'Skeena / Haida Gwaii' : lng < -122 ? 'Prince George Area' : 'Peace Country';
  if (lat > 52) return lng < -124 ? 'Cariboo / Chilcotin' : 'Rocky Mountains';
  if (lat > 50) return lng < -121 ? 'Thompson–Okanagan' : 'East Kootenay';
  return lng < -123 ? 'Vancouver Island Area' : 'West Kootenay';
}

// The wording the group cards have always used. Passed in rather than derived,
// so the de-duplication counter still lands at the end ("Southern Group 2").
const SEARCH_GROUP_GRID = [
  ['Southwest Group', 'Southern Group', 'Southeast Group'],
  ['Western Group', 'Central Group', 'Eastern Group'],
  ['Northwest Group', 'Northern Group', 'Northeast Group'],
];

function compassLabels(clusters) {
  return clusterLabels(clusters, SEARCH_GROUP_GRID, 'Claim Area');
}

function clusterClaims(features, province) {
  const today = new Date().toISOString().slice(0, 10);
  return clusterFeatures(features, SEARCH_CLUSTER_KM)
    .map((c) => {
      const totalHa = c.features.reduce((s, f) => s + (Number(f.properties?.AREA_IN_HECTARES) || 0), 0);
      const expiries = c.features.map((f) => f.properties?.GOOD_TO_DATE).filter(Boolean).sort();
      const upcoming = expiries.filter((d) => d.slice(0, 10) >= today);
      return {
        ...c,
        totalHa,
        // Soonest still-valid expiry (the risk-relevant date), the horizon,
        // and how many claims are already expired.
        earliestExpiry: province === 'qc' ? undefined : upcoming[0]?.slice(0, 10),
        latestExpiry: province === 'qc' ? undefined : expiries[expiries.length - 1]?.slice(0, 10),
        expiredCount: province === 'qc' ? 0 : expiries.length - upcoming.length,
        qcVerifyCount: province === 'qc'
          ? c.features.filter(({ properties: p }) => qcDatePassed(p, today) || qcConflict(p)).length : 0,
      };
    })
    .sort((a, b) => b.features.length - a.features.length);
}

// ── Province + search mode config ──────────────────────────────────────────

const PROVINCES = [
  {
    value: 'bc', label: 'British Columbia', registry: 'Mineral Titles Online',
    // No map-sheet mode. The MTA_ACQUIRED_TENURE_SVW layer publishes no map
    // sheet column — the --discover run of 2026-08-05 recorded all 34 of its
    // fields and none is one. The mode shipped anyway, filtering on a
    // MAP_UNIT_NO that does not exist, so every map-sheet search errored.
    modes: ['company', 'number'],
    placeholders: { company: 'e.g. Teck Resources', number: 'Tenure or tag number, e.g. 1012345' },
  },
  {
    value: 'on', label: 'Ontario', registry: 'MLAS',
    modes: ['company', 'number'],
    placeholders: { company: 'e.g. Glencore', number: 'e.g. 123456' },
  },
  {
    value: 'sk', label: 'Saskatchewan', registry: 'MARS',
    modes: ['company', 'number'],
    placeholders: { company: 'e.g. Cameco', number: 'e.g. MC00001234' },
  },
  {
    // Manitoba's public iMaQs claim layer publishes no holder name, so only
    // claim-number (tenure / staking tag) lookup is supported — no company mode.
    value: 'mb', label: 'Manitoba', registry: 'Mineral Dispositions',
    modes: ['number'],
    placeholders: { number: 'e.g. CB12345' },
  },
  {
    value: 'nl', label: 'Newfoundland & Labrador', registry: 'GeoAtlas',
    modes: ['company', 'number'],
    placeholders: { company: 'e.g. company or licensee', number: 'e.g. 012345' },
  },
  {
    value: 'yt', label: 'Yukon', registry: 'Quartz Claims',
    modes: ['company', 'number'],
    placeholders: { company: 'e.g. claim or owner name', number: 'e.g. YA12345' },
  },
  {
    value: 'qc', label: 'Quebec', registry: 'GESTIM',
    modes: ['company', 'number'],
    placeholders: { company: 'e.g. titleholder name', number: 'e.g. 2654321' },
  },
];

// U.S. federal (BLM MLRS) jurisdictions.
//
// The `company` mode is NOT a company search and must never be labelled as one.
// The BLM spatial layer publishes no claimant field, so the server's alias
// ladder resolves against CLAIM NAMES (see api/_lib/us-aliases.js). Claim names
// are chosen by whoever located the claim: they frequently echo an operator's
// name, but they are not an ownership record, and nothing about a name match —
// fuzzy or exact — establishes who holds the ground. So the tab is labelled
// "Project / claim name", results are titled by the matched claim name rather
// than by a company, and importing such a set requires explicit confirmation.
// Real company search needs a claimant source joined on serial number; see
// docs/us-claims.md ("Claimant join").
const US_JURISDICTION_ENTRIES = US_STATES.map((st) => ({
  value: st.value,
  label: st.label,
  registry: 'BLM MLRS (federal)',
  country: 'us',
  // Two tabs, not three. The server still accepts type=name (a literal
  // substring on the claim-name field, used by deep links), but offering it
  // beside the ladder put two tabs on screen that both searched claim names —
  // the ladder is a superset, since its first tier is the literal match.
  modes: ['company', 'number'],
  // Per-jurisdiction label overrides — the mode KEYS stay as they are (they are
  // the API's `type` param); only what the user reads changes.
  modeLabels: { company: 'Project / claim name' },
  placeholders: {
    company: 'e.g. project name, operator name, or US subsidiary',
    number: 'e.g. NV101234567',
  },
}));

// All searchable jurisdictions. Canadian provinces keep their existing
// behavior; US states appear only when the feature flag is on.
const ALL_JURISDICTIONS = [
  ...PROVINCES.map((p) => ({ ...p, country: 'ca' })),
  ...(US_CLAIMS_ENABLED ? US_JURISDICTION_ENTRIES : []),
];

const MODE_LABELS = {
  company: 'Company',
  number: 'Claim #',
  map: 'Map Sheet',
  name: 'Claim Name',
};

function autoDetectMode(q, allowedModes) {
  // Fall back to the province's first supported mode, not a hardcoded
  // 'company' — some provinces (e.g. Manitoba) only support number search.
  const fallback = allowedModes.includes('company') ? 'company' : allowedModes[0];
  if (!q) return fallback;
  const t = q.trim();
  if (/^\d+$/.test(t) && allowedModes.includes('number')) return 'number';
  // US MLRS serials: two-letter state prefix + digits (NV105331298, "nv 105331298")
  if (/^[A-Za-z]{2}[\s-]?\d{4,}$/.test(t) && allowedModes.includes('number')) return 'number';
  // "#4527312", or a pasted list of claim numbers ("2351771 2351772, 2351773").
  if (allowedModes.includes('number') && /\d/.test(t) && parseClaimNumbers(t).kind === 'numbers') return 'number';
  return fallback;
}

// ── Component ──────────────────────────────────────────────────────────────

const LAST_PROVINCE_KEY = 'em_last_province';

// A claim-number search for text that is plainly not a number: what to do
// instead. Exported for tests.
//   → { mode: 'company', query, notice }   search it as the company it is
//   → { blocked: notice }                   no company search here (Manitoba)
//   → { mode: 'number', query, notice? }    one number, or a capped list
export function planNumberSearch(raw, cfg) {
  const read = parseClaimNumbers(raw);
  if (read.kind === 'text' && !isUsJurisdiction(cfg.value)) {
    if (cfg.modes.includes('company')) {
      return { mode: 'company', query: raw.trim(), notice: `"${raw.trim()}" isn't a claim number, so we searched it as a company name.` };
    }
    return { blocked: `Claim numbers contain digits (e.g. ${(cfg.placeholders.number || '').replace(/^e\.g\.\s*/, '')}). ${cfg.label} doesn't publish owner names, so it can't be searched by company.` };
  }
  if (read.kind === 'numbers' && read.total > 1) {
    return {
      mode: 'number',
      query: read.numbers.join(' '),
      notice: read.truncated
        ? `Searched the first ${MAX_CLAIM_NUMBERS} of ${read.total} numbers. Paste the rest in a second search.`
        : null,
    };
  }
  return { mode: 'number', query: raw.trim(), notice: null };
}

// The other direction: a claim number typed into the company box. Telemetry
// had "1019406", "5059672" and "552752" searched as company names, which can
// only come back empty. Exported for tests.
//   → { mode: 'number', query, notice }   searched as the number it is
//   → null                                 search it as typed
export function planCompanySearch(raw, cfg, previous = null) {
  const q = raw.trim();
  if (isUsJurisdiction(cfg.value) || !cfg.modes.includes('number')) return null;
  if (readSearchQuery(q).type !== 'number') return null;
  // Somebody who has just searched these digits as a claim number and is now
  // trying them as a name has already had the number search; don't loop back.
  if (previous && previous.mode === 'number' && previous.query === q && previous.province === cfg.value) return null;
  return { mode: 'number', query: q, notice: `"${q}" looks like a claim number, so we searched it as one.` };
}

// Up to three plain words: the shape of a township, town or lake name ("Chapel",
// "lake temiskaming"), which a holder search cannot match.
const looksLikePlaceName = (q) => {
  const words = String(q || '').trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 3 && words.every((w) => /^[\p{L}'’.-]+$/u.test(w));
};

const PLACE_KIND_LABELS = {
  point: 'coordinates',
  nts: 'an NTS map sheet',
  bcgs: 'a BCGS map tile',
  cell: 'an Ontario cell ID',
};

export default function RegistrySearch({ onImport, onBack, initialProvince, initialQuery = '', autoSearch = false, initialMode = null, onSearchNear = null, onPickArea = null, onEmptySearch = null }) {
  // Default to a deep-link province, else the last province this browser used,
  // else BC — so a repeat visitor isn't reset to BC every time.
  const [province, setProvince] = useState(() => {
    if (initialProvince) return initialProvince;
    try { return localStorage.getItem(LAST_PROVINCE_KEY) || 'bc'; } catch { return 'bc'; }
  });
  useEffect(() => {
    try { localStorage.setItem(LAST_PROVINCE_KEY, province); } catch { /* ignore */ }
  }, [province]);
  const [query, setQuery] = useState(initialQuery);
  // A deep link may name the tab (?mode=number). Only a mode the jurisdiction
  // offers is honoured; without one the tab follows the query as before.
  const [linkedMode] = useState(() => {
    const cfg = ALL_JURISDICTIONS.find((p) => p.value === (initialProvince || province));
    return initialMode && cfg?.modes.includes(initialMode) ? initialMode : null;
  });
  const [mode, setMode] = useState(linkedMode || 'company');
  const [manualMode, setManualMode] = useState(Boolean(linkedMode));
  // Why the search that ran is not quite the one typed (a company name in the
  // Claim # box, a list over the cap) — or why nothing ran.
  const [searchNotice, setSearchNotice] = useState(null);
  // A query that names a place (coordinates, a map sheet, a cell ID) rather
  // than a holder or a claim: offered as a Nearby Claims search instead.
  const [placeOffer, setPlaceOffer] = useState(null);
  const [selectedOwner, setSelectedOwner] = useState(null);
  const [selectedGroups, setSelectedGroups] = useState(new Set());
  const [showSearchHelp, setShowSearchHelp] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState(new Set());
  const [selectedFlat, setSelectedFlat] = useState(new Set());
  const {
    results, loading, error, search, reset,
    crossProvinceHits, crossProvinceLoading, searchOtherProvinces, adoptResults,
  } = useClaims();
  const pendingSearchRef = useRef(null);
  // Seconds since the current search started, for the progress line.
  const [searchSeconds, setSearchSeconds] = useState(0);
  useEffect(() => {
    if (!loading) { setSearchSeconds(0); return undefined; }
    const started = Date.now();
    const t = setInterval(() => setSearchSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, [loading]);

  // ── Holder suggestions (type-ahead while typing, "did you mean" when empty) ──
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [pendingPick, setPendingPick] = useState(null);
  const inputRef = useRef(null);
  // What the results on screen are answers to — not what the form now says.
  //
  // CAPTURED AT DISPATCH, alongside pendingSearchRef, and that timing is the
  // point. Recording it when the request RESOLVED left one painted frame wrong:
  // React commits the render carrying the new `results` first and runs passive
  // effects after, so the empty state was drawn once from either nothing (first
  // search) or the PREVIOUS search's query and jurisdiction (any repeat) before
  // the effect corrected it. The stale-query flash is the uglier of the two —
  // a plausible wrong answer reads as real in a way an obviously blank one does
  // not.
  //
  // Dispatch-time capture is safe precisely because useClaims.search() calls
  // setResults(null) synchronously before fetching: while a request is in
  // flight there are no results, and the empty state is gated on results, so
  // there is no window in which these describe something not on screen.
  //
  // handleModeChange only calls reset() when `results || error`, and while a
  // request is in flight both are null. So switching tabs mid-request leaves the
  // request running with `mode`, `query` and `province` already changed
  // underneath it. Deriving the empty state from live form values then describes
  // a search that never ran: an empty COMPANY search landing after the user hit
  // the Claim # tab would offer claim-number advice, and the headline would
  // quote whatever had since been typed into the box.
  //
  // The query half of that predates the mode work — the headline has always
  // read from the live input.
  const [submitted, setSubmitted] = useState(null);
  // Deep-link prefill (e.g. a company page with no published map): run the
  // company-name search once on mount so the visitor sees results immediately
  // instead of an empty box. Cross-province fallback then handles the province.
  const autoSearchedRef = useRef(false);
  useEffect(() => {
    if (!autoSearch || autoSearchedRef.current) return;
    const q = (initialQuery || '').trim();
    if (q.length < 2) return;
    autoSearchedRef.current = true;
    // Company search where supported (all Canadian provinces except MB); US
    // jurisdictions have no claimant data, so fall back to their first
    // supported mode (claim name) instead of firing a request the server
    // rejects with 400.
    const cfg = ALL_JURISDICTIONS.find((p) => p.value === province) || ALL_JURISDICTIONS[0];
    // A deep link that names the tab searches that tab; one that does not
    // keeps the company search it has always run.
    const autoMode = linkedMode || (cfg.modes.includes('company') ? 'company' : autoDetectMode(q, cfg.modes));
    // auto: true → a zero-result outcome may adopt a cross-province hit
    // automatically (the visitor didn't choose this province, a deep link did).
    runSearch(q, autoMode, { auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const provinceCfg = ALL_JURISDICTIONS.find(p => p.value === province) || ALL_JURISDICTIONS[0];


  // A suggestion from another province switches province first; the search
  // runs once that state has landed.
  useEffect(() => {
    if (!pendingPick || pendingPick.province.toLowerCase() !== province) return;
    setPendingPick(null);
    runSearch(pendingPick.name, 'company', { asTyped: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPick, province]);

  // Record the outcome of a submitted search once it resolves (results or error).
  useEffect(() => {
    const pending = pendingSearchRef.current;
    if (!pending || loading) return;
    if (results || error) {
      trackSearch({
        kind: 'registry',
        province: pending.province,
        mode: pending.mode,
        query: pending.query,
        resultCount: results?.features?.length ?? 0,
        // A registry that refused the request and one that answered "no such
        // claim" are not the same event, however alike they look on screen.
        // Recording them identically is what made the Manitoba outage
        // indistinguishable from Manitoba being unpopular.
        outcome: error ? 'error' : (results?.features?.length ? 'ok' : 'empty'),
      });
      // A miss in the selected province doesn't mean the company has no
      // claims at all — check the other provinces in the background so a
      // wrong-province guess doesn't read as "search is broken".
      //
      // US jurisdictions are excluded. The sweep earns its keep in Canada,
      // where registries publish holders and a hit in another province is a
      // real finding about the same company. In the US it would fan a
      // claim-NAME query across eleven states and surface name coincidences in
      // states the visitor never asked about — the widest wrong-but-plausible
      // surface in the feature, for the weakest kind of match. Restore it once
      // company search resolves against claimant records.
      const sweepable = !isUsJurisdiction(pending.province);
      if (!error && sweepable && results?.features?.length === 0 && pending.mode !== 'map') {
        // Deep-link auto-searches adopt a cross-province hit automatically —
        // the province was a page's guess, not the visitor's choice, so
        // leaving them on "No claims found in <wrong province>" is a dead end.
        // Remember what was ASKED for, so an adopted switch can attribute
        // itself ("Showing Nevada — no BC claims found …").
        autoAdoptRef.current = pending.auto
          ? { requestedProvince: pending.province, query: pending.query }
          : null;
        searchOtherProvinces(
          pending.query,
          pending.mode,
          pending.province,
          // Only fan out to jurisdictions in the SAME COUNTRY that support
          // this search mode — a Canadian company search must not hit 11 BLM
          // states, and a US claim-name search must not hit Canada.
          ALL_JURISDICTIONS.filter((p) =>
            p.country === (ALL_JURISDICTIONS.find((j) => j.value === pending.province)?.country || 'ca')
            && p.modes.includes(pending.mode)),
        );
      }
      pendingSearchRef.current = null;
    }
  }, [results, error, loading, searchOtherProvinces]);

  // Auto-adopt the strongest cross-province hit for deep-link auto-searches.
  // Manual searches keep the explicit "Switch & view" buttons — a user who
  // picked a province themselves shouldn't be yanked to another one.
  const autoAdoptRef = useRef(null);
  // Attribution for a jurisdiction the app chose on the user's behalf. Rendered
  // here AND attached to every imported layer, so an auto-adopted switch can't
  // reach an export unnoticed.
  const [adoptionNotice, setAdoptionNotice] = useState(null);
  useEffect(() => {
    if (!autoAdoptRef.current || crossProvinceLoading) return;
    const request = autoAdoptRef.current;
    autoAdoptRef.current = null;              // consume regardless of outcome
    if (crossProvinceHits?.length) {
      // Rank by materiality (total area, then most recent recording date), not
      // by claim count — see utils/claimRanking.js.
      const top = bestJurisdictionHit(crossProvinceHits);
      if (!top) return;
      // A claim-name-resolved hit is never adopted automatically. It has not
      // been linked to an owner, so silently switching the user to it — and
      // onward into the editor — would present a name coincidence as a
      // company's ground. It stays in the "Found elsewhere" list for an
      // explicit click instead.
      if (top.data?.resolution?.resolvedAgainst === 'claim_name') return;
      // Nor is a claim-NUMBER near miss. Adopting one would put a DIFFERENT
      // claim than the one typed on the map, and carry it onward into the
      // editor, on the strength of a province the visitor never chose. It stays
      // in the list above for an explicit click, where the row says what it is.
      if (top.data?.meta?.relaxedKind === 'number') return;
      const requestedLabel = ALL_JURISDICTIONS.find((p) => p.value === request.requestedProvince)?.label
        || request.requestedProvince;
      handleSwitchProvince(top, {
        message: autoAdoptionNotice(top.province.label, requestedLabel, request.query),
        requestedProvince: request.requestedProvince,
        requestedLabel,
        adoptedProvince: top.province.value,
        adoptedLabel: top.province.label,
        rankedBy: top.rankedBy,
        totalHa: top.totalHa,
        query: request.query,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crossProvinceHits, crossProvinceLoading]);

  // notice: set only for switches the app made itself. A manual "Switch & view"
  // click passes nothing and behaves exactly as before.
  function handleSwitchProvince(hit, notice = null) {
    setProvince(hit.province.value);
    setManualMode(false);
    setMode(autoDetectMode(query, hit.province.modes));
    adoptResults(hit.data);
    clearSelections();
    setAdoptionNotice(notice);
  }

  // Auto-detect mode from query (unless user manually picked)
  useEffect(() => {
    if (!manualMode) setMode(autoDetectMode(query, provinceCfg.modes));
  }, [query, manualMode, provinceCfg]);

  // US-only claim-type filter (lode/placer/mill/tunnel). Client-side and
  // exact: US result sets are complete (server paginates to the ceiling).
  const [usTypeFilter, setUsTypeFilter] = useState('all');
  const isUS = isUsJurisdiction(province);

  // Selections are index-based — never let them survive a results change
  // OR a type-filter change (indices shift when the list is filtered).
  useEffect(() => {
    setSelectedOwner(null);
    setSelectedGroups(new Set());
    setExpandedGroups(new Set());
    setSelectedFlat(new Set());
  }, [results, usTypeFilter]);
  useEffect(() => { setUsTypeFilter('all'); }, [province]);

  const allFeatures = useMemo(() => {
    const feats = results?.features || [];
    if (!isUS || usTypeFilter === 'all') return feats;
    return feats.filter((f) => (f.properties?.CLAIM_TYPE || 'unknown') === usTypeFilter);
  }, [results, isUS, usTypeFilter]);

  // Degraded-scoping warning for the current result set (null when precise).
  const claimsScopingWarning = useMemo(() => scopingWarning(results?.meta), [results]);

  // What the server actually searched, when it had to widen the query to answer
  // at all. Reads from `submitted` — the search that RAN — for the same reason
  // the empty state does: the live form values may already describe a different
  // search by the time this renders.
  const relaxNotice = useMemo(() => {
    const asked = submitted || { mode, query, province };
    const askedCfg = ALL_JURISDICTIONS.find((p) => p.value === asked.province) || provinceCfg;
    return relaxationNotice(results?.meta, {
      query: asked.query,
      jurisdictionLabel: askedCfg.label,
      province: asked.province,
      count: allFeatures.length,
    });
  }, [results, submitted, allFeatures, query, mode, province, provinceCfg]);

  // True when these claims were linked to the search term by claim name rather
  // than by a claimant record. Such a set may not be titled as a company's
  // claims, and may not enter the editor without explicit confirmation.
  const isClaimNameResolved = results?.resolution?.resolvedAgainst === 'claim_name';
  const [claimNameConfirmed, setClaimNameConfirmed] = useState(false);
  // Any new result set withdraws a previous confirmation.
  useEffect(() => { setClaimNameConfirmed(false); }, [results]);
  const importBlocked = isClaimNameResolved && !claimNameConfirmed;

  // Zero results: which of the two distinct reasons applies.
  const emptyMessage = useMemo(() => {
    // Fall back to the live values only before anything has been submitted —
    // at which point no empty state is rendered anyway, since it is gated on
    // `results`.
    const asked = submitted || { mode, query, province };
    const askedCfg = ALL_JURISDICTIONS.find((p) => p.value === asked.province) || provinceCfg;
    // A legacy Ontario number whose ground no current claim covers: say that,
    // not the generic "nothing found" — the number was real.
    if (results?.meta?.legacyClaim) return relaxationNotice(results.meta);
    return emptyResultMessage({
      resolution: results?.resolution,
      query: asked.query,
      jurisdictionLabel: askedCfg.label,
      isUs: isUsJurisdiction(asked.province),
      mode: asked.mode,
      province: asked.province,
    });
  }, [results, submitted, query, mode, province, provinceCfg]);
  const recoverySearch = submitted || { mode, query, province };
  const requireExplicitNumberPick = recoverySearch.province === 'on' && results?.meta?.relaxedKind === 'number';
  const recoveryCfg = ALL_JURISDICTIONS.find(p => p.value === recoverySearch.province) || provinceCfg;

  // Tell the parent which search came back empty (or that the last one did
  // not), so the lookup card can carry "tell us the project" after the
  // dialog closes.
  const emptySearchKey = results && submitted
    ? (allFeatures.length === 0 ? JSON.stringify([recoverySearch.query, recoverySearch.province, recoverySearch.mode]) : '')
    : null;
  useEffect(() => {
    if (!onEmptySearch || emptySearchKey === null) return;
    onEmptySearch(emptySearchKey ? {
      query: recoverySearch.query, province: recoverySearch.province, provinceLabel: recoveryCfg.label, mode: recoverySearch.mode,
    } : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emptySearchKey]);

  // ── Company mode: owner picker + clustering ──
  // Holder label for a feature. US federal records carry no claimant, so their
  // bucket is labelled with the company the server actually resolved (falling
  // back to what was typed) — never "Unknown", which would end up as the
  // layer name on the map.
  const ownerFallbackLabel = isUS
    ? (results?.resolution?.company || query.trim() || 'Unknown')
    : 'Unknown';
  const ownerLabelOf = (f) => f?.properties?.OWNER_NAME || ownerFallbackLabel;

  const owners = useMemo(() => {
    if (!allFeatures.length || mode !== 'company') return [];
    const counts = new Map();
    const hectares = new Map();
    allFeatures.forEach(f => {
      const name = ownerLabelOf(f);
      counts.set(name, (counts.get(name) || 0) + 1);
      hectares.set(name, (hectares.get(name) || 0) + (Number(f.properties?.AREA_IN_HECTARES) || 0));
    });
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count, totalHa: hectares.get(name) || 0 }))
      .sort((a, b) => b.count - a.count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allFeatures, mode, ownerFallbackLabel]);

  const activeOwner = selectedOwner || (owners.length === 1 ? owners[0].name : null);
  const companyFeatures = useMemo(
    // Same label rule as the picker above — filtering on the raw field would
    // drop every US record, whose OWNER_NAME is absent.
    () => activeOwner ? allFeatures.filter(f => ownerLabelOf(f) === activeOwner) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allFeatures, activeOwner, ownerFallbackLabel]
  );
  const groups = useMemo(() => {
    const clusters = clusterClaims(companyFeatures, province);
    const labels = province === 'bc'
      ? clusters.map(c => bcRegionLabel(c.centroid))
      : compassLabels(clusters);
    return clusters.map((c, i) => ({ ...c, label: labels[i] }));
  }, [companyFeatures, province]);

  const totalSelectedClaims = useMemo(
    () => [...selectedGroups].reduce((s, i) => s + (groups[i]?.features.length || 0), 0),
    [selectedGroups, groups]
  );
  const totalSelectedHa = useMemo(
    () => [...selectedGroups].reduce((s, i) => s + (groups[i]?.totalHa || 0), 0),
    [selectedGroups, groups]
  );

  // ── Flat mode (claim # or map sheet): simple flat list ──
  const flatSelectedHa = useMemo(
    () => [...selectedFlat].reduce((s, i) => s + (Number(allFeatures[i]?.properties?.AREA_IN_HECTARES) || 0), 0),
    [selectedFlat, allFeatures]
  );

  function clearSelections() {
    setSelectedOwner(null);
    setSelectedGroups(new Set());
    setExpandedGroups(new Set());
    setSelectedFlat(new Set());
    // A stale attribution is worse than none — any new search, province change
    // or edited query drops it (handleSwitchProvince re-sets it after this).
    setAdoptionNotice(null);
  }

  // Every search goes through here. A Claim # search is read first
  // (planNumberSearch): a company name typed into that tab is searched as a
  // company, and a pasted list is sent as a capped list.
  function runSearch(raw, searchMode, { auto = false, asTyped = false } = {}) {
    let q = raw.trim();
    let m = searchMode;
    let notice = null;
    setPlaceOffer(null);
    // Coordinates and map sheets are places, not registry fields: every one of
    // them searched as a holder or number came back empty. Offer the search
    // that answers "what is staked there" instead of running one that cannot.
    const read = readSearchQuery(q);
    if (!asTyped && onSearchNear && (read.type === 'point' || read.type === 'sheet')) {
      reset();
      clearSelections();
      setSearchNotice(null);
      setSubmitted(null);
      setPlaceOffer({ ...read, query: q, province });
      trackEvent('search_place_offered', { province, kind: read.type === 'point' ? 'point' : read.kind, mode: searchMode });
      return;
    }
    if (m === 'company') {
      const plan = planCompanySearch(q, provinceCfg, submitted);
      if (plan) {
        ({ query: q, mode: m, notice } = plan);
        setMode(m);
        setManualMode(true);
      }
    }
    if (m === 'number') {
      const plan = planNumberSearch(q, provinceCfg);
      if (plan.blocked) {
        reset();
        setSearchNotice(plan.blocked);
        return;
      }
      // Keep the company-tab redirect's notice unless this plan has its own.
      ({ query: q, mode: m } = plan);
      notice = plan.notice || notice;
      if (m !== searchMode) { setMode(m); setManualMode(true); }
    }
    setSearchNotice(notice);
    clearSelections();
    pendingSearchRef.current = { province, mode: m, query: q, ...(auto ? { auto: true } : {}) };
    setSubmitted({ province, mode: m, query: q });
    search(q, m, province);
  }

  function pickHolder(h, source) {
    trackEvent('search_recovery_clicked', { province, mode: 'company', source });
    setSuggestOpen(false);
    setQuery(h.name);
    if (h.province.toLowerCase() !== province && ALL_JURISDICTIONS.some((p) => p.value === h.province.toLowerCase())) {
      handleProvinceChange(h.province.toLowerCase());
      setMode('company');
      setPendingPick({ name: h.name, province: h.province });
      return;
    }
    runSearch(h.name, 'company', { asTyped: true });
  }

  function handleSearch(e) {
    e.preventDefault();
    setSuggestOpen(false);
    if (query.trim().length < 2) return;
    runSearch(query, mode);
  }

  // Pasting a column of numbers into a one-line box would run them together
  // ("2351771\n2351772" becomes "23517712351772"), so line breaks become spaces.
  function handlePaste(e) {
    const text = e.clipboardData?.getData('text');
    if (!text || !/[\r\n\t]/.test(text)) return;
    e.preventDefault();
    const el = e.currentTarget;
    const flat = text.replace(/[\r\n\t]+/g, ' ').trim();
    const start = el.selectionStart ?? query.length;
    const end = el.selectionEnd ?? query.length;
    handleQueryChange(query.slice(0, start) + flat + query.slice(end));
  }

  // The same search again, after a dropped connection.
  function retrySearch() {
    clearSelections();
    pendingSearchRef.current = { ...submitted };
    setSubmitted({ ...submitted });
    search(submitted.query, submitted.mode, submitted.province);
  }

  function handleQueryChange(val) {
    setQuery(val);
    setSuggestOpen(true);
    setSearchNotice(null);
    setPlaceOffer(null);
    if (results || error) {
      reset();
      clearSelections();
    }
  }

  function handleProvinceChange(val) {
    setProvince(val);
    setSearchNotice(null);
    setPlaceOffer(null);
    setManualMode(false);
    // ALL_JURISDICTIONS, not PROVINCES: a US state must resolve its own modes
    // (name/number), never fall back to BC's (company/number/map).
    const cfg = ALL_JURISDICTIONS.find(p => p.value === val) || ALL_JURISDICTIONS[0];
    setMode(autoDetectMode(query, cfg.modes));
    reset();
    clearSelections();
  }

  function handleModeChange(newMode) {
    setMode(newMode);
    setManualMode(true);
    setSearchNotice(null);
    if (results || error) {
      reset();
      clearSelections();
    }
  }

  function handleOwnerSelect(ownerName) {
    setSelectedOwner(ownerName);
    setSelectedGroups(new Set());
    setExpandedGroups(new Set());
  }

  function handleBackToOwners() {
    setSelectedOwner(null);
    setSelectedGroups(new Set());
    setExpandedGroups(new Set());
  }

  function toggleGroup(i) {
    setSelectedGroups(prev => { const s = new Set(prev); s.has(i) ? s.delete(i) : s.add(i); return s; });
  }

  function toggleExpand(i, e) {
    e.preventDefault();
    e.stopPropagation();
    setExpandedGroups(prev => { const s = new Set(prev); s.has(i) ? s.delete(i) : s.add(i); return s; });
  }

  function toggleFlat(i) {
    setSelectedFlat(prev => { const s = new Set(prev); s.has(i) ? s.delete(i) : s.add(i); return s; });
  }

  function handleSelectAll(checked) {
    setSelectedGroups(checked ? new Set(groups.map((_, i) => i)) : new Set());
  }

  function handleSelectAllFlat(checked) {
    setSelectedFlat(checked ? new Set(allFeatures.map((_, i) => i)) : new Set());
  }

  // Everything that qualifies the claim set travels with the layer into the
  // editor and into the export credit line: the data source and when it was
  // retrieved, how the state scope was resolved, how the company/name link was
  // made, and whether the app (not the user) chose the jurisdiction. Always
  // returns a value — the export credit needs a source and a date for every
  // registry layer, not only the degraded ones.
  const qcSourceArchive = province === 'qc' ? qcArchiveLabel(allFeatures) : null;
  const qcArchiveConflicts = province === 'qc' && allFeatures.some((f) => qcConflict(f.properties));

  function importProvenance() {
    const warning = scopingWarning(results?.meta);
    const resolvedAgainst = results?.resolution?.resolvedAgainst || null;
    return {
      province,
      provinceLabel: provinceCfg.label,
      registry: provinceCfg.registry,
      dataSource: qcSourceArchive
        ? `${sourceCredit(provinceCfg, results?.meta, results?.resolution)} · ${qcSourceArchive}${qcArchiveConflicts ? ' · conflicting archive rows; verify GESTIM' : ''}`
        : sourceCredit(provinceCfg, results?.meta, results?.resolution),
      // Live-queried registries: the response IS the snapshot, so retrieval
      // time is the snapshot time. A claimant-resolved set also carries the
      // claimant extract's own snapshot date, which the export credit prefers —
      // ownership from a month-old extract must not read as current.
      retrievedAt: new Date().toISOString().slice(0, 10),
      ...(results?.resolution?.snapshotDate ? { snapshotDate: results.resolution.snapshotDate } : {}),
      ...(results?.meta?.scopingMethod ? { scopingMethod: results.meta.scopingMethod } : {}),
      ...(warning ? { scopingWarning: warning } : {}),
      ...(resolvedAgainst ? { resolvedAgainst } : {}),
      ...(results?.resolution?.method ? { resolutionMethod: results.resolution.method } : {}),
      ...(adoptionNotice ? { autoAdopted: adoptionNotice } : {}),
      // Records that the user was shown the ownership caveat and accepted it.
      ...(isClaimNameResolved ? { claimNameAcknowledged: true } : {}),
    };
  }

  // Layer title for a claim set. A claim-name-resolved set is titled by the
  // matched CLAIM NAME, never "<Company> Claims" — the latter asserts ownership
  // that a name match does not establish.
  function layerTitle(features, groupLabel = null) {
    if (isClaimNameResolved) {
      const prefix = claimNamePrefix(features) || query.trim() || 'Claim-name match';
      return groupLabel ? `${prefix} – ${groupLabel} (claim name)` : `${prefix} (claim name)`;
    }
    const holder = activeOwner || features[0]?.properties?.OWNER_NAME || query;
    if (isUsJurisdiction(province)) {
      const usName = mode === 'number'
        ? features[0]?.properties?.TAG_NUMBER || query
        : features[0]?.properties?.CLAIM_NAME || query;
      return `${usName} Claims (BLM)`;
    }
    if (mode === 'number' && results?.meta?.numberList) return `${provinceCfg.label} claims (${features.length})`;
    if (mode === 'number') return `Claim ${query}`;
    return groupLabel ? `${holder} – ${groupLabel}` : `${holder} Claims`;
  }

  // Nothing ticked adds every result: phone searchers saw a list and a
  // greyed-out button, and left without adding anything.
  function handleAddGroups() {
    const provenance = importProvenance();
    const picked = selectedGroups.size ? [...selectedGroups] : groups.map((_, i) => i);
    const items = picked.sort((a, b) => a - b).map(i => {
      const g = groups[i];
      return {
        geojson: { type: 'FeatureCollection', features: g.features },
        name: layerTitle(g.features, groups.length > 1 ? g.label : null),
        provenance,
      };
    });
    // Province + count only coexist here (lost before reaching App's layer add).
    trackEvent('registry_claims_imported', {
      province,
      mode: 'groups',
      picked: selectedGroups.size ? 'some' : 'all',
      groups: items.length,
      features: items.reduce((n, it) => n + (it.geojson.features?.length || 0), 0),
      resolved_against: provenance.resolvedAgainst || 'n/a',
    });
    onImport(items);
  }

  function handleAddFlat() {
    if (requireExplicitNumberPick && selectedFlat.size === 0) return;
    const features = selectedFlat.size
      ? [...selectedFlat].sort((a, b) => a - b).map(i => allFeatures[i])
      : allFeatures;
    const provenance = importProvenance();
    trackEvent('registry_claims_imported', {
      province, mode: 'flat', picked: selectedFlat.size ? 'some' : 'all', groups: 1, features: features.length,
      resolved_against: provenance.resolvedAgainst || 'n/a',
    });
    onImport([{
      geojson: { type: 'FeatureCollection', features },
      name: layerTitle(features),
      provenance,
    }]);
  }

  const allGroupClaims = groups.reduce((n, g) => n + g.features.length, 0);
  // "all 18 claims", "1 claim": "all" only reads right for more than one.
  const countLabel = (n, all = 'all ') => `${n > 1 ? all : ''}${n} claim${n !== 1 ? 's' : ''}`;
  const allGroupsSelected = groups.length > 0 && selectedGroups.size === groups.length;
  const allFlatSelected = allFeatures.length > 0 && selectedFlat.size === allFeatures.length;
  const showOwnerPicker = mode === 'company' && results && owners.length > 1 && !activeOwner;
  const showGroups = mode === 'company' && !!activeOwner;
  const showFlatList = mode !== 'company' && results && allFeatures.length > 0;

  return (
    <>
      <h3 className="export-hd-title">Claims Registry Search</h3>

      {/* Province selector */}
      <div className="claims-province-row">
        <select
          className="export-hd-input claims-province-select"
          value={province}
          onChange={e => handleProvinceChange(e.target.value)}
        >
          <optgroup label="Canada">
            {ALL_JURISDICTIONS.filter(p => p.country === 'ca').map(p => (
              <option key={p.value} value={p.value}>{p.label} — {p.registry}</option>
            ))}
          </optgroup>
          {US_CLAIMS_ENABLED && (
            <optgroup label={US_GROUP_LABEL}>
              {ALL_JURISDICTIONS.filter(p => p.country === 'us').map(p => (
                <option key={p.value} value={p.value}>{p.label} — {p.registry}</option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
      <p className="claims-province-hint">
        {isUS ? (
          <>
            Federal BLM claims only — state-managed tenure isn't included yet.
            Looking for a company's claims? BLM publishes no claimant names in
            its public map data, so a <strong>Company</strong> search matches the
            company and its known US subsidiaries ("… US Inc.", "… Nevada LLC")
            against claim names — US operators usually name claims after
            themselves (we'll check other states automatically). For an exact
            claimant lookup, find their serial numbers in{' '}
            <a href="https://reports.blm.gov/report/MLRS/103/Mining-Claims-Customer-Info-Report" target="_blank" rel="noreferrer">
              BLM's Customer Info Report
            </a>{' '}and search a serial here.
          </>
        ) : province === 'yt' ? (
          <><strong>Quartz claims only.</strong> Yukon placer claims are a separate dataset and are not searched here. Search a registered owner or grant number.</>
        ) : province === 'mb' ? (
          'Search by claim number. Manitoba’s public dataset does not publish owner names.'
        ) : (
          "Not sure which province? Search any company name — we'll check the others automatically if nothing turns up here."
        )}
      </p>

      {/* Search mode tabs */}
      <div className="claims-mode-tabs">
        {provinceCfg.modes.map(m => (
          <button
            key={m}
            type="button"
            className={`claims-mode-tab${mode === m ? ' active' : ''}`}
            onClick={() => handleModeChange(m)}
          >
            {provinceCfg.modeLabels?.[m] || MODE_LABELS[m]}
          </button>
        ))}
      </div>

      <form onSubmit={handleSearch} style={{ position: 'relative' }}>
        <div className="claims-search-row">
          <input
            className="export-hd-input claims-search-input"
            aria-label={mode === 'number' ? (province === 'yt' ? 'Grant number' : 'Claim number') : 'Claim search'}
            placeholder={provinceCfg.placeholders[mode] || provinceCfg.placeholders.company}
            value={query}
            onChange={e => handleQueryChange(e.target.value)}
            onPaste={handlePaste}
            ref={inputRef}
            onBlur={() => setSuggestOpen(false)}
            autoComplete="off"
            aria-autocomplete="list"
            autoFocus
          />
          <button
            className="ui-btn ui-btn--primary"
            type="submit"
            disabled={loading || query.trim().length < 2}
            style={{ whiteSpace: 'nowrap' }}
          >
            {loading ? 'Searching…' : 'Search'}
          </button>
        </div>
        {loading && (() => {
          const p = searchProgressMessage(searchSeconds, { registry: provinceCfg.registry, query: query.trim(), mode });
          return (
            <p className={`claims-progress${p.slow ? ' is-slow' : ''}`} role="status" aria-live="polite">
              <span className="claims-progress-spinner" aria-hidden="true" />
              <span>{p.text}</span>
              {searchSeconds >= 4 && <span className="claims-progress-time">{searchSeconds} s</span>}
            </p>
          );
        })()}
        {suggestOpen && mode === 'company' && query.trim().length >= 3 && !isUsJurisdiction(province) && (
          <React.Suspense fallback={null}>
            <HolderSuggest variant="typeahead" query={query.trim()} province={province} inputRef={inputRef}
              onPick={pickHolder} onClose={() => setSuggestOpen(false)} />
          </React.Suspense>
        )}
      </form>

      {searchNotice && <p className="claims-relaxed" role="status">{searchNotice}</p>}

      {placeOffer && (
        <div className="claims-place-offer" role="status">
          <p className="claims-place-offer-text">
            <strong>
              {placeOffer.type === 'point'
                ? `That looks like coordinates (${placeOffer.label}).`
                : `"${placeOffer.query}" looks like ${PLACE_KIND_LABELS[placeOffer.kind] || 'a map sheet'}${placeOffer.kind === 'cell' ? ` on sheet ${placeOffer.label}` : ''}.`}
            </strong>
            <span>
              Registries don't record claims by {placeOffer.type === 'point' ? 'location' : 'map sheet'}, so a
              holder or number search can't find them. We can show every claim within {placeOffer.radiusKm} km of
              {placeOffer.type === 'point' ? ' that point' : ' the sheet centre'} instead.
            </span>
          </p>
          <div className="claims-recovery-actions">
            <button type="button" className="ui-btn ui-btn--primary" onClick={() => {
              trackEvent('search_place_accepted', { province: placeOffer.province, kind: placeOffer.type === 'point' ? 'point' : placeOffer.kind });
              onSearchNear({
                lat: placeOffer.lat, lng: placeOffer.lng, radiusKm: placeOffer.radiusKm,
                province: placeOffer.province, label: placeOffer.type === 'point' ? placeOffer.label : placeOffer.query,
              });
            }}>Show claims within {placeOffer.radiusKm} km</button>
            <button type="button" className="ui-btn" onClick={() => runSearch(placeOffer.query, mode, { asTyped: true })}>
              Search it as typed
            </button>
          </div>
        </div>
      )}

      {error && <p className="claims-error">⚠ {error}{error === NETWORK_ERROR && submitted?.query && (
        <> <button type="button" className="claims-error-retry" disabled={loading}
          onClick={retrySearch}>Try again</button></>
      )}</p>}


      {/* Claim-name resolution is not an ownership finding. The user has to say
          so out loud before these claims can enter the editor, because from
          there they flow into an exported map that a reader will take as a
          statement about who holds the ground. */}
      {isClaimNameResolved && allFeatures.length > 0 && (
        <div className="claims-namematch-gate" role="alert">
          <strong>Matched by claim name — ownership not established</strong>
          <span>{CLAIM_NAME_CAVEAT}</span>
          <label className="claims-namematch-check">
            <input
              type="checkbox"
              checked={claimNameConfirmed}
              onChange={(e) => setClaimNameConfirmed(e.target.checked)}
            />
            I understand these are claim-name matches, not confirmed holdings.
          </label>
        </div>
      )}

      {/* One notice region, ranked. The claim-name gate above stays separate
          and loud because it blocks an action; everything here is either true
          of this result set (expanded) or true of every result set (a chip). */}
      <ClaimNoticeStrip
        notices={claimNotices({
          adoption: adoptionNotice,
          scoping: claimsScopingWarning,
          isUs: isUS,
          hasResults: allFeatures.length > 0,
          // The gate renders itself; it is filtered out of the strip.
          nameMatched: false,
        })}
      />

      {relaxNotice && allFeatures.length > 0 && (
        // These results are NOT what was typed, so they have to say so before
        // the list rather than after it. A registry search that quietly widens
        // itself and presents the answer as exact is the one failure this
        // feature must not have — a reader could take a neighbouring company's
        // ground for their own, or a neighbouring claim number for theirs.
        <p className="claims-relaxed" role="status">
          {relaxNotice.headline}
          {relaxNotice.detail ? (
            <>
              <br />
              <span className="claims-empty-hint">{relaxNotice.detail}</span>
            </>
          ) : null}
        </p>
      )}

      {/* Not shown when the near-miss cap is what cut the list short: the
          relaxation notice above already says "capped at 50", and telling
          somebody to "narrow the search" when the search was WIDENED to answer
          them at all is advice pointing the wrong way. */}
      {results?.meta?.truncated && !results?.meta?.relaxedLimited && allFeatures.length > 0 && (
        <p className="claims-error" role="status">
          ⚠ Large result set — showing the first {allFeatures.length.toLocaleString()}
          {results.meta.totalKnown ? ` of ${results.meta.totalKnown.toLocaleString()}` : ''} claims.
          Narrow the search (full company name or claim number) to see everything.
        </p>
      )}

      {results && allFeatures.length === 0 && (
        <>
          {/* Two different failures, two different messages — "we couldn't link
              this company to a claim holder" is not "this company holds no
              claims here", and a US issuer holding Nevada ground through a
              subsidiary hits the first one. */}
          <p className={emptyMessage.kind === 'unresolved' ? 'claims-empty claims-empty--unresolved' : 'claims-empty'}>
            {emptyMessage.headline}
            {emptyMessage.detail ? <><br /><span className="claims-empty-detail">{emptyMessage.detail}</span></> : null}
            {emptyMessage.hint ? <><br /><span className="claims-empty-hint">{emptyMessage.hint}</span></> : null}
            {recoverySearch.mode === 'number' && officialRegistry(recoverySearch.province) ? (
              <><br /><a href={officialRegistry(recoverySearch.province).url} target="_blank" rel="noopener noreferrer"
                onClick={() => trackEvent('search_recovery_clicked', { province: recoverySearch.province, mode: 'number', action: 'official_registry' })}>
                Look it up in {officialRegistry(recoverySearch.province).name} ↗</a></>
            ) : null}
          </p>
          {recoverySearch.mode === 'company' && !isUsJurisdiction(recoverySearch.province) && (
            <React.Suspense fallback={null}>
              <HolderSuggest variant="didyoumean" query={recoverySearch.query} province={recoverySearch.province} onPick={pickHolder} />
            </React.Suspense>
          )}
          <ClaimRequestForm query={recoverySearch.query} province={recoverySearch.province}
            provinceLabel={recoveryCfg.label} mode={recoverySearch.mode} />
          <div className="claims-recovery-actions">
            {recoveryCfg.modes.filter(m => m !== recoverySearch.mode).map(m => (
              <button type="button" className="ui-btn" key={m} onClick={() => {
                setProvince(recoverySearch.province);
                handleModeChange(m);
                setQuery('');
                trackEvent('search_recovery_clicked', { province: recoverySearch.province, mode: recoverySearch.mode, action: m });
              }}>{m === 'number' ? (recoverySearch.province === 'yt' ? 'Try a grant number' : 'Try a claim number') : m === 'name' ? 'Try a claim name' : 'Try an owner name'}</button>
            ))}
            {onPickArea && recoverySearch.mode === 'company' && !isUsJurisdiction(recoverySearch.province)
              && looksLikePlaceName(recoverySearch.query) && (
              <button type="button" className="ui-btn" onClick={() => {
                trackEvent('search_recovery_clicked', { province: recoverySearch.province, mode: recoverySearch.mode, action: 'location' });
                onPickArea({ province: recoverySearch.province, query: recoverySearch.query });
              }}>Is it a place? Search by location</button>
            )}
            {recoverySearch.province === 'yt' && <a href="https://yukon.ca/en/mining" target="_blank" rel="noopener noreferrer"
              onClick={() => trackEvent('search_recovery_clicked', { province: recoverySearch.province, mode: recoverySearch.mode, action: 'official_registry' })}>Yukon mining resources ↗</a>}
            <button type="button" className="ui-btn" onClick={() => {
              setShowSearchHelp(true);
              trackEvent('search_recovery_clicked', { province: recoverySearch.province, mode: recoverySearch.mode, action: 'help' });
            }}>Need help finding this claim?</button>
          </div>
          {crossProvinceLoading && (
            <p className="claims-cross-province-checking">Checking other provinces…</p>
          )}
          {crossProvinceHits && crossProvinceHits.length > 0 && (
            <div className="claims-cross-province-hits">
              <p className="claims-cross-province-label">Found elsewhere:</p>
              {crossProvinceHits.map((hit) => (
                <button
                  key={hit.province.value}
                  type="button"
                  className="claims-cross-province-row"
                  onClick={() => handleSwitchProvince(hit)}
                >
                  <span>
                    {hit.province.label} — {hit.count} claim{hit.count !== 1 ? 's' : ''} found
                    {/* A hit found by a WIDENED search is not the thing that was
                        typed, and this row is the first place it is offered.
                        Saying it here keeps the qualifier attached from the
                        first mention rather than only after the switch. */}
                    {hit.data?.meta?.relaxedTo ? (
                      <span className="claims-cross-province-approx">
                        {' '}· closest match: {hit.data.meta.relaxedTo}
                      </span>
                    ) : null}
                  </span>
                  <span className="claims-cross-province-switch">Switch &amp; view →</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {showSearchHelp && <React.Suspense fallback={<p role="status">Opening help…</p>}>
        <ClaimSearchHelp onClose={() => setShowSearchHelp(false)}
          initialMessage={`I need help finding a claim in ${recoveryCfg.label}. `}
          context={{ province: recoverySearch.province, mode: recoverySearch.mode, outcome: 'empty' }} />
      </React.Suspense>}

      {allFeatures.length >= 500 && (
        <p className="claims-limit-warning">⚠ Showing first 500 results — try a more specific search if your target is missing.</p>
      )}

      {/* US claim-type filter (lode/placer/mill/tunnel). Applies to whichever
          list renders below — US company results are grouped geographically,
          not by holder, so the chips can't live inside the flat list. */}
      {isUS && results && (allFeatures.length > 0 || usTypeFilter !== 'all') && (
        <div className="claims-mode-tabs" style={{ marginTop: 4 }}>
          {[{ value: 'all', label: 'All types' }, ...US_CLAIM_TYPES].map((t) => (
            <button
              key={t.value}
              type="button"
              className={`claims-mode-tab${usTypeFilter === t.value ? ' active' : ''}`}
              onClick={() => setUsTypeFilter(t.value)}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Company mode: owner picker */}
      {showOwnerPicker && (
        <>
          <p className="claims-owner-hint">
            Found {owners.length} matching companies — select the right one:
          </p>
          <div className="claims-owner-list">
            {owners.map(({ name, count, totalHa }) => (
              <button key={name} className="claims-owner-row" onClick={() => handleOwnerSelect(name)}>
                <span className="claims-owner-name">{name}</span>
                <span className="claims-owner-meta">
                  {count} claim{count !== 1 ? 's' : ''}{totalHa > 0 ? ` · ${totalHa.toFixed(0)} ha` : ''}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Company mode: claim groups */}
      {showGroups && (
        <>
          {owners.length > 1 && (
            <button className="claims-owner-back" onClick={handleBackToOwners}>
              ← {activeOwner}
            </button>
          )}

          {groups.length === 0 && <p className="claims-empty">No active claims found for this owner.</p>}

          {groups.length > 0 && (
            <>
              <div className="claims-list-header">
                <label className="claims-select-all">
                  <input type="checkbox" checked={allGroupsSelected} onChange={e => handleSelectAll(e.target.checked)} />
                  {allGroupsSelected ? 'Deselect All' : 'Select All'}
                  <span className="claims-count-badge">{groups.length} area{groups.length !== 1 ? 's' : ''}</span>
                </label>
                {selectedGroups.size > 0 && (
                  <span className="claims-selection-summary">
                    {totalSelectedClaims} claims{totalSelectedHa > 0 ? ` · ${totalSelectedHa.toFixed(0)} ha` : ''}
                  </span>
                )}
              </div>

              <div className="claims-results-list">
                {groups.map((group, gi) => {
                  const isSel = selectedGroups.has(gi);
                  const isExp = expandedGroups.has(gi);
                  return (
                    <div key={gi} className={`claims-group${isSel ? ' selected' : ''}`}>
                      <div className="claims-group-header">
                        <input type="checkbox" checked={isSel} onChange={() => toggleGroup(gi)} className="claims-group-check" />
                        <div className="claims-group-info" onClick={() => toggleGroup(gi)}>
                          <span className="claims-group-label">{group.label}</span>
                          <span className="claims-group-meta">
                            {group.features.length} claim{group.features.length !== 1 ? 's' : ''} · {group.totalHa > 0 ? `${group.totalHa.toFixed(0)} ha` : ''}
                            {group.earliestExpiry ? ` · exp. ${group.earliestExpiry}${group.latestExpiry && group.latestExpiry !== group.earliestExpiry ? `–${group.latestExpiry}` : ''}` : ''}{group.expiredCount > 0 ? ` · ${group.expiredCount} expired` : ''}
                            {group.qcVerifyCount > 0 ? ` · ${group.qcVerifyCount} with past dates or conflicting archive rows; verify status in GESTIM` : ''}
                          </span>
                        </div>
                        <button className="claims-group-expand" type="button" onClick={e => toggleExpand(gi, e)} title={isExp ? 'Collapse' : 'Expand claims'}>
                          {isExp ? '▲' : '▼'}
                        </button>
                      </div>

                      {isExp && (
                        <div className="claims-group-items">
                          {group.features.map((f, fi) => {
                            const p = f.properties || {};
                            return (
                              <div key={fi} className="claims-subrow">
                                <span className="claims-result-number">{p.TAG_NUMBER || p.TENURE_NUMBER_ID || '—'}</span>
                                <span className="claims-result-type">{p.TITLE_TYPE_DESCRIPTION || ''}</span>
                                <span className="claims-result-meta">
                                  {p.AREA_IN_HECTARES ? `${Number(p.AREA_IN_HECTARES).toFixed(1)} ha` : ''}
                                  {province === 'qc' ? qcClaimDetails(p) : p.GOOD_TO_DATE ? ` · ${String(p.GOOD_TO_DATE).slice(0, 10)}` : ''}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="claims-add-bar">
                <button className="share-generate-btn" disabled={importBlocked} onClick={handleAddGroups}>
                  {importBlocked
                    ? 'Confirm the claim-name notice above to continue'
                    : selectedGroups.size === 0
                      ? groups.length === 1
                        ? `Add ${countLabel(groups[0].features.length)} to map`
                        : `Add all ${groups.length} areas to map (${allGroupClaims} claims)`
                      : selectedGroups.size === 1
                        ? `Add ${countLabel(totalSelectedClaims, '')} to map`
                        : `Add ${selectedGroups.size} areas to map (${totalSelectedClaims} claims)`}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {/* A pasted list: which numbers came back, and which did not. */}
      {results?.meta?.numberList && (
        <p className="claims-relaxed" role="status">
          Found {results.meta.numberList.found.length} of {results.meta.numberList.requested} claim numbers.
          {results.meta.numberList.missing.length > 0 && (
            <>
              <br />
              <span className="claims-empty-hint">
                Not in our {recoveryCfg.label} data: {results.meta.numberList.missing.slice(0, 20).join(', ')}
                {results.meta.numberList.missing.length > 20 ? ` and ${results.meta.numberList.missing.length - 20} more` : ''}.
                {officialRegistry(recoverySearch.province) ? (
                  <> Check them in <a href={officialRegistry(recoverySearch.province).url} target="_blank" rel="noopener noreferrer">{officialRegistry(recoverySearch.province).name} ↗</a>.</>
                ) : ' Check them in the official registry.'}
              </span>
            </>
          )}
        </p>
      )}

      {/* Flat list for claim # and map sheet searches */}
      {showFlatList && (
        <>
          <div className="claims-list-header">
            <label className="claims-select-all">
              <input type="checkbox" checked={allFlatSelected} onChange={e => handleSelectAllFlat(e.target.checked)} />
              {allFlatSelected ? 'Deselect All' : 'Select All'}
              <span className="claims-count-badge">{allFeatures.length} claim{allFeatures.length !== 1 ? 's' : ''}</span>
            </label>
            {selectedFlat.size > 0 && (
              <span className="claims-selection-summary">{selectedFlat.size} selected{flatSelectedHa > 0 ? ` · ${flatSelectedHa.toFixed(0)} ha` : ''}</span>
            )}
          </div>

          <div className="claims-results-list">
            {allFeatures.map((f, i) => {
              const p = f.properties || {};
              const isSel = selectedFlat.has(i);
              return (
                <label key={i} className={`claims-result-row${isSel ? ' selected' : ''}`}>
                  <input type="checkbox" checked={isSel} onChange={() => toggleFlat(i)} />
                  <div className="claims-result-info">
                    <span className="claims-result-number">{p.TAG_NUMBER || p.TENURE_NUMBER_ID || '—'}</span>
                    <span className="claims-result-holder">{p.CLAIM_NAME || p.OWNER_NAME || '—'}</span>
                    <span className="claims-result-meta">
                      {p.TITLE_TYPE_DESCRIPTION || ''}{province !== 'qc' && p.STATUS ? ` · ${p.STATUS}` : ''} · {p.AREA_IN_HECTARES ? `${Number(p.AREA_IN_HECTARES).toFixed(1)} ha` : ''}
                      {province === 'qc' ? qcClaimDetails(p) : p.GOOD_TO_DATE ? ` · exp. ${String(p.GOOD_TO_DATE).slice(0, 10)}` : ''}
                    </span>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="claims-add-bar">
            <button className="share-generate-btn" disabled={importBlocked || (requireExplicitNumberPick && selectedFlat.size === 0)} onClick={handleAddFlat}>
              {importBlocked
                ? 'Confirm the claim-name notice above to continue'
                : requireExplicitNumberPick && selectedFlat.size === 0
                  ? 'Select a matching claim before adding'
                  : `Add ${countLabel(selectedFlat.size || allFeatures.length, selectedFlat.size ? '' : 'all ')} to map`}
            </button>
          </div>
        </>
      )}

      {province === 'qc' && allFeatures.length > 0 && <>
        <p className="claims-registry-notice">{qcSourceArchive}. Check the <a href="https://gestim.mines.gouv.qc.ca/" target="_blank" rel="noopener noreferrer">current GESTIM record</a>; a recorded date alone does not establish present status.</p>
        <QuebecRegistryNotice className="claims-registry-notice" />
      </>}

      <button className="export-hd-skip" onClick={onBack}>← Back</button>
    </>
  );
}
