import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const external = process.argv.includes('--external');

function runSync(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function runTest(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', '--test-force-exit', 'tests/integration/mysql.test.js'], {
      cwd: repoRoot,
      env,
      stdio: 'inherit',
      windowsHide: true
    });
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(signal, () => {
        try { child.kill(signal); } catch { /* ignore */ }
      });
    }
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) resolve(1);
      else resolve(code ?? 1);
    });
  });
}

function ensureExternalEnv() {
  const required = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASS', 'DB_NAME'];
  const missing = required.filter(key => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`--external requires environment variables: ${missing.join(', ')}`);
  }
  const dbName = process.env.DB_NAME;
  if (!/^jules_supervisor_it_[a-z0-9_]+$/.test(dbName)) {
    throw new Error(`Refusing non-disposable DB_NAME "${dbName}"; use jules_supervisor_it_<suffix>`);
  }
  return {
    ...process.env,
    NODE_ENV: 'integration',
    JULES_SUPERVISOR_TEST: '1',
    DB_INTEGRATION_TEST: 'true',
    USE_MOCK_DB: 'false'
  };
}

async function startDisposableMysql() {
  const dockerAvailable = runSync('docker', ['info'], { windowsHide: true });
  if (dockerAvailable.status !== 0) {
    throw new Error(`Docker is required for npm run test:mysql (or pass --external with a provided disposable MySQL 8 database). ${dockerAvailable.stderr.trim()}`);
  }
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const container = `jules-supervisor-it-${suffix}`;
  const database = `jules_supervisor_it_${suffix}`;
  const rootPassword = `it_root_${suffix}`;
  const appUser = 'jules_it';
  const appPassword = `it_pass_${suffix}`;

  const started = runSync('docker', [
    'run', '--rm', '-d',
    '--name', container,
    '-e', `MYSQL_ROOT_PASSWORD=${rootPassword}`,
    '-e', `MYSQL_DATABASE=${database}`,
    '-e', `MYSQL_USER=${appUser}`,
    '-e', `MYSQL_PASSWORD=${appPassword}`,
    '-p', '127.0.0.1::3306',
    'mysql:8.0'
  ], { windowsHide: true });
  if (started.status !== 0) {
    throw new Error(`Failed to start disposable MySQL container: ${started.stderr.trim()}`);
  }

  try {
    const deadline = Date.now() + 120000;
    let ready = false;
    while (Date.now() < deadline) {
      const ping = runSync('docker', [
        'exec', container,
        'mysqladmin', 'ping', '-h', '127.0.0.1', '-uroot', `-p${rootPassword}`, '--silent'
      ], { windowsHide: true });
      if (ping.status === 0) {
        ready = true;
        break;
      }
      await sleep(2000);
    }
    if (!ready) throw new Error('Timed out waiting for disposable MySQL container');

    const portResult = runSync('docker', ['port', container, '3306/tcp'], { windowsHide: true });
    if (portResult.status !== 0) throw new Error(portResult.stderr.trim());
    const portText = portResult.stdout.trim().split(/\r?\n/)[0] || '';
    const port = portText.split(':').pop();
    if (!/^\d+$/.test(port || '')) {
      throw new Error(`Could not determine mapped MySQL port from "${portText}"`);
    }

    return {
      container,
      env: {
        ...process.env,
        NODE_ENV: 'integration',
        JULES_SUPERVISOR_TEST: '1',
        DB_INTEGRATION_TEST: 'true',
        USE_MOCK_DB: 'false',
        DB_HOST: '127.0.0.1',
        DB_PORT: port,
        DB_NAME: database,
        DB_USER: appUser,
        DB_PASS: appPassword
      }
    };
  } catch (error) {
    runSync('docker', ['rm', '-f', container], { windowsHide: true });
    throw error;
  }
}

let container = null;
let exitCode = 1;
try {
  let env;
  if (external) {
    env = ensureExternalEnv();
  } else {
    const started = await startDisposableMysql();
    container = started.container;
    env = started.env;
  }
  exitCode = await runTest(env);
} catch (error) {
  console.error(error.message);
  exitCode = 1;
} finally {
  if (container) {
    runSync('docker', ['rm', '-f', container], { windowsHide: true });
  }
}
process.exit(exitCode);
