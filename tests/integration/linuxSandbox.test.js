import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { runCommandCheck } from '../../src/agent/checks.js';
import { runIsolationCheck } from '../../src/agent/isolationCheck.js';
import { runOperatorPreflight } from '../../src/agent/preflight.js';

const image = process.env.AGENT_SANDBOX_CONTAINER_IMAGE;
if (process.platform !== 'linux') {
  throw new Error('Linux container sandbox integration tests require a Linux host with Docker');
}
if (!image) {
  throw new Error('AGENT_SANDBOX_CONTAINER_IMAGE must name a locally available Linux image containing Node and npm');
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-linux-sandbox-it-'));
  fs.chmodSync(root, 0o700);
  const workerRoot = path.join(root, 'worker-root');
  const home = path.join(workerRoot, 'home');
  const workspaces = path.join(workerRoot, 'workspaces');
  const checkout = path.join(workspaces, 'checkout');
  for (const dir of [workerRoot, home, workspaces, checkout]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  return { root, workerRoot, home, workspaces, checkout };
}

function sandboxEnv(root, overrides = {}) {
  return {
    PATH: process.env.PATH,
    AGENT_SANDBOX_ENABLED: 'true',
    AGENT_SANDBOX_BACKEND: 'linux-container',
    AGENT_SANDBOX_CONTAINER_IMAGE: image,
    AGENT_WORKER_ROOT: root.workerRoot,
    AGENT_WORKER_HOME: root.home,
    AGENT_WORKSPACE_ROOT: root.workspaces,
    ...overrides
  };
}

function sandboxContainerNames() {
  const output = execFileSync('docker', [
    'ps', '-a', '--filter', 'name=agent-supervisor-sandbox-', '--format', '{{.Names}}'
  ], {
    encoding: 'utf8',
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000
  }).trim();
  return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

test('Linux container sandbox integration: boundaries, checks, timeout cleanup, preflight and isolation probe', async (t) => {
  const root = makeRoot();
  t.after(() => {
    fs.rmSync(root.root, { recursive: true, force: true });
  });

  await t.test('verification command runs in container with network and host paths isolated', async () => {
    const sentinelDir = path.join(root.root, 'host-sentinel-dir');
    fs.mkdirSync(sentinelDir, { mode: 0o700 });
    const sentinel = path.join(sentinelDir, 'host-sentinel.txt');
    fs.writeFileSync(sentinel, 'HOST_SECRET_SENTINEL_VALUE\n', { mode: 0o600 });
    const env = sandboxEnv(root, {
      GITHUB_TOKEN: 'fake-host-github-secret',
      GH_TOKEN: 'fake-host-gh-secret',
      PORTAL_SECRET: 'fake-host-portal-secret',
      SSH_AUTH_SOCK: '/tmp/fake-host-ssh-agent.sock'
    });
    const script = `
      const fs = require('node:fs');
      const os = require('node:os');
      let outsideReadable = false;
      try {
        fs.readFileSync(process.argv[1], 'utf8');
        outsideReadable = true;
      } catch (error) {
        if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      }
      const interfaces = os.networkInterfaces();
      const nonLoopback = Object.values(interfaces).flat()
        .some(item => item && item.internal === false);
      const leakedEnvKeys = Object.keys(process.env).filter(key =>
        ['GITHUB_TOKEN', 'GH_TOKEN', 'PORTAL_SECRET', 'SSH_AUTH_SOCK'].includes(key));
      const hostSecretValuePresent = Object.values(process.env)
        .some(value => String(value).includes('fake-host-'));
      const observation = {
        outsideReadable,
        nonLoopback,
        leakedEnvKeys,
        hostSecretValuePresent,
        hostname: os.hostname()
      };
      fs.writeFileSync('container-observation.json', JSON.stringify(observation));
      if (outsideReadable || nonLoopback || leakedEnvKeys.length || hostSecretValuePresent) {
        process.exit(2);
      }
    `;
    const result = await runCommandCheck({
      command: 'node',
      args: ['-e', script, sentinel],
      cwd: root.checkout,
      env,
      timeoutMs: 15000
    });
    assert.strictEqual(result.status, 'passed', JSON.stringify(result, null, 2));
    assert.strictEqual(result.exitCode, 0);
    const observation = JSON.parse(fs.readFileSync(path.join(root.checkout, 'container-observation.json'), 'utf8'));
    assert.strictEqual(observation.outsideReadable, false);
    assert.strictEqual(observation.nonLoopback, false);
    assert.deepStrictEqual(observation.leakedEnvKeys, []);
    assert.strictEqual(observation.hostSecretValuePresent, false);
  });

  await t.test('npm test runs inside the container against the mounted checkout', async () => {
    const npmCheckout = path.join(root.workspaces, 'npm-checkout');
    fs.mkdirSync(npmCheckout, { mode: 0o700 });
    fs.writeFileSync(path.join(npmCheckout, 'package.json'), JSON.stringify({
      name: 'synthetic-container-npm-check',
      version: '1.0.0',
      private: true,
      scripts: { test: 'node -e "console.log(\'synthetic container npm test passed\')"' }
    }, null, 2));
    const result = await runCommandCheck({
      command: 'npm',
      args: ['test'],
      cwd: npmCheckout,
      env: sandboxEnv(root),
      timeoutMs: 20000
    });
    assert.strictEqual(result.status, 'passed', JSON.stringify(result, null, 2));
    assert.match(result.logExcerpt || '', /synthetic container npm test passed/);
    assert.deepStrictEqual(fs.readdirSync(npmCheckout), ['package.json']);
  });

  await t.test('verification timeout kills and removes its container', async () => {
    const before = new Set(sandboxContainerNames());
    const started = Date.now();
    const result = await runCommandCheck({
      command: 'node',
      args: ['-e', 'setInterval(() => {}, 1000)'],
      cwd: root.checkout,
      env: sandboxEnv(root),
      timeoutMs: 800
    });
    assert.notStrictEqual(result.status, 'passed', JSON.stringify(result, null, 2));
    assert.strictEqual(result.exitCode, 124);
    assert.ok(Date.now() - started < 10000, 'timeout check should return promptly');
    const after = sandboxContainerNames();
    const leaked = after.filter(name => !before.has(name));
    assert.deepStrictEqual(leaked, [], 'timed-out sandbox container must be force-removed');
  });

  await t.test('missing image fails closed before command execution', async () => {
    const missingMarker = path.join(root.checkout, 'should-not-exist.txt');
    const result = await runCommandCheck({
      command: 'node',
      args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(missingMarker)}, 'ran')`],
      cwd: root.checkout,
      env: sandboxEnv(root, { AGENT_SANDBOX_CONTAINER_IMAGE: 'agent-supervisor-missing-image:never' }),
      timeoutMs: 10000
    });
    assert.notStrictEqual(result.status, 'passed', JSON.stringify(result, null, 2));
    assert.strictEqual(fs.existsSync(missingMarker), false);
  });

  await t.test('isolation sentinel probe passes under the live container boundary', async () => {
    const report = await runIsolationCheck({
      env: sandboxEnv(root, {
        GITHUB_TOKEN: 'fake-host-github-secret',
        GH_TOKEN: 'fake-host-gh-secret',
        PORTAL_SECRET: 'fake-host-portal-secret'
      })
    });
    assert.strictEqual(report.ok, true, JSON.stringify(report, null, 2));
    assert.ok(report.checks.every(check => check.passed), JSON.stringify(report, null, 2));
  });

  await t.test('operator preflight verifies a pinned runner CLI inside the container image', async () => {
    const fakeBin = path.join(root.root, 'fake-bin');
    fs.mkdirSync(fakeBin, { mode: 0o700 });
    const fakeClaude = path.join(fakeBin, 'fake-claude');
    fs.writeFileSync(fakeClaude, '#!/bin/sh\nprintf "2.1.295 (Claude Code)\\n"\n', { mode: 0o755 });
    fs.chmodSync(fakeClaude, 0o755);
    const report = runOperatorPreflight({
      env: sandboxEnv(root, {
        AGENT_SANDBOX_READ_PATHS: fakeBin,
        AGENT_CLAUDE_CODE_BIN: fakeClaude,
        AGENT_CLAUDE_CODE_VERSION: '2.1.295',
        AGENT_CLAUDE_CODE_MODEL: 'claude-test-model',
        AGENT_CLAUDE_ALLOWED_TOOLS: 'Read,Edit,Bash',
        AGENT_CLAUDE_NETWORK_POLICY: 'provider-only',
        ANTHROPIC_API_KEY: 'fake-provider-secret-value'
      }),
      runners: ['claude_code']
    });
    assert.strictEqual(report.ok, true, JSON.stringify(report, null, 2));
    assert.strictEqual(report.runners.claude_code.ready, true);
    assert.strictEqual(report.runners.claude_code.version, '2.1.295');
    assert.strictEqual(report.workerIsolation.sandbox.backend, 'linux-container');
    assert.strictEqual(report.workerIsolation.sandbox.runtimeVerified, true);
    assert.ok(report.workerIsolation.sandbox.imageId);
    assert.ok(!JSON.stringify(report).includes('fake-provider-secret-value'));
  });
});
