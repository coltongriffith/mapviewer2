import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCompanyFacts, aboutLine, projectsFor, recordSnapshot, changeLine } from '../scripts/pseo/companyExtras.mjs';

const ROOT = process.cwd();
const page = (t) => readFileSync(join(ROOT, 'public', 'companies', t, 'index.html'), 'utf8');
const ld = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const corp = (html) => ld(html)['@graph'].find((n) => n['@type'] === 'Corporation');

function factsFile(obj) {
  const f = join(mkdtempSync(join(tmpdir(), 'facts-')), 'facts.json');
  writeFileSync(f, JSON.stringify(obj));
  return f;
}

describe('loadCompanyFacts', () => {
  it('keeps checked entries and drops incomplete or unsafe ones', () => {
    const m = loadCompanyFacts(factsFile({
      _about: 'note',
      AAA: { website: 'https://a.example/', bc_projects: ['North'], commodities: ['Gold'], source_url: 'https://a.example/p', checked: '2026-12-01' },
      BBB: { website: 'http://insecure.example/', bc_projects: [], checked: '2026-12-01' },
      CCC: { website: 'https://c.example/', bc_projects: ['X'], checked: '2026-12-01' },
      DDD: { website: 'https://d.example/', checked: 'yesterday' },
      EEE: { website: 'https://e.example/', checked: '2026-12-01', status_note: 'Renamed.' },
      FFF: { website: 'https://f.example/', checked: '2026-12-01', logo: '/companies-assets/logos/f.png' },
      GGG: { website: 'https://g.example/', checked: '2026-12-01', logo: '/companies-assets/logos/g.png', logo_permission: 'CEO by email, 2026-12-01' },
    }));
    expect([...m.keys()].sort()).toEqual(['AAA', 'FFF', 'GGG']);
    expect(m.get('AAA').commodities).toEqual(['gold']);
    expect(m.get('FFF').logo).toBeNull();
    expect(m.get('GGG').logo).toBe('/companies-assets/logos/g.png');
  });

  it('loads every ticker in the tracked facts file', () => {
    const m = loadCompanyFacts(join(ROOT, 'data', 'pseo', 'manual', 'company_facts.json'));
    expect(m.size).toBeGreaterThanOrEqual(30);
    expect(m.get('DV').statusNote).toMatch(/Contango/);
    expect(m.get('DV').websiteIsSuccessor).toBe(true);
  });
});

describe('aboutLine', () => {
  const f = { byProvince: { BC: ['Golddigger'] }, commodities: ['gold'] };
  it('names the projects without tying them to the claims', () => {
    expect(aboutLine('Goliath Resources', f)).toBe('On its website, Goliath Resources lists the Golddigger project in British Columbia, exploring for gold.');
    expect(aboutLine('X', { byProvince: { BC: ['A', 'B', 'C'] }, commodities: [] })).toBe('On its website, X lists the A, B and C projects in British Columbia.');
  });
  it('names Ontario projects, and only for provinces the page shows', () => {
    const m = loadCompanyFacts(factsFile({ OOO: { website: 'https://o.example/', bc_projects: ['Homathko'], on_projects: ['Reid', 'Crawford'], commodities: ['nickel'], source_url: 'https://o.example/p', checked: '2026-12-02' } }));
    const o = m.get('OOO');
    expect(o.byProvince).toEqual({ BC: ['Homathko'], ON: ['Reid', 'Crawford'] });
    expect(aboutLine('Nickel Co', o, ['ON'])).toBe('On its website, Nickel Co lists the Reid and Crawford projects in Ontario, exploring for nickel.');
    expect(aboutLine('Nickel Co', o, ['BC', 'ON'])).toBe('On its website, Nickel Co lists the Homathko project in British Columbia and the Reid and Crawford projects in Ontario, exploring for nickel.');
    expect(projectsFor(o, ['BC'])).toEqual({ BC: ['Homathko'] });
    expect(aboutLine('Nickel Co', { ...o, byProvince: { ON: ['Reid'] } }, ['BC'])).toBeNull();
  });
  it('says nothing without projects', () => {
    expect(aboutLine('X', null)).toBeNull();
    expect(aboutLine('X', { byProvince: {}, commodities: ['gold'] })).toBeNull();
  });
});

describe('snapshots and the change line', () => {
  const c = (id, ha) => ({ claim_id: id, area_ha: ha });
  it('keeps the previous snapshot on a same-date rebuild and shifts it on a newer date', () => {
    const store = {};
    recordSnapshot(store, 'T', '2026-09-01', [c('1', 100), c('2', 50)]);
    expect(changeLine(store.T)).toBeNull();
    recordSnapshot(store, 'T', '2026-09-01', [c('1', 100), c('2', 50)]);
    expect(store.T.previous).toBeUndefined();
    recordSnapshot(store, 'T', '2026-10-01', [c('1', 100), c('3', 400), c('4', 20)]);
    expect(store.T.previous.date).toBe('2026-09-01');
    expect(changeLine(store.T)).toBe('Since the 2026-09-01 registry snapshot: 2 claims added and 1 claim dropped (net +370 ha).');
    // A template rebuild on the same date keeps that previous snapshot.
    recordSnapshot(store, 'T', '2026-10-01', [c('1', 100), c('3', 400), c('4', 20)]);
    expect(store.T.previous.date).toBe('2026-09-01');
  });
  it('states no change plainly', () => {
    const store = {};
    recordSnapshot(store, 'T', '2026-09-01', [c('1', 100)]);
    recordSnapshot(store, 'T', '2026-10-01', [c('1', 100)]);
    expect(changeLine(store.T)).toBe('Since the 2026-09-01 registry snapshot, the claim list has not changed.');
  });
});

describe('generated pages', () => {
  it('shows the DV merger notice and does not claim the successor site as DV', () => {
    const html = page('dv');
    expect(html).toContain('class="co-update"');
    expect(html).toContain('Contango Silver &amp; Gold');
    expect(corp(html).sameAs).toBeUndefined();
    expect(html).toContain('Successor company website');
  });
  it('links the company website in key facts and sameAs', () => {
    const html = page('got');
    expect(corp(html).sameAs).toEqual(['https://goliathresourcesltd.com/']);
    expect(html).toContain('BC projects (company-reported)');
    expect(html).not.toContain('The registry does not record');
  });
  it('offers the logo link on every company page', () => {
    expect(page('got')).toContain(`subject=${encodeURIComponent('Add our logo: GOT')}`);
  });
});
