import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer } from '../src/server.mjs';
import { gatedApp, waitForText } from './helpers/launch.mjs';

async function fixture(t, commands) {
  const dir = await mkdtemp(join(process.cwd(), '.test-launch-'));
  const token = 'a'.repeat(64);
  const server = await createDeckServer({ dataDir: dir, adminToken: token, deviceToken: 'd'.repeat(64), timeoutMs: 100 });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  const request = async (path, method = 'GET', body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const initial = (await request('/api/config')).body;
  const actions = commands(dir).map((command, index) => ({ id: `action-${index}`, type: 'command', ...command }));
  const buttons = actions.map((action, x) => ({ id: `button-${x}`, actionId: action.id, label: `App ${x}`, icon: '▶', color: '#59e1c5', x, y: 0 }));
  const saved = await request('/api/config', 'PUT', { ...initial, actions, buttons }); assert.equal(saved.status, 200);
  return { dir, request, saved: saved.body, activate: index => request(`/api/activate/button-${index}`, 'POST', {}) };
}

test('a launched application stays open beyond action timeout without blocking the next command', async t => {
  const app = await gatedApp(t);
  const f = await fixture(t, dir => [app.command, { executable: process.execPath, args: ['-e', 'process.stdout.write("x".repeat(70000));process.stderr.write("y".repeat(70000));require("node:fs").writeFileSync(process.argv[1], "second")', join(dir, 'second.txt')] }]);
  assert.deepEqual(await f.activate(0), { status: 200, body: { ok: true, launched: true } });
  await app.started();
  assert.deepEqual(await f.activate(1), { status: 200, body: { ok: true, launched: true } });
  assert.equal(await waitForText(join(f.dir, 'second.txt'), 'second'), 'second');
  await app.pingAfter(150); // The configured 100ms action timeout must not kill a launched app.
  assert.deepEqual((await f.request('/api/config')).body, f.saved);
});

test('launch failures report missing executables and release the activation slot', async t => {
  const f = await fixture(t, dir => [{ executable: join(dir, 'missing-app'), args: [] }, { executable: process.execPath, args: ['-e', ''] }]);
  assert.deepEqual(await f.activate(0), { status: 422, body: { error: 'Executable not found on the computer.' } });
  assert.deepEqual(await f.activate(1), { status: 200, body: { ok: true, launched: true } });
  assert.deepEqual((await f.request('/api/config')).body, f.saved);
});

test('launch acknowledgment is not a claim that a program completed successfully', async t => {
  const f = await fixture(t, () => [{ executable: process.execPath, args: ['-e', 'process.exit(7)'] }]);
  assert.deepEqual(await f.activate(0), { status: 200, body: { ok: true, launched: true } });
  assert.deepEqual((await f.request('/api/config')).body, f.saved);
});
