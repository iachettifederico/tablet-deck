import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import http from 'node:http';
import { createDeckServer } from '../src/server.mjs';
import { waitForText } from './helpers/launch.mjs';

const adminToken = 'a'.repeat(64);
const deviceToken = 'd'.repeat(64);
async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(process.cwd(), '.test-'));
  const app = await createDeckServer({ dataDir: dir, adminToken, deviceToken, ...options });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.address().port}`;
  t.after(async () => { await new Promise(resolve => app.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  const request = async (path, { token = adminToken, method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(url + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const config = () => request('/api/config');
  const save = body => request('/api/config', { method: 'PUT', body });
  return { dir, app, url, request, config, save };
}
function addCommand(config, executable, args = []) {
  config.actions = [{ id: 'action-1', type: 'command', executable, args }];
  config.buttons = [{ id: 'button-1', label: 'Test', icon: '▶', color: '#59e1c5', x: 0, y: 0, actionId: 'action-1' }];
  return config;
}

test('host authentication separates device activation from desktop configuration', async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.request('/api/config', { token: '' }), { status: 401, body: { error: 'Pairing required.' } });
  assert.deepEqual(await f.request('/api/config', { token: deviceToken }), { status: 403, body: { error: 'Desktop editor access required.' } });
  const { body } = await f.config();
  assert.equal(body.layout.type, 'grid');
  assert.equal(body.revision, 0);
  assert.equal((await f.request('/api/deck', { token: deviceToken })).status, 200);
  // Node fetch rewrites Host, so use the HTTP public interface for rebinding probes.
  const spoofed = await new Promise(resolve => {
    http.get(f.url + '/api/config', { headers: { Host: 'evil.example', Authorization: `Bearer ${adminToken}` } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    });
  });
  assert.equal(spoofed, 403);
  assert.equal((await f.request('/api/config', { method: 'PUT', body, headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await f.config()).body.revision, 0);
});

test('configured commands run once with literal arguments; device receives no command secrets', async t => {
  const f = await fixture(t);
  const marker = join(f.dir, 'activation.txt');
  const literal = '$(touch should-not-exist); & < >';
  const config = addCommand((await f.config()).body, process.execPath, ['-e', 'require("node:fs").writeFileSync(process.argv[1], process.argv[2])', marker, literal]);
  assert.equal((await f.save(config)).status, 200);
  const deck = await f.request('/api/deck', { token: deviceToken });
  assert.equal(JSON.stringify(deck.body).includes('executable'), false);
  assert.equal(JSON.stringify(deck.body).includes(marker), false);
  const result = await f.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} });
  assert.deepEqual(result, { status: 200, body: { ok: true, launched: true } });
  assert.equal(await waitForText(marker, literal), literal);
  assert.deepEqual(await f.request('/api/activate/nope', { token: deviceToken, method: 'POST', body: {} }), { status: 404, body: { error: 'Button not found.' } });
  assert.equal((await f.config()).body.revision, 1);
});

test('SVG icons persist through save, tablet reads and restart while existing emoji and actions remain unchanged', async t => {
  const f = await fixture(t);
  const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#59e1c5" d="M4 4h16v16H4z"/></svg>';
  const data = 'data:image/svg+xml;base64,' + Buffer.from(source).toString('base64');
  let config = addCommand((await f.config()).body, 'echo', ['unchanged']);
  config.buttons[0].iconSvg = data;
  const saved = await f.save(config);
  assert.equal(saved.status, 200); assert.equal(saved.body.buttons[0].iconSvg, data);
  assert.deepEqual(saved.body.actions, config.actions);
  const deck = await f.request('/api/deck', { token: deviceToken });
  assert.equal(deck.body.buttons[0].iconSvg, data); assert.equal(deck.body.buttons[0].icon, '▶');
  const restart = await createDeckServer({ dataDir: f.dir });
  await new Promise(resolve => restart.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restart.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${restart.address().port}/api/config`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), saved.body);
  for (const invalid of ['javascript:alert(1)', 'data:text/html;base64,PHN2Zy8+', 'data:image/svg+xml;base64,!!!!', null, 'data:image/svg+xml;base64,' + Buffer.from('<!DOCTYPE svg><svg/>').toString('base64')]) {
    const bad = structuredClone(saved.body); bad.buttons[0].iconSvg = invalid;
    assert.equal((await f.save(bad)).status, 400);
    assert.deepEqual((await f.config()).body, saved.body);
  }
  config = structuredClone(saved.body); delete config.buttons[0].iconSvg;
  const emoji = await f.save(config);
  assert.equal(emoji.status, 200); assert.equal(Object.hasOwn(emoji.body.buttons[0], 'iconSvg'), false);
  assert.equal(emoji.body.buttons[0].icon, '▶'); assert.deepEqual(emoji.body.actions, config.actions);
});

