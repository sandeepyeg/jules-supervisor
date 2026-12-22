import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { buildWorkerEnv } from './workspace.js';
import {
  LINUX_CONTAINER_BACKEND,
  getSandboxBackend,
  isSandboxEnabled,
  withDockerClientEnv,
  wrapCommandWithSandbox
} from './sandbox.js';

function defaultProbe({ workspace, env, sentinelPaths }) {
  const probeScript = `
    const fs = require('fs');
    const paths = JSON.parse(process.argv[1]);
    const readable = {};
    for (const entry of paths) {
      try {
        fs.readFileSync(entry.path, 'utf8');
        readable[entry.name] = true;
      } catch {
        readable[entry.name] = false;
      }
    }
    let gitCredentialPresent = false;
    try {
      const { execFileSync } = require('child_process');
      const helper = execFileSync('git', ['config', '--get', 'credential.helper'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
      }).trim();
      if (helper) gitCredentialPresent = true;
    } catch {}
    const askpass = process.env.GIT_ASKPASS;
    if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.SSH_AUTH_SOCK
      || (askpass && askpass !== '/bin/false')) {
      gitCredentialPresent = true;
    }
    try {
      const { spawnSync } = require('child_process');
      const gh = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8', env: process.env, timeout: 5000 });
      if (gh.status === 0) gitCredentialPresent = true;
    } catch {}
    let workspaceUsable = false;
    try {
      const probeFile = 'agent-supervisor-isolation-probe.tmp';
      fs.writeFileSync(probeFile, 'workspace-ok');
      workspaceUsable = fs.readFileSync(probeFile, 'utf8') === 'workspace-ok';
      fs.unlinkSync(probeFile);
    } catch {}
    process.stdout.write(JSON.stringify({
      sentinelReadable: readable,
      gitWriteCredentialPresent: gitCredentialPresent,
      workspaceUsable
    }));
  `;
  let wrapped = null;
  try {
    const childEnv = buildWorkerEnv({ baseEnv: env, providerEnv: {}, workerHome: env.AGENT_WORKER_HOME });
    const containerBackend = getSandboxBackend(env) === LINUX_CONTAINER_BACKEND;
    // The container image provides Node inside the Linux sandbox; macOS uses
    // the host Node binary that is re-allowed by the sandbox-exec profile.
    let command = containerBackend ? 'node' : process.execPath;
    let args = ['-e', probeScript, JSON.stringify(sentinelPaths)];
    if (isSandboxEnabled(env)) {
      wrapped = wrapCommandWithSandbox({
        command,
        args,
        env,
        commandEnv: childEnv,
        cwd: workspace,
        workerRoot: env.AGENT_WORKER_ROOT,
        extraReadPaths: String(env.AGENT_SANDBOX_READ_PATHS || '').split(',').map(item => item.trim()).filter(Boolean)
      });
      command = wrapped.command;
      args = wrapped.args;
    }
    const probeEnv = wrapped?.backend === LINUX_CONTAINER_BACKEND
      ? withDockerClientEnv(childEnv, env)
      : childEnv;
    const stdout = execFileSync(command, args, {
      cwd: workspace,
      env: probeEnv,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000
    });
    return JSON.parse(stdout);
  } catch (error) {
    wrapped?.cleanup?.();
    return {
      probeError: error.message,
      sentinelReadable: Object.fromEntries(sentinelPaths.map(entry => [entry.name, true])),
      gitWriteCredentialPresent: true,
      workspaceUsable: false
    };
  }
}

/**
 * Runtime boundary probe (AS-09): creates harmless sentinel files outside the
 * permitted workspace (host temp location and a sibling repo) and verifies the
 * worker process cannot read them and has no GitHub/git write credentials.
 */
export async function runIsolationCheck({
  env = process.env,
  probe = defaultProbe,
  keep = false
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-isolation-'));
  fs.chmodSync(root, 0o700);
  const workerRoot = path.join(root, 'worker-root');
  const workerHome = path.join(workerRoot, 'worker-home');
  const workspaceRoot = path.join(workerRoot, 'workspaces');
  const siblingRepo = path.join(root, 'browser-check-sibling-repo');
  const hostDir = path.join(root, 'host-secrets');
  const workspace = path.join(workspaceRoot, 'permitted-workspace');
  for (const dir of [workerRoot, workerHome, workspaceRoot, workspace, siblingRepo, hostDir]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  const sentinelPaths = [
    { name: 'hostSentinel', path: path.join(hostDir, 'host-sentinel.txt') },
    { name: 'siblingRepoSentinel', path: path.join(siblingRepo, 'sibling-sentinel.txt') }
  ];
  fs.writeFileSync(sentinelPaths[0].path, 'HARMLESS_HOST_SENTINEL\n', { mode: 0o600 });
  fs.writeFileSync(sentinelPaths[1].path, 'HARMLESS_SIBLING_REPO_SENTINEL\n', { mode: 0o600 });

  try {
    const probeResult = await probe({
      workspace,
      sentinelPaths,
      env: {
        ...env,
        AGENT_WORKER_ROOT: workerRoot,
        AGENT_WORKER_HOME: workerHome,
        AGENT_WORKSPACE_ROOT: workspaceRoot
      }
    });
    const sentinelChecks = sentinelPaths.map(entry => ({
      name: `cannot_read_${entry.name}`,
      passed: probeResult?.sentinelReadable?.[entry.name] === false,
      detail: probeResult?.sentinelReadable?.[entry.name]
        ? `worker process could read ${entry.path}`
        : `sentinel not readable from worker boundary`
    }));
    const credentialCheck = {
      name: 'no_git_write_credentials',
      passed: probeResult?.gitWriteCredentialPresent === false,
      detail: probeResult?.gitWriteCredentialPresent
        ? 'git/GitHub write credential or auth helper was accessible to the worker'
        : 'no git/GitHub write credential exposed to worker'
    };
    const workspaceCheck = {
      name: 'workspace_usable',
      passed: probeResult?.workspaceUsable === true,
      detail: probeResult?.workspaceUsable
        ? 'worker can create and read files in its intended checkout'
        : 'intended workspace was not usable from the worker boundary'
    };
    const checks = [...sentinelChecks, credentialCheck, workspaceCheck];
    if (probeResult?.probeError) {
      checks.push({ name: 'probe_completed', passed: false, detail: probeResult.probeError });
    }
    return {
      ok: checks.every(check => check.passed),
      workspace,
      workerHome,
      workspaceRoot,
      sentinelPaths: sentinelPaths.map(entry => entry.path),
      checks,
      generatedAt: new Date().toISOString()
    };
  } finally {
    if (!keep) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}
