import { figureCanvas } from "./exportPNG";
import { blobAs } from '../utils/svg';

// Page size presets in inches [width, height]
export const PDF_SIZES = {
  ppt_169:          { label: 'PowerPoint 16:9',      w: 13.33, h: 7.5 },
  letter_landscape: { label: 'Letter Landscape',     w: 11,    h: 8.5 },
  letter_portrait:  { label: 'Letter Portrait',      w: 8.5,   h: 11  },
  a4_landscape:     { label: 'A4 Landscape',         w: 11.69, h: 8.27 },
  a4_portrait:      { label: 'A4 Portrait',          w: 8.27,  h: 11.69 },
  news_release:     { label: 'News Release Figure',  w: 6,     h: 4.5 },
};

export async function exportPDF(scene, options = {}) {
  if (!scene?.container || !scene?.map) {
    throw new Error("Map scene is not ready for export.");
  }

  const sizeKey = options.pdfSize || 'letter_landscape';
  const size = PDF_SIZES[sizeKey] || PDF_SIZES.letter_landscape;
  const orientation = size.w >= size.h ? 'landscape' : 'portrait';

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation, unit: 'in', format: [size.w, size.h] });
  // A PDF page is always opaque: a transparent PNG setting does not reach it (JPEG has no alpha).
  const canvas = await figureCanvas(scene, { ...options, background: 'white' });
  pdfPage(pdf, canvas, size);

  // options.as (window.EMAP): the PDF comes back instead of downloading.
  if (options.as) return blobAs(pdf.output('blob'), options.as);
  const filename = options.filename || scene.project?.layout?.exportSettings?.filename || 'exploration-maps-export';
  pdf.save(`${filename}.pdf`);
}

// The canvas on the current page of pdf (size: a PDF_SIZES entry), letterboxed. The package export adds its
// figures one page each through this too.
export function pdfPage(pdf, canvas, size) {
  const imgData = canvas.toDataURL('image/jpeg', 0.93);

  // Letterbox: fit the map image within the PDF page preserving its aspect ratio
  const canvasAspect = canvas.width / canvas.height;
  const pageAspect = size.w / size.h;
  let imgW, imgH, imgX, imgY;
  if (canvasAspect > pageAspect) {
    imgW = size.w;
    imgH = size.w / canvasAspect;
    imgX = 0;
    imgY = (size.h - imgH) / 2;
  } else {
    imgH = size.h;
    imgW = size.h * canvasAspect;
    imgX = (size.w - imgW) / 2;
    imgY = 0;
  }
  pdf.addImage(imgData, 'JPEG', imgX, imgY, imgW, imgH);
  // The opt-in "Map: ExplorationMaps" credit (renderScene drawCornerCredit) is clickable in the PDF.
  const b = canvas.emCreditBox;
  if (b && pdf.link) { const k = imgW / canvas.width; pdf.link(imgX + b.x * k, imgY + b.y * k, b.w * k, b.h * k, { url: b.url }); }
}

// The canvas on opaque white, for a PDF page: the page image is a JPEG, which has no alpha, so a transparent
// figure (a transparent-background export, or a PNG with alpha added to a package) would otherwise turn black.
// The figure itself is left as it is: its PNG keeps the transparency.
export function onWhite(canvas, doc = document) {
  const out = doc.createElement('canvas'); out.width = canvas.width; out.height = canvas.height;
  const g = out.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, out.width, out.height); g.drawImage(canvas, 0, 0);
  return out;
}
