import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  LINUX_CONTAINER_BACKEND,
  buildLinuxContainerSandboxSpec,
  cleanupLinuxContainer,
  getLinuxContainerConfig,
  withDockerClientEnv,
  wrapCommandWithSandbox
} from '../src/agent/sandbox.js';
import { runOperatorPreflight } from '../src/agent/preflight.js';

const TEST_IMAGE = `node:24-alpine@sha256:${'a'.repeat(64)}`;

function makeSandboxTree(prefix = 'linux-container-sandbox-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workerRoot = path.join(root, 'worker-root');
  const home = path.join(workerRoot, 'home');
  const workspaces = path.join(workerRoot, 'workspaces');
  const checkout = path.join(workspaces, 'run-1');
  const extraCli = path.join(root, 'extra-cli');
  for (const dir of [workerRoot, home, workspaces, checkout, extraCli]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  return {
    root,
    workerRoot,
    home,
    workspaces,
    checkout,
    extraCli,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

function baseEnv(overrides = {}) {
  return {
    PATH: process.env.PATH,
    AGENT_SANDBOX_ENABLED: 'true',
    AGENT_SANDBOX_BACKEND: LINUX_CONTAINER_BACKEND,
    AGENT_SANDBOX_CONTAINER_IMAGE: TEST_IMAGE,
    ...overrides
  };
}

function argumentAfter(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

function argumentValues(args, flag) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === flag && index + 1 < args.length) values.push(args[index + 1]);
  }
  return values;
}

test('Linux container sandbox builds an isolated Docker invocation without exposing secrets in argv', () => {
  const tree = makeSandboxTree();
  try {
    const env = baseEnv({
      AGENT_SANDBOX_CONTAINER_PASS_ENV: 'CUSTOM_PROVIDER_KEY'
    });
    const commandEnv = {
      HOME: tree.home,
      TMPDIR: path.join(tree.home, 'tmp'),
      LANG: 'C.UTF-8',
      ANTHROPIC_API_KEY: 'provider-secret-value',
      CUSTOM_PROVIDER_KEY: 'custom-provider-secret',
      GITHUB_TOKEN: 'host-github-token-must-not-forward',
      GH_TOKEN: 'host-gh-token-must-not-forward',
      PORTAL_SECRET: 'host-portal-secret-must-not-forward',
      SSH_AUTH_SOCK: '/tmp/host-ssh-agent.sock',
      DOCKER_HOST: 'tcp://127.0.0.1:2375',
      PATH: '/host/bin:/usr/bin',
      CUSTOM_UNLISTED_KEY: 'unlisted-secret'
    };
    const containerName = `agent-supervisor-test-${process.pid}-builder`;
    const spec = buildLinuxContainerSandboxSpec({
      command: 'node',
      args: ['-e', 'console.log("ok")'],
      cwd: tree.checkout,
      env,
      commandEnv,
      workerRoot: tree.workerRoot,
      extraReadPaths: [tree.extraCli, tree.home],
      verification: false,
      uid: 1001,
      gid: 1002,
      containerName
    });

    assert.strictEqual(spec.command, 'docker');
    assert.strictEqual(spec.containerName, containerName);
    assert.strictEqual(spec.network, 'bridge');
    assert.strictEqual(spec.image, TEST_IMAGE);
    assert.deepStrictEqual(spec.envKeys, [
      'HOME',
      'TMPDIR',
      'LANG',
      'ANTHROPIC_API_KEY',
      'CUSTOM_PROVIDER_KEY'
    ]);

    const args = spec.args;
    assert.deepStrictEqual(args.slice(0, 5), ['run', '--rm', '--init', '--pull=never', '--name']);
    assert.strictEqual(argumentAfter(args, '--name'), containerName);
    assert.strictEqual(argumentAfter(args, '--user'), '1001:1002');
    assert.ok(args.includes('--read-only'));
    assert.match(argumentAfter(args, '--tmpfs'), /^\/tmp:rw,nosuid,nodev,.*mode=1777$/);
    assert.strictEqual(argumentAfter(args, '--cap-drop'), 'ALL');
    assert.strictEqual(argumentAfter(args, '--security-opt'), 'no-new-privileges');
    assert.strictEqual(argumentAfter(args, '--pids-limit'), '256');
    assert.strictEqual(argumentAfter(args, '--network'), 'bridge');
    assert.strictEqual(argumentAfter(args, '--workdir'), fs.realpathSync(tree.checkout));
    assert.deepStrictEqual(argumentValues(args, '--env'), [
      'HOME',
      'TMPDIR',
      'LANG',
      'ANTHROPIC_API_KEY',
      'CUSTOM_PROVIDER_KEY'
    ]);

    const mounts = argumentValues(args, '--mount');
    assert.strictEqual(mounts.length, 2, 'inside-worker-root read path should not create a duplicate mount');
    assert.ok(mounts.includes(`type=bind,source=${fs.realpathSync(tree.workerRoot)},target=${fs.realpathSync(tree.workerRoot)}`));
    assert.ok(mounts.includes(`type=bind,source=${fs.realpathSync(tree.extraCli)},target=${fs.realpathSync(tree.extraCli)},readonly`));

    const imageIndex = args.indexOf(TEST_IMAGE);
    assert.ok(imageIndex > 0);
    assert.deepStrictEqual(args.slice(imageIndex + 1), ['node', '-e', 'console.log("ok")']);

    const serializedArgs = args.join('\n');
    for (const secret of [
      'provider-secret-value',
      'custom-provider-secret',
      'host-github-token-must-not-forward',
      'host-gh-token-must-not-forward',
      'host-portal-secret-must-not-forward',
      'unlisted-secret'
    ]) {
      assert.ok(!serializedArgs.includes(secret), `container argv must not contain secret value: ${secret}`);
    }
    assert.ok(!spec.envKeys.includes('GITHUB_TOKEN'));
    assert.ok(!spec.envKeys.includes('GH_TOKEN'));
    assert.ok(!spec.envKeys.includes('PORTAL_SECRET'));
    assert.ok(!spec.envKeys.includes('SSH_AUTH_SOCK'));
    assert.ok(!spec.envKeys.includes('DOCKER_HOST'));
    assert.ok(!spec.envKeys.includes('PATH'));
    assert.ok(!spec.envKeys.includes('CUSTOM_UNLISTED_KEY'));

    const scratch = path.join(tree.root, 'verification-scratch');
    fs.mkdirSync(scratch, { mode: 0o700 });
    const verificationSpec = buildLinuxContainerSandboxSpec({
      command: 'npm',
      args: ['test'],
      cwd: tree.checkout,
      env,
      commandEnv: { HOME: scratch },
      workerRoot: tree.checkout,
      extraReadPaths: [scratch],
      extraWritablePaths: [scratch],
      verification: true,
      uid: 1001,
      gid: 1001
    });
    assert.strictEqual(verificationSpec.network, 'none');
    assert.strictEqual(argumentAfter(verificationSpec.args, '--network'), 'none');
    assert.deepStrictEqual(verificationSpec.mounts.map(mount => mount.target), [
      fs.realpathSync(tree.checkout),
      fs.realpathSync(scratch)
    ]);
    assert.deepStrictEqual(verificationSpec.mounts.map(mount => mount.readonly), [false, false]);
  } finally {
    tree.cleanup();
  }
});

test('Linux container sandbox rejects unsafe or incomplete configuration and paths', () => {
  const tree = makeSandboxTree();
  try {
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_IMAGE: '' })), /AGENT_SANDBOX_CONTAINER_IMAGE is required/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_IMAGE: '--privileged' })), /valid image reference/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_IMAGE: 'node 24' })), /valid image reference/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_NETWORK: 'host' })), /host is not allowed/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_NETWORK: 'container:abc' })), /valid Docker network/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_DOCKER_BIN: 'docker --tls' })), /Docker CLI executable/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_PASS_ENV: 'GITHUB_TOKEN' })), /cannot forward reserved/);
    assert.throws(() => getLinuxContainerConfig(baseEnv({ AGENT_SANDBOX_CONTAINER_PASS_ENV: 'PATH' })), /cannot forward reserved/);

    const specArgs = {
      command: 'node',
      args: ['--version'],
      cwd: tree.checkout,
      env: baseEnv(),
      commandEnv: { HOME: tree.home },
      workerRoot: tree.workerRoot,
      uid: 1001,
      gid: 1001
    };
    assert.throws(() => buildLinuxContainerSandboxSpec({
      ...specArgs,
      cwd: tree.root
    }), /cwd must be inside workerRoot/);
    assert.throws(() => buildLinuxContainerSandboxSpec({
      ...specArgs,
      extraReadPaths: [path.join(tree.root, 'does-not-exist')]
    }), /Sandbox read path does not exist/);
    assert.throws(() => buildLinuxContainerSandboxSpec({
      ...specArgs,
      workerRoot: path.parse(tree.workerRoot).root,
      cwd: tree.checkout
    }), /filesystem root/);
    assert.throws(() => buildLinuxContainerSandboxSpec({
      ...specArgs,
      uid: null
    }), /numeric uid\/gid/);

    assert.throws(() => wrapCommandWithSandbox({
      command: 'node',
      args: ['--version'],
      env: baseEnv(),
      commandEnv: { HOME: tree.home },
      cwd: tree.checkout,
      workerRoot: tree.workerRoot,
      platform: 'win32',
      uid: 1001,
      gid: 1001
    }), /requires a Linux worker host/);
  } finally {
    tree.cleanup();
  }
});

