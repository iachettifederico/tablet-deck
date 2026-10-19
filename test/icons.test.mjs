import { test } from 'node:test';
import assert from 'node:assert/strict';
import { svgDataUrl, validateSvgDataUrl, MAX_SVG_BYTES } from '../public/icons.mjs';
const prefix = 'data:image/svg+xml;base64,';

test('previously saved embedded icons stay valid without their old catalog entry', () => {
  const legacy = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#edf2ed"><path d="m8 5 11 7-11 7z"/></svg>';
  const data = svgDataUrl(legacy);
  assert.equal(validateSvgDataUrl(data), data);
  assert.equal(Buffer.from(data.slice(prefix.length), 'base64').toString('utf8'), legacy);
});
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>Music ♫</title><path fill="#59e1c5" d="M4 4h16v16H4z"/></svg>';

test('SVG image data preserves Unicode and accepts the exact source-byte limit', () => {
  const data = svgDataUrl(svg);
  assert.equal(validateSvgDataUrl(data), data);
  assert.equal(Buffer.from(data.slice(prefix.length), 'base64').toString('utf8'), svg);
  const boundary = svg + ' '.repeat(MAX_SVG_BYTES - Buffer.byteLength(svg));
  assert.equal(validateSvgDataUrl(svgDataUrl(boundary)), svgDataUrl(boundary));
  assert.throws(() => svgDataUrl(boundary + ' '), /16 KiB/);
});
test('only bounded canonical UTF8 SVG image data is accepted; DTD and entities are rejected', () => {
  for (const value of [null, '', 'javascript:alert(1)', 'data:text/html;base64,PHN2Zy8+', 'data:image/svg+xml,<svg/>', prefix, prefix + '!!!!', prefix + '/w==', prefix + 'AAAA']) {
    assert.throws(() => validateSvgDataUrl(value), /SVG/);
  }
  assert.throws(() => svgDataUrl('<!DOCTYPE svg [<!ENTITY x "unsafe">]><svg/>'), /DTD|entities/);
});
