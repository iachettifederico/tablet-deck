import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const run = (...args) => spawnSync(process.execPath, ['src/cli.mjs', ...args], { encoding: 'utf8' });
test('CLI help describes local defaults, LAN access and keyboard prerequisites', () => {
  const result = run('--help');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /Usage: npm start -- \[--lan\] \[--port <number>\] \[--data-dir <path>\]/);
  assert.match(result.stdout, /127\.0\.0\.1/);
  assert.match(result.stdout, /xdotool/);
  assert.match(result.stdout, /Toggle state commands must exit 0 and print lowercase on or off/);
  assert.match(result.stdout, /One action command toggles; two commands mean On then Off/);
  assert.match(result.stdout, /Labels default to On\/Off/);
  assert.match(result.stdout, /Commands run as your user, without an implicit shell, and launch without waiting for exit\./);
  assert.match(result.stdout, /Launched confirms startup, not successful completion; command output is discarded\./);
  assert.match(result.stdout, /Keyboard and toggle actions retain a 10-second timeout and 64-KiB output limit\./);
  assert.match(result.stdout, /New buttons default to Run a command; saved action types are preserved\./);
});
test('CLI rejects unknown options and invalid ports without starting the service', () => {
  for (const args of [['--wat'], ['--port', '0'], ['--port', '65536'], ['--port', 'bad'], ['--port'], ['--data-dir']]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Error: /);
  }
});
