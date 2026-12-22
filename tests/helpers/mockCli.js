import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

/**
 * Creates an executable Node-based mock CLI for adapter tests.
 */
export function writeMockCli(name, source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `agent-supervisor-mock-${name}-`));
  const file = path.join(dir, `${name}.cjs`);
  const isWindows = process.platform === 'win32';
  // Node CLI runners are executed via the current Node binary on Windows
  // (see cliProcess.js) and via the shebang on POSIX.
  const contents = isWindows ? source : `#!/usr/bin/env node\n${source}`;
  fs.writeFileSync(file, contents, { mode: 0o755 });
  if (!isWindows) fs.chmodSync(file, 0o755);
  return {
    dir,
    file,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

export function createTempGitRepo(prefix = 'agent-supervisor-repo-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const run = (args, options = {}) => execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  }).trim();
  run(['init']);
  run(['config', 'user.name', 'Test User']);
  run(['config', 'user.email', 'test@example.invalid']);
  run(['config', 'commit.gpgsign', 'false']);
  const api = {
    dir,
    write(relativePath, content) {
      const fullPath = path.join(dir, relativePath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content);
    },
    run,
    commit(message = 'initial') {
      run(['add', '-A']);
      run(['commit', '-m', message]);
      return run(['rev-parse', 'HEAD']);
    },
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  return api;
}
