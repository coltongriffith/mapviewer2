import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// "Email me this map": the lookup card's result state, its empty state's
// request form, and the phone banner. Visitors who came to look something up
// left with their answer and were never asked for an email.

const trackEvent = vi.fn();
const sendClaimRequest = vi.fn(async () => true);
vi.mock('../src/utils/track', () => ({ trackEvent, sendClaimRequest, trackLead: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ supabase: null }));

const LEAD_KEY = 'mapviewer.hdLeadCaptures';
const claimLayer = {
  id: 'l1', name: 'Agnico Eagle Claims', provenance: { province: 'on' }, geojson: { features: [{
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-81, 46], [-80.99, 46], [-80.99, 46.01], [-81, 46]]] },
    properties: { TENURE_NUMBER_ID: '109399', HOLDER: '(100) AGNICO EAGLE MINES LIMITED', GOOD_TO_DATE: '2029-04-23' },
  }] },
};
const project = { layers: [claimLayer] };

async function renderCard(props = {}) {
  const { default: ClaimLookupCard } = await import('../src/components/ClaimLookupCard.jsx');
  return render(<ClaimLookupCard project={project} layerIds={['l1']} onExport={() => {}} onSearchAgain={() => {}} onDismiss={() => {}} {...props} />);
}
const cardActions = () => trackEvent.mock.calls.filter(([name]) => name === 'lookup_card_action').map(([, p]) => p.action);

beforeEach(() => {
  trackEvent.mockClear();
  sendClaimRequest.mockClear();
  localStorage.clear();
});

describe('the lookup card offers to email the map', () => {
  it('sends a link for this map and says where it went', async () => {
    const onEmailLink = vi.fn(async () => {});
    await renderCard({ onEmailLink });

    const input = screen.getByLabelText('Keep this map');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByText('We’ll email you a sign-in link that reopens it. Free.')).toBeInTheDocument();
    expect(screen.getByText('We’ll email the link and a few tips. Unsubscribe anytime.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Email me the link' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
    expect(onEmailLink).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: ' reader@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me the link' }));
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Check your inbox — the link opens this map.'));
    expect(onEmailLink).toHaveBeenCalledWith('reader@example.com', 'Agnico Eagle Claims');
    expect(cardActions()).toEqual(['email_link_submitted', 'email_link_sent']);
  });

  it('offers a retry when the link could not be sent', async () => {
    const onEmailLink = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce();
    await renderCard({ onEmailLink });
    fireEvent.change(screen.getByLabelText('Keep this map'), { target: { value: 'reader@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me the link' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('could not be sent'));
    expect(cardActions()).toEqual(['email_link_submitted', 'email_link_failed']);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Check your inbox'));
    expect(onEmailLink).toHaveBeenCalledTimes(2);
  });

  it('uses an email left earlier instead of asking for it again', async () => {
    localStorage.setItem(LEAD_KEY, JSON.stringify([{ email: 'known@example.com' }]));
    const onEmailLink = vi.fn(async () => {});
    await renderCard({ onEmailLink });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/We’ll email known@example.com a sign-in link/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Email me the link' }));
    await waitFor(() => expect(onEmailLink).toHaveBeenCalledWith('known@example.com', 'Agnico Eagle Claims'));

    // Another address is still one click away.
    await waitFor(() => screen.getByRole('button', { name: 'Use another email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use another email' }));
    expect(screen.getByLabelText('Keep this map')).toHaveValue('known@example.com');
  });

  it('shows nothing new to a signed-in visitor', async () => {
    await renderCard({ onEmailLink: vi.fn(), signedIn: true });
    expect(screen.queryByText('Keep this map')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('the lookup card after a search that found nothing', () => {
  it('carries the request form with the search filled in', async () => {
    await renderCard({
      layerIds: [],
      emptySearch: { query: 'Torrance', province: 'on', provinceLabel: 'Ontario', mode: 'company' },
    });
    expect(screen.getByText(/Tell us the company or project\. We’ll look up the claims and email you the map\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Company or project')).toHaveValue('Torrance');
    fireEvent.change(screen.getByLabelText('Your email'), { target: { value: 'reader@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendClaimRequest).toHaveBeenCalledWith({ email: 'reader@example.com', query: 'Torrance', province: 'on', mode: 'company', note: '' }));
  });

  it('has no request form before any search ran', async () => {
    await renderCard({ layerIds: [] });
    expect(screen.queryByLabelText('Company or project')).toBeNull();
    expect(screen.getByRole('button', { name: 'Search claims' })).toBeInTheDocument();
  });
});

describe('the phone banner', () => {
  async function renderBanner(props = {}) {
    const { default: MobileEditorBanner } = await import('../src/components/MobileEditorBanner.jsx');
    return render(<MobileEditorBanner preview={false} hasData signedIn={false} onPreview={() => {}} onSave={() => {}} onDismiss={() => {}} {...props} />);
  }
  const continueCalls = () => trackEvent.mock.calls.filter(([name]) => name === 'mobile_continue_clicked').map(([, p]) => p);

  it('keeps Preview and Save, and opens the email field on demand', async () => {
    const onEmailLink = vi.fn(async () => {});
    await renderBanner({ onEmailLink });
    expect(screen.getByRole('button', { name: 'Preview map' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save to an account' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();

    const toggle = screen.getByRole('button', { name: 'email me a link' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Preview map' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save to an account' })).toBeInTheDocument();
    const input = screen.getByLabelText('Your email');
    expect(input).toHaveAttribute('autocomplete', 'email');
    fireEvent.change(input, { target: { value: 'reader@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link for desktop' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Check your inbox on your computer. The link opens this map.'));
    expect(onEmailLink).toHaveBeenCalledWith('reader@example.com');
    expect(continueCalls()).toEqual([
      { action: 'email_open', via: 'email' },
      { action: 'email_link_submitted', via: 'email' },
      { action: 'email_link_sent', via: 'email' },
    ]);
  });

  it('closes the email field again with Cancel', async () => {
    await renderBanner({ onEmailLink: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'email me a link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Your email')).toBeNull();
    expect(screen.getByRole('button', { name: 'email me a link' })).toHaveFocus();
  });

  it('has no email button for a signed-in visitor or an empty map', async () => {
    const view = await renderBanner({ onEmailLink: vi.fn(), signedIn: true });
    expect(screen.queryByRole('button', { name: 'email me a link' })).toBeNull();
    view.unmount();
    await renderBanner({ onEmailLink: vi.fn(), hasData: false });
    expect(screen.queryByRole('button', { name: 'email me a link' })).toBeNull();
  });
});
