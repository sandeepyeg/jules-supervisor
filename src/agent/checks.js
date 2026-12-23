import fs from 'fs';
import path from 'path';
import { runCliProcess } from './cliProcess.js';
import { isSandboxEnabled } from './sandbox.js';
import { buildWorkerEnv } from './workspace.js';
import { checkOpenApiResponseFixtures } from './openapiContractCheck.js';
import { getCheckProfileDefinition, computeCheckDefinitionDigest } from './checkProfiles.js';
import { buildBehaviorProbeCommand } from './behaviorCheck.js';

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
  const scratchRoot = fs.mkdtempSync(path.join(path.dirname(cwd), '.agent-supervisor-check-'));
  fs.chmodSync(scratchRoot, 0o700);
  const childEnv = buildWorkerEnv({ baseEnv: env, workerHome: scratchRoot });
  // A checkout can change the code invoked by a test command. Run it without
  // credentials, outside network access, and with only this checkout plus a
  // disposable scratch home writable. The scratch directory keeps tool caches
  // and logs (for example npm's .npm/_logs) out of the candidate checkout.
  try {
    const result = await runCliProcess({
      command, args, cwd, timeoutMs, env: childEnv, signal,
      sandbox: sandboxed
        ? {
            env,
            workerRoot: cwd,
            verification: true,
            extraReadPaths: [scratchRoot],
            extraWritablePaths: [scratchRoot]
          }
        : null,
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
  } finally {
    try {
      fs.rmSync(scratchRoot, { recursive: true, force: true });
    } catch {
      // the disposable run workspace cleanup removes any leftover scratch dir
    }
  }
}

export async function runCheckDefinition(check, {
  workspace,
  env = process.env,
  signal = null
}) {
  const definitionDigest = computeCheckDefinitionDigest(check);
  if (check.type === 'openapi') {
    if (signal?.aborted) {
      return {
        checkKey: check.checkKey,
        required: check.required,
        status: 'error',
        exitCode: null,
        logExcerpt: 'Verification cancelled before OpenAPI check',
        durationMs: 0,
        definitionDigest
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
      durationMs,
      definitionDigest
    };
  }

  if (check.type === 'behavior') {
    if (signal?.aborted) {
      return {
        checkKey: check.checkKey,
        required: check.required,
        status: 'error',
        exitCode: null,
        logExcerpt: 'Verification cancelled before behavior check',
        durationMs: 0,
        definitionDigest
      };
    }
    const probe = buildBehaviorProbeCommand(check);
    const result = await runCommandCheck({
      command: probe.command,
      args: probe.args,
      cwd: workspace,
      env,
      timeoutMs: probe.timeoutMs,
      signal
    });
    return {
      checkKey: check.checkKey,
      required: check.required,
      ...result,
      logExcerpt: result.status === 'passed'
        ? `Behavior check passed for ${check.modulePath} export ${check.exportName}`
        : result.logExcerpt,
      definitionDigest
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
    ...result,
    definitionDigest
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
