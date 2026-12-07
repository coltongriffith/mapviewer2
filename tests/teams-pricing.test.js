import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Prices must be in the static HTML (crawlers and no-JS readers) and match the
// script that fills the cards, so the two never disagree.
const html = readFileSync('teams/index.html', 'utf8');
const js = readFileSync('src/teams/teams.js', 'utf8');

describe('teams plan prices', () => {
  for (const [key, price] of [
    ['managed_maps', 'From $1,500 USD / month'],
    ['maps_presentation', 'From $2,500 USD / month'],
    ['corporate', 'From $3,500 USD / month'],
  ]) {
    it(`${key} shows ${price}`, () => {
      expect(html).toContain(`data-plan-price="${key}">${price}<`);
      expect(js).toContain(`${key}: { price: '${price}'`);
    });
  }
});