test('configuration accepts multiple bounded SVGs beyond64KiB while rejecting oversize icons without mutation', async t => {
  const f = await fixture(t);
  const source = '<svg xmlns="http://www.w3.org/2000/svg"><path/></svg>';
  const padded = source + ' '.repeat(16384 - Buffer.byteLength(source));
  const data = 'data:image/svg+xml;base64,' + Buffer.from(padded).toString('base64');
  const config = addCommand((await f.config()).body, 'echo');
  config.buttons = Array.from({length:4}, (_,x) => ({...config.buttons[0],id:`button-${x}`,x,iconSvg:data}));
  assert.ok(Buffer.byteLength(JSON.stringify(config)) > 65536);
  const saved = await f.save(config); assert.equal(saved.status, 200); assert.equal(saved.body.buttons.length,4);
  const bad = structuredClone(saved.body); bad.buttons[0].iconSvg = 'data:image/svg+xml;base64,' + Buffer.from(padded+' ').toString('base64');
  assert.equal((await f.save(bad)).status,400); assert.deepEqual((await f.config()).body,saved.body);
  const actionOversize = await f.request('/api/activate/button-0',{method:'POST',body:{padding:'x'.repeat(70000)}});
  assert.equal(actionOversize.status,413); assert.deepEqual((await f.config()).body,saved.body);
});

test('invalid grid, duplicate placement, unknown actions and stale saves leave configuration unchanged', async t => {
  const f = await fixture(t);
  const initial = (await f.config()).body;
  for (const change of [
    c => { c.layout.columns = 0; },
    c => { c.layout.type = 'freeform'; },
    c => { addCommand(c, 'echo'); c.buttons[0].x = c.layout.columns; },
    c => { addCommand(c, 'echo'); c.buttons.push({ ...c.buttons[0], id: 'button-2' }); },
    c => { addCommand(c, 'echo'); c.buttons[0].actionId = 'missing'; },
    c => { addCommand(c, 'echo'); c.actions[0].args = ['a\u0000b']; },
    c => { addCommand(c, 'echo'); c.buttons[0].label = ''; },
  ]) {
    const invalid = structuredClone(initial); change(invalid);
    assert.equal((await f.save(invalid)).status, 400);
    assert.deepEqual((await f.config()).body, initial);
  }
  assert.equal((await f.save(initial)).status, 200);
  assert.deepEqual(await f.save(initial), { status: 409, body: { error: 'Configuration changed. Reload before saving.' } });
  assert.equal((await f.config()).body.revision, 1);
});

test('configuration survives service restart', async t => {
  const f = await fixture(t);
  const config = addCommand((await f.config()).body, 'echo', ['persisted']);
  assert.equal((await f.save(config)).status, 200);
  const second = await createDeckServer({ dataDir: f.dir, adminToken, deviceToken });
  await new Promise(resolve => second.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => second.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${second.address().port}/api/config`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...config, revision: 1 });
});

test('shortcut invokes xdotool without a shell and reports missing tools clearly', async t => {
  const f = await fixture(t, { commandEnv: { ...process.env, PATH: '', WAYLAND_DISPLAY: '' } });
  const config = addCommand((await f.config()).body, 'echo');
  config.actions = [{ id: 'action-1', type: 'keys', keys: 'ctrl+alt+t' }];
  assert.equal((await f.save(config)).status, 200);
  assert.deepEqual(await f.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} }), { status: 422, body: { error: 'Keyboard input requires xdotool and an X11 session.' } });
  const bin = join(f.dir, 'bin'); await mkdir(bin);
  const marker = join(f.dir, 'keys.json');
  await writeFile(join(bin, 'xdotool'), `#!${process.execPath}\nimport('node:fs').then(fs => fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify(process.argv.slice(2))));\n`, { mode: 0o700 });
  const second = await fixture(t, { commandEnv: { ...process.env, PATH: bin, DISPLAY: ':test', WAYLAND_DISPLAY: '' } });
  assert.equal((await second.save(config)).status, 200);
  assert.equal((await second.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} })).status, 200);
  assert.deepEqual(JSON.parse(await readFile(marker, 'utf8')), ['key', '--clearmodifiers', 'ctrl+alt+t']);
  const bad = (await second.config()).body; bad.actions[0].keys = '--help';
  assert.equal((await second.save(bad)).status, 400);
  assert.equal((await second.config()).body.revision, 1);
});

