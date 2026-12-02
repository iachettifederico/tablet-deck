import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer } from '../src/server.mjs';
import { normalizeSlotContent } from '../public/content.mjs';

const admin = 'a'.repeat(64);
const device = 'd'.repeat(64);
const error = 'Command content is unavailable.';

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(process.cwd(), '.test-content-'));
  const marker = join(dir, 'calls.log');
  const script = join(dir, 'source.mjs');
  await writeFile(script, `import { appendFileSync } from 'node:fs';
const [marker, mode, value = ''] = process.argv.slice(2);
appendFileSync(marker, mode + '\\n');
if (mode === 'wait') setInterval(() => {}, 1000);
if (mode === 'stderr') { process.stderr.write(value || 'private stderr'); process.exit(7); }
if (mode === 'fail') process.exit(7);
if (mode === 'overflow') process.stdout.write('x'.repeat(17000));
if (mode === 'text') process.stdout.write(value);
`);
  // Match the product's 1500ms content-command bound by default. Tests that
  // exercise a timeout opt into a shorter deterministic deadline explicitly.
  const app = await createDeckServer({ dataDir: join(dir, 'data'), adminToken: admin, deviceToken: device, contentTimeoutMs: 1500, ...options });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => app.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  const request = async (path, { token = admin, method = 'GET', body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const source = (mode, value = '') => ({ type: 'command', executable: process.execPath, args: [script, marker, mode, value], refreshSeconds: 5 });
  const save = async (content, schemaVersion = 1) => {
    const old = (await request('/api/config')).body;
    const action = { id: 'action', type: 'command', executable: process.execPath, args: ['-e', ''] };
    const button = { id: 'slot', label: 'Slot', icon: '✦', color: '#59e1c5', x: 0, y: 0, actionId: 'action', ...(content === undefined ? {} : { content }) };
    const next = schemaVersion === 1 ? { ...old, actions: [action], buttons: [button] } : { schemaVersion: 2, revision: old.revision, actions: [action], tabs: [{ id: 'one', name: 'One', layout: old.layout, buttons: [button] }] };
    return request('/api/config', { method: 'PUT', body: next });
  };
  const calls = async () => {
    try { return (await readFile(marker, 'utf8')).trim().split('\n').filter(Boolean); } catch { return []; }
  };
  return { dir, app, request, source, save, calls };
}

test('normalization accepts only bounded command content and preserves optional absence', () => {
  const minimal = { type: 'command', executable: 'date', args: ['+%H:%M'], refreshSeconds: 5 };
  assert.deepEqual(normalizeSlotContent(minimal), minimal);
  assert.deepEqual(normalizeSlotContent({ ...minimal, showIcon: false, iconPosition: 'beside' }), { ...minimal, showIcon: false, iconPosition: 'beside' });
  for (const fontSize of ['default', 'large', 'extra-large']) assert.deepEqual(normalizeSlotContent({ ...minimal, fontSize }), { ...minimal, fontSize });
  for (const invalid of [undefined, null, {}, { ...minimal, refreshSeconds: 0 }, { ...minimal, refreshSeconds: 1.5 }, { ...minimal, refreshSeconds: 3601 }, { ...minimal, showIcon: 'false' }, { ...minimal, iconPosition: 'left' }, { ...minimal, fontSize: 'small' }, { ...minimal, fontSize: 1.25 }, { ...minimal, fontSize: null }, { ...minimal, fontSize: false }, { ...minimal, fontSize: {} }, { ...minimal, fontSize: [] }, { ...minimal, args: Array(65).fill('x') }]) assert.throws(() => normalizeSlotContent(invalid));
});

test('content reads are authenticated, tab-scoped, cached and coalesced without configuration mutation', async t => {
  let now = 0;
  const f = await fixture(t, { contentClock: () => now });
  const saved = await f.save({ ...f.source('text', 'first'), refreshSeconds: 5, showIcon: false, iconPosition: 'beside' });
  assert.equal(saved.status, 200);
  const before = await f.request('/api/config');
  assert.deepEqual(await f.request('/api/content', { token: '' }), { status: 401, body: { error: 'Pairing required.' } });
  assert.deepEqual(await f.request('/api/content?tab=missing', { token: device }), { status: 404, body: { error: 'Tab not found.' } });
  assert.deepEqual(await Promise.all([f.request('/api/content', { token: device }), f.request('/api/content', { token: device })]), [
    { status: 200, body: { revision: 1, slots: { slot: { available: true, text: 'first' } } } },
    { status: 200, body: { revision: 1, slots: { slot: { available: true, text: 'first' } } } },
  ]);
  assert.deepEqual(await f.calls(), ['text']);
  assert.deepEqual(await f.request('/api/content?tab=main', { token: device }), { status: 200, body: { revision: 1, slots: { slot: { available: true, text: 'first' } } } });
  assert.deepEqual(await f.calls(), ['text']); now = 5001;
  assert.equal((await f.request('/api/content', { token: device })).body.slots.slot.text, 'first');
  assert.deepEqual(await f.calls(), ['text', 'text']);
  assert.deepEqual((await f.request('/api/config')).body, before.body);
  assert.equal((await f.request('/api/activate/slot', { token: device, method: 'POST', body: {} })).status, 200);
});

test('deck projection redacts definitions while config and schema one/two restart retain content and absence', async t => {
  const f = await fixture(t);
  const content = { ...f.source('text', 'secret'), showIcon: false, iconPosition: 'above', fontSize: 'large' };
  const saved = await f.save(content);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.buttons[0].content, content);
  const deck = await f.request('/api/deck', { token: device });
  assert.deepEqual(deck.body.buttons[0].content, { type: 'command', refreshSeconds: 5, showIcon: false, iconPosition: 'above', fontSize: 'large' });
  assert.equal(JSON.stringify(deck.body).includes('secret'), false);
  const restartWithFont = await createDeckServer({ dataDir: join(f.dir, 'data'), adminToken: admin, deviceToken: device });
  await new Promise(resolve => restartWithFont.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restartWithFont.close(resolve)));
  const restoredWithFont = await fetch(`http://127.0.0.1:${restartWithFont.address().port}/api/config`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.deepEqual((await restoredWithFont.json()).buttons[0].content, content);
  const second = await f.save(undefined, 2);
  assert.equal(second.status, 200);
  assert.equal(Object.hasOwn(second.body.tabs[0].buttons[0], 'content'), false);
  const restart = await createDeckServer({ dataDir: join(f.dir, 'data'), adminToken: admin, deviceToken: device });
  await new Promise(resolve => restart.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restart.close(resolve)));
  const restored = await fetch(`http://127.0.0.1:${restart.address().port}/api/config`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.deepEqual((await restored.json()).tabs[0].buttons[0], second.body.tabs[0].buttons[0]);
});

