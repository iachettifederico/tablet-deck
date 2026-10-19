import { spawn } from 'node:child_process';
const message = 'Toggle state is unavailable. State command must exit 0 and print on or off.';
const failure = text => Object.assign(new Error(text), { status: 422 });
const unknown = () => ({ available: false, on: null, name: 'Toggle', error: message });

export function createCommandToggles({ commandEnv = process.env, timeoutMs = 10000, probeTimeoutMs = 1500, cacheMs = 750 } = {}) {
  const entries = new Map(); const waiting = []; let readers = 0;
  const env = { ...commandEnv, LC_ALL: 'C', LANG: 'C' };
  async function slot(work, priority = false) {
    if (readers < 8) readers++;
    else await new Promise(resolve => priority ? waiting.unshift(resolve) : waiting.push(resolve));
    try { return await work(); }
    finally { const next = waiting.shift(); if (next) next(); else readers--; }
  }
  function run(command, limit) {
    return new Promise((resolve, reject) => {
      const child = spawn(command.executable, command.args, { shell: false, detached: true, env, stdio: ['ignore','pipe','pipe'] });
      let bytes = 0; let failed = false; let chunks = [];
      const stop = () => { failed = true; chunks = []; if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ } } };
      const timer = setTimeout(stop, limit);
      const consume = (chunk, stdout) => { bytes += chunk.length; if (bytes > 65536) stop(); else if (stdout && !failed) chunks.push(chunk); };
      child.stdout.on('data', chunk => consume(chunk, true)); child.stderr.on('data', chunk => consume(chunk, false));
      child.on('error', () => { clearTimeout(timer); reject(failure('Toggle command failed.')); });
      child.on('close', code => { clearTimeout(timer); if (failed || code !== 0) reject(failure('Toggle command failed.')); else resolve(Buffer.concat(chunks).toString('utf8').trim()); });
    });
  }
  function create(action, signature) {
    let tail = Promise.resolve(); let cache; let pending;
    const entry = { signature, active: true };
    const serial = work => { const result = tail.then(work); tail = result.catch(() => {}); return result; };
    const check = () => { if (!entry.active) throw failure('Toggle configuration changed. Reload before trying again.'); };
    const remember = value => { cache = { value, until: Date.now() + cacheMs }; return value; };
    const view = on => ({ available: true, on, name: 'Toggle' });
    async function probe(priority = false) {
      const output = await slot(() => { check(); return run(action.stateCommand, probeTimeoutMs); }, priority);
      check(); if (output !== 'on' && output !== 'off') throw failure(message);
      return output === 'on';
    }
    entry.read = () => {
      if (!pending) pending = serial(async () => {
        check(); if (cache && cache.until > Date.now()) return cache.value;
        try { return remember(view(await probe())); } catch { return remember(unknown()); }
      }).catch(() => unknown()).finally(() => { pending = undefined; });
      return pending;
    };
    entry.setOn = requested => serial(async () => {
      cache = undefined;
      try {
        let before;
        try { before = await probe(true); } catch { throw failure(message); }
        const desired = requested === undefined ? !before : requested;
        check();
        if (before !== desired) await run(action.commands.length === 1 ? action.commands[0] : action.commands[desired ? 0 : 1], timeoutMs);
        const actual = await probe(true);
        if (actual !== desired) throw failure('Toggle state could not be confirmed.');
        return remember(view(actual));
      } catch (error) { cache = undefined; throw error; }
    });
    return entry;
  }
  function find(action) {
    const entry = entries.get(action.id);
    return entry?.signature === JSON.stringify(action) ? entry : undefined;
  }
  return {
    configure(actions) {
      const current = new Map(actions.filter(action => action.type === 'toggle' && !action.target).map(action => [action.id, action]));
      for (const [id, entry] of entries) if (!current.has(id) || JSON.stringify(current.get(id)) !== entry.signature) { entry.active = false; entries.delete(id); }
      for (const action of current.values()) if (!entries.has(action.id)) entries.set(action.id, create(action, JSON.stringify(action)));
    },
    read: action => find(action)?.read() || Promise.resolve(unknown()),
    setOn: (action, on) => find(action)?.setOn(on) || Promise.reject(failure('Toggle configuration changed. Reload before trying again.')),
  };
}
