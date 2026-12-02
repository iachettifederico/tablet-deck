import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import { normalizeShortcut } from '../public/shortcuts.mjs';
import { validateButtonPlacement } from '../public/model.mjs';
import { normalizeSlotContent } from '../public/content.mjs';
import { openPairing, pairingLinks } from './pairing.mjs';
import { validateSvgDataUrl } from '../public/icons.mjs';
import { createMicrophone } from './microphone.mjs';
import { createCommandToggles } from './command-toggles.mjs';
import { createCommandContent } from './command-content.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/editor', ['index.html', 'text/html; charset=utf-8']],
  ['/deck', ['index.html', 'text/html; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/model.mjs', ['model.mjs', 'text/javascript; charset=utf-8']],
  ['/content.mjs', ['content.mjs', 'text/javascript; charset=utf-8']],
  ['/content-view.mjs', ['content-view.mjs', 'text/javascript; charset=utf-8']],
  ['/tabs.mjs', ['tabs.mjs', 'text/javascript; charset=utf-8']],
  ['/swipes.mjs', ['swipes.mjs', 'text/javascript; charset=utf-8']],
  ['/shortcuts.mjs', ['shortcuts.mjs', 'text/javascript; charset=utf-8']],
  ['/icons.mjs', ['icons.mjs', 'text/javascript; charset=utf-8']],
  ['/toggles.mjs', ['toggles.mjs', 'text/javascript; charset=utf-8']],
  ['/fontawesome/catalog.json', ['fontawesome/catalog.json', 'application/json; charset=utf-8']],
  ['/fontawesome/LICENSE.txt', ['fontawesome/LICENSE.txt', 'text/plain; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
]);
const initialConfig = () => ({ schemaVersion: 1, revision: 0, layout: { type: 'grid', columns: 4, rows: 3 }, buttons: [], actions: [] });
const problem = (status, message) => Object.assign(new Error(message), { status });
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 120) => typeof value === 'string' && value.length > 0 && value.length <= max && !value.includes('\0');
const id = value => text(value, 64) && /^[a-zA-Z0-9_-]+$/.test(value);

