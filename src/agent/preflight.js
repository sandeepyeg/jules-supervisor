import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { setRunnerReadiness } from './runnerRegistry.js';

/**
 * Shared operator preflight for self-hosted runners (AS-09).
 *
 * Verifies:
 *  - pinned CLI is installed and matches the configured version
 *  - required provider/model configuration is present (never returned in payloads)
 *  - dedicated worker home/workspace isolation is configured
 *  - runner-specific permission constraints (bare mode, sandbox, standalone)
 */

const RUNNER_SPECS = {
  claude_code: {
    displayName: 'Claude Code',
    binary: 'claude',
    versionEnv: 'AGENT_CLAUDE_CODE_VERSION',
    modelEnv: 'AGENT_CLAUDE_CODE_MODEL',
    providerEnvs: ['ANTHROPIC_API_KEY'],
    mode: 'bare'
  },
  codex: {
    displayName: 'Codex',
    binary: 'codex',
    versionEnv: 'AGENT_CODEX_VERSION',
    modelEnv: 'AGENT_CODEX_MODEL',
    providerEnvs: ['OPENAI_API_KEY', 'CODEX_HOME'],
    mode: 'exec-sandbox'
  },
  opencode: {
    displayName: 'OpenCode',
    binary: 'opencode',
    versionEnv: 'AGENT_OPENCODE_VERSION',
    modelEnv: 'AGENT_OPENCODE_MODEL',
    providerEnvs: ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'],
    mode: 'standalone'
  }
};

const OPENCODE_PROVIDER_KEY_ENV = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  google: 'GEMINI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  'google-ai': 'GOOGLE_GENERATIVE_AI_API_KEY'
};

