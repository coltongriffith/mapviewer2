// User-facing text for degraded US state scoping, and for the two zero-result
// outcomes that must never share a message.
//
// api/claims.js declares how it scoped every US claim set (meta.scopingMethod:
// geo_state | legal_description | admin_state | serial_prefix). geo_state and
// legal_description (the PLSS state on each claim's own legal description) are
// geographically precise. The other two are administrative — a BLM state office can administer
// cases in another state — so a claim set produced under them may omit claims
// inside the state and include claims outside it.
//
// These maps go into NI 43-101 technical reports and investor decks. A
// wrong-but-plausible claim set is the worst failure this product can produce,
// so a degraded scope is stated wherever the claims are shown: in the search
// results AND on the map itself, carried through the layer's provenance.

export const SCOPING_WARNINGS = {
  // Only degraded when Oregon/Washington claims with no location on record had
  // to be left out; the server's note gives the count.
  legal_description: {
    short: 'Some claims could not be placed',
    detail: 'A few claims administered by the Oregon/Washington BLM office have no location on record, so they could not be placed in either state and were left out. Verify against BLM records before using this in a filing.',
  },
  admin_state: {
    short: 'Approximate state scoping',
    detail: 'These claims were selected by administering BLM office, not by claim location — the geographic state field is unavailable right now. Claims near the state line may be missing, and a few may sit outside the state. Verify against BLM records before using this in a filing.',
  },
  serial_prefix: {
    short: 'Approximate state scoping (serial prefix)',
    detail: 'The BLM state fields are unavailable, so these claims were selected by case-serial prefix. Serial prefixes follow the administering BLM office rather than the claim location, so claims near the state line may be missing, and a few may sit outside the state. Verify against BLM records before using this in a filing.',
  },
};

// Warning for a claims response, or null when scoping was precise (or the
// jurisdiction needs no scoping at all, e.g. Canadian provinces).
export function scopingWarning(meta) {
  if (!meta?.scopingDegraded) return null;
  const preset = SCOPING_WARNINGS[meta.scopingMethod];
  if (!preset) {
    return { short: 'Approximate state scoping', detail: meta.scopingNote || 'State scoping is degraded for this result set.', method: meta.scopingMethod || 'unknown' };
  }
  // Prefer the server's own note when it sent one — it names the actual field.
  return { ...preset, detail: meta.scopingNote || preset.detail, method: meta.scopingMethod };
}

// Zero results have two distinct causes and two distinct messages.
//
//   unresolved  we could not link the company to any BLM claimant or claim
//               name. Says nothing about whether it holds ground.
//   empty       the company resolved and genuinely holds no claims here.
//
// Collapsing these into one "no claims found" is the bug: a US issuer whose
// Nevada ground sits under a subsidiary looks identical to one that owns
// nothing. Never merge them.
// An NTS map sheet: three digits, a letter, and optionally a two-digit
// subdivision — "093K", "082F056", "103I 09".
//
// B.C.'s registry layer publishes no map sheet column, so there is no search to
// route this to. It still arrives, because typing your own sheet number is one
// of the most natural things a prospector does, and it now lands in company
// search where it will always find nothing. Left alone it reads as "no claims
// on this sheet", which is the one thing it does not mean.
export function looksLikeMapSheet(query) {
  return /^\d{3}\s?[A-Za-z]\s?\d{0,3}$/.test(String(query ?? '').trim());
}

// The registry of record a claim number can be checked in, for the searches
// that name a number we do not hold.
const OFFICIAL_REGISTRIES = {
  qc: { name: 'GESTIM', url: 'https://gestim.mines.gouv.qc.ca/' },
  on: { name: 'Ontario MLAS', url: 'https://www.lioapplications.lrc.gov.on.ca/MLAS/Index.html?viewer=MLAS.MLAS&locale=en-CA' },
  bc: { name: 'Mineral Titles Online', url: 'https://www.mtonline.gov.bc.ca/' },
};
export const officialRegistry = (province) => OFFICIAL_REGISTRIES[province] || null;

