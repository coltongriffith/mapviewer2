import { EXPORT_RATIOS } from '../constants';

// The sizes the Export step offers, in one line for places that come before it.
// Each phrase names a real option: the frame shapes in EXPORT_RATIOS and the
// PDF page sizes in export/exportPDF.js (PDF_SIZES, which is loaded only when a
// PDF is made, so its keys are listed here and checked by a test).
export const EXPORT_SIZE_PDF_KEYS = ['ppt_169', 'news_release', 'a4_landscape'];

export const EXPORT_SIZES = [
  { id: 'slide', label: `slide ${EXPORT_RATIOS.landscape.description}` },
  { id: 'news', label: 'news release' },
  { id: 'square', label: EXPORT_RATIOS.square.label.toLowerCase() },
  { id: 'a4', label: 'A4' },
];

export const EXPORT_SIZES_LINE = `Exports as PNG, SVG or PDF — ${EXPORT_SIZES.map((s) => s.label).join(', ')}.`;
