import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExportHDModal from '../src/components/ExportHDModal';

describe('export confirmation format', () => {
  it('offers a ZIP, not PNG, for both designer-layer choices', () => {
    const onConfirm = vi.fn();
    const onWithWatermark = vi.fn();
    render(<ExportHDModal format="layers" onConfirm={onConfirm} onClose={vi.fn()} onWithWatermark={onWithWatermark} />);
    expect(screen.getByRole('heading', { name: /Export layers \(ZIP\)/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /download PNG/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download with watermark' }));
    expect(onWithWatermark).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Work email' }), { target: { value: 'buyer@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: /download layers \(ZIP\)/i }));
    expect(onConfirm.mock.calls[0][0]).toBe('buyer@example.test');
  });

  it('retains the PNG modal and its optional free PDF offer', () => {
    const onFreePdf = vi.fn();
    render(<ExportHDModal format="png" onConfirm={vi.fn()} onClose={vi.fn()} onWithWatermark={vi.fn()} onFreePdf={onFreePdf} />);
    expect(screen.getByRole('heading', { name: /Export PNG/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /download PNG/i })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Get this map as a PDF' }));
    expect(onFreePdf).toHaveBeenCalledOnce();
  });
});
