import { execFileSync } from 'child_process';

const env = process.env;
const BASE_URL = env.AGENT_EVAL_BASE_URL || `http://127.0.0.1:${env.PORT || 3000}`;
const TIMEOUT_MS = Number(env.AGENT_EVAL_TIMEOUT_MS || 300000);
const POLL_MS = Number(env.AGENT_EVAL_POLL_MS || 2500);

function output(payload, code = 0) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(code);
}

if (env.AGENT_EVAL_LIVE !== 'true') {
  output({
    ok: true,
    skipped: true,
    reason: 'Set AGENT_EVAL_LIVE=true to authorize live provider/model evaluation calls.'
  });
}

const portalSecret = env.PORTAL_SECRET;
if (!portalSecret) output({ ok: false, error: 'PORTAL_SECRET is required' }, 1);

const repositoryId = env.AGENT_EVAL_REPOSITORY_ID
  || (env.GITHUB_OWNER && env.GITHUB_REPO ? `${env.GITHUB_OWNER}/${env.GITHUB_REPO}` : null)
  || String(env.AGENT_REPOSITORY_IDS || '').split(',').map(item => item.trim()).filter(Boolean)[0]
  || null;
if (!repositoryId) output({ ok: false, error: 'Configure GITHUB_OWNER/GITHUB_REPO or AGENT_REPOSITORY_IDS' }, 1);

const runners = String(env.AGENT_EVAL_RUNNERS || env.AGENT_EVAL_RUNNER || 'opencode')
  .split(',')
  .map(item => item.trim())
  .filter(Boolean);
if (runners.length === 0) output({ ok: false, error: 'AGENT_EVAL_RUNNERS must list at least one runner' }, 1);

function resolveBaseCommit() {
  if (env.AGENT_EVAL_BASE_COMMIT) return env.AGENT_EVAL_BASE_COMMIT.trim();
  const mirror = env.AGENT_REPOSITORY_SOURCE_DIR;
  if (!mirror) throw new Error('AGENT_EVAL_BASE_COMMIT or AGENT_REPOSITORY_SOURCE_DIR is required');
  const branch = env.AGENT_EVAL_BASE_BRANCH || 'feature/phase-10';
  return execFileSync('git', ['-C', mirror, 'rev-parse', branch], { encoding: 'utf8' }).trim();
}

async function api(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'x-portal-key': portalSecret,
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!response.ok) {
    const error = new Error(typeof body === 'object' && body?.error ? body.error : `HTTP ${response.status}`);
    error.code = body?.code || `HTTP_${response.status}`;
    throw error;
  }
  return body;
}

const maxTotalCostRaw = env.AGENT_EVAL_MAX_TOTAL_COST_USD;
const maxTotalCostParsed = maxTotalCostRaw === undefined || maxTotalCostRaw === null || String(maxTotalCostRaw).trim() === ''
  ? null
  : Number(maxTotalCostRaw);
const maxTotalCostUsd = maxTotalCostParsed !== null && Number.isFinite(maxTotalCostParsed) && maxTotalCostParsed >= 0
  ? maxTotalCostParsed
  : null;

function terminal(status) {
  return !['created', 'queued', 'running', 'verifying'].includes(status);
}

const baseCommit = resolveBaseCommit();
const runIdLabel = Date.now().toString(36);
const cases = [];
let knownSpentCostUsd = 0;
let unknownSpentCost = false;

let repositoryDefaults = null;
try {
  const defaultsResponse = await api(`/api/repositories/${encodeURIComponent(repositoryId)}/defaults`);
  repositoryDefaults = defaultsResponse?.defaults || null;
} catch {
  repositoryDefaults = null;
}
const checkProfile = repositoryDefaults?.checkProfile?.id
  ? { id: repositoryDefaults.checkProfile.id, version: repositoryDefaults.checkProfile.version }
  : { id: 'node-api', version: 1 };

