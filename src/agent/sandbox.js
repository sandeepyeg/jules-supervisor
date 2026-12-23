import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { randomUUID } from 'node:crypto';

export const LINUX_CONTAINER_BACKEND = 'linux-container';

const CONTAINER_ENV_ALLOWLIST = [
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TZ',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'GIT_TERMINAL_PROMPT',
  'GIT_ASKPASS',
  'GIT_CONFIG_NOSYSTEM',
  'GIT_CONFIG_GLOBAL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_BASE_URL',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'CODEX_HOME',
  'OPENCODE_CONFIG_DIR',
  'OPENCODE_CONFIG'
];

const DOCKER_CLIENT_ENV_KEYS = [
  'DOCKER_HOST',
  'DOCKER_CONFIG',
  'DOCKER_CONTEXT',
  'DOCKER_TLS_VERIFY',
  'DOCKER_CERT_PATH'
];

const RESERVED_CONTAINER_ENV_KEYS = new Set([
  'PATH',
  'PWD',
  'HOME',
  'DOCKER_HOST',
  'DOCKER_CONFIG',
  'DOCKER_CONTEXT',
  'DOCKER_TLS_VERIFY',
  'DOCKER_CERT_PATH',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'PORTAL_SECRET',
  'SSH_AUTH_SOCK',
  'JULES_API_KEY'
]);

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

function isPathWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function assertSafeMountPath(mountPath) {
  if (mountPath === path.parse(mountPath).root) {
    throw new Error('Sandbox mount paths must not be the filesystem root');
  }
  if (/[,\r\n]/.test(mountPath)) {
    throw new Error('Sandbox mount path contains unsupported characters for Docker --mount');
  }
}

function parsePassEnvKeys(env) {
  const raw = env.AGENT_SANDBOX_CONTAINER_PASS_ENV;
  if (!raw || !String(raw).trim()) return [];
  const keys = [];
  for (const item of String(raw).split(',')) {
    const key = item.trim();
    if (!key) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`AGENT_SANDBOX_CONTAINER_PASS_ENV contains an invalid environment name: ${key}`);
    }
    if (RESERVED_CONTAINER_ENV_KEYS.has(key) || key.startsWith('LD_') || key === 'NODE_OPTIONS') {
      throw new Error(`AGENT_SANDBOX_CONTAINER_PASS_ENV cannot forward reserved variable: ${key}`);
    }
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

export function isSandboxEnabled(env = process.env) {
  return env.AGENT_SANDBOX_ENABLED === 'true';
}

export function getSandboxBackend(env = process.env) {
  if (!isSandboxEnabled(env)) return 'none';
  return env.AGENT_SANDBOX_BACKEND || 'sandbox-exec';
}

/**
 * Validates non-secret configuration for the Linux container sandbox backend.
 * Runtime pulls are disabled by the wrapper (`--pull=never`); the image must
 * already be present locally and contain the Node runtime and pinned runner
 * CLI(s) being executed.
 */
export function getLinuxContainerConfig(env = process.env) {
  if (!isSandboxEnabled(env)) {
    throw new Error('AGENT_SANDBOX_ENABLED=true is required for linux-container sandbox');
  }
  if (getSandboxBackend(env) !== LINUX_CONTAINER_BACKEND) {
    throw new Error(`AGENT_SANDBOX_BACKEND must be ${LINUX_CONTAINER_BACKEND}`);
  }

  const rawImage = env.AGENT_SANDBOX_CONTAINER_IMAGE;
  if (typeof rawImage !== 'string' || !rawImage.trim()) {
    throw new Error('AGENT_SANDBOX_CONTAINER_IMAGE is required for linux-container sandbox');
  }
  const image = rawImage.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/@:-]*$/.test(image)) {
    throw new Error('AGENT_SANDBOX_CONTAINER_IMAGE must be a valid image reference');
  }

  const rawDockerBin = String(env.AGENT_SANDBOX_DOCKER_BIN || 'docker').trim();
  if (!rawDockerBin || /\s/.test(rawDockerBin) || rawDockerBin.startsWith('-')) {
    throw new Error('AGENT_SANDBOX_DOCKER_BIN must name a Docker CLI executable');
  }

  const rawNetwork = String(env.AGENT_SANDBOX_CONTAINER_NETWORK || 'bridge').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(rawNetwork)) {
    throw new Error('AGENT_SANDBOX_CONTAINER_NETWORK must be a valid Docker network name');
  }
  if (rawNetwork.toLowerCase() === 'host') {
    throw new Error('AGENT_SANDBOX_CONTAINER_NETWORK=host is not allowed for worker isolation');
  }

  return {
    image,
    dockerBin: rawDockerBin,
    runnerNetwork: rawNetwork,
    passEnvKeys: parsePassEnvKeys(env)
  };
}

