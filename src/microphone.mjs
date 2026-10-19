import { spawn } from 'node:child_process';

const unavailable = 'Main microphone is unavailable. Check wpctl and WirePlumber.';
const failure = message => Object.assign(new Error(message), { status: 422 });
const unknown = () => ({ available: false, on: null, name: null, error: unavailable });

// Only fixed wpctl operations run here. State polling never executes user commands.
export function createMicrophone({ commandEnv = process.env, timeoutMs = 1500, cacheMs = 750 } = {}) {
  const env = { ...commandEnv, LC_ALL: 'C', LANG: 'C' };
  let queue = Promise.resolve(); let cached; let pendingRead;
  const serial = work => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };
  function run(args) {
    return new Promise((resolve, reject) => {
      const child = spawn('wpctl', args, { shell: false, detached: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let bytes = 0; let failed = false; let chunks = [];
      const terminate = () => {
        failed = true; chunks = [];
        if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
      };
      const timer = setTimeout(terminate, timeoutMs);
      function consume(chunk, stdout) {
        bytes += chunk.length;
        if (bytes > 65536) terminate();
        else if (stdout && !failed) chunks.push(chunk);
      }
      child.stdout.on('data', chunk => consume(chunk, true));
      child.stderr.on('data', chunk => consume(chunk, false));
      child.on('error', () => { clearTimeout(timer); reject(failure(unavailable)); });
      child.on('close', code => {
        clearTimeout(timer);
        if (failed || code !== 0) reject(failure(unavailable));
        else resolve(Buffer.concat(chunks).toString('utf8').trim());
      });
    });
  }
  async function source() {
    const output = await run(['inspect', '@DEFAULT_AUDIO_SOURCE@']);
    const match = /^id (\d+), type PipeWire:Interface:Node\s*$/m.exec(output);
    if (!match || !Number.isSafeInteger(Number(match[1])) || Number(match[1]) < 1 || !/^\s*\*?\s*media\.class\s*=\s*"Audio\/Source"\s*$/m.test(output)) throw failure(unavailable);
    const description = /^\s*\*?\s*node\.description\s*=\s*("(?:[^"\\]|\\.)*")\s*$/m.exec(output);
    let name = 'Main microphone';
    if (description) {
      try { name = JSON.parse(description[1]).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120) || name; } catch { /* Use the safe fallback. */ }
    }
    return { id: match[1], name };
  }
  async function volume(id) {
    const output = await run(['get-volume', id]);
    const match = /^Volume:\s+\d+(?:\.\d+)?(?:\s+(\[MUTED\]))?\s*$/.exec(output);
    if (!match) throw failure(unavailable);
    return !match[1];
  }
  const state = (target, on) => ({ available: true, on, name: target.name });
  const remember = value => { cached = { value, until: Date.now() + cacheMs }; return value; };
  async function snapshot() {
    if (cached && cached.until > Date.now()) return cached.value;
    try { const target = await source(); return remember(state(target, await volume(target.id))); }
    catch { return remember(unknown()); }
  }
  return {
    read() {
      if (!pendingRead) {
        pendingRead = serial(snapshot).finally(() => { pendingRead = undefined; });
      }
      return pendingRead;
    },
    setOn(on) {
      if (on !== undefined && typeof on !== 'boolean') return Promise.reject(failure('Microphone state must be a boolean.'));
      return serial(async () => {
        cached = undefined;
        try {
          const target = await source();
          const before = await volume(target.id);
          const desired = on === undefined ? !before : on;
          if ((await source()).id !== target.id) throw failure('Main microphone changed. Try again.');
          if (before !== desired) {
            try { await run(['set-mute', target.id, desired ? '0' : '1']); }
            catch { throw failure('Could not change the main microphone.'); }
          }
          // Do not verify against another device if the default changed mid-action.
          if ((await source()).id !== target.id) throw failure('Main microphone changed. Try again.');
          const actual = await volume(target.id);
          if (actual !== desired) throw failure('Microphone state could not be confirmed.');
          return remember(state(target, actual));
        } catch (error) { cached = undefined; throw error; }
      });
    },
  };
}
