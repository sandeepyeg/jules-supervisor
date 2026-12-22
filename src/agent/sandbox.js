import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

function realOrResolve(target) {
  if (!target) return null;
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function sbplString(value) {
  return JSON.stringify(String(value));
}

export function isSandboxEnabled(env = process.env) {
  return env.AGENT_SANDBOX_ENABLED === 'true';
}

export function getSandboxBackend(env = process.env) {
  if (!isSandboxEnabled(env)) return 'none';
  return env.AGENT_SANDBOX_BACKEND || 'sandbox-exec';
}

/**
 * Builds a macOS sandbox-exec profile for a worker boundary.
 *
 * Default policy allows normal process/system operation, then denies reads for
 * the operator home and temp directories (where sibling repos/host files often
 * live), and re-allows only the worker root plus explicit runtime/CLI paths.
 * Writes are denied globally and re-allowed only inside the worker root.
 * Later matching rules override earlier ones in macOS Sandbox profiles.
 */
export function buildMacSandboxProfile({
  workerRoot,
  extraReadPaths = [],
  extraWritePaths = [],
  verification = false
}) {
  const realWorkerRoot = realOrResolve(workerRoot);
  if (!realWorkerRoot) {
    throw new Error('workerRoot is required for macOS sandbox profile');
  }
  const home = realOrResolve(os.homedir());
  const tempPaths = [...new Set([realOrResolve(os.tmpdir()), '/private/var/folders', '/private/tmp', '/tmp'].filter(Boolean))];
  const readAllow = [...new Set([
    realWorkerRoot,
    ...(extraReadPaths || []).map(realOrResolve).filter(Boolean)
  ].filter(Boolean))];
  const writeAllow = [...new Set([
    realWorkerRoot,
    ...(extraWritePaths || []).map(realOrResolve).filter(Boolean),
    '/dev/null',
    '/dev/stdout',
    '/dev/stderr'
  ].filter(Boolean))];

  const lines = [
    '(version 1)',
    '(allow default)',
    ...(verification ? [
      '(deny network*)',
      `(deny file-read* (subpath ${sbplString(path.dirname(realWorkerRoot))}))`
    ] : []),
    `(deny file-read* (subpath ${sbplString(home)}))`,
    ...tempPaths.map(tempPath => `(deny file-read* (subpath ${sbplString(tempPath)}))`),
    `(allow file-read* ${readAllow.map(item => `(subpath ${sbplString(item)})`).join(' ')})`,
    // Allow path traversal/metadata checks needed by CLIs while content reads
    // outside the allowed roots remain denied.
    '(allow file-read-metadata)',
    '(deny file-write* (subpath "/"))',
    `(allow file-write* ${writeAllow.map(item => item.startsWith('/dev/') ? `(literal ${sbplString(item)})` : `(subpath ${sbplString(item)})`).join(' ')})`
  ];
  return lines.join('\n');
}

export function resolveExecutable(command, env = process.env) {
  if (!command) return command;
  const hasSeparator = command.includes('/') || command.includes(path.sep);
  if (hasSeparator) {
    return realOrResolve(path.resolve(command));
  }
  const pathDirs = String(env.PATH || process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return realOrResolve(candidate);
    } catch {
      // continue searching PATH
    }
  }
  return command;
}

export function commandReadPaths(command, env = process.env) {
  if (!command) return [];
  const paths = new Set();
  const resolvedCommand = resolveExecutable(command, env);
  const realCommand = realOrResolve(resolvedCommand);
  if (realCommand) {
    paths.add(realCommand);
    paths.add(path.dirname(realCommand));
    // Add likely package/install roots for node-based CLIs without granting home.
    const parts = realCommand.split(path.sep);
    if (realCommand.includes(`${path.sep}node_modules${path.sep}`)) {
      const idx = parts.indexOf('node_modules');
      paths.add(parts.slice(0, idx + 3).join(path.sep) || path.sep);
    }
    if (realCommand.includes(`${path.sep}releases${path.sep}`)) {
      const idx = parts.indexOf('releases');
      paths.add(parts.slice(0, idx + 2).join(path.sep) || path.sep);
    }
  }
  const nodeReal = realOrResolve(process.execPath);
  if (nodeReal) {
    paths.add(nodeReal);
    paths.add(path.dirname(nodeReal));
    // Node installation root (…/installation/bin/node → …/installation)
    paths.add(path.dirname(path.dirname(nodeReal)));
  }
  return [...paths];
}

export function wrapCommandWithSandbox({
  command,
  args = [],
  env = process.env,
  workerRoot,
  extraReadPaths = [],
  verification = false,
  spawnSyncImpl = spawnSync
}) {
  const backend = getSandboxBackend(env);
  if (backend === 'none') {
    return { command, args, sandboxed: false, backend };
  }
  if (backend !== 'sandbox-exec') {
    throw new Error(`Unsupported AGENT_SANDBOX_BACKEND: ${backend}`);
  }
  const resolvedWorkerRoot = workerRoot || env.AGENT_WORKER_ROOT || (env.AGENT_WORKER_HOME ? path.dirname(env.AGENT_WORKER_HOME) : null);
  if (!resolvedWorkerRoot) {
    throw new Error('AGENT_WORKER_ROOT is required when AGENT_SANDBOX_ENABLED=true');
  }
  const sandboxCheck = spawnSyncImpl('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'], {
    encoding: 'utf8'
  });
  if (sandboxCheck.status !== 0) {
    throw new Error('macOS sandbox-exec is not available; use a dedicated worker account/container or disable AGENT_SANDBOX_ENABLED');
  }
  const envReadPaths = String(env.AGENT_SANDBOX_READ_PATHS || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  const resolvedCommand = resolveExecutable(command, env);
  const profile = buildMacSandboxProfile({
    workerRoot: resolvedWorkerRoot,
    extraReadPaths: [...commandReadPaths(resolvedCommand, env), ...(verification ? [] : envReadPaths), ...extraReadPaths],
    verification
  });
  return {
    command: '/usr/bin/sandbox-exec',
    args: ['-p', profile, resolvedCommand, ...args],
    sandboxed: true,
    backend
  };
}