export function validateConfig(value) {
  const invalid = () => { throw problem(400, 'Invalid configuration. Check grid, buttons and actions.'); };
  if (!plain(value) || ![1, 2].includes(value.schemaVersion) || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.actions) || value.actions.length > 64) invalid();
  const command = value => plain(value) && text(value.executable, 512) && Array.isArray(value.args) && value.args.length <= 64 && value.args.every(arg => typeof arg === 'string' && arg.length <= 4096 && !arg.includes('\0'));
  const normalizeCommand = ({ executable, args }) => ({ executable, args: [...args] });
  const actionIds = new Set();
  for (const action of value.actions) {
    if (!plain(action) || !id(action.id) || actionIds.has(action.id)) invalid();
    actionIds.add(action.id);
    if (action.type === 'keys') {
      try { normalizeShortcut(action.keys); } catch { invalid(); }
    } else if (action.type === 'command') {
      if (!text(action.executable, 512) || !Array.isArray(action.args) || action.args.length > 64 || action.args.some(arg => typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0'))) invalid();
    } else if (action.type === 'toggle') {
      if (Object.hasOwn(action, 'target')) {
        if (action.target !== 'default-microphone' || Object.hasOwn(action, 'stateCommand') || Object.hasOwn(action, 'commands')) invalid();
      } else if (!command(action.stateCommand) || !Array.isArray(action.commands) || ![1, 2].includes(action.commands.length) || !action.commands.every(command)) invalid();
    } else invalid();
  }
  const normalizeActions = () => value.actions.map(action => {
    if (action.type === 'keys') return { id: action.id, type: 'keys', keys: normalizeShortcut(action.keys) };
    if (action.type === 'toggle') return action.target ? { id: action.id, type: 'toggle', target: action.target } : { id: action.id, type: 'toggle', stateCommand: normalizeCommand(action.stateCommand), commands: action.commands.map(normalizeCommand) };
    return { id: action.id, type: 'command', executable: action.executable, args: [...action.args] };
  });
  const normalizeLayout = layout => {
    if (!plain(layout) || layout.type !== 'grid' || !Number.isInteger(layout.columns) || !Number.isInteger(layout.rows) || layout.columns < 1 || layout.columns > 8 || layout.rows < 1 || layout.rows > 8) invalid();
    return { type: 'grid', columns: layout.columns, rows: layout.rows };
  };
  const buttonIds = new Set();
  const normalizeButtons = (buttons, layout) => {
    if (!Array.isArray(buttons)) invalid();
    const normalized = buttons.map(button => {
      if (!plain(button) || !id(button.id) || buttonIds.has(button.id) || !text(button.label, 60) || !text(button.icon, 12) || !/^#[a-fA-F0-9]{6}$/.test(button.color) || !actionIds.has(button.actionId)) invalid();
      if (['onLabel', 'offLabel'].some(key => Object.hasOwn(button, key) && !text(button[key], 60))) invalid();
      if (!Number.isInteger(button.x) || !Number.isInteger(button.y) || button.x < 0 || button.y < 0 || button.x >= layout.columns || button.y >= layout.rows) invalid();
      for (const field of ['colSpan', 'rowSpan']) if (Object.hasOwn(button, field) && (!Number.isInteger(button[field]) || button[field] < 1 || button[field] > 8)) invalid();
      for (const field of ['iconSvg', 'offIconSvg']) if (Object.hasOwn(button, field)) {
        try { validateSvgDataUrl(button[field]); } catch { invalid(); }
      }
      let content;
      if (Object.hasOwn(button, 'content')) {
        try { content = normalizeSlotContent(button.content); } catch { invalid(); }
      }
      buttonIds.add(button.id);
      const { id: buttonId, label, icon, iconSvg, offIconSvg, color, x, y, actionId, onLabel, offLabel, colSpan, rowSpan } = button;
      return { id: buttonId, label, icon, color, x, y, actionId, ...(iconSvg === undefined ? {} : { iconSvg }), ...(offIconSvg === undefined ? {} : { offIconSvg }), ...(onLabel === undefined ? {} : { onLabel }), ...(offLabel === undefined ? {} : { offLabel }), ...(colSpan === undefined ? {} : { colSpan }), ...(rowSpan === undefined ? {} : { rowSpan }), ...(content === undefined ? {} : { content }) };
    });
    try { validateButtonPlacement(layout, normalized); } catch { invalid(); }
    return normalized;
  };
  if (value.schemaVersion === 1) {
    const layout = normalizeLayout(value.layout);
    const buttons = normalizeButtons(value.buttons, layout);
    if (buttons.length > 64) invalid();
    return { schemaVersion: 1, revision: value.revision, layout, buttons, actions: normalizeActions() };
  }
  if (!Array.isArray(value.tabs) || value.tabs.length < 1 || value.tabs.length > 16) invalid();
  const tabIds = new Set();
  const tabs = value.tabs.map(tab => {
    if (!plain(tab) || !id(tab.id) || tabIds.has(tab.id) || !text(tab.name, 60) || tab.name !== tab.name.trim()) invalid();
    tabIds.add(tab.id);
    const layout = normalizeLayout(tab.layout);
    return { id: tab.id, name: tab.name, layout, buttons: normalizeButtons(tab.buttons, layout) };
  });
  if (buttonIds.size > 64) invalid();
  return { schemaVersion: 2, revision: value.revision, tabs, actions: normalizeActions() };
}

export function localAddresses() {
  return Object.values(networkInterfaces()).flat().filter(item => item && item.family === 'IPv4' && !item.internal).map(item => item.address);
}
export const makeToken = () => randomBytes(32).toString('hex');
function matches(given, expected) {
  const a = Buffer.from(given || ''); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}
async function jsonBody(req, limit = 65536) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    req.resume(); throw problem(415, 'Use application/json.');
  }
  // Drain rejected bodies without buffering them or destroying the socket before 413.
  const payload = await new Promise((resolve, reject) => {
    let chunks = []; let size = 0; let oversized = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { oversized = true; chunks = []; }
      else if (!oversized) chunks.push(chunk);
    });
    req.on('end', () => oversized ? reject(problem(413, 'Request body too large.')) : resolve(Buffer.concat(chunks).toString()));
    req.on('error', () => reject(problem(400, 'Unable to read request body.')));
  });
  try { return JSON.parse(payload); }
  catch { throw problem(400, 'Invalid JSON.'); }
}
function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function launchCommand(action, commandEnv) {
  await new Promise((resolve, reject) => {
    // GUI lifetime is not an activation lifetime. No pipes retain output or the dashboard.
    const child = spawn(action.executable, action.args, { shell: false, detached: true, env: commandEnv, stdio: 'ignore' });
    child.once('error', error => reject(problem(422, error.code === 'ENOENT' ? 'Executable not found on the computer.' : 'Unable to start action.')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

const WTYPE_MODIFIERS = { super: 'logo', ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift' };

// wtype holds modifiers with -M/-m and taps the remaining keysyms with -k.
function wtypeArgs(keys) {
  const parts = keys.split('+');
  const modifiers = parts.map(part => WTYPE_MODIFIERS[part.toLowerCase()]).filter(Boolean);
  const taps = parts.filter(part => !WTYPE_MODIFIERS[part.toLowerCase()]);
  return [...modifiers.flatMap(m => ['-M', m]), ...taps.flatMap(k => ['-k', k]), ...modifiers.reverse().flatMap(m => ['-m', m])];
}

async function execute(action, { timeoutMs, commandEnv }) {
  const keyboard = action.type === 'keys';
  const wayland = keyboard && Boolean(commandEnv.WAYLAND_DISPLAY);
  const keyboardError = wayland ? 'Keyboard input on Wayland requires wtype.' : 'Keyboard input requires xdotool and an X11 session.';
  if (keyboard && !wayland && !commandEnv.DISPLAY) throw problem(422, keyboardError);
  const executable = keyboard ? (wayland ? 'wtype' : 'xdotool') : action.executable;
  const args = keyboard ? (wayland ? wtypeArgs(action.keys) : ['key', '--clearmodifiers', action.keys]) : action.args;
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, detached: true, env: commandEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let failure; let bytes = 0;
    const terminate = () => {
      if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
    };
    const timer = setTimeout(() => { failure = 'Action timed out.'; terminate(); }, timeoutMs);
    const consume = chunk => {
      bytes += chunk.length;
      if (bytes > 65536 && !failure) { failure = 'Action output limit exceeded.'; terminate(); }
    };
    child.stdout.on('data', consume); child.stderr.on('data', consume);
    child.on('error', error => {
      clearTimeout(timer);
      reject(problem(422, keyboard ? keyboardError : error.code === 'ENOENT' ? 'Executable not found on the computer.' : 'Unable to start action.'));
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (failure) reject(problem(422, failure));
      else if (code !== 0) reject(problem(422, `Action failed (exit code ${code}).`));
      else resolve();
    });
  });
}

export async function createDeckServer({ dataDir = join(process.cwd(), '.tablet-deck'), adminToken, deviceToken, pairing, addresses = localAddresses, timeoutMs = 10000, commandEnv = process.env, microphoneTimeoutMs = 1500, microphoneCacheMs = 750, toggleProbeTimeoutMs = 1500, toggleCacheMs = 750, contentTimeoutMs = 1500, contentOutputLimit = 16 * 1024, contentConcurrency = 8, contentClock } = {}) {
  pairing ||= openPairing({ dataDir, adminToken, deviceToken });
  const configPath = join(dataDir, 'config.json');
  let config = existsSync(configPath) ? validateConfig(JSON.parse(readFileSync(configPath, 'utf8'))) : initialConfig();
  let running = false;
  const microphone = createMicrophone({ commandEnv, timeoutMs: microphoneTimeoutMs, cacheMs: microphoneCacheMs });
  const toggles = createCommandToggles({ commandEnv, timeoutMs, probeTimeoutMs: toggleProbeTimeoutMs, cacheMs: toggleCacheMs });
  const commandContent = createCommandContent({ commandEnv, timeoutMs: contentTimeoutMs, outputLimit: contentOutputLimit, concurrency: contentConcurrency, ...(contentClock ? { clock: contentClock } : {}) });
  toggles.configure(config.actions);
  commandContent.configure(config);
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('X-Tablet-Deck-Capabilities', 'button-spans,slot-content,slot-content-font-size');
    try {
      const host = req.headers.host || '';
      const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
      const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]', ...addresses()]);
      if (!allowedHosts.has(hostname)) throw problem(403, 'Unrecognized host. Use a printed connection URL.');
      const url = new URL(req.url, `http://${host}`);
      if (req.headers.origin && req.headers.origin !== `http://${host}`) throw problem(403, 'Cross-origin requests are not allowed.');
      const localEditor = isLoopback(req.socket.remoteAddress) && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
      const token = req.headers.authorization?.replace(/^Bearer /, '');
      // Read current authority on every request, including across server instances.
      const credentials = pairing.read();
      const isAdmin = matches(token, credentials.adminToken) && localEditor;
      const authenticated = isAdmin || credentials.devices.some(device => matches(token, device.token));
      if (url.pathname.startsWith('/api/')) {
        if (!authenticated) throw problem(401, 'Pairing required.');
        if (url.pathname === '/api/config' || url.pathname === '/api/pairing' || url.pathname.startsWith('/api/pairing/')) {
          if (!isAdmin) throw problem(403, 'Desktop editor access required.');
          if (req.method === 'GET' && url.pathname === '/api/config') return send(res, 200, config);
          if (req.method === 'GET' && url.pathname === '/api/pairing') return send(res, 200, pairingLinks(credentials, server.address().port, addresses()));
          if (req.method === 'POST' && url.pathname === '/api/pairing') {
            const body = await jsonBody(req);
            if (!plain(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'name')) throw problem(400, 'Provide only a device name.');
            const next = pairing.add(body.name);
            return send(res, 201, pairingLinks(next, server.address().port, addresses()));
          }
          if (req.method === 'DELETE' && url.pathname.startsWith('/api/pairing/')) {
            const body = await jsonBody(req);
            if (!plain(body) || Object.keys(body).length) throw problem(400, 'Revocation accepts only an empty object.');
            pairing.revoke(url.pathname.slice('/api/pairing/'.length));
            return send(res, 200, { ok: true });
          }
          if (req.method === 'PUT' && url.pathname === '/api/config') {
            const body = await jsonBody(req, 2 * 1024 * 1024);
            if (config.schemaVersion === 2 && body?.schemaVersion === 1) throw problem(409, 'This deck uses tabs. Refresh the editor before saving.');
            const next = validateConfig(body);
            if (next.revision !== config.revision) throw problem(409, 'Configuration changed. Reload before saving.');
            next.revision++;
            mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
            const temporary = `${configPath}.tmp`;
            writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
            renameSync(temporary, configPath);
            config = next; toggles.configure(config.actions); commandContent.configure(config);
            return send(res, 200, config);
          }
        }
        if (req.method === 'GET' && url.pathname === '/api/deck') {
          const publicButton = ({ actionId, content, ...button }) => ({ ...button, ...(content === undefined ? {} : { content: { type: content.type, refreshSeconds: content.refreshSeconds, ...(Object.hasOwn(content, 'showIcon') ? { showIcon: content.showIcon } : {}), ...(Object.hasOwn(content, 'iconPosition') ? { iconPosition: content.iconPosition } : {}), ...(Object.hasOwn(content, 'fontSize') ? { fontSize: content.fontSize } : {}) } }), ...(config.actions.find(action => action.id === actionId)?.type === 'toggle' ? { control: 'toggle' } : {}) });
          if (config.schemaVersion === 1) {
            const { schemaVersion, revision, layout, buttons } = config;
            return send(res, 200, { schemaVersion, revision, layout, buttons: buttons.map(publicButton) });
          }
          return send(res, 200, { schemaVersion: 2, revision: config.revision, tabs: config.tabs.map(({ id, name, layout, buttons }) => ({ id, name, layout, buttons: buttons.map(publicButton) })) });
        }
        if (req.method === 'GET' && url.pathname === '/api/content') {
          const snapshot = config;
          const tabs = snapshot.schemaVersion === 2 ? snapshot.tabs : [{ id: 'main', buttons: snapshot.buttons }];
          const requested = url.searchParams.get('tab');
          const selected = requested === null ? tabs : (() => {
            const tab = tabs.find(item => item.id === requested);
            if (!tab) throw problem(404, 'Tab not found.');
            return [tab];
          })();
          const buttons = selected.flatMap(tab => tab.buttons).filter(button => button.content);
          const values = await Promise.all(buttons.map(async button => [button.id, await commandContent.read(button)]));
          return send(res, 200, { revision: snapshot.revision, slots: Object.fromEntries(values) });
        }
        if (req.method === 'GET' && url.pathname === '/api/state') {
          const snapshot = config;
          const tabs = snapshot.schemaVersion === 2 ? snapshot.tabs : [{ id: 'main', buttons: snapshot.buttons }];
          const requested = url.searchParams.get('tab');
          const selected = requested === null ? tabs : (() => {
            const tab = tabs.find(item => item.id === requested);
            if (!tab) throw problem(404, 'Tab not found.');
            return [tab];
          })();
          const buttons = selected.flatMap(tab => tab.buttons);
          const referenced = new Set(buttons.map(button => button.actionId));
          const actions = snapshot.actions.filter(action => action.type === 'toggle' && referenced.has(action.id));
          const sampled = new Map(await Promise.all(actions.map(async action => [action.id, action.target ? await microphone.read() : await toggles.read(action)])));
          return send(res, 200, { revision: snapshot.revision, states: Object.fromEntries(buttons.filter(button => sampled.has(button.actionId)).map(button => [button.id, sampled.get(button.actionId)])) });
        }
        if (req.method === 'POST' && url.pathname.startsWith('/api/activate/')) {
          const body = await jsonBody(req);
          const buttons = config.schemaVersion === 2 ? config.tabs.flatMap(tab => tab.buttons) : config.buttons;
          const button = buttons.find(item => item.id === url.pathname.slice('/api/activate/'.length));
          if (!button) throw problem(404, 'Button not found.');
          const action = config.actions.find(action => action.id === button.actionId);
          if (action.type === 'toggle') {
            if (!plain(body) || (Object.keys(body).length !== 0 && (Object.keys(body).length !== 1 || typeof body.on !== 'boolean'))) throw problem(400, 'Use an empty object to toggle or an on boolean to set the state.');
          } else if (!plain(body) || Object.keys(body).length) throw problem(400, 'Activation accepts only an empty object.');
          if (running) throw problem(409, 'Another action is still running.');
          running = true;
          try {
            if (action.type === 'toggle') {
              const snapshot = config;
              const state = action.target ? await microphone.setOn(body.on) : await toggles.setOn(action, body.on);
              const related = (snapshot.schemaVersion === 2 ? snapshot.tabs.flatMap(tab => tab.buttons) : snapshot.buttons).filter(item => item.actionId === action.id);
              return send(res, 200, { ok: true, state, states: Object.fromEntries(related.map(item => [item.id, state])), revision: snapshot.revision });
            }
            if (action.type === 'command') {
              await launchCommand(action, commandEnv);
              return send(res, 200, { ok: true, launched: true });
            }
            await execute(action, { timeoutMs, commandEnv });
          } finally { running = false; }
          return send(res, 200, { ok: true });
        }
        throw problem(404, 'API route not found.');
      }
      if (req.method !== 'GET' || !assets.has(url.pathname)) throw problem(404, 'Not found.');
      if (url.pathname === '/editor' && !localEditor) throw problem(403, 'Open the editor on the computer using localhost.');
      const [file, mime] = assets.get(url.pathname);
      const data = await readFile(join(publicDir, file));
      res.writeHead(200, { 'Content-Type': mime }); res.end(data);
    } catch (error) {
      if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : 'Server error. Check the computer console.' });
      else res.end();
      if (!error.status) console.error(error);
    }
  });
  server.on('close', () => commandContent.shutdown());
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}
