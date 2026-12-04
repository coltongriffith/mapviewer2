// The "tag" callout: a white rounded card with a thin dark border holding the result large and bold
// ("5.38% U₃O₈"), its ID ("KS-1070", the callout's subtext) in a small dark tag riding over the card's top-left
// edge, and a leader with a white casing, one square elbow and a small dark dot on the sample.
//
// Laid out once here as primitives in composition px (the shapes of utils/studioCards.js: rect, text, pline,
// circle). The editor overlay (components/CalloutsOverlay.jsx) draws them as SVG, and the PNG and SVG exporters
// paint them with studioCards' paintCanvas / paintSvg, so the three agree. The box size (tagBoxSize) is what
// the callout placement uses everywhere (utils/calloutLayout.js estimateBox).
import { leaderEndpoint } from '../../shared/leaderGeometry.js';

export const TAG_INK = '#18242b';
const PAD_X = 14, PAD_TOP = 12, PAD_BOTTOM = 9, TAG_H = 17, TAG_SIZE = 10.5, TAG_LS = 0.5;

const mainSize = (c) => (c.style?.fontSize || 12) * 1.75;
// Widths from character counts, generous for the bold digits and caps these cards hold.
const mainWidth = (c) => Array.from(String(c.text || '')).length * mainSize(c) * 0.64;
const tagText = (c) => String(c.subtext || '').split('\n')[0].trim().toUpperCase();
const tagWidth = (c) => (tagText(c) ? Array.from(tagText(c)).length * (TAG_SIZE * 0.68 + TAG_LS) + 14 : 0);

/** The card's size in composition px: one line of the result, the tag above its edge. */
export function tagBoxSize(c) {
  const natural = Math.max(90, mainWidth(c) + 2 * PAD_X, tagWidth(c) + 24);
  const width = c.boxWidth ? Math.max(80, Math.min(420, Math.max(c.boxWidth, natural))) : Math.min(420, natural);
  return { width: Math.round(width), height: Math.round(PAD_TOP + mainSize(c) * 1.15 + PAD_BOTTOM) };
}

// The leader's corner: out of the card square to the side it leaves, then level or upright to the anchor.
function elbow(anchor, box) {
  const end = leaderEndpoint(anchor, box);
  const onSide = end.y === box.top + box.height / 2;
  const bend = onSide ? { x: anchor.x, y: end.y } : { x: end.x, y: anchor.y };
  return [[anchor.x, anchor.y], [bend.x, bend.y], [end.x, end.y]];
}

/**
 * c: a placed callout ({ left, top, width, height, anchorPx, text, subtext, style }) in composition px.
 * Returns { leader, card } primitive lists: every leader is drawn under every card.
 */
export function tagCalloutPrims(c, layout = {}) {
  const st = c.style || {}, ink = st.border || TAG_INK, family = layout.fonts?.callout || 'Inter';
  const pts = st.leaderShape === 'straight' ? [[c.anchorPx.x, c.anchorPx.y], Object.values(leaderEndpoint(c.anchorPx, c))] : elbow(c.anchorPx, c);
  const leader = [
    { t: 'pline', pts, stroke: '#ffffff', sw: 4.2, opacity: 0.95, cap: 'round' },
    { t: 'pline', pts, stroke: ink, sw: 1.4, opacity: 1, cap: 'round' },
    { t: 'circle', cx: c.anchorPx.x, cy: c.anchorPx.y, r: 3.4, fill: ink, stroke: '#ffffff', sw: 1.5 },
  ];
  const M = mainSize(c);
  const card = [
    { t: 'rect', x: c.left, y: c.top, w: c.width, h: c.height, r: 6, fill: st.background || '#ffffff', opacity: 1, stroke: ink, sw: 1.2 },
    { t: 'text', x: c.left + PAD_X, y: c.top + PAD_TOP + M * 0.9, s: String(c.text || ''), size: M, weight: 800, family, fill: st.textColor || ink, anchor: 'start', ls: 0, role: 'tag-value' },
  ];
  const tag = tagText(c);
  if (tag) {
    const tx = c.left + 8, ty = c.top - TAG_H / 2;
    card.push({ t: 'rect', x: tx, y: ty, w: tagWidth(c), h: TAG_H, r: 3, fill: ink, opacity: 1 });
    card.push({ t: 'text', x: tx + 7, y: ty + TAG_H / 2 + TAG_SIZE * 0.36, s: tag, size: TAG_SIZE, weight: 700, family, fill: '#ffffff', anchor: 'start', ls: TAG_LS, role: 'tag-id' });
  }
  return { leader, card };
}
