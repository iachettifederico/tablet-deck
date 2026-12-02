import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';

export function sessionEnvironment(env = process.env, run = spawnSync) {
  const next = { ...env };
  // Wayland sessions inject keys with wtype, so they need no X11 display discovery.
  if (!next.DISPLAY && !next.WAYLAND_DISPLAY) {
    const unavailable = () => { throw new Error('No active X11 graphical session found. Log in to X11 before starting Tablet Deck.'); };
    const user = run('loginctl', ['show-user', String(process.getuid()), '-p', 'Display', '--value'], { encoding: 'utf8', timeout: 3000 });
    const session = user.stdout?.trim();
    if (user.status !== 0 || !session || !/^[A-Za-z0-9_-]+$/.test(session)) unavailable();
    const result = run('loginctl', ['show-session', session, '-p', 'Type', '-p', 'Display'], { encoding: 'utf8', timeout: 3000 });
    const details = Object.fromEntries((result.stdout || '').trim().split('\n').map(line => line.split('=')));
    if (result.status !== 0 || details.Type !== 'x11' || !/^:\d+(?:\.\d+)?$/.test(details.Display)) unavailable();
    next.DISPLAY = details.Display;
  }
  next.XAUTHORITY ||= join(next.HOME || homedir(), '.Xauthority');
  return next;
}

function quote(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Service paths and environment must not contain control characters.');
  return '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%') + '"';
}
export function renderUserService({ root, node, searchPath }) {
  if (!isAbsolute(root) || !isAbsolute(node)) throw new Error('Service paths must be absolute.');
  const toolPath = [join(root, '.tablet-deck/wtype/bin'), join(root, '.tablet-deck/xdotool/bin')].join(':');
  return `# Managed by Tablet Deck; contains no pairing credentials.
[Unit]
Description=Tablet Deck control surface
PartOf=graphical-session.target
After=graphical-session-pre.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
Environment=${quote(`PATH=${toolPath}:${searchPath}`)}
ExecStart=:${quote(node)} ${quote(join(root, 'src/service.mjs'))} --lan --quiet --data-dir ${quote(join(root, '.tablet-deck'))}
Restart=on-failure
RestartSec=3
TimeoutStopSec=15
StandardOutput=null
StandardError=journal

[Install]
WantedBy=graphical-session.target
`;
}
