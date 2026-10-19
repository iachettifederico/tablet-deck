import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, chmod, writeFile, symlink, lstat, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createDeckServer } from '../src/server.mjs';

const adminToken = 'a'.repeat(64); const deviceToken = 'd'.repeat(64);
async function fixture(t) {
  const dir = await mkdtemp(join(process.cwd(), '.test-pairing-'));
  const servers = [];
  t.after(async () => { for (const server of servers) await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  async function start(seed = {}) {
    const server = await createDeckServer({ dataDir: dir, ...seed });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); servers.push(server);
    const base = `http://127.0.0.1:${server.address().port}`;
    return async (path, { token = adminToken, method = 'GET', body } = {}) => {
      const response = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
  }
  return { dir, start, request: await start({ adminToken, deviceToken }) };
}
const tokenFrom = device => new URLSearchParams(new URL(device.localUrl).hash.slice(1)).get('token');

test('editor and device credentials survive a restart without changing button configuration', async t => {
  const f = await fixture(t);
  const config = (await f.request('/api/config')).body;
  assert.equal((await f.request('/api/config', { method: 'PUT', body: config })).status, 200);
  const pairing = (await f.request('/api/pairing')).body;
  assert.equal(pairing.devices.length, 1);
  assert.equal(pairing.devices[0].name, 'Tablet');
  assert.equal(new URL(pairing.devices[0].localUrl).pathname, '/deck');
  assert.ok(pairing.devices[0].urls.every(url => new URL(url).pathname === '/deck'));
  const restart = await f.start();
  assert.equal((await restart('/api/deck', { token: deviceToken })).status, 200);
  assert.deepEqual((await restart('/api/config')).body, { ...config, revision: 1 });
  assert.equal(tokenFrom((await restart('/api/pairing')).body.devices[0]), tokenFrom(pairing.devices[0]));
});

test('named devices can be revoked independently and revocation survives restart and stale instances', async t => {
  const f = await fixture(t);
  const initial = (await f.request('/api/pairing')).body.devices[0];
  const created = await f.request('/api/pairing', { method: 'POST', body: { name: 'Desk tablet' } });
  assert.equal(created.status, 201);
  const second = created.body.devices.find(device => device.name === 'Desk tablet');
  assert.ok(second); const secondToken = tokenFrom(second);
  const stale = await f.start();
  assert.deepEqual(await f.request(`/api/pairing/${initial.id}`, { method: 'DELETE', body: {} }), { status: 200, body: { ok: true } });
  assert.equal((await f.request('/api/deck', { token: deviceToken })).status, 401);
  assert.equal((await stale('/api/deck', { token: deviceToken })).status, 401);
  assert.equal((await f.request('/api/deck', { token: secondToken })).status, 200);
  assert.equal((await stale('/api/pairing', { method: 'POST', body: { name: 'Third tablet' } })).status, 201);
  const restart = await f.start();
  assert.equal((await restart('/api/deck', { token: deviceToken })).status, 401);
  assert.equal((await restart('/api/deck', { token: secondToken })).status, 200);
  for (const device of (await restart('/api/pairing')).body.devices) {
    assert.equal((await restart(`/api/pairing/${device.id}`, { method: 'DELETE', body: {} })).status, 200);
  }
  const emptyRestart = await f.start();
  assert.deepEqual((await emptyRestart('/api/pairing')).body.devices, []);
  assert.equal((await emptyRestart('/api/deck', { token: deviceToken })).status, 401);
  assert.equal((await emptyRestart('/api/deck', { token: secondToken })).status, 401);
});

test('device credentials cannot manage pairing; rejected names and revocations leave registry and configuration unchanged', async t => {
  const f = await fixture(t);
  const pairing = (await f.request('/api/pairing')).body;
  const config = (await f.request('/api/config')).body;
  for (const [method, path, body] of [['GET', '/api/pairing', undefined], ['POST', '/api/pairing', { name: 'Intruder' }], ['DELETE', `/api/pairing/${pairing.devices[0].id}`, {}]]) {
    assert.deepEqual(await f.request(path, { token: deviceToken, method, body }), { status: 403, body: { error: 'Desktop editor access required.' } });
  }
  for (const body of [{ name: '' }, { name: '   ' }, { name: 'a'.repeat(61) }, { name: 'Bad\nname' }, { name: 'Okay', token: deviceToken }]) {
    assert.equal((await f.request('/api/pairing', { method: 'POST', body })).status, 400);
    assert.deepEqual((await f.request('/api/pairing')).body, pairing);
    assert.deepEqual((await f.request('/api/config')).body, config);
  }
  assert.equal((await f.request('/api/pairing/missing', { method: 'DELETE', body: {} })).status, 404);
  assert.equal((await f.request(`/api/pairing/${pairing.devices[0].id}`, { method: 'DELETE', body: { all: true } })).status, 400);
  assert.deepEqual((await f.request('/api/pairing')).body, pairing);
});

test('a dangling credential symlink is rejected at startup without replacement or credential regeneration', async t => {
  const dir = await mkdtemp(join(process.cwd(), '.test-pairing-link-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'pairing.json'); const missing = join(dir, 'missing.json');
  await symlink(missing, file);
  await assert.rejects(() => createDeckServer({ dataDir: dir }), /private regular file/);
  assert.equal((await lstat(file)).isSymbolicLink(), true);
  assert.equal(await readlink(file), missing);
  const links = spawnSync(process.execPath, ['src/cli.mjs', '--links', '--data-dir', dir], { encoding: 'utf8' });
  assert.equal(links.status, 1); assert.equal(links.stdout, ''); assert.match(links.stderr, /private regular file/);
  assert.equal((await lstat(file)).isSymbolicLink(), true);
  assert.equal(await readlink(file), missing);
});

test('link recovery does not start a server or generate credentials; unsafe credential files fail closed', async t => {
  const f = await fixture(t);
  const cli = (...args) => spawnSync(process.execPath, ['src/cli.mjs', '--links', '--data-dir', f.dir, ...args], { encoding: 'utf8', timeout: 3000 });
  const recovered = cli('--port', '4567');
  assert.equal(recovered.status, 0); assert.equal(recovered.stderr, '');
  assert.match(recovered.stdout, new RegExp(`http://127.0.0.1:4567/editor#token=${adminToken}`));
  assert.match(recovered.stdout, new RegExp(`http://127.0.0.1:4567/deck#token=${deviceToken}`));
  const absent = cli('--data-dir', join(f.dir, 'absent'));
  assert.equal(absent.status, 1); assert.equal(absent.stdout, '');
  assert.match(absent.stderr, /Pairing data not found/);
  const file = join(f.dir, 'pairing.json');
  await chmod(file, 0o644);
  const exposed = cli();
  assert.equal(exposed.status, 1); assert.equal(exposed.stdout, ''); assert.match(exposed.stderr, /private regular file/);
  await chmod(file, 0o600); await writeFile(file, '{}');
  const corrupt = cli();
  assert.equal(corrupt.status, 1); assert.equal(corrupt.stdout, ''); assert.match(corrupt.stderr, /Invalid pairing data/);
});
