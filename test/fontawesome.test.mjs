import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { validateSvgDataUrl, findIcons, catalogPage, ICON_PAGE_SIZE, validateIconCatalog } from '../public/icons.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const catalog = JSON.parse(read('public/fontawesome/catalog.json'));
const metadata = JSON.parse(read('node_modules/@fortawesome/fontawesome-free/metadata/icon-families.json'));
const expected = Object.entries(metadata).flatMap(([name, icon]) => icon.familyStylesByLicense.free.filter(entry => entry.family === 'classic').map(entry => `${entry.style}-${name}`)).sort();

test('local catalog includes every canonical Font Awesome Free style with original attribution', () => {
  assert.equal(catalog.version, '7.3.1');
  assert.equal(catalog.icons.length, 2163);
  assert.deepEqual(catalog.counts, {solid:1422,regular:169,brands:572});
  assert.deepEqual(catalog.icons.map(icon => `${icon.style}-${icon.name}`).sort(), expected);
  assert.equal(new Set(catalog.icons.map(icon => icon.id)).size, 2163);
  for (const icon of catalog.icons) {
    assert.ok(['solid','regular','brands'].includes(icon.style));
    assert.equal(validateSvgDataUrl(icon.data), icon.data);
    const svg = Buffer.from(icon.data.split(',')[1], 'base64').toString('utf8');
    const original = read(`node_modules/@fortawesome/fontawesome-free/svgs/${icon.style}/${icon.name}.svg`);
    assert.equal(svg, original.replace('<svg ', '<svg color="#edf2ed" '));
    assert.ok(svg.includes('Font Awesome Free 7.3.1'));
    assert.doesNotMatch(svg, /<script|<foreignObject|onload=|href=/i);
  }
  assert.equal(read('public/fontawesome/LICENSE.txt'), read('node_modules/@fortawesome/fontawesome-free/LICENSE.txt'));
});

test('runtime rejects partial, mismatched and duplicate catalogs instead of presenting them as complete', () => {
  assert.equal(validateIconCatalog(catalog),catalog);
  for (const invalid of [
    {...catalog,icons:catalog.icons.slice(0,1)},
    {...catalog,version:'0.0.0'},
    {...catalog,package:'unrelated'},
    {...catalog,counts:{...catalog.counts,solid:1}},
    {...catalog,icons:[catalog.icons[0],catalog.icons[0],...catalog.icons.slice(2)]},
  ]) assert.throws(()=>validateIconCatalog(invalid),/Font Awesome catalog/);
});

test('search covers all styles, aliases and keywords; pages never hide the full result count', () => {
  assert.equal(findIcons('', 'all', catalog.icons).length, 2163);
  for (const style of ['solid','regular','brands']) assert.equal(findIcons('',style,catalog.icons).length,catalog.counts[style]);
  assert.equal(findIcons('  TERMINAL ','solid',catalog.icons)[0].id,'fa-solid-terminal');
  assert.ok(findIcons('home','solid',catalog.icons).some(icon => icon.name==='house'));
  assert.ok(findIcons('github','brands',catalog.icons).some(icon => icon.id==='fa-brands-github'));
  assert.ok(findIcons('heart','regular',catalog.icons).some(icon => icon.id==='fa-regular-heart'));
  assert.equal(findIcons('no-such-icon','all',catalog.icons).length,0);
  const first=catalogPage(catalog.icons,'','all',0); const second=catalogPage(catalog.icons,'','all',1);
  assert.equal(ICON_PAGE_SIZE,60); assert.equal(first.icons.length,60); assert.equal(first.total,2163);
  assert.equal(first.start,1);assert.equal(first.end,60);assert.equal(second.start,61);
  assert.equal(first.icons.some(a=>second.icons.some(b=>a.id===b.id)),false);
  const last=catalogPage(catalog.icons,'','all',999);assert.equal(last.end,2163);assert.ok(last.icons.length<=60);
  const empty=catalogPage(catalog.icons,'no-such-icon','all',99);assert.deepEqual(empty.icons,[]);assert.equal(empty.start,0);assert.equal(empty.end,0);
});

test('generated local assets reproduce exactly from the pinned dependency', () => {
  const result=spawnSync(process.execPath,['scripts/build-icon-catalog.mjs','--check'],{cwd:root,encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');assert.match(result.stdout,/2163 icons/);
});