test('Docker client connection env is separate from forwarded worker env and cleanup is explicit', () => {
  const merged = withDockerClientEnv(
    { HOME: '/worker-home', DOCKER_HOST: 'unix:///worker.sock' },
    {
      DOCKER_HOST: 'tcp://supervisor:2375',
      DOCKER_CONFIG: '/supervisor/docker-config',
      DOCKER_CONTEXT: 'worker-context',
      GITHUB_TOKEN: 'not-for-docker-env'
    }
  );
  assert.strictEqual(merged.HOME, '/worker-home');
  assert.strictEqual(merged.DOCKER_HOST, 'unix:///worker.sock');
  assert.strictEqual(merged.DOCKER_CONFIG, '/supervisor/docker-config');
  assert.strictEqual(merged.DOCKER_CONTEXT, 'worker-context');
  assert.strictEqual(merged.GITHUB_TOKEN, undefined);

  const calls = [];
  const ok = cleanupLinuxContainer({
    dockerBin: '/usr/bin/docker',
    containerName: 'agent-supervisor-test-cleanup',
    env: { PATH: '/usr/bin' },
    spawnSyncImpl: (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0 };
    }
  });
  assert.strictEqual(ok, true);
  assert.deepStrictEqual(calls[0].args, ['rm', '-f', 'agent-supervisor-test-cleanup']);
  assert.strictEqual(calls[0].options.timeout, 5000);
  const failed = cleanupLinuxContainer({
    containerName: 'agent-supervisor-test-cleanup',
    spawnSyncImpl: () => { throw new Error('docker disappeared'); }
  });
  assert.strictEqual(failed, false);
});

