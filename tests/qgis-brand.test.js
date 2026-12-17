// Brand kit on QGIS plugin exports (Pro and Company only). Rendering is real,
// Supabase is faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';

const state = vi.hoisted(() => ({ sb: null }));
vi.mock('../api/_lib/supabase-server.js', () => ({ serverSupabase: () => state.sb }));

const { pickKit, brandFromKit, prepareLogo, loadBrand, imageSize } = await import('../api/_lib/qgis/brand.js');
const { createExportHandler, validateExportRequest } = await import('../api/_lib/qgis/export.js');
const { renderFigureSvg } = await import('../api/_lib/qgis/render.js');
const { measureText } = await import('../api/_lib/qgis/raster.js');

const NOW = new Date('2026-12-15T12:00:00Z');
const FREE_KEY = 'em_live_free_0123456789abcdefghijklmnop';
const PRO_KEY = 'em_live_pro_0123456789abcdefghijklmnopq';
const hash = (token) => createHash('sha256').update(token, 'utf8').digest('hex');

function png(w, h, fill = '#1F8A70') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`;
  return `data:image/png;base64,${Buffer.from(new Resvg(svg).render().asPng()).toString('base64')}`;
}
const WIDE = png(600, 120);
const TALL = png(80, 240);

const kit = (id, config, extra = {}) => ({ id, name: `Kit ${id}`, is_default: false, config, ...extra });

describe('pickKit', () => {
  it('uses the default, else the only kit, else none', () => {
    const a = kit('a', {}), b = kit('b', {}, { is_default: true }), c = kit('c', {});
    expect(pickKit([a, b, c])).toBe(b);
    expect(pickKit([a])).toBe(a);
    expect(pickKit([a, c])).toBeNull();
    expect(pickKit([{ ...a, is_default: true }, { ...b }])).toBeNull();
    expect(pickKit([])).toBeNull();
    expect(pickKit(null)).toBeNull();
  });
});

describe('brandFromKit', () => {
  it('keeps valid colours, expands short hex and drops bad ones', () => {
    expect(brandFromKit(kit('a', { titleBgColor: '#0B3D5C', accentColor: '#1a8' }))).toMatchObject({ name: 'Kit a', primary: '#0b3d5c', accent: '#11aa88' });
    const half = brandFromKit(kit('a', { titleBgColor: 'red', accentColor: '#1F8A70' }));
    expect(half.primary).toBeUndefined();
    expect(half.accent).toBe('#1f8a70');
    expect(brandFromKit(kit('a', { titleBgColor: 'url(#x)', accentColor: 'nope' }))).toBeNull();
  });

  it('accepts raster data URI logos and rejects svg, https and oversize', () => {
    expect(brandFromKit(kit('a', { logo: WIDE })).logo).toBe(WIDE);
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;
    expect(brandFromKit(kit('a', { logo: svg }))).toBeNull();
    expect(brandFromKit(kit('a', { logo: 'https://example.com/logo.png', accentColor: '#1F8A70' })).logo).toBeUndefined();
    const big = `data:image/png;base64,${Buffer.alloc(3 * 1024 * 1024 + 10, 1).toString('base64')}`;
    expect(brandFromKit(kit('a', { logo: big, accentColor: '#1F8A70' })).logo).toBeUndefined();
    expect(brandFromKit(null)).toBeNull();
  });
});

describe('prepareLogo', () => {
  const decode = (href) => Buffer.from(href.slice(href.indexOf(',') + 1), 'base64');

  it('fits a wide logo in the box and keeps its aspect', () => {
    const out = prepareLogo(WIDE, { maxW: 150, maxH: 40 });
    expect(out.href).toMatch(/^data:image\/png;base64,/);
    expect(out.w).toBeLessThanOrEqual(150);
    expect(out.h).toBeLessThanOrEqual(40);
    expect(out.w / out.h).toBeCloseTo(5, 1);
    const bytes = decode(out.href);
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    expect(bytes.readUInt32BE(16)).toBeLessThanOrEqual(300);
    expect(bytes.readUInt32BE(20)).toBeLessThanOrEqual(80);
  });

  it('fits a tall logo by height', () => {
    const out = prepareLogo(TALL);
    expect(out.h).toBe(40);
    expect(out.w).toBeCloseTo(13.3, 1);
    expect(decode(out.href).readUInt32BE(20)).toBeLessThanOrEqual(80);
  });

  it('returns null instead of throwing', () => {
    expect(prepareLogo('data:image/png;base64,AAAA')).toBeNull();
    expect(prepareLogo('https://example.com/a.png')).toBeNull();
    expect(prepareLogo(undefined)).toBeNull();
  });

  it('reads sizes from PNG and GIF headers', () => {
    expect(imageSize(decode(WIDE))).toEqual({ w: 600, h: 120 });
    const gif = Buffer.from('R0lGODlhCgAFAIAAAP///wAAACwAAAAACgAFAAACBYSPqcsFADs=', 'base64');
    expect(imageSize(gif)).toEqual({ w: 10, h: 5 });
  });
});

describe('figure rendering', () => {
  const feature = (role, holder, x, y) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 0.02, y], [x + 0.02, y + 0.02], [x, y + 0.02], [x, y]]] }, properties: { role, holder } });
  const request = validateExportRequest({
    format: 'png', layout: 'letter_landscape', title: 'Goliath Resources – Mineral Claims', subtitle: 'British Columbia',
    extent: [-129.9, 55.74, -129.6, 55.9],
    layers: [
      { name: 'Subject claims', role: 'subject', features: { type: 'FeatureCollection', features: [feature('subject', 'GOLIATH RESOURCES LTD', -129.8, 55.8)] } },
      { name: 'Neighbours', role: 'neighbour', features: { type: 'FeatureCollection', features: [feature('neighbour', 'DOLLY VARDEN SILVER CORPORATION', -129.8, 55.83)] } },
    ],
  }).value;
  const render = (brand) => renderFigureSvg(request, { footer: false, measure: measureText, date: NOW, brand }).svg;

  it('is identical to the unbranded figure without a brand', () => {
    expect(render(null)).toBe(render(undefined));
    expect(render({})).toBe(render(null));
    expect(render(null)).not.toContain('<image');
  });

  it('paints header and subject claims with the kit colours and embeds the logo', () => {
    const logo = prepareLogo(WIDE);
    const plain = render(null);
    const branded = render({ primary: '#0b3d5c', accent: '#1f8a70', logo });
    expect(branded).toContain('width="3.5" height="40" fill="#0b3d5c"');
    expect(branded).toContain('#1f8a70');
    expect(branded).not.toContain('#C65322');
    expect(plain).toContain('#C65322');
    expect(branded).toContain(`<image x="${(1100 - 34 - logo.w).toFixed(1)}"`.replace('.0"', '"'));
    expect(branded.match(/<image /g)).toHaveLength(1);
    // Neighbours and expiry keep their own palette.
    expect(branded).toContain('#4F86B5');
  });

  it('falls back from primary to accent and back to the stock bar', () => {
    expect(render({ accent: '#1f8a70' })).toContain('height="40" fill="#1f8a70"');
    expect(render({ logo: prepareLogo(TALL) })).toContain('height="40" fill="#C65322"');
  });

  it('keeps the stock claim colours when the accent is very light', () => {
    const svg = render({ accent: '#f5f5dc', primary: '#0b3d5c' });
    expect(svg).toContain('#C65322');
    expect(svg).not.toContain('#f5f5dc');
    expect(svg).toContain('fill="#0b3d5c"');
  });

  it('shortens the title to make room for the logo', () => {
    const long = { ...request, title: 'Goliath Resources Ltd. Mineral Claims, Skeena Mining Division and surrounding district' };
    const text = (brand) => renderFigureSvg(long, { footer: false, measure: measureText, date: NOW, brand }).svg.match(/font-size="\d+" font-weight="700" fill="#142126">([^<]*)</)[1];
    expect(text({ logo: prepareLogo(WIDE) }).length).toBeLessThanOrEqual(text(null).length);
  });

  it('ignores a logo that is not a PNG data URI', () => {
    expect(render({ primary: '#0b3d5c', logo: { href: 'https://evil.example/x.png', w: 10, h: 10 } })).not.toContain('<image');
  });
});

/** Fake Supabase with just the tables the export handler touches. */
function fakeSupabase({ kits = [], templatesError = false, plans = { 'u-pro': 'pro' } } = {}) {
  const keys = [
    { id: 'k-free', user_id: 'u-free', name: 'QGIS', scopes: [], token_hash: hash(FREE_KEY), revoked_at: null, expires_at: null },
    { id: 'k-pro', user_id: 'u-pro', name: 'QGIS', scopes: [], token_hash: hash(PRO_KEY), revoked_at: null, expires_at: null },
  ];
  const events = [];
  const queried = [];
  const builder = (table) => {
    const filters = {};
    let head = false;
    const result = () => {
      if (table === 'agent_api_keys') return { data: keys.find((k) => k.token_hash === filters.token_hash) || null, error: null };
      if (table === 'user_plans') return { data: plans[filters.user_id] ? { plan: plans[filters.user_id] } : null, error: null };
      if (table === 'templates') {
        queried.push(filters.user_id);
        return templatesError ? { data: null, error: { message: 'boom' } } : { data: kits.filter((k) => k.user_id === filters.user_id), error: null };
      }
      if (table === 'qgis_plugin_events' && head) return { data: null, count: 0, error: null };
      return { data: null, error: null };
    };
    const api = {
      select(_cols, options) { head = Boolean(options?.head); return api; },
      insert(row) { if (table === 'qgis_plugin_events') events.push(row); return api; },
      update() { return api; },
      eq(column, value) { filters[column] = value; return api; },
      gte() { return api; },
      is() { return api; },
      maybeSingle() { return Promise.resolve(result()); },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    };
    return api;
  };
  return {
    events,
    queried,
    from: builder,
    rpc: () => Promise.resolve({ data: false, error: null }),
    auth: { admin: { getUserById: () => Promise.resolve({ data: { user: { email: 'geo@example.com' } } }) } },
  };
}

let ip = 0;
function post(handler, body, key) {
  ip += 1;
  const out = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(name, value) { out.headers[name.toLowerCase()] = value; return res; },
    status(code) { out.status = code; return res; },
    json(value) { out.body = value; return value; },
    end(value) { out.body = value ?? out.body; return value; },
  };
  const req = { method: 'POST', body, url: '/api/qgis/v1/export', headers: { 'x-real-ip': `203.0.113.${ip % 250}`, authorization: `Bearer ${key}` } };
  return Promise.resolve(handler(req, res)).then(() => out);
}

describe('export handler', () => {
  const handler = createExportHandler({ supabase: () => state.sb, now: () => NOW });
  const exportBody = (extra = {}) => ({
    format: 'png', layout: 'letter_landscape', title: 'Goliath Resources', extent: [-129.9, 55.74, -129.6, 55.9],
    layers: [{ name: 'Subject claims', role: 'subject', features: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-129.8, 55.8], [-129.78, 55.8], [-129.78, 55.82], [-129.8, 55.82], [-129.8, 55.8]]] }, properties: { role: 'subject', holder: 'GOLIATH RESOURCES LTD' } }] } }],
    ...extra,
  });
  const goodKit = (userId) => ({ user_id: userId, id: 'kit-1', name: 'Goliath & Co kit', is_default: true, config: { titleBgColor: '#0B3D5C', accentColor: '#1F8A70', logo: WIDE } });

  beforeEach(() => { state.sb = fakeSupabase({ kits: [goodKit('u-pro'), goodKit('u-free')] }); });

  it('applies the kit for a paid account and says so', async () => {
    const out = await post(handler, exportBody(), PRO_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['x-em-brand-kit']).toBe(encodeURIComponent('Goliath & Co kit'));
    expect(out.headers['access-control-expose-headers']).toContain('X-EM-Brand-Kit');
    expect(state.sb.events.at(-1).detail.brand_kit).toBe('Goliath & Co kit');
    expect(out.body.subarray(1, 4).toString()).toBe('PNG');
  });

  it('does not brand the figure for the free tier, and does not read kits', async () => {
    const out = await post(handler, exportBody(), FREE_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['x-em-brand-kit']).toBeUndefined();
    expect(state.sb.queried).toEqual([]);
    expect(state.sb.events.at(-1).detail).not.toHaveProperty('brand_kit');
  });

  it('skips the kit when the request says brand: false', async () => {
    const out = await post(handler, exportBody({ brand: false }), PRO_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['x-em-brand-kit']).toBeUndefined();
    expect(state.sb.queried).toEqual([]);
  });

  it('renders a branded PDF too', async () => {
    const out = await post(handler, exportBody({ format: 'pdf' }), PRO_KEY);
    expect(out.status).toBe(200);
    expect(out.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(out.headers['x-em-brand-kit']).toBeDefined();
  });

  it('still returns an unbranded figure when the templates query fails', async () => {
    state.sb = fakeSupabase({ kits: [goodKit('u-pro')], templatesError: true });
    const out = await post(handler, exportBody(), PRO_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['x-em-brand-kit']).toBeUndefined();
    expect(await loadBrand({ from: () => { throw new Error('down'); } }, 'u-pro')).toBeNull();
  });

  it('does nothing when the account has several kits and no default', async () => {
    state.sb = fakeSupabase({ kits: [{ ...goodKit('u-pro'), is_default: false }, { ...goodKit('u-pro'), id: 'kit-2', is_default: false }] });
    const out = await post(handler, exportBody(), PRO_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['x-em-brand-kit']).toBeUndefined();
  });
});

describe('Quebec authorisation conditions', () => {
  it('keeps the source line, the notice and the agreement link in the layer credit and every figure footer', async () => {
    const { QGIS_PROVINCES } = await import('../api/_lib/qgis/provinces.js');
    const qc = QGIS_PROVINCES.qc;
    expect(qc.attribution).toContain('Source : GESTIM, © Gouvernement du Québec');
    expect(qc.attribution).toContain('Not the official map of Quebec mining titles');
    expect(qc.attribution).toContain(qc.licence_url);
    // The plugin sends "source. attribution." for each layer it draws.
    const line = `${qc.source}. ${qc.attribution}.`;
    const square = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-76.8, 52.8], [-76.78, 52.8], [-76.78, 52.82], [-76.8, 52.82], [-76.8, 52.8]]] }, properties: { role: 'subject', holder: 'EXPLORATION AZIMUT INC' } };
    for (const layout of ['letter_landscape', 'a4_landscape', 'slide_16_9']) {
      for (const footer of [true, false]) {
        const request = validateExportRequest({
          format: 'png', layout, title: 'Azimut', extent: [-76.9, 52.74, -76.6, 52.9], sources: [line],
          layers: [{ name: 'Subject claims', role: 'subject', features: { type: 'FeatureCollection', features: [square] } }],
        }).value;
        const svg = renderFigureSvg(request, { footer, measure: measureText, date: NOW }).svg;
        const text = [...svg.matchAll(/font-size="7.9" fill="[^"]+">([^<]*)</g)].map((m) => m[1]).join(' ');
        expect(text).toContain('Source : GESTIM, © Gouvernement du Québec');
        expect(text).toContain('Not the official map of Quebec mining titles');
        expect(text).toContain(qc.licence_url);
        expect(text).toContain('not a legal survey or title opinion.');
      }
    }
  });
});
