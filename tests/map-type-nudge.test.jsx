import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import MapTypeNudge from '../src/components/MapTypeNudge.jsx';
import { shouldShowMapTypeNudge, readNudgeState, writeNudgeState } from '../src/utils/mapTypeNudge.js';
import { EXPORT_SIZES_LINE, EXPORT_SIZE_PDF_KEYS } from '../src/utils/exportSizes.js';
import { PDF_SIZES } from '../src/export/exportPDF.js';
import { EXPORT_RATIOS } from '../src/constants.js';
import { MAP_TYPES } from '../src/projectState.js';

const base = { firstAdd: true, demo: false, projectId: null, layoutChosen: false, phone: false, state: null };

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe('map type prompt rules', () => {
  it('shows on the first layer of a new map', () => {
    expect(shouldShowMapTypeNudge(base)).toBe(true);
  });
  it('is not for a later layer, a demo, a saved map, a chosen style or the phone viewer', () => {
    expect(shouldShowMapTypeNudge({ ...base, firstAdd: false })).toBe(false);
    expect(shouldShowMapTypeNudge({ ...base, demo: true })).toBe(false);
    expect(shouldShowMapTypeNudge({ ...base, projectId: 'p1' })).toBe(false);
    expect(shouldShowMapTypeNudge({ ...base, layoutChosen: true })).toBe(false);
    expect(shouldShowMapTypeNudge({ ...base, phone: true })).toBe(false);
  });
  it('is offered once, and a dismissal is remembered for the session', () => {
    expect(readNudgeState()).toBe(null);
    writeNudgeState('shown');
    expect(shouldShowMapTypeNudge({ ...base, state: readNudgeState() })).toBe(false);
    writeNudgeState('dismissed');
    expect(readNudgeState()).toBe('dismissed');
    expect(shouldShowMapTypeNudge({ ...base, state: readNudgeState() })).toBe(false);
  });
});

describe('MapTypeNudge', () => {
  it('offers every map type and reports the one picked', () => {
    const onPick = vi.fn();
    render(<MapTypeNudge onPick={onPick} onDismiss={vi.fn()} />);
    expect(screen.getByText(/Your data is on the map/)).toBeTruthy();
    const buttons = screen.getAllByRole('button').filter((b) => b.textContent !== 'Not now');
    expect(buttons).toHaveLength(Object.keys(MAP_TYPES).length);
    fireEvent.click(screen.getByRole('button', { name: 'Exploration & Drill' }));
    expect(onPick).toHaveBeenCalledWith('drill');
  });
  it('dismisses with Not now', () => {
    const onDismiss = vi.fn();
    render(<MapTypeNudge onPick={vi.fn()} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('export sizes line', () => {
  it('names only sizes the Export step has', () => {
    for (const k of EXPORT_SIZE_PDF_KEYS) expect(PDF_SIZES[k]).toBeTruthy();
    expect(EXPORT_RATIOS.landscape.description).toBe('16:9');
    expect(EXPORT_RATIOS.square).toBeTruthy();
    expect(EXPORT_SIZES_LINE).toBe('Exports as PNG, SVG or PDF — slide 16:9, news release, square, A4.');
  });
});