test('operator preflight verifies the pinned runner version inside the Linux container image', () => {
  const tree = makeSandboxTree('linux-container-preflight-');
  try {
    const env = baseEnv({
      AGENT_WORKER_ROOT: tree.workerRoot,
      AGENT_WORKER_HOME: tree.home,
      AGENT_WORKSPACE_ROOT: tree.workspaces,
      AGENT_CLAUDE_CODE_VERSION: '2.1.295',
      AGENT_CLAUDE_CODE_MODEL: 'claude-test-model',
      AGENT_CLAUDE_ALLOWED_TOOLS: 'Read,Edit,Bash',
      AGENT_CLAUDE_NETWORK_POLICY: 'provider-only',
      ANTHROPIC_API_KEY: 'provider-secret-value'
    });
    const calls = [];
    const commandRunner = (command, args, options = {}) => {
      calls.push({ command, args, options });
      if (command === 'docker' && args[0] === 'version') {
        return { ok: true, code: 0, stdout: 'linux\n', stderr: '' };
      }
      if (command === 'docker' && args[0] === 'image' && args[1] === 'inspect') {
        return { ok: true, code: 0, stdout: `sha256:${'b'.repeat(64)}\n`, stderr: '' };
      }
      if (command === 'docker' && args[0] === 'run') {
        const tail = args.slice(args.indexOf(TEST_IMAGE) + 1);
        if (tail[0] === 'claude' && tail[1] === '--version') {
          return { ok: true, code: 0, stdout: '2.1.295 (Claude Code)\n', stderr: '' };
        }
      }
      return { ok: false, code: 127, stdout: '', stderr: 'unexpected command' };
    };

    const report = runOperatorPreflight({
      env,
      commandRunner,
      runners: ['claude_code'],
      platform: 'linux',
      sandboxUid: 1001,
      sandboxGid: 1001
    });
    assert.strictEqual(report.ok, true, JSON.stringify(report, null, 2));
    assert.strictEqual(report.runners.claude_code.ready, true);
    assert.strictEqual(report.runners.claude_code.version, '2.1.295');
    assert.strictEqual(report.workerIsolation.isolated, true);
    assert.strictEqual(report.workerIsolation.sandbox.enabled, true);
    assert.strictEqual(report.workerIsolation.sandbox.backend, LINUX_CONTAINER_BACKEND);
    assert.strictEqual(report.workerIsolation.sandbox.image, TEST_IMAGE);
    assert.strictEqual(report.workerIsolation.sandbox.runtimeVerified, true);
    assert.strictEqual(report.workerIsolation.sandbox.imageId, `sha256:${'b'.repeat(64)}`);
    assert.ok(!JSON.stringify(report).includes('provider-secret-value'));

    const runCall = calls.find(call => call.args?.[0] === 'run');
    assert.ok(runCall, 'expected containerized runner version probe');
    assert.strictEqual(runCall.command, 'docker');
    assert.ok(runCall.args.includes('--read-only'));
    assert.ok(runCall.args.includes('--pull=never'));
    assert.strictEqual(argumentAfter(runCall.args, '--network'), 'none');
    assert.strictEqual(argumentAfter(runCall.args, '--user'), '1001:1001');
    assert.deepStrictEqual(runCall.args.slice(runCall.args.indexOf(TEST_IMAGE) + 1), ['claude', '--version']);
    assert.ok(argumentValues(runCall.args, '--env').includes('HOME'));
    assert.ok(!argumentValues(runCall.args, '--env').includes('ANTHROPIC_API_KEY'));
    assert.ok(!runCall.args.join('\n').includes('provider-secret-value'));
    assert.ok(runCall.options.env.GIT_TERMINAL_PROMPT === '0');
    assert.ok(runCall.options.env.HOME.startsWith(os.tmpdir()));
  } finally {
    tree.cleanup();
  }
});

