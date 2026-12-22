import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile, execFileSync } from 'child_process';

export class WorkspaceError extends Error {
  constructor(message, code = 'WORKSPACE_ERROR') {
    super(message);
    this.name = 'WorkspaceError';
    this.code = code;
    this.statusCode = 500;
  }
}

const SAFE_ENV_KEYS = ['PATH', 'LANG', 'LC_ALL', 'TERM', 'TZ', 'TMPDIR', 'TEMP', 'TMP'];

/**
 * Builds a minimal worker environment. Host secrets and git write credentials
 * are not inherited; only explicit provider variables are passed through.
 */
export function buildWorkerEnv({
  baseEnv = process.env,
  providerEnv = {},
  workerHome = null
} = {}) {
  const env = {};
  for (const key of SAFE_ENV_KEYS) {
    if (baseEnv[key] !== undefined) env[key] = baseEnv[key];
  }
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_ASKPASS = '/bin/false';
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  if (workerHome) {
    const resolvedWorkerHome = path.resolve(workerHome);
    const tempDir = path.join(resolvedWorkerHome, 'tmp');
    try {
      fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
    } catch {
      // buildWorkerEnv may be used for pure config inspection with non-writable homes
    }
    env.HOME = resolvedWorkerHome;
    env.TMPDIR = tempDir;
    env.TEMP = tempDir;
    env.TMP = tempDir;
    env.XDG_CACHE_HOME = path.join(resolvedWorkerHome, '.cache');
    env.XDG_CONFIG_HOME = path.join(resolvedWorkerHome, '.config');
    env.XDG_DATA_HOME = path.join(resolvedWorkerHome, '.local', 'share');
    env.XDG_STATE_HOME = path.join(resolvedWorkerHome, '.local', 'state');
  }
  for (const [key, value] of Object.entries(providerEnv || {})) {
    if (value !== undefined && value !== null) env[key] = String(value);
  }
  return env;
}

function sanitizeRunId(runId) {
  const cleaned = String(runId ?? 'run').replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.slice(0, 64) || 'run';
}

function defaultGitEnv(baseEnv) {
  return buildWorkerEnv({ baseEnv });
}

export function runGit(args, { cwd, env = defaultGitEnv(process.env), allowFailure = false } = {}) {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 50 * 1024 * 1024
    });
    return {
      ok: true,
      stdout,
      stdoutTrimmed: stdout.trim(),
      stderr: '',
      code: 0
    };
  } catch (error) {
    const result = {
      ok: false,
      stdout: String(error.stdout || ''),
      stdoutTrimmed: String(error.stdout || '').trim(),
      stderr: String(error.stderr || error.message || '').trim(),
      code: error.status ?? 1
    };
    if (allowFailure) return result;
    throw new WorkspaceError(
      `git ${args.join(' ')} failed: ${result.stderr || result.stdoutTrimmed || 'unknown error'}`,
      'GIT_COMMAND_FAILED'
    );
  }
}

export function runGitAsync(args, { cwd, env = defaultGitEnv(process.env), allowFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
      windowsHide: true
    }, (error, stdout = '', stderr = '') => {
      if (!error) {
        const out = String(stdout);
        resolve({
          ok: true,
          stdout: out,
          stdoutTrimmed: out.trim(),
          stderr: '',
          code: 0
        });
        return;
      }
      const result = {
        ok: false,
        stdout: String(error.stdout ?? stdout ?? ''),
        stdoutTrimmed: String(error.stdout ?? stdout ?? '').trim(),
        stderr: String(error.stderr ?? stderr ?? error.message ?? '').trim(),
        code: error.code ?? error.status ?? 1
      };
      if (allowFailure) {
        resolve(result);
        return;
      }
      reject(new WorkspaceError(
        `git ${args.join(' ')} failed: ${result.stderr || result.stdoutTrimmed || 'unknown error'}`,
        'GIT_COMMAND_FAILED'
      ));
    });
  });
}

