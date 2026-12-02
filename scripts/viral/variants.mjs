// Download versions of a world map page: besides the infographic hero, a dark 4K
// wallpaper, a printable A4 page (vector PDF and PNG) and a transparent map-only PNG
// for slides. Each page hands over its map drawn once (markup in its own pixel space)
// plus a legend; the frames here only lay it out and theme it.
//
// Page side:  parts = { slug, key, subject, title, sub, accent, map: { markup, w, h },
//                       mapCss, legend: [{ icon, label }], credit }
//   key      file-name stem with the search phrase, e.g. 'world-earthquake-map'
//   subject  the phrase in prose, e.g. 'world earthquake map'
//   mapCss   styles for the page's own map classes, written with the theme variables
//            --land --land-line --grat --ink --halo (see THEMES)

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { esc, SITE } from './lib.mjs';

export const THEMES = {
  light: { bg: '#DBE6EE', land: '#FFFFFF', line: '#C3D1DC', grat: 'rgba(255,255,255,.5)', ink: '#4A5873', halo: '#DBE6EE', text: '#0F2040', muted: '#4A5873' },
  dark: { bg: '#0A1324', land: '#1B2940', line: '#2E4061', grat: 'rgba(255,255,255,.07)', ink: '#AEBBD2', halo: '#0A1324', text: '#FFFFFF', muted: '#AEBBD2' },
  print: { bg: '#FFFFFF', land: '#E9EDF2', line: '#AEB9C7', grat: '#E3E8EF', ink: '#3B4A66', halo: '#FFFFFF', text: '#0F2040', muted: '#3B4A66' },
  clear: { bg: 'transparent', land: '#E6EBF1', line: '#B4C0CE', grat: 'transparent', ink: '#3B4A66', halo: '#FFFFFF', text: '#0F2040', muted: '#5B6B85' },
};

// Design canvas is 2400 units wide; zoom scales it to the output size.
const DW = 2400;
const SIZES = {
  dark: { w: 3840, h: 2160, dh: 1350 },
  print: { w: 3508, h: 2480, dh: 1697 },
};

// The download list for a page, in display order (the infographic is the existing hero).
export function downloads({ slug, key }) {
  return [
    { id: 'infographic', name: 'Infographic', use: 'With the title, key and headline numbers. Good for articles and social posts.', files: [{ href: `${slug}-map.png`, label: 'PNG' }], size: '2400 × 1350', thumb: `${slug}-map-1200.webp`, tw: 1200, th: 675 },
    { id: 'dark', name: 'Dark wallpaper', use: 'A 4K desktop wallpaper, or a backdrop for a dark slide.', files: [{ href: `${key}-dark.jpg`, label: 'JPG' }], size: '3840 × 2160', thumb: `${key}-dark-thumb.webp`, tw: 720, th: 405 },
    { id: 'print', name: 'Printable A4', use: 'A white sea to save ink, for classrooms, offices and handouts. Prints on Letter too.', files: [{ href: `${key}-printable.pdf`, label: 'PDF' }, { href: `${key}-printable.png`, label: 'PNG' }], size: 'A4 landscape, 300 dpi', thumb: `${key}-printable-thumb.webp`, tw: 720, th: 509 },
    { id: 'clear', name: 'Map only, transparent', use: 'No title or background: drop it onto your own slide, poster or report.', files: [{ href: `${key}-transparent.png`, label: 'PNG' }], size: '3000 px wide', thumb: `${key}-transparent-thumb.webp`, tw: 720, th: null },
  ];
}

const vars = (t) => `--bg:${t.bg};--land:${t.land};--land-line:${t.line};--grat:${t.grat};--ink:${t.ink};--halo:${t.halo};--text:${t.text};--muted:${t.muted}`;

function legendRow(parts, t) {
  return parts.legend.map((l) => `<span class="lg">${l.icon}<span>${esc(l.label)}</span></span>`).join('');
}

