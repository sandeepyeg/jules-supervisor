import { spawn } from 'child_process';
import { buildWorkerEnv } from './workspace.js';
import { checkOpenApiResponseFixtures } from './openapiContractCheck.js';
import { getCheckProfileDefinition } from './checkProfiles.js';

const MAX_LOG_CHARS = 4000;

function truncateLog(stdout, stderr) {
  const combined = [stdout, stderr].filter(Boolean).join('\n');
  if (combined.length <= MAX_LOG_CHARS) return combined || null;
  return `${combined.slice(0, MAX_LOG_CHARS)}\n...[truncated ${combined.length - MAX_LOG_CHARS} chars]`;
}

export function runCommandCheck({
  command,
  args = [],
  cwd,
  env = process.env,
  timeoutMs = 120000
}) {
  return new Promise(resolve => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const child = spawn(command, args, {
      cwd,
      env: buildWorkerEnv({ baseEnv: env }),
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, timeoutMs);
    timer.unref?.();

    const appendLimited = (current, chunk) => (current + chunk).slice(-20000);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout = appendLimited(stdout, chunk); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = appendLimited(stderr, chunk); });

    const finish = ({ code, error }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const durationMs = Date.now() - started;
      const exitCode = typeof code === 'number' ? code : null;
      let status = 'passed';
      if (error) status = 'error';
      else if (timedOut) status = 'failed';
      else if (exitCode !== 0) status = 'failed';
      if (timedOut) {
        stderr = `${stderr}\nCommand timed out after ${timeoutMs}ms`.trim();
      }
      resolve({
        status,
        exitCode: timedOut ? 124 : exitCode,
        logExcerpt: truncateLog(stdout, error ? `${stderr}\n${error.message}` : stderr),
        durationMs
      });
    };

    child.on('error', error => finish({ code: null, error }));
    child.on('close', code => finish({ code, error: null }));
  });
}

export async function runCheckDefinition(check, {
  workspace,
  env = process.env
}) {
  if (check.type === 'openapi') {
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
    timeoutMs: check.timeoutMs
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