async function execGitAsync(args, options = {}) {
  return await runGitAsync(args, options);
}

/**
 * Creates a disposable checkout under an isolated worker root, detached at the
 * requested base commit, with the origin remote removed so it cannot push.
 */
export function prepareDisposableWorkspace({
  sourceRepoPath,
  baseCommit,
  workspaceRoot = process.env.AGENT_WORKSPACE_ROOT || path.join(os.tmpdir(), 'agent-supervisor-workspaces'),
  runId,
  env = process.env
}) {
  if (!sourceRepoPath || !path.isAbsolute(sourceRepoPath)) {
    throw new WorkspaceError('sourceRepoPath must be an absolute path', 'INVALID_SOURCE_REPO');
  }
  if (!fs.existsSync(sourceRepoPath)) {
    throw new WorkspaceError(`sourceRepoPath does not exist: ${sourceRepoPath}`, 'SOURCE_REPO_MISSING');
  }
  if (typeof baseCommit !== 'string' || !/^[0-9a-fA-F]{7,40}$/.test(baseCommit)) {
    throw new WorkspaceError('baseCommit must be a 7-40 character hex SHA', 'INVALID_BASE_COMMIT');
  }

  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedRepo = path.resolve(sourceRepoPath);
  if (resolvedRoot === resolvedRepo || resolvedRoot.startsWith(`${resolvedRepo}${path.sep}`)) {
    throw new WorkspaceError('workspaceRoot must be outside the source repository', 'WORKSPACE_NOT_ISOLATED');
  }

  fs.mkdirSync(resolvedRoot, { recursive: true, mode: 0o700 });
  fs.chmodSync(resolvedRoot, 0o700);

  const parent = fs.mkdtempSync(path.join(resolvedRoot, `run-${sanitizeRunId(runId)}-`));
  fs.chmodSync(parent, 0o700);
  const workspacePath = path.join(parent, 'repo');
  const gitEnv = defaultGitEnv(env);

  let head = null;
  try {
    runGit(['clone', '--no-hardlinks', '--no-checkout', resolvedRepo, workspacePath], { env: gitEnv });
    runGit(['checkout', '--detach', baseCommit], { cwd: workspacePath, env: gitEnv });
    head = runGit(['rev-parse', 'HEAD'], { cwd: workspacePath, env: gitEnv }).stdoutTrimmed.toLowerCase();
    if (!head.startsWith(baseCommit.toLowerCase())) {
      throw new WorkspaceError(
        `checkout is at ${head}, expected base commit ${baseCommit}`,
        'BASE_COMMIT_MISMATCH'
      );
    }
    runGit(['remote', 'remove', 'origin'], { cwd: workspacePath, env: gitEnv, allowFailure: true });
    runGit(['config', 'user.name', 'Agent Supervisor Worker'], { cwd: workspacePath, env: gitEnv });
    runGit(['config', 'user.email', 'worker@agent-supervisor.invalid'], { cwd: workspacePath, env: gitEnv });
    runGit(['config', 'commit.gpgsign', 'false'], { cwd: workspacePath, env: gitEnv });
    runGit(['config', 'core.hooksPath', '/dev/null'], { cwd: workspacePath, env: gitEnv });
  } catch (error) {
    try {
      fs.rmSync(parent, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
    throw error;
  }

  return {
    path: workspacePath,
    root: parent,
    baseCommit: head,
    runId,
    cleanup() {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  };
}

/**
 * Async disposable checkout used during verification so Node's event loop can
 * keep lease renewal timers alive while git commands run.
 */
export async function prepareDisposableWorkspaceAsync({
  sourceRepoPath,
  baseCommit,
  workspaceRoot = process.env.AGENT_WORKSPACE_ROOT || path.join(os.tmpdir(), 'agent-supervisor-workspaces'),
  runId,
  env = process.env
}) {
  if (!sourceRepoPath || !path.isAbsolute(sourceRepoPath)) {
    throw new WorkspaceError('sourceRepoPath must be an absolute path', 'INVALID_SOURCE_REPO');
  }
  if (!fs.existsSync(sourceRepoPath)) {
    throw new WorkspaceError(`sourceRepoPath does not exist: ${sourceRepoPath}`, 'SOURCE_REPO_MISSING');
  }
  if (typeof baseCommit !== 'string' || !/^[0-9a-fA-F]{7,40}$/.test(baseCommit)) {
    throw new WorkspaceError('baseCommit must be a 7-40 character hex SHA', 'INVALID_BASE_COMMIT');
  }
  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedRepo = path.resolve(sourceRepoPath);
  if (resolvedRoot === resolvedRepo || resolvedRoot.startsWith(`${resolvedRepo}${path.sep}`)) {
    throw new WorkspaceError('workspaceRoot must be outside the source repository', 'WORKSPACE_NOT_ISOLATED');
  }
  fs.mkdirSync(resolvedRoot, { recursive: true, mode: 0o700 });
  fs.chmodSync(resolvedRoot, 0o700);

  const parent = fs.mkdtempSync(path.join(resolvedRoot, `run-${sanitizeRunId(runId)}-`));
  fs.chmodSync(parent, 0o700);
  const workspacePath = path.join(parent, 'repo');
  const gitEnv = defaultGitEnv(env);

  let head = null;
  try {
    await execGitAsync(['clone', '--no-hardlinks', '--no-checkout', resolvedRepo, workspacePath], { env: gitEnv });
    await execGitAsync(['checkout', '--detach', baseCommit], { cwd: workspacePath, env: gitEnv });
    head = (await execGitAsync(['rev-parse', 'HEAD'], { cwd: workspacePath, env: gitEnv })).stdoutTrimmed.toLowerCase();
    if (!head.startsWith(baseCommit.toLowerCase())) {
      throw new WorkspaceError(
        `checkout is at ${head}, expected base commit ${baseCommit}`,
        'BASE_COMMIT_MISMATCH'
      );
    }
    await execGitAsync(['remote', 'remove', 'origin'], { cwd: workspacePath, env: gitEnv, allowFailure: true });
    await execGitAsync(['config', 'user.name', 'Agent Supervisor Worker'], { cwd: workspacePath, env: gitEnv });
    await execGitAsync(['config', 'user.email', 'worker@agent-supervisor.invalid'], { cwd: workspacePath, env: gitEnv });
    await execGitAsync(['config', 'commit.gpgsign', 'false'], { cwd: workspacePath, env: gitEnv });
    await execGitAsync(['config', 'core.hooksPath', '/dev/null'], { cwd: workspacePath, env: gitEnv });
  } catch (error) {
    try { fs.rmSync(parent, { recursive: true, force: true }); } catch { /* ignore cleanup */ }
    throw error;
  }

  return {
    path: workspacePath,
    root: parent,
    baseCommit: head,
    runId,
    cleanup() {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  };
}

/**
 * Async patch collection used during verification so lease renewal can run
 * while git diff/status commands execute.
 */
export async function collectWorkspaceChangeAsync(workspace, { baseCommit, env = process.env } = {}) {
  const gitEnv = defaultGitEnv(env);
  await execGitAsync(['add', '-A'], { cwd: workspace, env: gitEnv });
  const base = baseCommit
    || (await execGitAsync(['rev-parse', 'HEAD'], { cwd: workspace, env: gitEnv })).stdoutTrimmed;
  const diff = await execGitAsync(['diff', '--cached', '--binary', base], { cwd: workspace, env: gitEnv });
  const patchText = diff.stdout;
  const patchDigest = patchText.length > 0 ? computePatchDigest(patchText) : null;
  const nameStatus = await execGitAsync(['diff', '--cached', '--name-only', '--no-renames', '-z', base], { cwd: workspace, env: gitEnv });
  const changedFiles = nameStatus.stdout ? nameStatus.stdout.split('\0').filter(Boolean) : [];
  const head = (await execGitAsync(['rev-parse', 'HEAD'], { cwd: workspace, env: gitEnv })).stdoutTrimmed;
  const resultRevision = head && head.toLowerCase() !== String(base).toLowerCase() ? head.toLowerCase() : null;
  return { patchText, patchDigest, changedFiles, resultRevision };
}

/**
 * Async fresh verification checkout with candidate patch applied.
 */
export async function prepareVerificationWorkspaceAsync({
  sourceRepoPath,
  baseCommit,
  patchText = null,
  workspaceRoot,
  runId,
  env = process.env
}) {
  const workspace = await prepareDisposableWorkspaceAsync({
    sourceRepoPath,
    baseCommit,
    workspaceRoot,
    runId,
    env
  });
  try {
    const applied = applyPatchToWorkspace(workspace.path, patchText, { env });
    return { ...workspace, patchApplied: applied.applied };
  } catch (error) {
    workspace.cleanup();
    throw error;
  }
}

/**
 * Collects the candidate patch and digest from a disposable checkout. All
 * changes (including untracked files) are staged into the index for diffing.
 */
export function collectWorkspaceChange(workspace, { baseCommit, env = process.env } = {}) {
  const gitEnv = defaultGitEnv(env);
  // Staging and diff errors must be explicit: an empty patch must never hide a
  // failed staging/diff operation.
  runGit(['add', '-A'], { cwd: workspace, env: gitEnv });
  const base = baseCommit
    || runGit(['rev-parse', 'HEAD'], { cwd: workspace, env: gitEnv }).stdoutTrimmed;
  const diff = runGit(['diff', '--cached', '--binary', base], { cwd: workspace, env: gitEnv });
  // Preserve exact diff bytes (trailing newlines and blank context lines are
  // significant for git apply and for the candidate artifact digest).
  const patchText = diff.stdout;
  const patchDigest = patchText.length > 0
    ? computePatchDigest(patchText)
    : null;
  const nameStatus = runGit(['diff', '--cached', '--name-only', '--no-renames', '-z', base], { cwd: workspace, env: gitEnv });
  const changedFiles = nameStatus.stdout
    ? nameStatus.stdout.split('\0').filter(Boolean)
    : [];
  const head = runGit(['rev-parse', 'HEAD'], { cwd: workspace, env: gitEnv }).stdoutTrimmed;
  const resultRevision = head && head.toLowerCase() !== String(base).toLowerCase()
    ? head.toLowerCase()
    : null;
  return { patchText, patchDigest, changedFiles, resultRevision };
}

export function computePatchDigest(patchText) {
  return `sha256:${crypto.createHash('sha256').update(patchText || '').digest('hex')}`;
}

export function applyPatchToWorkspace(workspace, patchText, { env = process.env } = {}) {
  if (!patchText || !String(patchText).trim()) {
    return { applied: false };
  }
  const patchFile = path.join(path.dirname(workspace), `.agent-supervisor-${Date.now()}-${Math.random().toString(16).slice(2)}.patch`);
  try {
    fs.writeFileSync(patchFile, patchText, { mode: 0o600 });
    runGit(['apply', '--whitespace=nowarn', patchFile], {
      cwd: workspace,
      env: defaultGitEnv(env)
    });
    return { applied: true };
  } finally {
    try {
      fs.rmSync(patchFile, { force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

/**
 * Creates a fresh verification checkout at the base commit and applies the
 * candidate patch, independently from the runner's original workspace.
 */
export function prepareVerificationWorkspace({
  sourceRepoPath,
  baseCommit,
  patchText = null,
  workspaceRoot,
  runId,
  env = process.env
}) {
  const workspace = prepareDisposableWorkspace({
    sourceRepoPath,
    baseCommit,
    workspaceRoot,
    runId,
    env
  });
  try {
    const applied = applyPatchToWorkspace(workspace.path, patchText, { env });
    return { ...workspace, patchApplied: applied.applied };
  } catch (error) {
    workspace.cleanup();
    throw error;
  }
}
