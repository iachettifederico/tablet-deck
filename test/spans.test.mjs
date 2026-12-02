import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { buttonSize, gridCells, moveButton, resizeGrid, upsertButton } from '../public/model.mjs';
import { createDeckServer } from '../src/server.mjs';

const adminToken = 'a'.repeat(64);
const deviceToken = 'd'.repeat(64);
const action = id => ({ id: `a-${id}`, type: 'command', executable: 'printf', args: [id] });
const button = (id, x, y, spans = {}) => ({ id, label: id, icon: '▶', color: '#59e1c5', x, y, actionId: `a-${id}`, ...spans });
const config = (schemaVersion = 1) => schemaVersion === 1
  ? { schemaVersion, revision: 0, layout: { type: 'grid', columns: 4, rows: 4 }, buttons: [], actions: [] }
  : { schemaVersion, revision: 0, tabs: [{ id: 'main', name: 'Main', layout: { type: 'grid', columns: 4, rows: 4 }, buttons: [] }], actions: [] };
async function fixture(t) {
  const dir = await mkdtemp(join(process.cwd(), '.test-spans-'));
  const app = await createDeckServer({ dataDir: dir, adminToken, deviceToken });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  t.after(async () => { await new Promise(resolve => app.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  const request = async (path, { token = adminToken, method = 'GET', body } = {}) => {
    const response = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  return { dir, request, config: () => request('/api/config'), save: body => request('/api/config', { method: 'PUT', body }) };
}

test('spans cover complete rectangular footprints while legacy buttons retain their shape', () => {
  const legacy = button('legacy', 0, 0);
  assert.deepEqual(buttonSize(legacy), { columns: 1, rows: 1 });
  const next = upsertButton(config(), button('wide', 0, 0, { colSpan: 2 }), action('wide'));
  const cells = gridCells(next);
  assert.deepEqual(cells.filter(cell => cell.button?.id === 'wide').map(cell => [cell.x, cell.y]), [[0, 0]]);
  assert.deepEqual(cells.filter(cell => cell.covered).map(cell => [cell.x, cell.y]), [[1, 0]]);
  assert.equal(cells.find(cell => cell.x === 1 && cell.y === 0).button, undefined);
  assert.deepEqual(buttonSize(button('tall', 0, 0, { rowSpan: 2 })), { columns: 1, rows: 2 });
  assert.deepEqual(buttonSize(button('block', 0, 0, { colSpan: 2, rowSpan: 2 })), { columns: 2, rows: 2 });
  assert.equal(Object.hasOwn(next.buttons[0], 'rowSpan'), false);
});

test('model rejects invalid footprints atomically and only swaps rectangles that fit', () => {
  let before = upsertButton(config(), button('wide', 0, 0, { colSpan: 2 }), action('wide'));
  before = upsertButton(before, button('corner', 2, 0), action('corner'));
  const snapshot = structuredClone(before);
  for (const candidate of [button('bad', 3, 0, { colSpan: 2 }), button('bad', 0, 0, { rowSpan: null }), button('bad', 0, 0, { colSpan: '2' }), button('bad', 0, 0, { rowSpan: 1.5 }), button('bad', 0, 0, { colSpan: 0 }), button('bad', 0, 0, { rowSpan: 9 })]) {
    assert.throws(() => upsertButton(before, candidate, action('bad')), /span|overlap|outside/i);
    assert.deepEqual(before, snapshot);
  }
  assert.throws(() => upsertButton(before, button('overlap', 1, 0), action('overlap')), /overlap/i);
  assert.throws(() => moveButton(before, 'wide', 1, 0), /fit|overlap/i);
  const swapped = moveButton(before, 'wide', 2, 0);
  assert.deepEqual(swapped.buttons.map(item => [item.id, item.x, item.y]), [['wide', 2, 0], ['corner', 0, 0]]);
  assert.deepEqual(before.buttons.map(item => [item.id, item.x, item.y]), [['wide', 0, 0], ['corner', 2, 0]]);
  assert.throws(() => resizeGrid(before, 2, 4), /Move or delete/);
});

test('schema one and two save, public projection, and restart preserve optional spans but redact actions', async t => {
  const legacyFixture = await fixture(t);
  const maximumGrid = config(); maximumGrid.layout = { type: 'grid', columns: 8, rows: 8 };
  const legacy = upsertButton(maximumGrid, button('maximum', 0, 0, { colSpan: 8, rowSpan: 8 }), action('maximum'));
  const legacySaved = await legacyFixture.save(legacy);
  assert.equal(legacySaved.status, 200);
  assert.deepEqual(legacySaved.body.buttons[0], button('maximum', 0, 0, { colSpan: 8, rowSpan: 8 }));
  const f = await fixture(t);
  const savedConfig = upsertButton(config(2), button('block', 1, 1, { colSpan: 2, rowSpan: 2 }), action('block'), 'main');
  const saved = await f.save(savedConfig);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.tabs[0].buttons[0], button('block', 1, 1, { colSpan: 2, rowSpan: 2 }));
  assert.equal(saved.headers.get('x-tablet-deck-capabilities'), 'button-spans,slot-content,slot-content-font-size');
  const deck = await f.request('/api/deck', { token: deviceToken });
  assert.deepEqual(deck.body.tabs[0].buttons[0], (({ actionId, ...publicButton }) => publicButton)(button('block', 1, 1, { colSpan: 2, rowSpan: 2 })));
  assert.equal(JSON.stringify(deck.body).includes('executable'), false);
  assert.equal(deck.headers.get('x-tablet-deck-capabilities'), 'button-spans,slot-content,slot-content-font-size');
  const restart = await createDeckServer({ dataDir: f.dir, adminToken, deviceToken });
  await new Promise(resolve => restart.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restart.close(resolve)));
  const restored = await fetch(`http://127.0.0.1:${restart.address().port}/api/config`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(restored.status, 200);
  assert.deepEqual((await restored.json()).tabs[0].buttons[0], saved.body.tabs[0].buttons[0]);
});

test('invalid or stale span saves leave configuration and revision unchanged', async t => {
  const f = await fixture(t);
  const valid = upsertButton(config(), button('wide', 0, 0, { colSpan: 2 }), action('wide'));
  const saved = await f.save(valid); assert.equal(saved.status, 200);
  for (const mutate of [c => { c.buttons[0].rowSpan = null; }, c => { c.buttons[0].colSpan = '2'; }, c => { c.buttons[0].rowSpan = 1.5; }, c => { c.buttons[0].colSpan = 0; }, c => { c.buttons[0].colSpan = 9; }, c => { c.buttons.push(button('overlap', 1, 0)); c.actions.push(action('overlap')); }, c => { c.buttons[0].x = 3; }]) {
    const invalid = structuredClone(saved.body); mutate(invalid);
    assert.equal((await f.save(invalid)).status, 400);
    assert.deepEqual((await f.config()).body, saved.body);
  }
  assert.equal((await f.save(valid)).status, 409);
  assert.deepEqual((await f.config()).body, saved.body);
});