function defaultCommandRunner(command, args, options = {}) {
  try {
    const stdout = execFileSync(command, args, {
      encoding: 'utf8',
      timeout: options.timeoutMs || 10000,
      env: options.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { ok: true, code: 0, stdout: String(stdout).trim(), stderr: '' };
  } catch (error) {
    return {
      ok: false,
      code: error.status ?? 1,
      stdout: String(error.stdout || '').trim(),
      stderr: String(error.stderr || error.message || '').trim()
    };
  }
}

export function extractVersion(output) {
  const match = String(output || '').match(/(\d+\.\d+\.\d+)/);
  return match ? match[1] : null;
}

const ENFORCE_POSIX_MODES = process.platform !== 'win32';

function checkWorkerHome(env, runnerId, issues) {
  const workerHome = env.AGENT_WORKER_HOME || null;
  if (!workerHome) {
    issues.push('AGENT_WORKER_HOME is required for an isolated worker account/home');
    return { workerHome: null, isolated: false };
  }
  const resolved = path.resolve(workerHome);
  const userHome = path.resolve(os.homedir());
  if (resolved === userHome) {
    issues.push('AGENT_WORKER_HOME must not be the interactive user home');
    return { workerHome: resolved, isolated: false };
  }
  if (env.AGENT_WORKER_ROOT) {
    const root = path.resolve(env.AGENT_WORKER_ROOT);
    if (!resolved.startsWith(`${root}${path.sep}`) && resolved !== root) {
      issues.push('AGENT_WORKER_HOME must live under AGENT_WORKER_ROOT');
      return { workerHome: resolved, isolated: false };
    }
  }
  let mode = null;
  if (fs.existsSync(resolved)) {
    try {
      const stat = fs.statSync(resolved);
      mode = stat.mode & 0o777;
      if (!stat.isDirectory()) {
        issues.push('AGENT_WORKER_HOME must be a directory');
        return { workerHome: resolved, isolated: false };
      }
      if (ENFORCE_POSIX_MODES && (mode & 0o077) !== 0) {
        issues.push('AGENT_WORKER_HOME must not be accessible by group/other (chmod 700)');
        return { workerHome: resolved, isolated: false, mode };
      }
    } catch (error) {
      issues.push(`AGENT_WORKER_HOME is not readable: ${error.message}`);
      return { workerHome: resolved, isolated: false };
    }
  }
  return { workerHome: resolved, isolated: true, mode };
}

function checkWorkspaceRoot(env, issues) {
  const workspaceRoot = env.AGENT_WORKSPACE_ROOT || null;
  if (!workspaceRoot) {
    issues.push('AGENT_WORKSPACE_ROOT is required for disposable checkouts');
    return { workspaceRoot: null, isolated: false };
  }
  const resolved = path.resolve(workspaceRoot);
  if (env.AGENT_WORKER_ROOT && !resolved.startsWith(`${path.resolve(env.AGENT_WORKER_ROOT)}${path.sep}`)) {
    issues.push('AGENT_WORKSPACE_ROOT must live under AGENT_WORKER_ROOT');
    return { workspaceRoot: resolved, isolated: false };
  }
  let isDirectory = false;
  let mode = null;
  if (fs.existsSync(resolved)) {
    try {
      const stat = fs.statSync(resolved);
      isDirectory = stat.isDirectory();
      mode = stat.mode & 0o777;
      if (!isDirectory) issues.push('AGENT_WORKSPACE_ROOT must be a directory');
      if (isDirectory && ENFORCE_POSIX_MODES && (mode & 0o077) !== 0) {
        issues.push('AGENT_WORKSPACE_ROOT must not be accessible by group/other (chmod 700)');
      }
    } catch (error) {
      issues.push(`AGENT_WORKSPACE_ROOT is not readable: ${error.message}`);
    }
  } else {
    // It may be created by the worker on demand, but must be under the worker root.
    if (!env.AGENT_WORKER_ROOT) issues.push('AGENT_WORKSPACE_ROOT does not exist');
  }
  return { workspaceRoot: resolved, isolated: isDirectory && (!ENFORCE_POSIX_MODES || (mode !== null && (mode & 0o077) === 0)) };
}

function checkRunnerProvider(runnerId, env, issues) {
  const spec = RUNNER_SPECS[runnerId];
  const model = env[spec.modelEnv];
  if (!model || !String(model).trim()) {
    issues.push(`${spec.modelEnv} must explicitly approve a model for ${spec.displayName}`);
  }
  if (runnerId === 'claude_code') {
    if (!env.ANTHROPIC_API_KEY && !env.AGENT_CLAUDE_API_KEY_HELPER) {
      issues.push('Claude bare mode requires ANTHROPIC_API_KEY (or explicit apiKeyHelper); subscription login is not used');
    }
    const allowedTools = env.AGENT_CLAUDE_ALLOWED_TOOLS;
    if (!allowedTools || !String(allowedTools).trim()) {
      issues.push('AGENT_CLAUDE_ALLOWED_TOOLS must list explicit allowed tools');
    }
    if (String(allowedTools || '').includes('--dangerously-skip-permissions')) {
      issues.push('Claude permission bypass is not allowed for workers');
    }
    if (!env.AGENT_CLAUDE_NETWORK_POLICY) {
      issues.push('AGENT_CLAUDE_NETWORK_POLICY must document the approved network boundary');
    }
  } else if (runnerId === 'codex') {
    const sandbox = env.AGENT_CODEX_SANDBOX || 'workspace-write';
    if (!['read-only', 'workspace-write'].includes(sandbox)) {
      issues.push('Codex sandbox must be read-only or workspace-write; danger-full-access is rejected');
    }
    if (!env.CODEX_HOME && !env.OPENAI_API_KEY) {
      issues.push('Codex requires a dedicated CODEX_HOME or OPENAI_API_KEY provider configuration');
    }
    if (env.CODEX_HOME) {
      const resolved = path.resolve(env.CODEX_HOME);
      if (env.AGENT_WORKER_ROOT && !resolved.startsWith(`${path.resolve(env.AGENT_WORKER_ROOT)}${path.sep}`)) {
        issues.push('CODEX_HOME must be isolated under AGENT_WORKER_ROOT');
      }
    }
  } else if (runnerId === 'opencode') {
    if (!String(model || '').includes('/')) {
      issues.push('AGENT_OPENCODE_MODEL must use an explicit provider/model identifier');
    } else {
      const provider = String(model).split('/')[0].toLowerCase();
      const providerKeyEnv = OPENCODE_PROVIDER_KEY_ENV[provider];
      if (providerKeyEnv && !env[providerKeyEnv]) {
        issues.push(`OpenCode provider ${provider} requires ${providerKeyEnv}`);
      }
    }
    if (env.AGENT_OPENCODE_STANDALONE !== 'true') {
      issues.push('AGENT_OPENCODE_STANDALONE=true is required so the worker does not use the shared service or personal sessions');
    }
    if (!env.OPENCODE_CONFIG_DIR && !env.AGENT_OPENCODE_CONFIG_DIR) {
      issues.push('OPENCODE_CONFIG_DIR (dedicated worker config) is required for OpenCode isolation');
    } else {
      const configDir = path.resolve(env.OPENCODE_CONFIG_DIR || env.AGENT_OPENCODE_CONFIG_DIR);
      if (env.AGENT_WORKER_ROOT && !configDir.startsWith(`${path.resolve(env.AGENT_WORKER_ROOT)}${path.sep}`)) {
        issues.push('OPENCODE_CONFIG_DIR must be isolated under AGENT_WORKER_ROOT');
      }
    }
  }
}

export function runOperatorPreflight({
  env = process.env,
  commandRunner = defaultCommandRunner,
  runners = Object.keys(RUNNER_SPECS)
} = {}) {
  const globalIssues = [];
  const workerHome = checkWorkerHome(env, 'shared', globalIssues);
  const workspaceRoot = checkWorkspaceRoot(env, globalIssues);
  const results = {};

  for (const runnerId of runners) {
    const spec = RUNNER_SPECS[runnerId];
    const issues = [...globalIssues];
    const pinnedVersion = env[spec.versionEnv] || null;
    if (!pinnedVersion) {
      issues.push(`${spec.versionEnv} must pin a tested CLI version`);
    }
    const binary = env[`${spec.versionEnv.replace(/_VERSION$/, '')}_BIN`] || spec.binary;
    const versionResult = commandRunner(binary, ['--version'], { env, timeoutMs: 10000 });
    const installedVersion = versionResult.ok ? extractVersion(versionResult.stdout) : null;
    if (!versionResult.ok) {
      issues.push(`${spec.displayName} CLI not available (${binary} --version failed)`);
    } else if (!installedVersion) {
      issues.push(`${spec.displayName} CLI returned an unrecognized version string`);
    } else if (pinnedVersion && installedVersion !== pinnedVersion) {
      issues.push(`${spec.displayName} version ${installedVersion} does not match pinned ${pinnedVersion}`);
    }

    checkRunnerProvider(runnerId, env, issues);

    results[runnerId] = {
      runnerId,
      displayName: spec.displayName,
      binary,
      version: installedVersion || pinnedVersion || null,
      pinnedVersion,
      configured: Boolean(pinnedVersion) && versionResult.ok,
      ready: issues.length === 0,
      issues,
      workerHome: workerHome.workerHome,
      workspaceRoot: workspaceRoot.workspaceRoot
    };
  }

  const sandboxEnabled = env.AGENT_SANDBOX_ENABLED === 'true';
  const sandboxBackend = sandboxEnabled ? (env.AGENT_SANDBOX_BACKEND || 'sandbox-exec') : 'none';
  if (sandboxEnabled && sandboxBackend === 'sandbox-exec' && !fs.existsSync('/usr/bin/sandbox-exec')) {
    globalIssues.push('AGENT_SANDBOX_ENABLED=true with sandbox-exec backend but /usr/bin/sandbox-exec is not available');
  }

  return {
    ok: Object.values(results).every(result => result.ready),
    generatedAt: new Date().toISOString(),
    workerIsolation: {
      workerHome: workerHome.workerHome,
      workspaceRoot: workspaceRoot.workspaceRoot,
      isolated: workerHome.isolated && workspaceRoot.isolated,
      sandbox: { enabled: sandboxEnabled, backend: sandboxBackend },
      issues: globalIssues
    },
    runners: results
  };
}

/**
 * Publishes preflight results into the runner registry. Reasons never include
 * credential values.
 */
export function applyPreflightReport(report) {
  for (const runner of Object.values(report.runners || {})) {
    setRunnerReadiness(runner.runnerId, {
      configured: runner.configured,
      ready: runner.ready,
      version: runner.version,
      reason: runner.ready ? null : (runner.issues[0] || 'Runner preflight failed')
    });
  }
  return report;
}

export { RUNNER_SPECS };