test('Wayland shortcuts use wtype with held modifiers instead of xdotool', async t => {
  const f = await fixture(t);
  const bin = join(f.dir, 'bin'); await mkdir(bin);
  const marker = join(f.dir, 'wtype.json'); const x11 = join(f.dir, 'xdotool.json');
  await writeFile(join(bin, 'wtype'), `#!${process.execPath}\nimport('node:fs').then(fs => fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify(process.argv.slice(2))));\n`, { mode: 0o700 });
  await writeFile(join(bin, 'xdotool'), `#!${process.execPath}\nimport('node:fs').then(fs => fs.writeFileSync(${JSON.stringify(x11)}, JSON.stringify(process.argv.slice(2))));\n`, { mode: 0o700 });
  const host = await fixture(t, { commandEnv: { ...process.env, PATH: bin, DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-1' } });
  const config = addCommand((await host.config()).body, 'echo');
  for (const [keys, expected] of [
    ['$mod+ret', ['-M', 'logo', '-k', 'Return', '-m', 'logo']],
    ['ctrl+alt+t', ['-M', 'ctrl', '-M', 'alt', '-k', 't', '-m', 'alt', '-m', 'ctrl']],
    ['shift+F5', ['-M', 'shift', '-k', 'F5', '-m', 'shift']],
    ['XF86AudioPlay', ['-k', 'XF86AudioPlay']],
  ]) {
    config.actions = [{ id: 'action-1', type: 'keys', keys }];
    const saved = await host.save(config); assert.equal(saved.status, 200); config.revision = saved.body.revision;
    assert.deepEqual(await host.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} }), { status: 200, body: { ok: true } });
    assert.deepEqual(JSON.parse(await readFile(marker, 'utf8')), expected);
  }
  await assert.rejects(readFile(x11, 'utf8'), { code: 'ENOENT' });
  const missing = await fixture(t, { commandEnv: { ...process.env, PATH: '', DISPLAY: '', WAYLAND_DISPLAY: 'wayland-1' } });
  const keyConfig = addCommand((await missing.config()).body, 'echo');
  keyConfig.actions = [{ id: 'action-1', type: 'keys', keys: 'ctrl+alt+t' }];
  assert.equal((await missing.save(keyConfig)).status, 200);
  assert.deepEqual(await missing.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} }), { status: 422, body: { error: 'Keyboard input on Wayland requires wtype.' } });
  assert.equal((await missing.config()).body.revision, 1);
});

test('$mod+ret is saved canonically and dispatched as super+Return; malformed aliases do not change saved state', async t => {
  const f = await fixture(t);
  const bin = join(f.dir, 'bin'); await mkdir(bin);
  const marker = join(f.dir, 'alias-keys.json');
  await writeFile(join(bin, 'xdotool'), `#!${process.execPath}\nimport('node:fs').then(fs => fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify(process.argv.slice(2))));\n`, { mode: 0o700 });
  const host = await fixture(t, { commandEnv: { ...process.env, PATH: bin, DISPLAY: ':test', WAYLAND_DISPLAY: '' } });
  const config = addCommand((await host.config()).body, 'echo');
  config.actions = [{ id: 'action-1', type: 'keys', keys: '$mod+ret' }];
  const saved = await host.save(config);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.actions[0].keys, 'super+Return');
  assert.deepEqual(await host.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} }), { status: 200, body: { ok: true } });
  assert.deepEqual(JSON.parse(await readFile(marker, 'utf8')), ['key', '--clearmodifiers', 'super+Return']);
  for (const keys of ['$unknown+ret', '$mod+--help', '$mod++ret', '$mod+$(date)', '$mod+ret;echo']) {
    const invalid = structuredClone(saved.body); invalid.actions[0].keys = keys;
    assert.deepEqual(await host.save(invalid), { status: 400, body: { error: 'Invalid configuration. Check grid, buttons and actions.' } });
    assert.deepEqual((await host.config()).body, saved.body);
    assert.deepEqual(JSON.parse(await readFile(marker, 'utf8')), ['key', '--clearmodifiers', 'super+Return']);
  }
});