test('invalid content saves leave config, revision, and command counters unchanged', async t => {
  const f = await fixture(t);
  const saved = await f.save(f.source('text', 'safe'));
  assert.equal(saved.status, 200);
  for (const mutate of [c => { c.buttons[0].content.refreshSeconds = 0; }, c => { c.buttons[0].content.showIcon = 'yes'; }, c => { c.buttons[0].content.fontSize = 'small'; }, c => { c.buttons[0].content.fontSize = 1.25; }, c => { c.buttons[0].content.executable = ''; }, c => { c.buttons[0].content.args = Array(65).fill('x'); }]) {
    const bad = structuredClone(saved.body); mutate(bad);
    assert.deepEqual(await f.request('/api/config', { method: 'PUT', body: bad }), { status: 400, body: { error: 'Invalid configuration. Check grid, buttons and actions.' } });
    assert.deepEqual((await f.request('/api/config')).body, saved.body);
  }
  assert.deepEqual(await f.calls(), []);
});

test('empty, failures, and overflow use safe content errors while actions remain independent', async t => {
  const f = await fixture(t);
  for (const mode of ['text', 'fail', 'stderr', 'overflow']) {
    const saved = await f.save(f.source(mode, mode === 'text' ? '' : 'private-command-detail'));
    assert.equal(saved.status, 200);
    const beforeCalls = (await f.calls()).length;
    const result = await f.request('/api/content', { token: device });
    if (mode === 'text') assert.deepEqual(result, { status: 200, body: { revision: saved.body.revision, slots: { slot: { available: true, text: '' } } } });
    else assert.deepEqual(result, { status: 200, body: { revision: saved.body.revision, slots: { slot: { available: false, text: '', error } } } });
    assert.deepEqual(await f.request('/api/content', { token: device }), result);
    assert.equal((await f.calls()).length, beforeCalls + 1);
    assert.equal(JSON.stringify(result.body).includes('private-command-detail'), false);
    assert.equal((await f.request('/api/activate/slot', { token: device, method: 'POST', body: {} })).status, 200);
  }
});

test('an explicit short content deadline reports an unavailable result without blocking its action', async t => {
  const f = await fixture(t, { contentTimeoutMs: 100 });
  const saved = await f.save(f.source('wait', 'private-command-detail'));
  assert.equal(saved.status, 200);
  const result = await f.request('/api/content', { token: device });
  assert.deepEqual(result, { status: 200, body: { revision: saved.body.revision, slots: { slot: { available: false, text: '', error } } } });
  assert.equal(JSON.stringify(result.body).includes('private-command-detail'), false);
  assert.equal((await f.request('/api/activate/slot', { token: device, method: 'POST', body: {} })).status, 200);
});

test('changed or removed content retires an in-flight source and never returns it as the new revision', async t => {
  const f = await fixture(t);
  const saved = await f.save(f.source('wait'));
  assert.equal(saved.status, 200);
  const pending = f.request('/api/content', { token: device });
  await new Promise(resolve => setTimeout(resolve, 20));
  const next = await f.save(f.source('text', 'new'));
  assert.equal(next.status, 200);
  const old = await pending;
  assert.deepEqual(old, { status: 200, body: { revision: 1, slots: { slot: { available: false, text: '', error } } } });
  assert.deepEqual(await f.request('/api/content', { token: device }), { status: 200, body: { revision: 2, slots: { slot: { available: true, text: 'new' } } } });
  const waiting = await f.save(f.source('wait'));
  const retiring = f.request('/api/content', { token: device });
  await new Promise(resolve => setTimeout(resolve, 20));
  const removed = await f.save(undefined);
  assert.equal(removed.status, 200);
  assert.deepEqual(await retiring, { status: 200, body: { revision: waiting.body.revision, slots: { slot: { available: false, text: '', error } } } });
  assert.deepEqual(await f.request('/api/content', { token: device }), { status: 200, body: { revision: removed.body.revision, slots: {} } });
});
