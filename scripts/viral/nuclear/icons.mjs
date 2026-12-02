// The four stage icons, drawn in a 24x24 box as solid shapes in currentColor.
// Shared by the static map render, the page and the interactive map.
export const STAGES = [
  { k: 'm', key: 'mines', label: 'Uranium mines', short: 'Mines', color: '#D97706' },
  { k: 'e', key: 'midstream', label: 'Enrichment, conversion and mills', short: 'Enrichment and mills', color: '#2563EB' },
  { k: 'r', key: 'reactors', label: 'Nuclear reactors', short: 'Reactors', color: '#DC2626' },
  { k: 'w', key: 'waste', label: 'Waste sites', short: 'Waste', color: '#7C3AED' },
];

export const ICON_PATHS = {
  // Mine headframe (the derrick over a mine shaft): two legs, cross braces and the winding wheel.
  m: '<path d="M7.2 21.5 11 8.6h2l3.8 12.9h-2.3l-.9-3.1H10.4l-.9 3.1H7.2Zm3.8-5.1h2l-1-3.4-1 3.4Z"/><circle cx="12" cy="5.6" r="3.1"/><circle cx="12" cy="5.6" r="1.1" fill="#fff"/><rect x="4.5" y="20.3" width="15" height="2" rx="1"/>',
  // Cooling tower (waisted, flared top) with steam.
  r: '<path d="M3.6 22.5c2.8-4.3 3.7-8.6 2.4-12.9h11.9c-1.3 4.3-.4 8.6 2.4 12.9H3.6Z"/><circle cx="9.3" cy="5.6" r="2.6" opacity=".5"/><circle cx="13.4" cy="4.4" r="3.1" opacity=".5"/><circle cx="16.6" cy="6.4" r="2" opacity=".5"/>',
  // Factory: saw-tooth roof and a chimney.
  e: '<path d="M2.8 21.5V11.6l4.9 3.2v-3.2l4.9 3.2v-3.2l4.1 2.7V4.5h3.1v17H2.8Z"/><rect x="5.2" y="17" width="2.3" height="2.3" fill="#fff"/><rect x="9.6" y="17" width="2.3" height="2.3" fill="#fff"/><rect x="14" y="17" width="2.3" height="2.3" fill="#fff"/>',
  // Storage drum with two hoops.
  w: '<path d="M6 4.6C6 3.2 8.7 2.5 12 2.5s6 .7 6 2.1v14.8c0 1.4-2.7 2.1-6 2.1s-6-.7-6-2.1V4.6Z"/><path d="M6 9.2c1.5.6 3.6.9 6 .9s4.5-.3 6-.9M6 14.8c1.5.6 3.6.9 6 .9s4.5-.3 6-.9" fill="none" stroke="#fff" stroke-width="1.5"/>',
};

export function iconSvg(k, { size = 24, color } = {}) {
  const c = color || STAGES.find((s) => s.k === k).color;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${c}" color="${c}" aria-hidden="true">${ICON_PATHS[k]}</svg>`;
}
