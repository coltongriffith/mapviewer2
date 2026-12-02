// Which volcanoes are erupting now, from the Smithsonian Global Volcanism Program (GVP)
// eruption records. scripts/viral/volcanoes/live.mjs writes public/volcanoes/live.json with it.
//
// GVP has no "ongoing" flag. For an eruption that is still going, it moves the end date
// forward to the latest report, so: a confirmed eruption whose end date is within WINDOW_DAYS
// of the newest end date in the records counts as erupting now. If the newest date is itself
// older than STALE_DAYS, the feed has stopped updating and nothing is reported as current.

export const GVP_ERUPTIONS_URL = 'https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature&typeName=GVP-VOTW:Smithsonian_VOTW_Holocene_Eruptions&outputFormat=csv';
export const WINDOW_DAYS = 31;
export const STALE_DAYS = 90;

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// "Chillan, Nevados de" -> "Nevados de Chillan", as GVP lists some names surname-first.
export const displayName = (n) => (/^[^,]+, [^,]+$/.test(n) ? n.split(', ').reverse().join(' ') : n);

const day = (y, m, d) => Date.UTC(Number(y), Math.max(1, Number(m) || 1) - 1, Math.max(1, Number(d) || 1));
const iso = (t) => new Date(t).toISOString().slice(0, 10);

export function currentEruptions(rows, now = Date.now()) {
  const confirmed = rows.filter((r) => r.Activity_Type === 'Confirmed Eruption' && r.EndDateYear !== '');
  if (!confirmed.length) return { through: null, stale: true, volcanoes: [] };
  const end = (r) => day(r.EndDateYear, r.EndDateMonth, r.EndDateDay);
  const latest = Math.max(...confirmed.map(end));
  const stale = now - latest > STALE_DAYS * 864e5;
  const byVolcano = new Map();
  if (!stale) {
    for (const r of confirmed) {
      if (latest - end(r) > WINDOW_DAYS * 864e5) continue;
      const m = /POINT \(([-\d.]+) ([-\d.]+)\)/.exec(r.GeoLocation || '');
      if (!m) continue;
      const v = {
        id: Number(r.Volcano_Number), n: displayName(r.Volcano_Name), la: Number(m[1]), lo: Number(m[2]),
        since: r.StartDateYear ? iso(day(r.StartDateYear, r.StartDateMonth, r.StartDateDay)) : null,
        last: iso(end(r)),
      };
      const had = byVolcano.get(v.id);
      if (!had || v.last > had.last) byVolcano.set(v.id, v);
    }
  }
  return { through: iso(latest), stale, volcanoes: [...byVolcano.values()].sort((a, b) => a.n.localeCompare(b.n)) };
}
