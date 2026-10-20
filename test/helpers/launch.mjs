import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createServer } from 'node:net';

// Observe a fake command's external effect, not the dashboard's internal storage.
export function waitForText(path, expected, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true; clearTimeout(timer); watcher.close(); error ? reject(error) : resolve(value);
    };
    const check = () => readFile(path, 'utf8').then(value => {
      if (value === expected) finish(null, value);
    }, error => { if (error.code !== 'ENOENT') finish(error); });
    const watcher = watch(dirname(path), check);
    const timer = setTimeout(() => finish(Error(`Fake command did not produce expected output: ${path}`)), timeoutMs);
    watcher.on('error', finish); check();
  });
}

// A harmless Node application whose lifetime the test controls over a local socket.
export async function gatedApp(t, { noisy = false } = {}) {
  const sockets = new Set(); let first;
  let resolveReady; const ready = new Promise(resolve => { resolveReady = resolve; });
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.on('data', data => { if (data.toString().includes('ready')) { first ||= socket; resolveReady(); } });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const socket of sockets) socket.end('stop\n');
    await new Promise(resolve => server.close(resolve));
  });
  const code = `
    const net = require('node:net');
    ${noisy ? "process.stdout.write('x'.repeat(70000)); process.stderr.write('y'.repeat(70000));" : ''}
    const socket = net.connect(Number(process.argv[1]), '127.0.0.1');
    socket.on('connect', () => socket.write('ready\\n'));
    socket.on('data', data => { if (data.toString().includes('ping')) socket.write('alive\\n'); if (data.toString().includes('stop')) socket.end(); });
    socket.on('error', () => process.exit(0)); socket.on('end', () => process.exit(0));
  `;
  const started = async () => {
    let timer;
    try { await Promise.race([ready, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Fake application did not start.')), 5000); })]); }
    finally { clearTimeout(timer); }
  };
  return {
    command: { executable: process.execPath, args: ['-e', code, String(server.address().port)] },
    started,
    async pingAfter(delayMs) {
      await started();
      await new Promise((resolve, reject) => {
        const receive = data => { if (data.toString().includes('alive')) finish(); };
        const finish = error => { clearTimeout(send); clearTimeout(timeout); first.off('data', receive); error ? reject(error) : resolve(); };
        const send = setTimeout(() => first.write('ping\n'), delayMs);
        const timeout = setTimeout(() => finish(Error('Fake application stopped before release.')), delayMs + 3000);
        first.on('data', receive);
      });
    },
  };
}