/**
 * Adds host Docker client connection settings (not container worker env) to a
 * sanitized command environment. Only the allowlisted worker variables and
 * explicit provider variables are forwarded into the container via --env KEY.
 */
export function withDockerClientEnv(baseEnv = {}, supervisorEnv = {}) {
  const merged = { ...(baseEnv || {}) };
  for (const key of DOCKER_CLIENT_ENV_KEYS) {
    if ((merged[key] === undefined || merged[key] === '') && supervisorEnv?.[key] !== undefined) {
      merged[key] = supervisorEnv[key];
    }
  }
  return merged;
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

/**
 * Builds a Docker invocation that executes one command inside a short-lived,
 * read-only, capability-dropped Linux container. Host workspace paths are
 * bind-mounted at the same absolute paths so git/checkout paths stay
 * consistent; only the declared worker root (read-write) and explicit extra
 * read-only paths are visible. Verification runs with `--network none`.
 */
export function buildLinuxContainerSandboxSpec({
  command,
  args = [],
  cwd,
  env = process.env,
  commandEnv = {},
  workerRoot,
  extraReadPaths = [],
  extraWritablePaths = [],
  verification = false,
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  gid = typeof process.getgid === 'function' ? process.getgid() : null,
  containerName = null
} = {}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new Error('command is required for linux-container sandbox');
  }
  const config = getLinuxContainerConfig(env);
  if (!Number.isInteger(uid) || uid < 0 || !Number.isInteger(gid) || gid < 0) {
    throw new Error('linux-container sandbox requires numeric uid/gid');
  }
  if (!workerRoot) {
    throw new Error('workerRoot is required for linux-container sandbox');
  }
  if (!cwd) {
    throw new Error('cwd is required for linux-container sandbox');
  }

  const resolvedWorkerRoot = realOrResolve(workerRoot);
  let workerStat;
  try {
    workerStat = fs.statSync(resolvedWorkerRoot);
  } catch {
    throw new Error(`workerRoot does not exist for linux-container sandbox: ${resolvedWorkerRoot}`);
  }
  if (!workerStat.isDirectory()) {
    throw new Error('workerRoot must be a directory for linux-container sandbox');
  }
  assertSafeMountPath(resolvedWorkerRoot);

  const resolvedCwd = realOrResolve(cwd);
  let cwdStat;
  try {
    cwdStat = fs.statSync(resolvedCwd);
  } catch {
    throw new Error(`cwd does not exist for linux-container sandbox: ${resolvedCwd}`);
  }
  if (!cwdStat.isDirectory()) {
    throw new Error('cwd must be a directory for linux-container sandbox');
  }
  if (!isPathWithin(resolvedWorkerRoot, resolvedCwd)) {
    throw new Error('cwd must be inside workerRoot for linux-container sandbox');
  }

  const mounts = [{ source: resolvedWorkerRoot, target: resolvedWorkerRoot, readonly: false }];
  const seenMounts = new Set([resolvedWorkerRoot]);
  for (const rawPath of extraWritablePaths || []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const resolved = realOrResolve(rawPath.trim());
    if (!fs.existsSync(resolved)) {
      throw new Error(`Sandbox write path does not exist: ${rawPath.trim()}`);
    }
    assertSafeMountPath(resolved);
    if (seenMounts.has(resolved)) continue;
    if (isPathWithin(resolvedWorkerRoot, resolved)) continue;
    mounts.push({ source: resolved, target: resolved, readonly: false });
    seenMounts.add(resolved);
  }
  for (const rawPath of extraReadPaths || []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const resolved = realOrResolve(rawPath.trim());
    if (!fs.existsSync(resolved)) {
      throw new Error(`Sandbox read path does not exist: ${rawPath.trim()}`);
    }
    assertSafeMountPath(resolved);
    if (seenMounts.has(resolved)) continue;
    // A path already inside the read-write worker root is already visible.
    if (isPathWithin(resolvedWorkerRoot, resolved)) continue;
    mounts.push({ source: resolved, target: resolved, readonly: true });
    seenMounts.add(resolved);
  }

  const sourceEnv = commandEnv || {};
  const allowedEnvKeys = new Set([...CONTAINER_ENV_ALLOWLIST, ...config.passEnvKeys]);
  const envKeys = [];
  for (const key of CONTAINER_ENV_ALLOWLIST) {
    if (allowedEnvKeys.has(key) && sourceEnv[key] !== undefined && sourceEnv[key] !== null) {
      envKeys.push(key);
    }
  }
  for (const key of config.passEnvKeys) {
    if (!envKeys.includes(key) && sourceEnv[key] !== undefined && sourceEnv[key] !== null) {
      envKeys.push(key);
    }
  }

  const name = containerName
    ? String(containerName)
    : `agent-supervisor-sandbox-${process.pid}-${randomUUID().slice(0, 12)}`;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]+$/.test(name)) {
    throw new Error('Invalid linux-container sandbox container name');
  }

  const dockerArgs = [
    'run',
    '--rm',
    '--init',
    '--pull=never',
    '--name',
    name,
    '--user',
    `${uid}:${gid}`,
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=64m,mode=1777',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '256',
    '--network',
    verification ? 'none' : config.runnerNetwork,
    ...mounts.flatMap(mount => [
      '--mount',
      `type=bind,source=${mount.source},target=${mount.target}${mount.readonly ? ',readonly' : ''}`
    ]),
    '--workdir',
    resolvedCwd,
    ...envKeys.flatMap(key => ['--env', key]),
    config.image,
    command,
    ...(Array.isArray(args) ? args.map(String) : [])
  ];

  return {
    command: config.dockerBin,
    args: dockerArgs,
    dockerBin: config.dockerBin,
    containerName: name,
    image: config.image,
    network: verification ? 'none' : config.runnerNetwork,
    envKeys,
    mounts
  };
}

