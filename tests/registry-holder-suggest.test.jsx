import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import React from 'react';

// Type-ahead holder suggestions and the "Did you mean" empty state in the
// Company claim search. The index is a small fixture served through a stubbed
// fetch; the real matcher runs.

const trackEvent = vi.fn();
vi.mock('../src/utils/track', () => ({ trackSearch: vi.fn(), trackEvent: (...a) => trackEvent(...a) }));

const useClaimsState = {
  results: null, loading: false, error: null,
  crossProvinceHits: null, crossProvinceLoading: false,
  search: vi.fn(), reset: vi.fn(), searchOtherProvinces: vi.fn(), adoptResults: vi.fn(),
};
vi.mock('../src/hooks/useClaims', () => ({ useClaims: () => useClaimsState }));

const INDEX = {
  generated: '2026-12-01',
  holders: [
    ['JUGGERNAUT EXPLORATION LTD.', 'BC', 120],
    ['Caprock Mining Corp.', 'ON', 408],
    ['TRIPOINT GOLD CORP', 'BC', 25],
  ],
};
const EMPTY = { features: [], resolution: { status: 'resolved' }, meta: {} };

async function renderRegistry() {
  vi.resetModules();
  const { default: RegistrySearch } = await import('../src/components/RegistrySearch.jsx');
  const view = render(<RegistrySearch onImport={() => {}} onBack={() => {}} />);
  return { view, RegistrySearch };
}

describe('holder suggestions', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    Object.assign(useClaimsState, { results: null, loading: false, error: null });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => INDEX }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows a listbox while typing and searches the exact name on Enter', async () => {
    await renderRegistry();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'juggernaut explortion' } });
    const list = await screen.findByRole('listbox');
    const opts = within(list).getAllByRole('option');
    expect(list).toBeInTheDocument();
    expect(opts[0]).toHaveTextContent('JUGGERNAUT EXPLORATION LTD.');
    expect(opts[0]).toHaveTextContent('BC · 120 claims');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(useClaimsState.search).toHaveBeenCalledWith('JUGGERNAUT EXPLORATION LTD.', 'company', 'bc');
    expect(input).toHaveValue('JUGGERNAUT EXPLORATION LTD.');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trackEvent).toHaveBeenCalledWith('search_recovery_clicked', expect.objectContaining({ source: 'holder_suggest' }));
  });

  it('closes on Escape and does not suggest under 3 characters', async () => {
    await renderRegistry();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'ju' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(input, { target: { value: 'jugger' } });
    await screen.findByRole('listbox');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('offers "Did you mean" and a directory link on an empty company search, and reruns on click', async () => {
    const { view, RegistrySearch } = await renderRegistry();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'tripoit gold' } });
    fireEvent.submit(input.closest('form'));
    expect(useClaimsState.search).toHaveBeenLastCalledWith('tripoit gold', 'company', 'bc');

    Object.assign(useClaimsState, { results: EMPTY });
    view.rerender(<RegistrySearch onImport={() => {}} onBack={() => {}} />);

    expect(await screen.findByText(/Did you mean/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Browse listed companies/ })).toHaveAttribute('href', '/companies/');
    fireEvent.click(await screen.findByRole('button', { name: /TRIPOINT GOLD CORP/ }));

    expect(useClaimsState.search).toHaveBeenLastCalledWith('TRIPOINT GOLD CORP', 'company', 'bc');
    expect(trackEvent).toHaveBeenCalledWith('search_recovery_clicked', expect.objectContaining({ source: 'did_you_mean' }));
  });

  it('keeps the plain empty state (no Did you mean) when nothing is close', async () => {
    const { view, RegistrySearch } = await renderRegistry();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'zzzzqqqq' } });
    fireEvent.submit(input.closest('form'));
    Object.assign(useClaimsState, { results: EMPTY });
    view.rerender(<RegistrySearch onImport={() => {}} onBack={() => {}} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText(/Did you mean/)).toBeNull();
    expect(screen.getByRole('link', { name: /Browse listed companies/ })).toBeInTheDocument();
  });

  it('points an empty search for an acquired company at its current owner', async () => {
    const { view, RegistrySearch } = await renderRegistry();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'marban' } });
    fireEvent.submit(input.closest('form'));
    Object.assign(useClaimsState, { results: EMPTY });
    view.rerender(<RegistrySearch onImport={() => {}} onBack={() => {}} />);

    expect(await screen.findByText(/Marban now belongs to Agnico Eagle/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Search Agnico Eagle' }));
    expect(useClaimsState.search).toHaveBeenLastCalledWith('Agnico Eagle', 'company', 'bc');
    expect(trackEvent).toHaveBeenCalledWith('search_recovery_clicked', expect.objectContaining({ source: 'acquired_owner' }));
  });
});
