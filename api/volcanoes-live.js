// GET /api/volcanoes-live: volcanoes erupting now, for the live pins and count on /volcanoes/.
// Reads the Smithsonian GVP eruption records (public WFS) and caches the answer at the edge
// for 6 hours, so GVP sees a handful of requests a day however many people open the page.
// The rule for "erupting now" is in shared/volcanoesLive.js.

import { applyCors, handleMethods } from './_lib/guard.js';
import { GVP_ERUPTIONS_URL, parseCsv, currentEruptions } from '../shared/volcanoesLive.js';

export default async function handler(req, res) {
  applyCors(req, res);
  if (handleMethods(req, res, ['GET'])) return;
  const fromYear = new Date().getUTCFullYear() - 1;
  const url = `${GVP_ERUPTIONS_URL}&CQL_FILTER=${encodeURIComponent(`EndDateYear>=${fromYear}`)}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'text/csv' } });
    if (!r.ok) throw new Error(`GVP answered ${r.status}`);
    const out = currentEruptions(parseCsv(await r.text()));
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
    res.status(200).json({ source: 'Smithsonian Global Volcanism Program', fetched: new Date().toISOString(), ...out });
  } catch {
    // The page keeps working without this (it falls back to the static map), so fail quietly
    // and let the edge retry soon.
    res.setHeader('Cache-Control', 'public, s-maxage=300');
    res.status(502).json({ error: 'volcano data unavailable' });
  }
}
