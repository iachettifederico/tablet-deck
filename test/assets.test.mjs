import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeckServer } from '../src/server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';

test('tablet and desktop ship custom icons, local assets and no external resources', async t => {
  const dataDir = await mkdtemp(join(process.cwd(), '.test-assets-'));
  const server = await createDeckServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/', '/editor', '/deck', '/app.mjs', '/model.mjs', '/tabs.mjs', '/swipes.mjs', '/shortcuts.mjs', '/icons.mjs', '/fontawesome/catalog.json', '/fontawesome/LICENSE.txt', '/style.css', '/icon.svg', '/manifest.webmanifest']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const content = await response.text();
    if (path === '/') {
      assert.match(content, /apple-touch-icon/); assert.match(content, /id="button-form"/);
      assert.match(content, /icon\.svg/);
      assert.equal(/id="(?:button-icon|svg-upload|remove-svg)"/.test(content), false, 'manual SVG/emoji controls removed');
      assert.ok(content.includes('id="icon-library"'));
      for (const id of ['icon-state-on','icon-state-off','off-icon-preview','same-toggle-icon']) assert.ok(content.includes(`id="${id}"`),id);
      assert.match(content, /<option value="toggle">Toggle<\/option>/);
      for (const id of ['toggle-state-executable','toggle-state-args','toggle-first-executable','toggle-first-args','toggle-off-executable','toggle-off-args','toggle-on-label','toggle-off-label']) assert.ok(content.includes(`id="${id}"`),id);
      assert.doesNotMatch(content, /id="toggle-target"/);
      assert.match(content,/One action command toggles/);
      assert.match(content, /id="deck-fullscreen"[^>]*aria-label="Enter fullscreen"/);
      for (const id of ['tab-list', 'add-tab', 'rename-tab', 'delete-tab']) assert.ok(content.includes(`id="${id}"`), id);
      assert.doesNotMatch(content, /(?:src|href)="https?:/);
    }
    if (path === '/fontawesome/catalog.json') assert.equal(JSON.parse(content).icons.length, 2163);
    if (path === '/fontawesome/LICENSE.txt') assert.match(content, /Font Awesome Free License/);
    if (path === '/icon.svg') assert.match(content, /Tablet Deck/);
    if (path === '/manifest.webmanifest') {
      assert.equal(JSON.parse(content).name, 'Tablet Deck');
      assert.equal(JSON.parse(content).start_url, '/deck');
    }
  }
  for (const size of [192, 512]) {
    const response = await fetch(`${base}/icon-${size}.png`);
    assert.equal(response.status, 200);
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), size); assert.equal(png.readUInt32BE(20), size);
  }
});
