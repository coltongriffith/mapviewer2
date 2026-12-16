// Map image naming and wording for the /companies/ pages: descriptive file names,
// alt text, the visible caption and the share image. Every word comes from the
// issuer list, the claims, the hand-checked company facts and the record of
// which neighbours 06b drew on the map (data/pseo/map_neighbours.json).

import fs from 'node:fs';
import path from 'node:path';
import { shortName, PROV_NAME } from './companyCopy.mjs';

export const MAP_SIZE = { width: 1600, height: 1000 };
export const OG_SIZE = { width: 1200, height: 630 };

export function slugify(s) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// dolly-varden-silver-dv-claims-map-bc: company (without Corp./Ltd.), ticker, province code(s).
export function mapAssetBase(iss, provs) {
  const prov = provs.map((p) => slugify(p)).filter(Boolean).join('-');
  return [slugify(shortName(iss.company)), slugify(iss.ticker), 'claims-map', prov].filter(Boolean).join('-');
}

export function mapAssetFiles(iss, provs) {
  const base = mapAssetBase(iss, provs);
  return { base, map: `${base}.webp`, map800: `${base}-800.webp`, og: `${base}-og.jpg` };
}

// What 06b writes, before 07 gives the files their descriptive names.
export function legacyAssetFiles(ticker) {
  return { map: `${ticker}-map.webp`, map800: `${ticker}-map-800.webp`, og: `${ticker}-og.jpg` };
}

// Move freshly rendered [TICKER]-map.webp files to their descriptive names. A fresh
// render always wins over an older descriptive file. Returns the kinds it moved.
export function adoptRenderedAssets(dir, ticker, files) {
  const legacy = legacyAssetFiles(ticker);
  const moved = [];
  for (const kind of ['map', 'map800', 'og']) {
    const from = path.join(dir, legacy[kind]);
    if (!fs.existsSync(from)) continue;
    fs.renameSync(from, path.join(dir, files[kind]));
    moved.push(kind);
  }
  return moved;
}

export function loadMapNeighbours(file) {
  if (!fs.existsSync(file)) return new Map();
  return new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))
    .filter(([t, v]) => !t.startsWith('_') && Array.isArray(v)).map(([t, v]) => [t.toUpperCase(), v.map(String)]));
}

const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const others = (n) => (n > 0 ? ` and ${n} other${n === 1 ? '' : 's'}` : '');
const named = (xs, max) => (xs.length > max ? `${xs.slice(0, max).join(', ')}${others(xs.length - max)}` : list(xs));

// drawn: the other directory companies on the image, largest first ([{ ticker, company }]),
//        or null when 06b left no record for this map.
// projects: { BC: ['Hank'], ... } as the company's own website lists them.
export function mapWording({ iss, provs, drawn = null, projects = {}, registryNames = '', dataDate = '' }) {
  const short = shortName(iss.company);
  const provNames = provs.map((p) => PROV_NAME[p] || p).join(' and ');
  const ex = `${iss.exchange}: ${iss.ticker}`;
  const names = (drawn || []).map((n) => shortName(n.company));
  const projectLines = Object.entries(projects).map(([prov, p]) => `Company-reported ${prov} project${p.length > 1 ? 's' : ''}: ${list(p)}.`);
  const neighAlt = names.length ? ` Neighbouring claim holders shown: ${named(names, 3)}.`
    : drawn ? '' : ' Neighbouring claim holders are shown in grey.';
  const title = `${iss.company} (${ex}) mineral claims map, ${provNames}`;
  const alt = `${title}.${projectLines.length ? ` ${projectLines.join(' ')}` : ''}${neighAlt}`;
  const lead = `Map of ${short} (${ex}) mineral claims in ${provNames}.`;
  const src = registryNames ? ` Claims from ${registryNames}${dataDate ? `, ${dataDate}` : ''}.` : '';
  const caption = `${lead}${projectLines.length ? ` ${projectLines.join(' ')}` : ''}${names.length ? ` Neighbouring claim holders shown: ${named(names, 5)}.` : ''}${src}`;
  return { title, alt, caption, lead, projectLines, src, shown: (drawn || []).slice(0, 5), more: Math.max(0, (drawn || []).length - 5) };
}
