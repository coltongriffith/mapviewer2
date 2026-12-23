import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { isExactHolderMatch, topHolder } from '../src/utils/holderMatch.js';
import { registryRequest, runLadder } from '../api/claims.js';
import { friendlySearchError, REGISTRY_ERROR } from '../src/hooks/useClaims.js';

vi.mock('../src/utils/track', () => ({ trackSearch: vi.fn(), trackEvent: vi.fn() }));

const claims = (owner, n = 1, meta = {}) => ({
  type: 'FeatureCollection', meta,
  features: Array.from({ length: n }, (_, i) => ({ type: 'Feature', geometry: null, properties: { OWNER_NAME: owner, TAG_NUMBER: `${i}`, AREA_IN_HECTARES: 10 } })),
});
const relaxed = (to, relaxedMatch = 'tokens') => ({ relaxedFrom: 'typed', relaxedTo: to, relaxedKind: 'owner', relaxedMatch });

describe('isExactHolderMatch', () => {
  it.each([
    ['(100) BOLD VENTURES INC.', 'Bold Ventures', true],
    ['RAMBOLD, JESSE LEIGH', 'Bold', false],
    ['AGNICO EAGLE MINES LIMITED', 'agnico eagle', true],
    ['Aurifère Québec Ltée', 'auriferes', false],
    ['EAGLE PLAINS RESOURCES LTD.', 'Resources Eagle Plains Inc', true],
  ])('%s for "%s" is %s', (owner, query, want) => {
    expect(isExactHolderMatch(claims(owner), query)).toBe(want);
  });

  it('never calls a widened answer exact', () => {
    expect(isExactHolderMatch(claims('GENERATION HYDROGEN LTD.', 6, relaxed('generation')), 'Generation Mining')).toBe(false);
    expect(topHolder(claims('(100) Generation PGM Inc.'))).toBe('Generation PGM Inc.');
  });
});

describe('registry requests', () => {
  const layer = 'https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/MLAS/mlas_op/MapServer/1/query';
  it('posts a query too long for a GET, and only then', () => {
    expect(registryRequest(`${layer}?where=A&f=json`)).toEqual({ url: `${layer}?where=A&f=json`, init: {} });
    const where = `UPPER(HOLDER) LIKE '%${'TREASURY%'.repeat(300)}'`;
    const sent = registryRequest(`${layer}?${new URLSearchParams({ where, f: 'json' })}`);
    expect(sent.url).toBe(layer);
    expect(sent.init.method).toBe('POST');
    expect(sent.init.body.get('where')).toBe(where);
  });

  it('keeps "no results" when only the typo search fails, but not when the search itself does', async () => {
    const run = async (step) => { if (step.fails) throw new Error('Upstream 404'); return { features: [], meta: {} }; };
    await expect(runLadder([{}, { fuzzy: true, fails: true }], run)).resolves.toMatchObject({ features: [], step: null });
    await expect(runLadder([{ fails: true }, { fuzzy: true }], run)).rejects.toThrow('Upstream 404');
  });

  it('says a failed registry plainly', () => {
    expect(friendlySearchError(new Error('Upstream 404: the registry is blocking automated requests'))).toBe(REGISTRY_ERROR);
  });
});

describe('a B.C. answer that is only similar', () => {
  let byProvince;
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const p = new URL(url, 'https://x.test').searchParams.get('province');
      return { ok: true, json: async () => byProvince[p] || claims('', 0) };
    }));
  });
  const open = async (query) => {
    const { default: RegistrySearch } = await import('../src/components/RegistrySearch.jsx');
    return render(<RegistrySearch onImport={() => {}} onBack={() => {}} initialQuery={query} initialProvince="bc" autoSearch />);
  };
  const provinceShown = (view) => view.container.querySelector('.claims-province-select').value;

  it('gives way to the company itself in another province', async () => {
    byProvince = {
      bc: claims('RAMBOLD, JESSE LEIGH', 1, relaxed('bold')),
      on: claims('(100) BOLD VENTURES INC.', 3),
      // Bigger, but not the company that was typed.
      sk: claims('BOLDER HOLDINGS', 50, relaxed('bold')),
    };
    const view = await open('Bold Ventures');
    await waitFor(() => expect(provinceShown(view)).toBe('on'));
    expect(screen.getAllByText(/only had similar names for Bold Ventures/).length).toBeGreaterThan(0);
  });

  it('stays, with the other names listed, when nowhere has the exact one', async () => {
    byProvince = {
      bc: claims('GENERATION HYDROGEN LTD.', 6, relaxed('generation')),
      on: claims('(100) Generation PGM Inc.', 9, relaxed('generation')),
    };
    const view = await open('Generation Mining');
    const row = await screen.findByRole('button', { name: /Ontario — 9 claims found.*Generation PGM Inc\./ });
    expect(provinceShown(view)).toBe('bc');
    fireEvent.click(row);
    expect(provinceShown(view)).toBe('on');
    expect(screen.getByText(/No exact match for .* in Ontario/)).toBeInTheDocument();
  });

  it('does not adopt a near spelling when B.C. has nothing', async () => {
    byProvince = { on: claims('Treasure Oakes Resources Inc.', 9, relaxed('Treasure Oakes Resources Inc.', 'spelling')) };
    const view = await open('Treasury Metals');
    await screen.findByRole('button', { name: /Ontario — 9 claims found/ });
    expect(provinceShown(view)).toBe('bc');
  });
});
