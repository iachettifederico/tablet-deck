import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const secret = () => randomBytes(32).toString('hex');
const deviceId = () => randomBytes(16).toString('hex');
const validToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validName = value => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 60 && !/[\x00-\x1f\x7f]/.test(value);
const problem = (status, message) => Object.assign(new Error(message), { status });

function validate(value) {
  const invalid = () => { throw new Error('Invalid pairing data. Restore a private backup; credentials were not reset.'); };
  if (!value || value.version !== 1 || !validToken(value.adminToken) || !Array.isArray(value.devices) || value.devices.length > 16) invalid();
  const ids = new Set(); const tokens = new Set([value.adminToken]);
  for (const device of value.devices) {
    if (!device || !/^[a-f0-9]{32}$/.test(device.id) || !validName(device.name) || !validToken(device.token) || ids.has(device.id) || tokens.has(device.token)) invalid();
    ids.add(device.id); tokens.add(device.token);
  }
  return value;
}

export function openPairing({ dataDir, adminToken, deviceToken, create = true }) {
  const file = join(dataDir, 'pairing.json');
  const lock = join(dataDir, 'pairing.lock');
  // lstat sees dangling symlinks; existsSync would mistake them for absent authority.
  const entry = () => lstatSync(file, { throwIfNoEntry: false });
  const read = () => {
    const stat = entry();
    if (!stat) throw new Error('Pairing data not found. Start Tablet Deck first.');
    if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) throw new Error('Pairing data must be an owner-only private regular file (mode 600).');
    let value;
    try { value = JSON.parse(readFileSync(file, 'utf8')); }
    catch { throw new Error('Invalid pairing data. Restore a private backup; credentials were not reset.'); }
    return validate(value);
  };
  const transaction = update => {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    let fd;
    try { fd = openSync(lock, 'wx', 0o600); }
    catch (error) {
      if (error.code === 'EEXIST') throw problem(409, 'Pairing data is busy. If a previous process crashed, inspect pairing.lock before removing it.');
      throw error;
    }
    const temporary = join(dataDir, `.pairing-${process.pid}-${deviceId()}.tmp`);
    try {
      const next = update(entry() ? read() : null);
      validate(next);
      writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(temporary, file);
      return next;
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
      closeSync(fd); unlinkSync(lock);
    }
  };
  if (!entry() && create) transaction(current => current || {
    version: 1, adminToken: adminToken || secret(),
    devices: [{ id: deviceId(), name: 'Tablet', token: deviceToken || secret() }],
  });
  read(); // Fail closed at startup; never silently replace bad or public credentials.
  return {
    read,
    add(name) {
      if (!validName(name)) throw problem(400, 'Invalid device name. Use 1–60 visible characters.');
      return transaction(current => {
        if (!current) throw new Error('Pairing data disappeared.');
        if (current.devices.length >= 16) throw problem(409, 'Device limit reached. Revoke a device first.');
        current.devices.push({ id: deviceId(), name: name.trim(), token: secret() });
        return current;
      });
    },
    revoke(id) {
      transaction(current => {
        if (!current || !current.devices.some(device => device.id === id)) throw problem(404, 'Device not found.');
        current.devices = current.devices.filter(device => device.id !== id);
        return current;
      });
    },
  };
}

export function pairingLinks(state, port, addresses) {
  const devices = state.devices.map(({ id, name, token }) => ({ id, name,
    urls: addresses.map(address => `http://${address}:${port}/deck#token=${token}`),
    localUrl: `http://127.0.0.1:${port}/deck#token=${token}`,
  }));
  // Preserve the first-device fields used by the original client.
  return { devices, urls: devices[0]?.urls || [], localUrl: devices[0]?.localUrl || null };
}
