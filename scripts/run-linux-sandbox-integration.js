import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const testFile = path.join(repoRoot, 'tests', 'integration', 'linuxSandbox.test.js');

if (process.platform !== 'linux') {
  console.error('Linux container sandbox integration tests require a Linux host with Docker.');
  process.exit(1);
}
if (!process.env.AGENT_SANDBOX_CONTAINER_IMAGE) {
  console.error('Set AGENT_SANDBOX_CONTAINER_IMAGE to a locally available Linux image containing Node and npm.');
  process.exit(1);
}

const child = spawn(process.execPath, ['--test', '--test-force-exit', testFile], {
  cwd: repoRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true
});

child.on('error', error => {
  console.error(`Failed to launch Linux sandbox integration tests: ${error.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
