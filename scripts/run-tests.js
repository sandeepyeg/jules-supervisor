import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const testsDir = path.join(repoRoot, 'tests');

function discoverTestFiles(requested) {
  if (requested.length > 0) {
    return requested.map(item => {
      const resolved = path.resolve(repoRoot, item);
      return resolved;
    });
  }
  return fs.readdirSync(testsDir)
    .filter(file => file.endsWith('.test.js'))
    .sort()
    .map(file => path.join(testsDir, file));
}

const requested = process.argv.slice(2).filter(arg => arg !== '--');
const files = discoverTestFiles(requested);
if (files.length === 0) {
  console.error('No test files found.');
  process.exit(1);
}

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JULES_SUPERVISOR_TEST: '1'
};

const args = ['--test', '--test-force-exit'];
// Node 24 on Windows can abort (libuv async handle assertion) when several
// test-file processes tear down concurrently; serial file execution is stable.
if (process.platform === 'win32') args.push('--test-concurrency=1');
args.push(...files);
const child = spawn(process.execPath, args, {
  cwd: repoRoot,
  env,
  stdio: 'inherit',
  windowsHide: true
});

function forwardSignal(signal) {
  try {
    child.kill(signal);
  } catch {
    // child may already be gone
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => forwardSignal(signal));
}

child.on('error', error => {
  console.error(`Failed to launch test runner: ${error.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
