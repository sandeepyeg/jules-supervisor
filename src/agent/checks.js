import { runCliProcess } from './cliProcess.js';
import { isSandboxEnabled } from './sandbox.js';
import { buildWorkerEnv } from './workspace.js';
import { checkOpenApiResponseFixtures } from './openapiContractCheck.js';
import { getCheckProfileDefinition } from './checkProfiles.js';

const MAX_LOG_CHARS = 4000;

function truncateLog(stdout, stderr) {
  const combined = [stdout, stderr].filter(Boolean).join('\n');
  if (combined.length <= MAX_LOG_CHARS) return combined || null;
  return `${combined.slice(0, MAX_LOG_CHARS)}\n...[truncated ${combined.length - MAX_LOG_CHARS} chars]`;
}

export async function runCommandCheck({
  command,
  args = [],
  cwd,
  env = process.env,
  timeoutMs = 120000,
  signal = null
}) {
  const started = Date.now();
  const sandboxed = isSandboxEnabled(env);
  const automatedTest = process.env.NODE_ENV === 'test' && process.env.JULES_SUPERVISOR_TEST === '1';
  if (!sandboxed && !automatedTest) {
    return {
      status: 'error', exitCode: null, durationMs: 0,
      logExcerpt: 'Command verification requires AGENT_SANDBOX_ENABLED=true.'
    };
  }

  let stdout = '';
  const childEnv = buildWorkerEnv({ baseEnv: env, workerHome: cwd });
  childEnv.TMPDIR = cwd;
  // A checkout can change the code invoked by a test command. Run it without
  // credentials, outside network access, and with only this checkout writable.
  try {
    const result = await runCliProcess({
      command, args, cwd, timeoutMs, env: childEnv, signal,
      sandbox: sandboxed ? { env, workerRoot: cwd, verification: true } : null,
      onStdoutLine: line => { stdout = (stdout + line + '\n').slice(-20000); }
    });
    return {
      status: result.error ? 'error' : result.code === 0 && !result.timedOut && !result.aborted ? 'passed' : 'failed',
      exitCode: result.timedOut ? 124 : result.code,
      durationMs: Date.now() - started,
      logExcerpt: truncateLog(stdout, result.error?.message || result.stderr)
    };
  } catch (error) {
    return { status: 'error', exitCode: null, durationMs: Date.now() - started, logExcerpt: error.message };
  }
}

export async function runCheckDefinition(check, {
  workspace,
  env = process.env,
  signal = null
}) {
  if (check.type === 'openapi') {
    if (signal?.aborted) {
      return {
        checkKey: check.checkKey,
        required: check.required,
        status: 'error',
        exitCode: null,
        logExcerpt: 'Verification cancelled before OpenAPI check',
        durationMs: 0
      };
    }
    const started = Date.now();
    const result = checkOpenApiResponseFixtures({
      specPath: check.specPath,
      fixturePaths: check.fixtures,
      cwd: workspace
    });
    const durationMs = Date.now() - started;
    return {
      checkKey: check.checkKey,
      required: check.required,
      status: result.ok ? 'passed' : 'failed',
      exitCode: result.ok ? 0 : 1,
      logExcerpt: result.ok
        ? `Validated ${result.checkedResponses} response fixture(s) against ${check.specPath}`
        : truncateLog(result.errors.join('\n'), ''),
      durationMs
    };
  }

  const result = await runCommandCheck({
    command: check.command,
    args: check.args,
    cwd: workspace,
    env,
    timeoutMs: check.timeoutMs,
    signal
  });
  return {
    checkKey: check.checkKey,
    required: check.required,
    ...result
  };
}

export async function runCheckProfile({
  profile,
  workspace,
  candidateRevision = null,
  candidatePatchDigest = null,
  profileDefinition = null,
  env = process.env
}) {
  if (!candidateRevision && !candidatePatchDigest) {
    throw new Error('Check profile execution requires candidate revision or patch digest');
  }
  const definition = profileDefinition
    ? getCheckProfileDefinition(profile, { env, overrides: { [`${profile.id}@${profile.version}`]: profileDefinition } })
    : getCheckProfileDefinition(profile, { env });

  const results = [];
  for (const check of definition.checks) {
    const result = await runCheckDefinition(check, { workspace, env });
    results.push({
      ...result,
      required: check.required !== false,
      candidateRevision,
      candidatePatchDigest
    });
  }
  return {
    profile: { id: definition.id, version: definition.version },
    checks: results
  };
}