export function emptyResultMessage({ resolution, query, jurisdictionLabel, isUs, mode, province }) {
  if (resolution?.status === 'unresolved') {
    const base = `We couldn't link "${query}" to a claim holder in ${jurisdictionLabel}.`;
    if (resolution.reason === 'no_claimant_field') {
      return {
        kind: 'unresolved',
        headline: base,
        detail: 'BLM\'s public map data publishes no claimant names, so there is nothing to match a company against directly. This is not a statement that the company holds no ground here.',
        hint: isUs
          ? 'US claims are usually recorded under a subsidiary ("… US Inc.", "… Nevada LLC"). Try the subsidiary name, or a claim name, or look up serial numbers in BLM\'s Customer Info Report and search a serial.'
          : 'Try a claim number instead.',
      };
    }
    return {
      kind: 'unresolved',
      headline: base,
      detail: 'We tried the company name, its known US subsidiaries, and a close-name match — none of them matched a holder record. This is not a statement that the company holds no ground here.',
      hint: isUs
        ? 'US claims are usually recorded under a subsidiary ("… US Inc.", "… Nevada LLC") and BLM often lists the locator rather than the owner. Try the subsidiary name, or search a serial number.'
        : 'Try a shorter name, an alternate spelling, or a claim number.',
    };
  }
  // A Canadian registry records the legal entity ON TITLE, which for an
  // operating company is very often a project subsidiary rather than the name
  // on the news release — in B.C., Taseko's ground stands in the name of
  // GIBRALTAR MINES LTD. and Artemis Gold's in that of BW GOLD LTD. So "no
  // claims found" must not be allowed to read as "this company holds nothing
  // here", for the same reason the US branch above refuses to conflate them.
  //
  // The hint leads with a shorter name because the telemetry is unambiguous
  // about which move works: one-word searches returned something 74% of the
  // time, while every search of a full legal name returned nothing.
  //
  // Nothing here asserts a corporate relationship we have not verified — it
  // tells the user how title is recorded and lets them search accordingly.
  // Guidance has to answer the question the user actually asked. Somebody whose
  // CLAIM NUMBER or MAP SHEET found nothing is not helped by being told to try
  // a subsidiary name — that is advice about a search they did not run, and it
  // displaced the spelling hint that did apply to them.
  const isCompanySearch = mode === undefined || mode === 'company';

  if (province === 'yt') {
    return {
      kind: 'empty',
      headline: `No quartz claims matched "${query}" in Yukon.`,
      detail: 'This search covers quartz claims only. Placer claims are in a separate dataset; an empty match does not establish that the ground is unheld.',
      hint: isCompanySearch
        ? 'Try one distinctive word from the registered owner or subsidiary name, or search a grant number.'
        : 'Check the grant number in your source document, including its letter prefix, or try the registered owner name.',
    };
  }

  if (looksLikeMapSheet(query)) {
    return {
      kind: 'empty',
      headline: `Map sheet search is not available for ${jurisdictionLabel}.`,
      detail: `"${query}" looks like an NTS map sheet. The registry does not publish `
        + 'a map sheet field, so claims cannot be looked up by sheet number. This is '
        + 'not a statement that the sheet holds no claims.',
      hint: 'Search by company name or claim number, or pan the map to that area and '
        + 'use the claims overlay to see what is staked there.',
    };
  }

  if (!isCompanySearch) {
    return {
      kind: 'empty',
      headline: `No active claims found for "${query}" in ${jurisdictionLabel}.`,
      // Quebec is a weekly copy of GESTIM's active titles, not a live query,
      // so a missing number has two innocent explanations worth saying.
      detail: province === 'qc'
        ? 'Our Quebec data is the public file of active GESTIM titles, refreshed weekly, so a title registered since the last refresh — or one that is no longer active — will not be in it.'
        : null,
      hint: 'Check the number and try again, or search by company name instead.',
    };
  }

  // Quebec earns its own sentence. GESTIM is francophone and records the legal
  // name on title, so the market's English name is frequently not the stored
  // one — "Vior Gold Corporation" is on title as "Corporation Aurifere Vior
  // Inc.", where the word for gold is aurifere. Roughly a quarter of Quebec's
  // claims sit under French-vocabulary names.
  //
  // The search already retries with looser tokens before giving up, so reaching
  // this message means even the distinctive word found nothing. The advice that
  // remains is about the VOCABULARY, not about typing less.
  if (province === 'qc') {
    return {
      kind: 'empty',
      headline: `No active claims found for "${query}" in ${jurisdictionLabel}.`,
      detail: 'Quebec records the legal name on title, usually in French, and often '
        + 'a project subsidiary rather than the parent. This is not a statement that '
        + 'the company holds no ground here.',
      hint: 'Try the French form of the name (gold is often "aurifere", mining '
        + '"miniere", resources "ressources"), the subsidiary that holds the project, '
        + 'or a claim number.',
    };
  }

  return {
    kind: 'empty',
    headline: `No active claims found for "${query}" in ${jurisdictionLabel}.`,
    detail: isUs ? null
      : 'Registries record the legal entity on title, which is often a project '
        + 'subsidiary rather than the parent company. This is not a statement '
        + 'that the company holds no ground here.',
    hint: isUs
      ? 'Try a shorter name or check spelling.'
      : 'Try one distinctive word from the name, the subsidiary that holds the '
        + 'project, or a claim number.',
  };
}

/** The registry was down and an older saved copy answered (meta.mirrorStale): say so, with its date. */
export function savedCopyNotice(meta) {
  if (!meta?.mirrorStale || !meta.mirrorRetrievedAt) return null;
  return `The live registry is down. These claims are from our saved copy of ${meta.mirrorRetrievedAt}, so later changes are missing.`;
}