export function cleanupLinuxContainer({
  dockerBin = 'docker',
  containerName,
  env = process.env,
  spawnSyncImpl = spawnSync
} = {}) {
  if (!containerName) return false;
  try {
    const result = spawnSyncImpl(dockerBin, ['rm', '-f', String(containerName)], {
      env,
      encoding: 'utf8',
      stdio: 'ignore',
      timeout: 5000,
      windowsHide: true
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

export function wrapCommandWithSandbox({
  command,
  args = [],
  env = process.env,
  commandEnv = null,
  cwd = null,
  workerRoot,
  extraReadPaths = [],
  extraWritablePaths = [],
  verification = false,
  spawnSyncImpl = spawnSync,
  platform = process.platform,
  uid = undefined,
  gid = undefined,
  containerName = null
}) {
  const backend = getSandboxBackend(env);
  if (backend === 'none') {
    return { command, args, sandboxed: false, backend, cleanup: null };
  }
  if (backend === LINUX_CONTAINER_BACKEND) {
    if (platform !== 'linux') {
      throw new Error('AGENT_SANDBOX_BACKEND=linux-container requires a Linux worker host');
    }
    const resolvedWorkerRoot = workerRoot || env.AGENT_WORKER_ROOT || (env.AGENT_WORKER_HOME ? path.dirname(env.AGENT_WORKER_HOME) : null);
    if (!resolvedWorkerRoot) {
      throw new Error('AGENT_WORKER_ROOT is required when AGENT_SANDBOX_ENABLED=true');
    }
    const envReadPaths = String(env.AGENT_SANDBOX_READ_PATHS || '')
      .split(',')
      .map(item => item.trim())
      .filter(Boolean);
    const spec = buildLinuxContainerSandboxSpec({
      command,
      args,
      cwd: cwd || resolvedWorkerRoot,
      env,
      commandEnv: commandEnv || {},
      workerRoot: resolvedWorkerRoot,
      extraReadPaths: [...(verification ? [] : envReadPaths), ...(extraReadPaths || [])],
      extraWritablePaths: extraWritablePaths || [],
      verification,
      uid: uid ?? (typeof process.getuid === 'function' ? process.getuid() : null),
      gid: gid ?? (typeof process.getgid === 'function' ? process.getgid() : null),
      containerName
    });
    const cleanupEnv = withDockerClientEnv({
      PATH: env.PATH || process.env.PATH,
      HOME: env.HOME || process.env.HOME
    }, env);
    return {
      command: spec.command,
      args: spec.args,
      sandboxed: true,
      backend,
      containerName: spec.containerName,
      cleanup: () => cleanupLinuxContainer({
        dockerBin: spec.dockerBin,
        containerName: spec.containerName,
        env: cleanupEnv
      })
    };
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
    extraWritePaths: extraWritablePaths || [],
    verification
  });
  return {
    command: '/usr/bin/sandbox-exec',
    args: ['-p', profile, resolvedCommand, ...args],
    sandboxed: true,
    backend,
    cleanup: null
  };
}