function frameHtml(parts, id, zoom) {
  const t = THEMES[id];
  const { map } = parts;
  const svg = `<svg class="map" viewBox="0 0 ${map.w} ${map.h}" preserveAspectRatio="xMidYMid meet">${map.markup}</svg>`;
  const head = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;0,700;0,800;1,500&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html{zoom:${zoom}}
body{${vars(t)};width:${DW}px;background:var(--bg);font-family:Inter,sans-serif;color:var(--text);overflow:hidden;position:relative}
svg.map{display:block;width:100%;height:100%}
${parts.mapCss}
.kick{font:700 17px Inter;letter-spacing:.24em;color:${parts.accent};text-transform:uppercase;margin-bottom:10px}
h1{font:800 58px/1.02 Inter;letter-spacing:-.025em}
.sub{font:500 25px/1.35 Inter;color:var(--muted);margin-top:10px}
.lgs{display:flex;flex-wrap:wrap;gap:12px 34px;align-items:center}
.lg{display:inline-flex;align-items:center;gap:10px;font:600 21px Inter;color:var(--text)}
.lg svg{flex:none}
.brand{display:flex;align-items:center;gap:12px;font:700 19px Inter;letter-spacing:.08em;white-space:nowrap}
.brand i{width:11px;height:11px;background:${parts.accent};border-radius:2px}
.brand span{font-weight:500;letter-spacing:.02em;opacity:.8}
.src{font:500 15px/1.4 Inter;color:var(--muted)}
</style></head>`;
  if (id === 'clear') {
    return `${head}<body style="height:${Math.round((DW * map.h) / map.w) + 36}px">
<div style="height:${Math.round((DW * map.h) / map.w)}px">${svg}</div>
<p class="src" style="text-align:right;padding:6px 8px 0;font-size:16px">Map: Exploration Maps (explorationmaps.com) · ${esc(parts.credit)}</p>
</body></html>`;
  }
  const dh = SIZES[id].dh;
  if (id === 'dark') {
    return `${head}<body style="height:${dh}px">
<header style="position:absolute;left:64px;top:48px"><div class="kick">World map</div><h1>${esc(parts.title)}</h1><p class="sub">${esc(parts.sub)}</p></header>
<div style="position:absolute;left:64px;right:64px;top:210px;bottom:150px">${svg}</div>
<footer style="position:absolute;left:64px;right:64px;bottom:44px;display:flex;align-items:flex-end;gap:40px">
  <div style="flex:1"><div class="lgs">${legendRow(parts, t)}</div><p class="src" style="margin-top:14px">${esc(parts.credit)}</p></div>
  <div class="brand"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
</footer>
</body></html>`;
  }
  // print
  return `${head}<body style="height:${dh}px">
<header style="position:absolute;left:80px;right:80px;top:64px;display:flex;align-items:flex-end;justify-content:space-between;gap:40px;border-bottom:4px solid ${parts.accent};padding-bottom:22px">
  <div><h1>${esc(parts.title)}</h1><p class="sub">${esc(parts.sub)}</p></div>
  <div class="brand" style="color:var(--text)"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
</header>
<div style="position:absolute;left:80px;right:80px;top:250px;bottom:190px">${svg}</div>
<footer style="position:absolute;left:80px;right:80px;bottom:56px">
  <div class="lgs">${legendRow(parts, t)}</div><p class="src" style="margin-top:16px">${esc(parts.credit)}</p>
</footer>
</body></html>`;
}

function browserPath() {
  return [process.env.PLAYWRIGHT_CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome']
    .find((p) => p && fs.existsSync(p) && fs.statSync(p).isFile());
}

const thumb = (src, out) => execFileSync('convert', [src, '-resize', '720x', '-quality', '82', out]);

// Render every download version of a page into outDir.
export async function renderVariants(parts, outDir) {
  const exe = browserPath();
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const tmp = path.join(outDir, '_variant.html');
  const shoot = async (html, { w, h }, opts, after) => {
    fs.writeFileSync(tmp, html);
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await page.goto(`file://${tmp}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await after(page, opts);
    await page.close();
  };
  const { key } = parts;
  const out = (f) => path.join(outDir, f);
  try {
    // Dark 4K wallpaper (JPG keeps it small).
    await shoot(frameHtml(parts, 'dark', SIZES.dark.w / DW), SIZES.dark, null, (p) => p.screenshot({ path: out(`${key}-dark.jpg`), type: 'jpeg', quality: 86, clip: { x: 0, y: 0, ...wh(SIZES.dark) } }));
    // Printable: A4 landscape at 300 dpi.
    await shoot(frameHtml(parts, 'print', SIZES.print.w / DW), SIZES.print, null, (p) => p.screenshot({ path: out(`${key}-printable.png`), clip: { x: 0, y: 0, ...wh(SIZES.print) } }));
    // Transparent map only, 3000 px wide.
    const cw = 3000, ch = Math.round((cw / DW) * (Math.round((DW * parts.map.h) / parts.map.w) + 36));
    await shoot(frameHtml(parts, 'clear', cw / DW), { w: cw, h: ch }, null, (p) => p.screenshot({ path: out(`${key}-transparent.png`), omitBackground: true, clip: { x: 0, y: 0, width: cw, height: ch } }));
  } finally {
    await browser.close();
    fs.rmSync(tmp, { force: true });
  }
  // The PDF is the 300 dpi page on A4 (a vector PDF of thousands of markers is 3x larger).
  execFileSync('convert', [out(`${key}-printable.png`), '-units', 'PixelsPerInch', '-density', '300', '-compress', 'zip', out(`${key}-printable.pdf`)]);
  thumb(out(`${key}-dark.jpg`), out(`${key}-dark-thumb.webp`));
  thumb(out(`${key}-printable.png`), out(`${key}-printable-thumb.webp`));
  thumb(out(`${key}-transparent.png`), out(`${key}-transparent-thumb.webp`));
}
const wh = ({ w, h }) => ({ width: w, height: h });

