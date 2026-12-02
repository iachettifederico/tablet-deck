import { resolve } from 'node:path';
import { createDeckServer, localAddresses } from './server.mjs';
import { openPairing } from './pairing.mjs';

const help = `Tablet Deck — a local control surface for your tablet

Usage: npm start -- [--lan] [--port <number>] [--data-dir <path>] [--links | --quiet]

  --lan              Listen on all IPv4 interfaces for trusted Wi-Fi access.
                     Default: 127.0.0.1 (computer only).
  --port <number>    TCP port, 1–65535. Default: 3210.
  --data-dir <path>  Configuration directory. Default: .tablet-deck in the current directory.
  --links            Print saved connection links and exit without starting a server.
  --quiet            Do not print secret connection links (for user services).
  --help             Show this help without starting the service.

Keyboard actions require wtype on Wayland or xdotool on X11, on PATH.
Commands run as your user, without an implicit shell, and launch without waiting for exit.
Launched confirms startup, not successful completion; command output is discarded.
Keyboard and toggle actions retain a 10-second timeout and 64-KiB output limit.
New buttons default to Run a command; saved action types are preserved.
Toggle state commands must exit 0 and print lowercase on or off.
One action command toggles; two commands mean On then Off. Labels default to On/Off.
The optional microphone example needs PipeWire/WirePlumber, wpctl, sh and awk.
LAN traffic is unencrypted: use only a trusted private network, not public Wi-Fi.
Pairing links are secrets. Pairing survives restarts; revoke devices in the editor.
Use npm run links to recover your saved editor and tablet links.
`;

function printLinks(state, port, lan) {
  console.log(`\nTablet Deck\n\nComputer editor (private):\n  http://127.0.0.1:${port}/editor#token=${state.adminToken}`);
  for (const device of state.devices) {
    console.log(`\n${device.name} — computer preview:\n  http://127.0.0.1:${port}/deck#token=${device.token}`);
    if (lan) for (const address of localAddresses()) console.log(`  http://${address}:${port}/deck#token=${device.token}`);
  }
  if (!state.devices.length) console.log('\nNo paired devices. Add one in the computer editor.');
  if (lan) console.log('\nTrusted Wi-Fi only: HTTP is unencrypted. Do not expose this port to the internet.');
  else console.log('\nUse --lan to allow the tablet to connect over trusted Wi-Fi.');
}

try {
  let lan = false; let linksOnly = false; let quiet = false; let port = 3210; let dataDir = resolve('.tablet-deck');
  const args = process.argv.slice(2);
  if (args.includes('--help')) { console.log(help); process.exit(0); }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--lan') lan = true;
    else if (args[i] === '--links') linksOnly = true;
    else if (args[i] === '--quiet') quiet = true;
    else if (args[i] === '--port') {
      const value = args[++i];
      if (!value || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new Error('--port must be an integer from 1 to 65535.');
      port = Number(value);
    } else if (args[i] === '--data-dir') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('--data-dir requires a path.');
      dataDir = resolve(args[++i]);
    } else throw new Error(`Unknown option: ${args[i]}. Use --help.`);
  }
  if (linksOnly && quiet) throw new Error('--links and --quiet cannot be combined.');
  const pairing = openPairing({ dataDir, create: !linksOnly });
  if (linksOnly) { printLinks(pairing.read(), port, lan); process.exit(0); }
  const server = await createDeckServer({ dataDir, pairing });
  server.on('error', error => { console.error(`Error: ${error.message}`); process.exitCode = 1; });
  server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
    if (quiet) console.log(`Tablet Deck listening on port ${port}. Use npm run links for private connection links.`);
    else printLinks(pairing.read(), port, lan);
    console.log('\nKeep this process running. Ctrl+C stops the service.');
  });
  const stop = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 35000).unref();
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
