import { fileURLToPath } from 'node:url';
import { sessionEnvironment } from './user-service.mjs';

try {
  // Match manual startup's command working directory, regardless of user-manager cwd.
  process.chdir(fileURLToPath(new URL('../', import.meta.url)));
  const env = sessionEnvironment();
  if (env.DISPLAY) process.env.DISPLAY = env.DISPLAY;
  process.env.XAUTHORITY = env.XAUTHORITY;
  await import('./cli.mjs');
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
