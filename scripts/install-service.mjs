import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { renderUserService } from '../src/user-service.mjs';

const help = `Tablet Deck graphical-login service

Usage: node scripts/install-service.mjs [--install | --help]

Without --install, print the proposed unit only; no files or services are changed.
--install writes the unit, reloads the user manager, enables and starts it.
An existing different unit is never overwritten. Stop any manual server first.

On Nix, prepare the persistent keyboard tools before installation:
  nix build nixpkgs#wtype --out-link .tablet-deck/wtype
  nix build nixpkgs#xdotool --out-link .tablet-deck/xdotool
The installed service uses the current Node executable location and PATH.
Unit: $XDG_CONFIG_HOME/systemd/user/tablet-deck.service (default ~/.config).
Enablement: graphical-session.target.wants/tablet-deck.service.
No root, firewall changes or system-wide service installation.
`;
try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') { console.log(help); process.exit(0); }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--install')) throw new Error(`Unknown option: ${args.join(' ')}. Use --help.`);
  const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
  const paths = (process.env.PATH || '').split(delimiter).filter(Boolean);
  const node = paths.map(path => join(path, 'node')).find(path => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } }) || process.execPath;
  const unit = renderUserService({ root, node, searchPath: process.env.PATH || '/usr/bin:/bin' });
  if (!args.length) { process.stdout.write(unit); process.exit(0); }
  const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user');
  const target = join(directory, 'tablet-deck.service');
  if (existsSync(target) && (!lstatSync(target).isFile() || readFileSync(target, 'utf8') !== unit)) throw new Error('Refusing to overwrite a different existing unit. Inspect it before replacing it.');
  mkdirSync(directory, { recursive: true });
  if (!existsSync(target)) writeFileSync(target, unit, { flag: 'wx', mode: 0o644 });
  for (const args of [['--user', 'daemon-reload'], ['--user', 'enable', '--now', 'tablet-deck.service']]) {
    const result = spawnSync('systemctl', args, { encoding: 'utf8', timeout: 10000 });
    if (result.status !== 0) throw new Error(`systemctl ${args.join(' ')} failed: ${result.stderr?.trim() || result.error?.message || result.status}`);
  }
  console.log(`Installed and enabled ${target}\nRecover your saved private links with: npm run links`);
} catch (error) {
  console.error(`Error: ${error.message}`); process.exitCode = 1;
}