test('operator preflight fails closed for container runtime/image problems and missing host sandbox', () => {
  const tree = makeSandboxTree('linux-container-preflight-fail-');
  try {
    const env = baseEnv({
      AGENT_WORKER_ROOT: tree.workerRoot,
      AGENT_WORKER_HOME: tree.home,
      AGENT_WORKSPACE_ROOT: tree.workspaces,
      AGENT_CLAUDE_CODE_VERSION: '2.1.295',
      AGENT_CLAUDE_CODE_MODEL: 'claude-test-model',
      AGENT_CLAUDE_ALLOWED_TOOLS: 'Read,Edit,Bash',
      AGENT_CLAUDE_NETWORK_POLICY: 'provider-only',
      ANTHROPIC_API_KEY: 'provider-secret-value'
    });

    const makeRunner = ({ versionOk = true, imageOk = true } = {}) => {
      const calls = [];
      const runner = (command, args) => {
        calls.push({ command, args });
        if (command === 'docker' && args[0] === 'version') {
          return versionOk
            ? { ok: true, code: 0, stdout: 'linux\n', stderr: '' }
            : { ok: false, code: 1, stdout: '', stderr: 'daemon unavailable' };
        }
        if (command === 'docker' && args[0] === 'image' && args[1] === 'inspect') {
          return imageOk
            ? { ok: true, code: 0, stdout: `sha256:${'c'.repeat(64)}\n`, stderr: '' }
            : { ok: false, code: 1, stdout: '', stderr: 'No such image' };
        }
        return { ok: true, code: 0, stdout: '2.1.295 (Claude Code)\n', stderr: '' };
      };
      return { runner, calls };
    };

    const daemonFail = makeRunner({ versionOk: false });
    const daemonReport = runOperatorPreflight({
      env,
      commandRunner: daemonFail.runner,
      runners: ['claude_code'],
      platform: 'linux',
      sandboxUid: 1001,
      sandboxGid: 1001
    });
    assert.strictEqual(daemonReport.ok, false);
    assert.strictEqual(daemonReport.workerIsolation.sandbox.runtimeVerified, false);
    assert.ok(daemonReport.runners.claude_code.issues.some(issue => issue.includes('Docker runtime is unavailable')));
    assert.ok(!daemonFail.calls.some(call => call.args?.[0] === 'run'));

    const imageFail = makeRunner({ imageOk: false });
    const imageReport = runOperatorPreflight({
      env,
      commandRunner: imageFail.runner,
      runners: ['claude_code'],
      platform: 'linux',
      sandboxUid: 1001,
      sandboxGid: 1001
    });
    assert.strictEqual(imageReport.ok, false);
    assert.ok(imageReport.runners.claude_code.issues.some(issue => issue.includes('not available locally')));
    assert.ok(!imageFail.calls.some(call => call.args?.[0] === 'run'));

    const wrongPlatform = makeRunner();
    const platformReport = runOperatorPreflight({
      env,
      commandRunner: wrongPlatform.runner,
      runners: ['claude_code'],
      platform: 'win32',
      sandboxUid: 1001,
      sandboxGid: 1001
    });
    assert.strictEqual(platformReport.ok, false);
    assert.ok(platformReport.runners.claude_code.issues.some(issue => issue.includes('requires a Linux worker host')));
    assert.ok(platformReport.workerIsolation.issues.some(issue => issue.includes('requires a Linux worker host')));
    assert.ok(!wrongPlatform.calls.some(call => call.command === 'docker'));

    const missingImageConfig = runOperatorPreflight({
      env: { ...env, AGENT_SANDBOX_CONTAINER_IMAGE: '' },
      commandRunner: makeRunner().runner,
      runners: ['claude_code'],
      platform: 'linux',
      sandboxUid: 1001,
      sandboxGid: 1001
    });
    assert.strictEqual(missingImageConfig.ok, false);
    assert.ok(missingImageConfig.runners.claude_code.issues.some(issue => issue.includes('AGENT_SANDBOX_CONTAINER_IMAGE is required')));

    // The macOS sandbox-exec backend is not silently treated as ready on Linux/Windows.
    const unsupportedHost = runOperatorPreflight({
      env: { ...env, AGENT_SANDBOX_BACKEND: 'sandbox-exec' },
      commandRunner: makeRunner().runner,
      runners: ['claude_code'],
      platform: 'linux'
    });
    assert.strictEqual(unsupportedHost.ok, false);
    assert.ok(unsupportedHost.workerIsolation.issues.some(issue => issue.includes('requires a macOS worker host') || issue.includes('sandbox-exec is not available')));
  } finally {
    tree.cleanup();
  }
});
