// SVG → PNG (resvg) and SVG → vector PDF (pdfkit). Fonts are bundled so the
// output is identical wherever the function runs; nothing is read from the
// system.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import { Resvg } from '@resvg/resvg-js';
import PDFDocument from 'pdfkit';
import SVGtoPDF from 'svg-to-pdfkit';

// Beside this module when it runs from source; under the task root when the
// function is bundled (vercel.json includeFiles keeps the same relative path).
function fontPath(file) {
  const candidates = [path.join(process.cwd(), 'api/_lib/qgis/fonts', file)];
  try { candidates.unshift(fileURLToPath(new URL(`./fonts/${file}`, import.meta.url))); } catch { /* non-file module URL */ }
  return candidates.find((candidate) => existsSync(candidate)) || candidates[0];
}
const FONT_FILES = {
  regular: fontPath('Inter_400Regular.ttf'),
  bold: fontPath('Inter_700Bold.ttf'),
  italic: fontPath('Inter_400Regular_Italic.ttf'),
};

let metrics = null;
function loadMetrics() {
  if (!metrics) {
    metrics = { regular: fontkit.create(readFileSync(FONT_FILES.regular)), bold: fontkit.create(readFileSync(FONT_FILES.bold)) };
  }
  return metrics;
}

const widthCache = new Map();
/** Advance width of `text` in Inter at `size`, in the figure's units. */
export function measureText(text, size, weight = 400) {
  const key = `${weight >= 600 ? 'b' : 'r'}|${text}`;
  let em = widthCache.get(key);
  if (em === undefined) {
    const font = loadMetrics()[weight >= 600 ? 'bold' : 'regular'];
    em = font.layout(String(text)).advanceWidth / font.unitsPerEm;
    if (widthCache.size > 5000) widthCache.clear();
    widthCache.set(key, em);
  }
  return em * size;
}

export function svgToPng(svg, pixelWidth) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: pixelWidth },
    font: { fontFiles: Object.values(FONT_FILES), loadSystemFonts: false, defaultFontFamily: 'Inter' },
    background: '#FFFFFF',
  });
  return Buffer.from(resvg.render().asPng());
}

export function svgToPdf(svg, { width, height, pdfScale, title }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [width * pdfScale, height * pdfScale],
      margin: 0,
      info: { Title: title, Creator: 'ExplorationMaps', Producer: 'ExplorationMaps QGIS export' },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('Inter', FONT_FILES.regular);
    doc.registerFont('Inter-Bold', FONT_FILES.bold);
    doc.registerFont('Inter-Italic', FONT_FILES.italic);
    try {
      SVGtoPDF(doc, svg, 0, 0, {
        width: width * pdfScale,
        height: height * pdfScale,
        preserveAspectRatio: 'xMinYMin meet',
        fontCallback: (family, bold, italic) => (bold ? 'Inter-Bold' : italic ? 'Inter-Italic' : 'Inter'),
      });
      doc.end();
    } catch (error) { reject(error); }
  });
}
