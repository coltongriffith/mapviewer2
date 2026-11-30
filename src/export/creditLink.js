// The optional "Map: ExplorationMaps" credit (export settings, off by default). When it is on it takes the
// corner mark's place on exported figures (SVG and PDF carry it as a link) and adds a line under embeds, so a
// client figure can point readers back to the site. The large pre-email watermark is not affected.
export const CREDIT_TEXT = 'Map: ExplorationMaps';
const SITE = 'https://www.explorationmaps.com/';
export const creditUrl = (source = 'figure') => `${SITE}?utm_source=${source}&utm_medium=credit`;
