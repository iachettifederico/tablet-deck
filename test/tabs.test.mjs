import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer } from '../src/server.mjs';
import { tabsOf, allButtons, getTab, toTabbed, addTab, renameTab, removeTab } from '../public/tabs.mjs';
import { gridCells, moveButton, resizeGrid, upsertButton, removeButton } from '../public/model.mjs';
import { fakeToggle } from './helpers/fake-toggle.mjs';

const adminToken = 'a'.repeat(64);
const deviceToken = 'd'.repeat(64);
const action = (id = 'toggle') => ({ id, type: 'toggle', stateCommand: { executable: 'node', args: [] }, commands: [{ executable: 'node', args: [] }] });
const button = (id, actionId, x = 0, y = 0) => ({ id, label: id, icon: '▶', color: '#59e1c5', x, y, actionId });
const legacy = () => ({ schemaVersion: 1, revision: 0, layout: { type: 'grid', columns: 4, rows: 3 }, buttons: [button('main-button', 'shared', 0, 0)], actions: [action('shared')] });

async function fixture(t) {
  const dir = await mkdtemp(join(process.cwd(), '.test-tabs-'));
  const app = await createDeckServer({ dataDir: dir, adminToken, deviceToken });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${app.address().port}`;
  const request = async (path, { token = adminToken, method = 'GET', body } = {}) => {
    const response = await fetch(url + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { dir, request, config: () => request('/api/config'), save: body => request('/api/config', { method: 'PUT', body }) };
}

test('legacy conversion is lossless and tab model operations isolate grids while retaining shared actions', () => {
  const before = legacy();
  assert.deepEqual(tabsOf(before), [{ id: 'main', name: 'Main', layout: before.layout, buttons: before.buttons }]);
  const tabbed = toTabbed(before);
  assert.equal(tabbed.schemaVersion, 2);
  assert.deepEqual(tabbed.tabs[0], { id: 'main', name: 'Main', layout: before.layout, buttons: before.buttons });
  assert.deepEqual(tabbed.actions, before.actions);
  assert.deepEqual(before, legacy());
  let next = addTab(tabbed, 'Media', 'media');
  next = upsertButton(next, button('media-button', 'shared'), action('shared'), 'media');
  next = upsertButton(next, button('media-other', 'shared', 1, 1), action('shared'), 'media');
  next = moveButton(next, 'media-button', 1, 1, 'media');
  next = resizeGrid(next, 2, 2, 'media');
  assert.equal(gridCells(next, 'main').length, 12);
  assert.equal(gridCells(next, 'media').length, 4);
  assert.deepEqual(getTab(next, 'media').buttons.map(item => [item.id, item.x, item.y]), [['media-button', 1, 1], ['media-other', 0, 0]]);
  assert.deepEqual(getTab(next, 'main').buttons, before.buttons);
  assert.equal(allButtons(next).length, 3);
  next = renameTab(next, 'media', 'Audio');
  assert.equal(getTab(next, 'media').name, 'Audio');
  next = removeButton(next, 'media-button');
  assert.equal(next.actions.length, 1);
  next = removeTab(next, 'media');
  assert.equal(next.actions.length, 1);
  assert.throws(() => removeTab(next, 'main'), /final/i);
  assert.throws(() => getTab(next, 'missing'), /not found/i);
  assert.throws(() => addTab(next, '   ', 'blank'), /name/i);
  assert.throws(() => addTab(next, ' Trim ', 'trim'), /name/i);
});

test('successful resize preserves legacy layout updates and changes only the selected schema2 tab', () => {
  const original = legacy();
  const legacyResized = resizeGrid(original, 5, 4);
  assert.deepEqual(legacyResized.layout, { type: 'grid', columns: 5, rows: 4 });
  assert.deepEqual(original.layout, { type: 'grid', columns: 4, rows: 3 });
  const tabbed = addTab(toTabbed(original), 'Second', 'second');
  const resized = resizeGrid(tabbed, 2, 2, 'second');
  assert.deepEqual(getTab(resized, 'second').layout, { type: 'grid', columns: 2, rows: 2 });
  assert.deepEqual(getTab(resized, 'main').layout, { type: 'grid', columns: 4, rows: 3 });
  assert.deepEqual(getTab(tabbed, 'second').layout, { type: 'grid', columns: 4, rows: 3 });
});

test('tab validation rejects cross-tab duplication, invalid local grids, references, and final-tab changes without saving', async t => {
  const f = await fixture(t);
  const base = toTabbed(await f.config().then(result => result.body));
  const saved = await f.save(addTab(base, 'Second', 'second'));
  assert.equal(saved.status, 200);
  const persisted = saved.body;
  for (const change of [
    c => { c.tabs = []; },
    c => { c.tabs = Array.from({ length: 17 }, (_, index) => ({ ...c.tabs[0], id: `tab-${index}`, buttons: [] })); },
    c => { c.tabs[1].buttons.push(button('main-button', 'shared')); },
    c => { c.tabs[1].layout.columns = 9; },
    c => { c.tabs[1].buttons.push(button('other', 'missing')); },
    c => { c.tabs[1].buttons.push(button('other', 'shared', 4, 0)); },
    c => { c.tabs[1].id = 'main'; },
    c => { c.tabs[1].name = ''; },
  ]) {
    const invalid = structuredClone(persisted); change(invalid);
    assert.equal((await f.save(invalid)).status, 400);
    assert.deepEqual((await f.config()).body, persisted);
  }
  const oldShape = legacy();
  assert.deepEqual(await f.save(oldShape), { status: 409, body: { error: 'This deck uses tabs. Refresh the editor before saving.' } });
  assert.deepEqual((await f.config()).body, persisted);
});

test('tabbed device projection, scoped state, activation and restart use shared actions without exposing definitions', async t => {
  const f = await fixture(t);
  const control = await fakeToggle(join(f.dir, 'toggle'), false);
  let config = toTabbed(await f.config().then(result => result.body));
  config.actions = [{ id: 'shared', type: 'toggle', stateCommand: control.command('state'), commands: [control.command('toggle')] }];
  config.tabs[0].buttons = [button('main-button', 'shared')];
  config = addTab(config, 'Second', 'second');
  config.tabs[1].layout = { type: 'grid', columns: 2, rows: 2 };
  config.tabs[1].buttons = [button('second-button', 'shared')];
  const saved = await f.save(config);
  assert.equal(saved.status, 200);
  const deck = await f.request('/api/deck', { token: deviceToken });
  assert.equal(deck.status, 200);
  assert.equal(deck.body.tabs.length, 2);
  assert.deepEqual(deck.body.tabs.map(tab => tab.layout), [{ type: 'grid', columns: 4, rows: 3 }, { type: 'grid', columns: 2, rows: 2 }]);
  assert.equal(JSON.stringify(deck.body).includes('actionId'), false);
  assert.equal(JSON.stringify(deck.body).includes('stateCommand'), false);
  assert.deepEqual((await f.request('/api/state?tab=second', { token: deviceToken })).body.states, { 'second-button': { available: true, on: false, name: 'Toggle' } });
  assert.deepEqual((await f.request('/api/state', { token: deviceToken })).body.states, { 'main-button': { available: true, on: false, name: 'Toggle' }, 'second-button': { available: true, on: false, name: 'Toggle' } });
  assert.equal((await f.request('/api/state?tab=missing', { token: deviceToken })).status, 404);
  const activated = await f.request('/api/activate/second-button', { token: deviceToken, method: 'POST', body: { on: true } });
  assert.equal(activated.status, 200);
  assert.deepEqual(activated.body.states, { 'main-button': { available: true, on: true, name: 'Toggle' }, 'second-button': { available: true, on: true, name: 'Toggle' } });
  const restart = await createDeckServer({ dataDir: f.dir, adminToken, deviceToken });
  await new Promise(resolve => restart.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restart.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${restart.address().port}/api/config`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.deepEqual(await response.json(), saved.body);
});
