import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { sessionEnvironment, renderUserService } from '../src/user-service.mjs';

const runWithSession = (id = '8', details = 'Type=x11\nDisplay=:2\n') => (executable, args) => ({ status: 0, stdout: args[0] === 'show-user' ? id + '\n' : details, stderr: '' });
test('service discovers the active X11 display without inheriting a terminal DISPLAY', () => {
  const env = sessionEnvironment({ PATH: '/bin', XAUTHORITY: '/example/.Xauthority' }, runWithSession());
  assert.equal(env.DISPLAY, ':2'); assert.equal(env.XAUTHORITY, '/example/.Xauthority');
  assert.equal(sessionEnvironment({ DISPLAY: ':7', PATH: '/bin' }, () => { throw Error('must not query'); }).DISPLAY, ':7');
  assert.throws(() => sessionEnvironment({}, runWithSession('8', 'Type=wayland\nDisplay=\n')), /active X11/);
  const wayland = sessionEnvironment({ WAYLAND_DISPLAY: 'wayland-1', PATH: '/bin' }, () => { throw Error('must not query'); });
  assert.equal(wayland.WAYLAND_DISPLAY, 'wayland-1'); assert.equal(wayland.DISPLAY, undefined);
  assert.throws(() => sessionEnvironment({}, () => ({ status: 1, stdout: '', stderr: '' })), /active X11/);
});

test('unit starts at graphical login, uses rooted tools, and cannot log pairing secrets', async t => {
  const dir = await mkdtemp(join(process.cwd(), '.test-unit-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const unit = renderUserService({ root: process.cwd(), node: process.execPath, searchPath: '/bin:/usr/bin' });
  assert.match(unit, /PartOf=graphical-session\.target/); assert.match(unit, /WantedBy=graphical-session\.target/);
  assert.match(unit, /After=graphical-session-pre\.target/); assert.doesNotMatch(unit, /After=graphical-session\.target/);
  assert.match(unit, /Restart=on-failure/); assert.match(unit, /--quiet/); assert.match(unit, /StandardOutput=null/);
  assert.match(unit, /\.tablet-deck\/xdotool\/bin/); assert.match(unit, /\.tablet-deck\/wtype\/bin/); assert.doesNotMatch(unit, /#token=|DISPLAY=:0/);
  const file = join(dir, 'tablet-deck.service'); await writeFile(file, unit);
  const verified = spawnSync('systemd-analyze', ['--user', 'verify', file], { encoding: 'utf8' });
  assert.equal(verified.status, 0, verified.stderr); assert.equal(verified.stdout, ''); assert.equal(verified.stderr, '');
  const unusual = renderUserService({ root: '/tmp/A B%$C', node: process.execPath, searchPath: '/bin' });
  assert.match(unusual, /A B%%\$C/); assert.match(unusual, /ExecStart=:/);
});

test('installer prints a unit by default and installs only on explicit request without overwriting another unit', async t => {
  const dir = await mkdtemp(join(process.cwd(), '.test-install-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const log = join(dir, 'calls.jsonl');
  const fake = join(dir, 'systemctl');
  await writeFile(fake, `#!${process.execPath}\nimport('node:fs').then(fs => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))+'\\n'));\n`, { mode: 0o700 });
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, XDG_CONFIG_HOME: join(dir, 'config') };
  const command = (...args) => spawnSync(process.execPath, ['scripts/install-service.mjs', ...args], { env, encoding: 'utf8' });
  const help = command('--help'); assert.equal(help.status, 0); assert.equal(help.stderr, ''); assert.match(help.stdout, /--install/);
  const preview = command(); assert.equal(preview.status, 0); assert.match(preview.stdout, /\[Service\]/); assert.equal(preview.stderr, '');
  const invalid = command('--bad'); assert.equal(invalid.status, 1); assert.equal(invalid.stdout, ''); assert.match(invalid.stderr, /Unknown option/);
  const installed = command('--install'); assert.equal(installed.status, 0, installed.stderr); assert.equal(installed.stderr, '');
  const target = join(env.XDG_CONFIG_HOME, 'systemd/user/tablet-deck.service');
  const original = await readFile(target, 'utf8');
  assert.match(original, /--quiet/);
  assert.deepEqual((await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse), [['--user', 'daemon-reload'], ['--user', 'enable', '--now', 'tablet-deck.service']]);
  await writeFile(target, '[Service]\nExecStart=/bin/false\n');
  const refused = command('--install'); assert.equal(refused.status, 1); assert.equal(refused.stdout, ''); assert.match(refused.stderr, /different existing unit/);
  assert.equal(await readFile(target, 'utf8'), '[Service]\nExecStart=/bin/false\n');
});