// Image size from the file header (PNG, JPEG, WebP), so the page markup always matches the file.
export function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 1, 4) === 'PNG') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 12, 16) === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 12, 16) === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

const CREDIT_LINE = 'Free to use in lessons, slides, reports and articles. Please credit “Map: Exploration Maps (explorationmaps.com)”; the data sources are printed on each image.';

// "Download the map" section. Thumbnails are lazy; sizes come from the files when present.
export function downloadsHtml(parts, outDir) {
  const items = downloads(parts);
  const cards = items.map((d) => {
    const f = path.join(outDir, d.thumb);
    const s = fs.existsSync(f) ? imageSize(f) : null;
    const tw = s?.w || d.tw, th = s?.h || d.th || Math.round(d.tw / 2);
    const alt = d.id === 'infographic' ? `${parts.subject} infographic with key and headline numbers`
      : d.id === 'dark' ? `${parts.subject} on a dark background, 4K wallpaper version`
        : d.id === 'print' ? `Printable ${parts.subject}, A4 landscape with a white sea`
          : `${parts.subject} on a transparent background, map only`;
    return `<figure class="dl-card">
      <a class="dl-img${d.id === 'clear' ? ' dl-clear' : ''}" href="${d.files[0].href}" download><img src="${d.thumb}" width="${tw}" height="${th}" loading="lazy" decoding="async" alt="${esc(alt.charAt(0).toUpperCase() + alt.slice(1))}"></a>
      <figcaption><b>${esc(d.name)}</b><span>${esc(d.use)}</span><small>${esc(d.size)}</small>
      <span class="dl-links">${d.files.map((x) => `<a class="btn btn-ghost" href="${x.href}" download data-dl="${d.id}">Download ${x.label}</a>`).join('')}</span></figcaption>
    </figure>`;
  }).join('\n    ');
  return `<section id="download"><div class="wrap">
  <h2>Download the ${esc(parts.subject)}</h2>
  <p class="dl-lede">Four free versions: the infographic, a dark 4K wallpaper, a printable A4 page and a transparent map for your own slides. ${esc(CREDIT_LINE)}</p>
  <div class="dl-grid">
    ${cards}
  </div>
</div></section>`;
}

export const DOWNLOAD_CSS = `.dl-lede{color:var(--ink2);max-width:780px;margin-bottom:22px}
.dl-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px}
.dl-card{background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
.dl-img{display:block;background:#EEF1F5;aspect-ratio:16/10;overflow:hidden;padding:10px}
.dl-img img{width:100%;height:100%;object-fit:contain;display:block;filter:drop-shadow(0 1px 3px rgba(15,32,64,.18))}
.dl-clear{background:repeating-conic-gradient(#E6EAF0 0 25%,#fff 0 50%) 0 0/16px 16px}.dl-clear img{filter:none}
.dl-card figcaption{padding:14px 16px 16px;display:flex;flex-direction:column;gap:4px;flex:1}
.dl-card figcaption>span{color:var(--ink2);font-size:15px;line-height:1.45}
.dl-card small{color:var(--muted);font-size:13px}
.dl-links{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:10px}
.dl-links .btn{padding:7px 14px;font-size:14px}
@media(max-width:899px){.dl-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:560px){.dl-grid{grid-template-columns:1fr}}`;

// FAQ answer and schema nodes for the downloads.
export const downloadFaq = (parts) => [`Can I download or print this ${parts.subject.replace(/^world /, '')}?`,
  `Yes. It comes in four free versions: the infographic, a dark 4K wallpaper, a printable A4 page (PDF or PNG) and a transparent map-only PNG for slides. ${CREDIT_LINE}`];

export function downloadSchema(parts, outDir) {
  const url = `${SITE}/${parts.slug}/`;
  return downloads(parts).flatMap((d) => d.files.filter((f) => !f.href.endsWith('.pdf')).map((f) => {
    const p = path.join(outDir, f.href);
    const s = fs.existsSync(p) ? imageSize(p) : null;
    return {
      '@type': 'ImageObject', contentUrl: `${url}${f.href}`, thumbnailUrl: `${url}${d.thumb}`,
      name: `${parts.subject.charAt(0).toUpperCase() + parts.subject.slice(1)}: ${d.name.toLowerCase()}`,
      ...(s ? { width: s.w, height: s.h } : {}),
      creditText: 'Exploration Maps', copyrightNotice: 'Exploration Maps',
      creator: { '@type': 'Organization', name: 'Exploration Maps', url: SITE },
      license: `${url}#download`, acquireLicensePage: `${url}#download`,
    };
  }));
}
