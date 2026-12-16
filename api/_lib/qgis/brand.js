// Brand kit for the server-rendered figure (Pro and Company exports). Pure
// helpers plus one Supabase read. Nothing here may throw into an export: a
// missing or broken kit means an unbranded figure, never a failed one.
import { Resvg } from '@resvg/resvg-js';
import { styleFromKitConfig } from '../../../shared/brandKit.js';

const MAX_LOGO_BYTES = 3 * 1024 * 1024;
// Guards the decoder against a small file that expands to a huge bitmap.
const MAX_LOGO_PIXELS = 36_000_000;
// SVG and https logos are refused: an SVG can carry scripts and external
// references, and the renderer must not fetch anything.
const LOGO_URI = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i;

/** The kit to apply: the one marked default, else the only kit, else none. */
export function pickKit(rows) {
  const kits = Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object') : [];
  if (!kits.length) return null;
  const defaults = kits.filter((row) => row.is_default === true);
  // Two defaults can exist briefly; that is as ambiguous as none.
  if (defaults.length === 1) return defaults[0];
  if (!defaults.length && kits.length === 1) return kits[0];
  return null;
}

/** #rgb or #rrggbb to lowercase #rrggbb, or undefined. */
function hex(value) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join('')}`.toLowerCase();
  return undefined;
}

function logoUri(value) {
  if (typeof value !== 'string') return undefined;
  const match = LOGO_URI.exec(value.trim());
  if (!match) return undefined;
  const b64 = match[2];
  const bytes = Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  return bytes > 0 && bytes <= MAX_LOGO_BYTES ? value.trim() : undefined;
}

/** @returns {{ name: string, primary?: string, accent?: string, logo?: string } | null} */
export function brandFromKit(row) {
  try {
    if (!row || typeof row !== 'object') return null;
    const style = styleFromKitConfig(row.config && typeof row.config === 'object' ? row.config : {});
    const primary = hex(style?.colours?.primary);
    const accent = hex(style?.colours?.accent);
    const logo = logoUri(style?.logo?.assetRef);
    if (!primary && !accent && !logo) return null;
    const name = typeof row.name === 'string' ? Array.from(row.name, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim().slice(0, 80) : '';
    return { name: name || 'Brand kit', primary, accent, logo };
  } catch { return null; }
}

/** Pixel size from the file header: PNG, GIF, JPEG or WebP. Null if unreadable. */
export function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.length > 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
      const kind = buf.toString('latin1', 12, 16);
      if (kind === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (kind === 'VP8L') {
        const bits = buf.readUInt32LE(21);
        return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
      }
      if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      return null;
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const marker = buf[i + 1];
        if (marker === 0xff) { i += 1; continue; }
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
        // SOF0..SOF15 carry the frame size, except DHT (c4), JPG (c8) and DAC (cc).
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch { /* fall through */ }
  return null;
}

/**
 * Rasterise a logo to a PNG no larger than 2x the target box, aspect kept.
 * Re-encoding also strips anything odd in the source file before it reaches
 * the figure. Returns { href, w, h } in figure units, or null.
 */
export function prepareLogo(dataUri, { maxW = 150, maxH = 40 } = {}) {
  try {
    const uri = logoUri(dataUri);
    if (!uri) return null;
    const size = imageSize(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'));
    if (!size || !(size.w > 0) || !(size.h > 0) || size.w * size.h > MAX_LOGO_PIXELS) return null;
    const scale = Math.min(maxW / size.w, maxH / size.h);
    const w = Math.max(1, Math.round(size.w * scale * 10) / 10);
    const h = Math.max(1, Math.round(size.h * scale * 10) / 10);
    const pw = Math.max(1, Math.round(w * 2));
    const ph = Math.max(1, Math.round(h * 2));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="0 0 ${pw} ${ph}">`
      + `<image x="0" y="0" width="${pw}" height="${ph}" preserveAspectRatio="none" href="${uri}"/></svg>`;
    const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
    return { href: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, w, h };
  } catch { return null; }
}

/** Load, pick and prepare the account's kit. Any failure gives null. */
export async function loadBrand(sb, userId) {
  try {
    const { data, error } = await sb.from('templates').select('id,name,is_default,config').eq('user_id', userId);
    if (error) return null;
    const brand = brandFromKit(pickKit(data));
    if (!brand) return null;
    const logo = brand.logo ? prepareLogo(brand.logo) : null;
    return { name: brand.name, primary: brand.primary, accent: brand.accent, logo };
  } catch { return null; }
}
