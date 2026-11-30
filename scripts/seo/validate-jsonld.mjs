#!/usr/bin/env node
// Checks every JSON-LD block in dist/ against Google's rich-result required
// properties (https://developers.google.com/search/docs/appearance/structured-data).
// Errors = a required property for a Google rich-result type is missing/invalid.
// Exit 1 on any error. Run after `npm run build`.
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const DIST = join(process.cwd(), 'dist');
const walk = (d, o = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === 'assets') continue; statSync(p).isDirectory() ? walk(p, o) : n.endsWith('.html') && o.push(p); } return o; };
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isUrl = (v) => isStr(v) && /^https?:\/\//.test(v);
const isDate = (v) => isStr(v) && !Number.isNaN(Date.parse(v));

function check(node, errs, warns, where) {
  const t = [].concat(node['@type'] || []);
  const e = (m) => errs.push(`${where} ${t.join('/')}: ${m}`);
  const w = (m) => warns.push(`${where} ${t.join('/')}: ${m}`);
  if (t.includes('Article') || t.includes('BlogPosting')) {
    if (!isStr(node.headline)) e('headline missing'); else if (node.headline.length > 110) w(`headline ${node.headline.length} chars (>110)`);
    if (node.datePublished && !isDate(node.datePublished)) e('datePublished invalid');
    if (node.dateModified && !isDate(node.dateModified)) e('dateModified invalid');
    if (!node.image) w('image recommended');
    for (const a of [].concat(node.author || [])) if (!isStr(a.name)) e('author.name missing');
  }
  if (t.includes('BreadcrumbList')) {
    const items = node.itemListElement || [];
    if (!items.length) e('itemListElement empty');
    items.forEach((it, i) => {
      if (it.position !== i + 1) e(`item ${i} position`);
      if (!isStr(it.name)) e(`item ${i} name`);
      if (i < items.length - 1 && !isUrl(typeof it.item === 'string' ? it.item : it.item?.['@id'])) e(`item ${i} item URL`);
    });
  }
  if (t.includes('FAQPage')) {
    const q = node.mainEntity || [];
    if (!q.length) e('mainEntity empty');
    q.forEach((x, i) => { if (!isStr(x.name)) e(`question ${i} name`); if (!isStr(x.acceptedAnswer?.text)) e(`question ${i} acceptedAnswer.text`); });
  }
  if (t.includes('HowTo')) {
    if (!isStr(node.name)) e('name missing');
    const s = node.step || [];
    if (!s.length) e('step missing');
    s.forEach((x, i) => { if (!isStr(x.text) && !(x.itemListElement || []).length) e(`step ${i} text`); });
  }
  if (t.some((x) => ['SoftwareApplication', 'WebApplication', 'MobileApplication', 'VideoGame'].includes(x))) {
    if (!isStr(node.name)) e('name missing');
    const offers = [].concat(node.offers || []);
    if (!offers.length || offers.some((o) => o.price === undefined)) e('offers.price required');
    if (!node.aggregateRating && !node.review) e('aggregateRating or review required');
  }
  if (t.includes('Dataset')) {
    if (!isStr(node.name)) e('name missing');
    if (!isStr(node.description)) e('description missing');
    else if (node.description.length < 50 || node.description.length > 5000) e(`description ${node.description.length} chars (needs 50–5000)`);
  }
  if (t.includes('Product')) {
    if (!isStr(node.name)) e('name missing');
    if (!node.offers && !node.review && !node.aggregateRating) e('offers, review or aggregateRating required');
  }
  if (t.includes('Organization') || t.includes('Corporation')) {
    if (node.url && !isUrl(node.url)) e('url invalid');
    if (node.logo && !isUrl(typeof node.logo === 'string' ? node.logo : node.logo.url)) e('logo invalid');
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('@')) continue;
    for (const c of [].concat(v)) if (c && typeof c === 'object' && c['@type'] && !['author', 'publisher'].includes(k)) check(c, errs, warns, where);
  }
}

const errs = [], warns = [];
for (const f of walk(DIST)) {
  const where = '/' + relative(DIST, f).replace(/index\.html$/, '');
  const html = readFileSync(f, 'utf8');
  if (/name=["']robots["'][^>]+noindex/i.test(html)) continue;
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(m[1]); } catch (err) { errs.push(`${where}: invalid JSON (${err.message})`); continue; }
    for (const n of [].concat(j['@graph'] || j)) check(n, errs, warns, where);
  }
}
const quiet = process.argv.includes('--errors');
if (!quiet) for (const x of warns) console.log('warn ', x);
for (const x of errs) console.log('ERROR', x);
console.log(`${errs.length} errors, ${warns.length} warnings`);
process.exit(errs.length ? 1 : 0);
