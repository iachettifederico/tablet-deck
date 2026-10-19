import { mkdir, writeFile } from 'node:fs/promises';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export async function fakeWpctl(directory) {
  const bin = join(directory, 'bin'); await mkdir(bin, { recursive: true });
  const state = join(directory, 'audio.json');
  await writeFile(state, JSON.stringify({ id: 121, name: 'Test microphone', muted: true }));
  await writeFile(state + '.calls', '');
  const executable = join(bin, 'wpctl');
  const runner = fileURLToPath(new URL('./wpctl-cli.mjs', import.meta.url));
  await writeFile(executable, `#!${process.execPath}\nimport ${JSON.stringify(new URL('file://' + runner).href)};\n`, { mode: 0o700 });
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, WPCTL_TEST_STATE: state };
  const control = args => {
    const result = spawnSync(executable, args, { env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || 'Fake audio control failed.');
    return JSON.parse(result.stdout);
  };
  return { env, status: () => control(['--test-status']), change: patch => control(['--test-set', JSON.stringify(patch)]) };
}