test('explicit shell evaluates notify-send $(date) at activation while normal arguments remain literal', async t => {
  const f = await fixture(t);
  const bin = join(f.dir, 'bin'); await mkdir(bin);
  const marker = join(f.dir, 'notification.json');
  const date = 'Monday 19 October 10:45:00';
  await writeFile(join(bin, 'date'), `#!${process.execPath}\nconsole.log(${JSON.stringify(date)});\n`, { mode: 0o700 });
  await writeFile(join(bin, 'notify-send'), `#!${process.execPath}\nimport('node:fs').then(fs => fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify(process.argv.slice(2))));\n`, { mode: 0o700 });
  const host = await fixture(t, { commandEnv: { ...process.env, PATH: bin } });
  const config = addCommand((await host.config()).body, '/bin/sh', ['-c', 'notify-send "$(date)"']);
  assert.equal((await host.save(config)).status, 200);
  assert.deepEqual(await host.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} }), { status: 200, body: { ok: true, launched: true } });
  assert.deepEqual(JSON.parse(await waitForText(marker, JSON.stringify([date]))), [date]);
  const literal = addCommand((await host.config()).body, join(bin, 'notify-send'), ['$(date)']);
  assert.equal((await host.save(literal)).status, 200);
  assert.deepEqual(await host.request('/api/activate/button-1', { token: deviceToken, method: 'POST', body: {} }), { status: 200, body: { ok: true, launched: true } });
  assert.deepEqual(JSON.parse(await waitForText(marker, JSON.stringify(['$(date)']))), ['$(date)']);
});

test('shortcut failures, timeouts and output limits preserve the activation lock', async t => {
  const env = { ...process.env, PATH: '', DISPLAY: ':test', WAYLAND_DISPLAY: '' };
  const f = await fixture(t, { timeoutMs: 500, commandEnv: env });
  const bin = join(f.dir, 'bin'); await mkdir(bin); env.PATH = bin;
  const marker = join(f.dir, 'shortcut-started.txt');
  await writeFile(join(bin, 'xdotool'), `#!${process.execPath}
import('node:fs').then(fs => {
  const key = process.argv.at(-1);
  if (key === 'fail') process.exit(7);
  if (key === 'noisy') process.stdout.write('x'.repeat(70000));
  else fs.writeFileSync(${JSON.stringify(marker)}, 'started');
  setInterval(() => {}, 1000);
});
`, { mode: 0o700 });
  let config = addCommand((await f.config()).body, 'unused');
  config.actions = [{ id: 'action-1', type: 'keys', keys: 'fail' }];
  assert.equal((await f.save(config)).status, 200);
  assert.deepEqual(await f.request('/api/activate/button-1', { method: 'POST', body: {} }), { status: 422, body: { error: 'Action failed (exit code 7).' } });
  config = (await f.config()).body; config.actions[0].keys = 'hang';
  const saved = await f.save(config); assert.equal(saved.status, 200);
  const first = f.request('/api/activate/button-1', { method: 'POST', body: {} });
  await waitForText(marker, 'started');
  assert.deepEqual(await f.request('/api/activate/button-1', { method: 'POST', body: {} }), { status: 409, body: { error: 'Another action is still running.' } });
  assert.deepEqual(await first, { status: 422, body: { error: 'Action timed out.' } });
  assert.deepEqual((await f.config()).body, saved.body);
  config = (await f.config()).body; config.actions[0].keys = 'noisy';
  const noisy = await f.save(config); assert.equal(noisy.status, 200);
  assert.deepEqual(await f.request('/api/activate/button-1', { method: 'POST', body: {} }), { status: 422, body: { error: 'Action output limit exceeded.' } });
  assert.deepEqual((await f.config()).body, noisy.body);
});

test('LAN addresses acquired after service startup are accepted while foreign hosts stay rejected', async t => {
  let addresses = [];
  const f = await fixture(t, { addresses: () => addresses });
  const probe = host => new Promise(resolve => {
    http.get(f.url + '/api/deck', { headers: { Host: host, Authorization: `Bearer ${deviceToken}` } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    });
  });
  assert.equal(await probe('192.0.2.17'), 403);
  addresses = ['192.0.2.17'];
  assert.equal(await probe('192.0.2.17'), 200);
  assert.equal(await probe('evil.example'), 403);
  assert.equal(await probe('127.0.0.1'), 200);
  assert.equal((await f.config()).body.revision, 0);
  assert.ok((await f.request('/api/pairing')).body.urls[0].startsWith('http://192.0.2.17:'));
});

test('mutations require JSON; oversized bodies and path traversal are rejected', async t => {
  const f = await fixture(t);
  const raw = await fetch(f.url + '/api/config', { method: 'PUT', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(raw.status, 415);
  assert.deepEqual(await raw.json(), { error: 'Use application/json.' });
  const huge = await f.request('/api/config', { method: 'PUT', body: { padding: 'x'.repeat(2 * 1024 * 1024 + 1) } });
  assert.equal(huge.status, 413);
  const response = await fetch(f.url + '/.tablet-deck/config.json');
  assert.equal(response.status, 404);
  assert.equal((await f.config()).body.revision, 0);
});
