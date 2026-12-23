// The account's own look on maps made for it: by an assistant (api/mcp.js) or
// from QGIS (api/_lib/qgis/open.js).
import { BRAND_KIT_SAVEABLE_KEYS, applyBrandKitConfig } from '../../shared/brandKit.js';

// Keys that describe this map's content or type rather than the account's look.
const LOOK_CONTENT_KEYS = ['templateId', 'mode', 'compositionPreset', 'referenceOverlays', 'referenceOpacity', 'insetMode', 'footerText'];

function notFound(message) {
  const error = new Error(message);
  error.code = 'NOT_FOUND';
  return error;
}

// The look a signed-in preview takes: a saved map's (style_from_map), a chosen
// kit (brand_kit), or the account's default kit. Every read is
// scoped to userId, so it is safe with the service client too.
export async function accountLook(db, userId, args = {}) {
  if (args.use_brand_kit === false && !args.style_from_map) return null;
  if (args.style_from_map) {
    const { data } = await db.from('projects').select('name, layout:payload->layout')
      .eq('id', args.style_from_map).eq('user_id', userId).is('deleted_at', null).maybeSingle();
    if (!data) throw notFound('style_from_map is not one of your saved maps. Call list_my_maps for ids.');
    const layout = data.layout || {};
    const config = Object.fromEntries(BRAND_KIT_SAVEABLE_KEYS.filter((k) => layout[k] !== undefined).map((k) => [k, layout[k]]));
    if (layout.fonts) config.fonts = layout.fonts;
    return { config, source: `saved map: ${data.name}` };
  }
  if (args.brand_kit) {
    const { data } = await db.from('templates').select('name, config')
      .eq('id', args.brand_kit).eq('user_id', userId).maybeSingle();
    if (!data) throw notFound('brand_kit is not one of your brand kits. Call list_my_maps for ids.');
    return { config: data.config || {}, source: `brand kit: ${data.name}` };
  }
  // Unasked, only an unambiguous kit applies: the default, or the only one.
  // Someone mapping for several companies keeps a kit per company, and the
  // most recent one would put another company's logo on the map.
  const { data: kits, error } = await db.from('templates').select('id, name, is_default').eq('user_id', userId);
  if (error || !kits?.length) return null;
  // Two defaults can exist (defaults change in separate updates); that is as
  // ambiguous as none.
  const defaults = kits.filter((k) => k.is_default);
  const chosen = defaults.length === 1 ? defaults[0] : (!defaults.length && kits.length === 1 ? kits[0] : null);
  if (!chosen) return { unchosenKits: kits.length, defaultKits: defaults.length };
  const { data } = await db.from('templates').select('name, config')
    .eq('id', chosen.id).eq('user_id', userId).maybeSingle();
  return data ? { config: data.config || {}, source: `brand kit: ${data.name}` } : null;
}

// Branding the caller passed explicitly wins over the account's look.
export function applyAccountLook(layout, look, args = {}) {
  const config = { ...look.config };
  for (const key of LOOK_CONTENT_KEYS) delete config[key];
  const branding = args.branding || {};
  if (branding.logo_url || branding.logo_url_dark || branding.website) delete config.logo;
  if (branding.primary_color || branding.accent_color) delete config.accentColor;
  if (branding.font) delete config.fonts;
  if (args.style) delete config.themeId;
  const next = applyBrandKitConfig(config, layout);
  return { ...next, exportSettings: { ...next.exportSettings, filename: layout.exportSettings?.filename } };
}
