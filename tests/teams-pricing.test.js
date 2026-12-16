import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Teams plans are not actively sold yet, so no prices are published: every
// card reads "Quoted after a scoping call" in the HTML and the script.
const html = readFileSync('teams/index.html', 'utf8');
const js = readFileSync('src/teams/teams.js', 'utf8');

describe('teams plan prices', () => {
  for (const key of ['managed_maps', 'maps_presentation', 'corporate']) {
    it(`${key} shows no published price`, () => {
      expect(html).toContain(`data-plan-price="${key}">Quoted after a scoping call<`);
      expect(js).toContain(`${key}: { price: ''`);
    });
  }
  it('publishes no dollar amounts on the page', () => {
    expect(html).not.toMatch(/\$\s?[0-9][0-9,]*\s*(USD\s*)?\/\s*month/i);
  });
});
