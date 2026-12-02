import { spawn } from 'node:child_process';

const unavailable = () => ({ available: false, text: '', error: 'Command content is unavailable.' });

export function createCommandContent({ commandEnv = process.env, timeoutMs = 1500, outputLimit = 16 * 1024, concurrency = 8, clock = () => Date.now() } = {}) {
  const entries = new Map();
  const waiting = []; let running = 0; let stopped = false;
  const slots = config => config.schemaVersion === 2 ? config.tabs.flatMap(tab => tab.buttons) : config.buttons;
  const signature = content => JSON.stringify(content);
  const acquire = work => new Promise((resolve, reject) => {
    const start = () => {
      running++;
      Promise.resolve().then(work).then(resolve, reject).finally(() => {
        running--;
        const next = waiting.shift();
        if (next) next();
      });
    };
    if (running < concurrency) start(); else waiting.push(start);
  });
  function create(id, content) {
    const entry = { id, signature: signature(content), active: true, pending: undefined, cache: undefined, cancel: undefined };
    const check = () => { if (!entry.active || stopped) throw new Error('retired'); };
    const run = () => new Promise((resolve, reject) => {
      let child; let done = false; let bytes = 0; const stdout = [];
      const finish = (fn, value) => { if (!done) { done = true; clearTimeout(timer); entry.cancel = undefined; fn(value); } };
      const terminate = () => {
        if (child?.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already stopped. */ } }
      };
      const fail = () => { terminate(); finish(reject, new Error('unavailable')); };
      const timer = setTimeout(fail, timeoutMs);
      entry.cancel = fail;
      try { child = spawn(content.executable, content.args, { shell: false, detached: true, env: commandEnv, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch { fail(); return; }
      const consume = (chunk, keep) => {
        bytes += chunk.length;
        if (bytes > outputLimit) fail();
        else if (keep && !done) stdout.push(chunk);
      };
      child.stdout.on('data', chunk => consume(chunk, true));
      child.stderr.on('data', chunk => consume(chunk, false));
      child.once('error', fail);
      child.once('close', code => {
        if (done) return;
        if (code !== 0) finish(reject, new Error('unavailable'));
        else finish(resolve, Buffer.concat(stdout).toString('utf8').trim());
      });
    });
    entry.read = () => {
      if (entry.cache && entry.cache.until > clock()) return Promise.resolve(entry.cache.value);
      if (!entry.pending) entry.pending = acquire(async () => {
        try {
          check();
          const text = await run(); check();
          const value = { available: true, text };
          entry.cache = { value, until: clock() + content.refreshSeconds * 1000 };
          return value;
        } catch {
          const value = unavailable();
          if (entry.active && !stopped) entry.cache = { value, until: clock() + content.refreshSeconds * 1000 };
          return value;
        }
      }).finally(() => { entry.pending = undefined; });
      return entry.pending;
    };
    return entry;
  }
  return {
    configure(config) {
      const current = new Map(slots(config).filter(button => button.content).map(button => [button.id, button.content]));
      for (const [id, entry] of entries) if (!current.has(id) || signature(current.get(id)) !== entry.signature) {
        entry.active = false; entry.cancel?.(); entries.delete(id);
      }
      if (!stopped) for (const [id, content] of current) if (!entries.has(id)) entries.set(id, create(id, content));
    },
    read(button) {
      const entry = entries.get(button.id);
      return entry && entry.signature === signature(button.content) ? entry.read() : Promise.resolve(unavailable());
    },
    shutdown() {
      stopped = true;
      for (const entry of entries.values()) { entry.active = false; entry.cancel?.(); }
      entries.clear();
      while (waiting.length) waiting.shift()();
    },
  };
}