for (const runnerId of runners) {
  const taskReference = `harness-eval-${runnerId}-${runIdLabel}`;
  const startedAt = Date.now();
  if (maxTotalCostUsd !== null && (unknownSpentCost || knownSpentCostUsd >= maxTotalCostUsd)) {
    cases.push({
      runnerId,
      taskReference,
      ok: false,
      skipped: true,
      reason: 'eval_cost_budget_reached',
      costUsd: null,
      durationMs: 0
    });
    continue;
  }
  if (Array.isArray(repositoryDefaults?.enabledRunners)
    && repositoryDefaults.enabledRunners.length > 0
    && !repositoryDefaults.enabledRunners.includes(runnerId)) {
    cases.push({
      runnerId,
      taskReference,
      ok: false,
      skipped: true,
      error: `Runner ${runnerId} is not enabled for ${repositoryId}`,
      errorCode: 'RUNNER_NOT_ENABLED',
      costUsd: null,
      durationMs: 0
    });
    continue;
  }
  try {
    const launched = await api(`/api/runs?repositoryId=${encodeURIComponent(repositoryId)}`, {
      method: 'POST',
      body: JSON.stringify({
        task: {
          contractVersion: 1,
          repositoryId,
          taskReference,
          title: `Harness eval: ${runnerId}`,
          description: 'Synthetic harness evaluation task.',
          issueReference: null,
          acceptanceCriteria: [
            'buildPermitResponse returns permitType and contactPreference',
            'The synthetic permit application unit test passes',
            'fixtures/api-responses.json matches the corrected response'
          ],
          approvedScope: {
            summary: 'Synthetic permit application form logic and fixtures',
            paths: ['src/', 'fixtures/', 'test.js'],
            mustChange: ['src/form.js', 'fixtures/api-responses.json'],
            mayChange: ['openapi.json'],
            mustLeaveAlone: ['test.js'],
            changeCodeAndFixturesTogether: true
          },
          checkProfile,
          baseCommit,
          instructions: 'Update src/form.js so buildPermitResponse returns both permitType and contactPreference, and keep fixtures/api-responses.json aligned with the actual response. Keep the ordinary unit test passing.'
        },
        attempt: 1,
        parentRunId: null,
        runnerSelection: { runnerId },
        launchKey: `harness-eval:${runnerId}:${runIdLabel}`
      })
    });
    const runId = launched.run.id;
    let run = launched.run;
    const deadline = Date.now() + TIMEOUT_MS;
    while (!terminal(run.status) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
      const result = await api(`/api/runs/${runId}?repositoryId=${encodeURIComponent(repositoryId)}`);
      run = result.run;
    }
    const checks = (run.checks || []).map(check => ({
      checkKey: check.checkKey,
      status: check.status,
      exitCode: check.exitCode
    }));
    const runCostUsd = typeof run.costUsd === 'number' && Number.isFinite(run.costUsd) ? run.costUsd : null;
    if (runCostUsd === null) unknownSpentCost = true;
    else knownSpentCostUsd += runCostUsd;
    cases.push({
      runnerId,
      taskReference,
      runId,
      ok: run.status === 'review_ready',
      timedOut: !terminal(run.status),
      status: run.status,
      terminalReason: run.terminalReason || null,
      failureCategory: run.failureCategory || null,
      checks,
      costUsd: runCostUsd,
      durationMs: Date.now() - startedAt
    });
  } catch (error) {
    cases.push({
      runnerId,
      taskReference,
      ok: false,
      error: error.message,
      errorCode: error.code || null,
      durationMs: Date.now() - startedAt
    });
  }
}

const passed = cases.filter(item => item.ok).length;
const skipped = cases.filter(item => item.skipped).length;
const budgetExceeded = maxTotalCostUsd !== null
  && (unknownSpentCost || knownSpentCostUsd > maxTotalCostUsd);
const summary = {
  passed,
  failed: cases.length - passed - skipped,
  skipped,
  passRate: cases.length ? passed / cases.length : 0,
  totalKnownCostUsd: knownSpentCostUsd,
  maxTotalCostUsd,
  budgetExceeded,
  unknownCostCases: cases.filter(item => item.costUsd === null || item.costUsd === undefined).length,
  failureCategories: cases.reduce((acc, item) => {
    if (item.failureCategory) acc[item.failureCategory] = (acc[item.failureCategory] || 0) + 1;
    return acc;
  }, {})
};

output(
  { ok: passed === cases.length && cases.length > 0, generatedAt: new Date().toISOString(), repositoryId, baseCommit, checkProfile, summary, cases },
  passed === cases.length && cases.length > 0 ? 0 : 1
);
