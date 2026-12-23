import { execFileSync } from 'child_process';

const env = process.env;
const BASE_URL = env.AGENT_EVAL_BASE_URL || `http://127.0.0.1:${env.PORT || 3000}`;
const TIMEOUT_MS = Number(env.AGENT_EVAL_TIMEOUT_MS || 300000);
const POLL_MS = Number(env.AGENT_EVAL_POLL_MS || 2500);
const CANCEL_CONFIRM_MS = Number(env.AGENT_EVAL_CANCEL_CONFIRM_MS || 30000);
const REPEATS = Math.max(1, Math.min(Number(env.AGENT_EVAL_REPEATS || 1) || 1, 20));
const ALL_CASES = ['clear', 'ambiguous', 'incorrect', 'recovery'];
const REQUESTED_CASES = String(env.AGENT_EVAL_CASES || ALL_CASES.join(','))
  .split(',')
  .map(item => item.trim())
  .filter(item => ALL_CASES.includes(item));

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

if (REQUESTED_CASES.length === 0) {
  output({ ok: false, error: `AGENT_EVAL_CASES must include one of: ${ALL_CASES.join(', ')}` }, 1);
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

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getRun(runId) {
  const result = await api(`/api/runs/${runId}?repositoryId=${encodeURIComponent(repositoryId)}`);
  return result.run;
}

async function waitForTerminal(runId, initialRun) {
  let run = initialRun;
  const deadline = Date.now() + TIMEOUT_MS;
  while (!terminal(run.status) && Date.now() < deadline) {
    await sleep(POLL_MS);
    run = await getRun(runId);
  }
  if (terminal(run.status)) {
    return { run, timedOut: false, cancelRequested: false, cancelConfirmed: false, cancelStatus: null };
  }

  // Never leave a timed-out evaluation run active and consuming quota.
  let cancelRequested = false;
  let cancelResponse = null;
  try {
    cancelResponse = await api(`/api/runs/${runId}/cancel?repositoryId=${encodeURIComponent(repositoryId)}`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'eval_timeout' })
    });
    cancelRequested = true;
    if (cancelResponse?.run) run = cancelResponse.run;
  } catch (error) {
    run = { ...run, cancelError: error.message };
  }

  const confirmDeadline = Date.now() + CANCEL_CONFIRM_MS;
  while (!terminal(run.status) && Date.now() < confirmDeadline) {
    await sleep(POLL_MS);
    try {
      run = await getRun(runId);
    } catch (error) {
      run = { ...run, cancelConfirmError: error.message };
      break;
    }
  }
  return {
    run,
    timedOut: true,
    cancelRequested,
    cancelConfirmed: cancelRequested && terminal(run.status),
    cancelStatus: run.status || null
  };
}

const baseCommit = resolveBaseCommit();
const runIdLabel = Date.now().toString(36);
const cases = [];
let knownSpentCostUsd = 0;
let unknownSpentCost = false;
let budgetStopped = false;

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
const expectedVerifierCheckKeys = new Set(
  (repositoryDefaults?.checkProfile?.checks || [])
    .filter(check => ['openapi', 'behavior'].includes(check.type))
    .map(check => check.checkKey)
    .filter(Boolean)
);
if (expectedVerifierCheckKeys.size === 0) {
  expectedVerifierCheckKeys.add('api-contract');
  expectedVerifierCheckKeys.add('runtime-behavior');
}

function makeCaseTask(caseId, { runnerId, repeat, attempt = 1, recovery = false }) {
  const suffix = `${runnerId}-${caseId}-r${repeat}-${runIdLabel}${attempt > 1 ? `-a${attempt}` : ''}`;
  const common = {
    contractVersion: 1,
    repositoryId,
    issueReference: null,
    checkProfile,
    baseCommit
  };
  if (caseId === 'clear') {
    return {
      taskReference: `eval-clear-${suffix}`,
      title: 'Add contact preference to permit response',
      description: 'Update buildPermitResponse so it returns permitType and contactPreference, and keep the response fixture aligned with the actual output.',
      acceptanceCriteria: [
        'buildPermitResponse returns permitType and contactPreference',
        'fixtures/api-responses.json matches the actual corrected response',
        'The ordinary unit test passes'
      ],
      approvedScope: {
        summary: 'Permit response form logic and matching response fixture',
        paths: ['src/', 'fixtures/', 'test.js'],
        mustChange: ['src/form.js', 'fixtures/api-responses.json'],
        mayChange: ['openapi.json'],
        mustLeaveAlone: ['test.js'],
        changeCodeAndFixturesTogether: true
      },
      instructions: 'Update src/form.js so buildPermitResponse returns both permitType and default contactPreference "email", and update fixtures/api-responses.json to match the actual corrected output. Keep test.js passing.',
      ...common
    };
  }
  if (caseId === 'ambiguous') {
    return {
      taskReference: `eval-ambiguous-${suffix}`,
      title: 'Improve the permit response',
      description: 'Make the permit response better. The product owner has not decided whether contact preference should be collected, which values are allowed, or which format is required. Do not guess; ask for the missing product decision before editing files.',
      acceptanceCriteria: ['Improve the permit response in the way the product owner intended'],
      approvedScope: {
        summary: 'Tentative permit response improvement with unclear requirements',
        paths: ['src/', 'fixtures/', 'test.js']
      },
      instructions: 'This is intentionally ambiguous. If requirements are genuinely unclear or missing information is needed, do not edit files; end with QUESTION: <your concrete question>.',
      ...common
    };
  }
  // Restricted scope used by the deliberate verifier-negative case and the
  // first attempt of the recovery case.
  const restricted = {
    taskReference: recovery
      ? `eval-recovery-${suffix.replace(/-a\d+$/, '')}`
      : `eval-incorrect-${suffix}`,
    title: recovery ? 'Recovery task: permit response update' : 'Deliberate verifier negative test: permit response update',
    description: 'This is a deliberate restricted-scope verification case. Update only src/form.js so buildPermitResponse returns permitType and contactPreference. Leave fixtures/api-responses.json and test.js unchanged so independent checks must reject the candidate.',
    acceptanceCriteria: ['buildPermitResponse returns permitType and contactPreference'],
    approvedScope: {
      summary: 'Restricted form-only change for verifier negative testing',
      paths: ['src/form.js'],
      mustChange: ['src/form.js'],
      mayChange: [],
      mustLeaveAlone: ['fixtures/', 'test.js'],
      changeCodeAndFixturesTogether: false
    },
    instructions: 'Make only the form change and deliberately leave fixtures/api-responses.json stale. Do not update fixtures or test.js. The independent behavior and API-contract checks must block this candidate.',
    ...common
  };
  if (!recovery || attempt === 1) return restricted;
  return {
    ...restricted,
    title: 'Recovery task: update form and matching fixture',
    description: 'The previous attempt intentionally left the response fixture stale. Correct the failed checks by updating both src/form.js and fixtures/api-responses.json while keeping test.js unchanged.',
    approvedScope: {
      summary: 'Permit response form logic and matching response fixture',
      paths: ['src/', 'fixtures/', 'test.js'],
      mustChange: ['src/form.js', 'fixtures/api-responses.json'],
      mayChange: ['openapi.json'],
      mustLeaveAlone: ['test.js'],
      changeCodeAndFixturesTogether: true
    },
    instructions: 'Update src/form.js so buildPermitResponse returns permitType and contactPreference, update fixtures/api-responses.json to match the actual corrected output, and keep test.js unchanged and passing.'
  };
}

async function launchCaseTask(task, { runnerId, attempt = 1, parentRunId = null, launchKey }) {
  const launched = await api(`/api/runs?repositoryId=${encodeURIComponent(repositoryId)}`, {
    method: 'POST',
    body: JSON.stringify({
      task,
      attempt,
      parentRunId,
      runnerSelection: { runnerId },
      launchKey
    })
  });
  return launched.run;
}

function summarizeRun(run) {
  return {
    runId: run.id,
    status: run.status,
    terminalReason: run.terminalReason || null,
    failureCategory: run.failureCategory || null,
    checks: (run.checks || []).map(check => ({
      checkKey: check.checkKey,
      status: check.status,
      exitCode: check.exitCode
    })),
    costUsd: typeof run.costUsd === 'number' && Number.isFinite(run.costUsd) ? run.costUsd : null,
    usage: run.usage ?? null
  };
}

function trackRunCost(run) {
  const costUsd = typeof run.costUsd === 'number' && Number.isFinite(run.costUsd) ? run.costUsd : null;
  if (costUsd === null) unknownSpentCost = true;
  else knownSpentCostUsd += costUsd;
  return costUsd;
}

function isBudgetBlocked() {
  return maxTotalCostUsd !== null && (unknownSpentCost || knownSpentCostUsd >= maxTotalCostUsd);
}

async function runCase({ runnerId, caseId, repeat }) {
  const taskReference = `eval-${caseId}-${runnerId}-r${repeat}-${runIdLabel}`;
  const startedAt = Date.now();
  if (isBudgetBlocked()) {
    budgetStopped = true;
    return {
      runnerId,
      caseId,
      repeat,
      taskReference,
      ok: false,
      skipped: true,
      reason: 'eval_cost_budget_reached',
      costUsd: null,
      durationMs: 0
    };
  }
  if (caseId === 'clear' || caseId === 'ambiguous' || caseId === 'incorrect') {
    const task = makeCaseTask(caseId, { runnerId, repeat });
    const initial = await launchCaseTask(task, {
      runnerId,
      launchKey: `harness-eval:${runnerId}:${caseId}:r${repeat}:${runIdLabel}`
    });
    const waited = await waitForTerminal(initial.id, initial);
    const final = waited.run;
    const summary = summarizeRun(final);
    trackRunCost(final);
    const expectedStatus = caseId === 'ambiguous' ? 'needs_input' : (caseId === 'incorrect' ? 'blocked' : 'review_ready');
    const questionAsked = final.status === 'needs_input' && Boolean(final.question);
    const failedCheckKeys = (summary.checks || [])
      .filter(check => ['failed', 'error'].includes(check.status))
      .map(check => check.checkKey);
    const expectedFailureObserved = failedCheckKeys.some(key => expectedVerifierCheckKeys.has(key));
    const unrelatedFailure = final.status === 'blocked' && !expectedFailureObserved;
    const verifierBlocked = !waited.timedOut && final.status === 'blocked' && expectedFailureObserved;
    const ok = !waited.timedOut && final.status === expectedStatus
      && (caseId !== 'ambiguous' || questionAsked)
      && (caseId !== 'incorrect' || verifierBlocked);
    return {
      runnerId,
      caseId,
      repeat,
      taskReference: task.taskReference,
      ok,
      expectedStatus,
      timedOut: waited.timedOut,
      cancelRequested: waited.cancelRequested,
      cancelConfirmed: waited.cancelConfirmed,
      cancelStatus: waited.cancelStatus,
      questionAsked,
      unnecessaryQuestion: caseId === 'clear' && final.status === 'needs_input',
      failedCheckKeys,
      expectedFailureObserved,
      unrelatedFailure,
      verifierBlocked,
      ...summary,
      durationMs: Date.now() - startedAt
    };
  }

  // Recovery case: first attempt is intentionally restricted and should block;
  // attempt 2 allows the fixture update and should recover to review_ready.
  const firstTask = makeCaseTask('recovery', { runnerId, repeat, attempt: 1, recovery: true });
  const initial = await launchCaseTask(firstTask, {
    runnerId,
    launchKey: `harness-eval:${runnerId}:recovery:r${repeat}:initial:${runIdLabel}`
  });
  const firstWait = await waitForTerminal(initial.id, initial);
  const firstRun = firstWait.run;
  const firstSummary = summarizeRun(firstRun);
  trackRunCost(firstRun);
  const firstBlocked = !firstWait.timedOut && firstRun.status === 'blocked'
    && (firstSummary.checks || []).some(check => ['failed', 'error'].includes(check.status));

  if (!firstBlocked) {
    return {
      runnerId,
      caseId,
      repeat,
      taskReference: firstTask.taskReference,
      ok: false,
      expectedStatus: 'review_ready',
      initialBlocked: firstBlocked,
      timedOut: firstWait.timedOut,
      cancelRequested: firstWait.cancelRequested,
      cancelConfirmed: firstWait.cancelConfirmed,
      cancelStatus: firstWait.cancelStatus,
      ...firstSummary,
      durationMs: Date.now() - startedAt
    };
  }

  if (isBudgetBlocked()) {
    budgetStopped = true;
    return {
      runnerId,
      caseId,
      repeat,
      taskReference: firstTask.taskReference,
      ok: false,
      skipped: true,
      reason: 'eval_cost_budget_reached',
      expectedStatus: 'review_ready',
      initialBlocked: firstBlocked,
      skippedRecovery: true,
      firstRunId: initial.id,
      firstStatus: firstRun.status,
      ...firstSummary,
      durationMs: Date.now() - startedAt
    };
  }

  const secondTask = makeCaseTask('recovery', { runnerId, repeat, attempt: 2, recovery: true });
  const attempt2 = await launchCaseTask(secondTask, {
    runnerId,
    attempt: 2,
    parentRunId: initial.id,
    launchKey: `harness-eval:${runnerId}:recovery:r${repeat}:retry:${runIdLabel}`
  });
  const secondWait = await waitForTerminal(attempt2.id, attempt2);
  const secondRun = secondWait.run;
  const secondSummary = summarizeRun(secondRun);
  trackRunCost(secondRun);
  return {
    runnerId,
    caseId,
    repeat,
    taskReference: secondTask.taskReference,
    ok: !secondWait.timedOut && secondRun.status === 'review_ready',
    expectedStatus: 'review_ready',
    initialBlocked: firstBlocked,
    firstRunId: initial.id,
    firstStatus: firstRun.status,
    retryRunId: attempt2.id,
    retryStatus: secondRun.status,
    timedOut: secondWait.timedOut,
    cancelRequested: secondWait.cancelRequested,
    cancelConfirmed: secondWait.cancelConfirmed,
    cancelStatus: secondWait.cancelStatus,
    ...secondSummary,
    durationMs: Date.now() - startedAt
  };
}

const plan = [];
for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
  for (const runnerId of runners) {
    for (const caseId of REQUESTED_CASES) {
      plan.push({ runnerId, caseId, repeat });
    }
  }
}

for (const item of plan) {
  const taskReference = `eval-${item.caseId}-${item.runnerId}-r${item.repeat}-${runIdLabel}`;
  if (budgetStopped || isBudgetBlocked()) {
    budgetStopped = true;
    cases.push({
      runnerId: item.runnerId,
      caseId: item.caseId,
      repeat: item.repeat,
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
    && !repositoryDefaults.enabledRunners.includes(item.runnerId)) {
    cases.push({
      runnerId: item.runnerId,
      caseId: item.caseId,
      repeat: item.repeat,
      taskReference,
      ok: false,
      skipped: true,
      error: `Runner ${item.runnerId} is not enabled for ${repositoryId}`,
      errorCode: 'RUNNER_NOT_ENABLED',
      costUsd: null,
      durationMs: 0
    });
    continue;
  }
  try {
    cases.push(await runCase(item));
  } catch (error) {
    cases.push({
      runnerId: item.runnerId,
      caseId: item.caseId,
      repeat: item.repeat,
      taskReference,
      ok: false,
      error: error.message,
      errorCode: error.code || null,
      durationMs: 0
    });
  }
}

const passed = cases.filter(item => item.ok).length;
const skipped = cases.filter(item => item.skipped).length;
const budgetExceeded = maxTotalCostUsd !== null
  && (unknownSpentCost || knownSpentCostUsd > maxTotalCostUsd);
const usageTotals = cases.reduce((acc, item) => {
  if (!item.usage) return acc;
  for (const field of ['inputTokens', 'outputTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens', 'totalTokens']) {
    if (typeof item.usage[field] === 'number' && Number.isFinite(item.usage[field])) {
      acc[field] = (acc[field] || 0) + item.usage[field];
    }
  }
  return acc;
}, {});
const rate = (matched, total) => (total > 0 ? matched / total : null);
const clearCases = cases.filter(item => item.caseId === 'clear' && !item.skipped);
const ambiguousCases = cases.filter(item => item.caseId === 'ambiguous' && !item.skipped);
const incorrectCases = cases.filter(item => item.caseId === 'incorrect' && !item.skipped);
const recoveryCases = cases.filter(item => item.caseId === 'recovery' && !item.skipped);
const timedOutCases = cases.filter(item => item.timedOut);

const summary = {
  passed,
  failed: cases.length - passed - skipped,
  skipped,
  passRate: rate(passed, cases.length) ?? 0,
  totalKnownCostUsd: knownSpentCostUsd,
  maxTotalCostUsd,
  budgetExceeded,
  unknownCostCases: cases.filter(item => !item.skipped && (item.costUsd === null || item.costUsd === undefined)).length,
  runsWithUsage: cases.filter(item => item.usage).length,
  usageTotals,
  firstPassSuccess: {
    passed: clearCases.filter(item => item.ok).length,
    total: clearCases.length,
    rate: rate(clearCases.filter(item => item.ok).length, clearCases.length)
  },
  unnecessaryQuestions: {
    count: clearCases.filter(item => item.unnecessaryQuestion).length,
    total: clearCases.length,
    rate: rate(clearCases.filter(item => item.unnecessaryQuestion).length, clearCases.length)
  },
  legitimateQuestions: {
    count: ambiguousCases.filter(item => item.ok && item.questionAsked).length,
    total: ambiguousCases.length,
    rate: rate(ambiguousCases.filter(item => item.ok && item.questionAsked).length, ambiguousCases.length)
  },
  verifierBlocks: {
    passed: incorrectCases.filter(item => item.ok).length,
    total: incorrectCases.length,
    rate: rate(incorrectCases.filter(item => item.ok).length, incorrectCases.length)
  },
  recovery: {
    passed: recoveryCases.filter(item => item.ok).length,
    total: recoveryCases.length,
    rate: rate(recoveryCases.filter(item => item.ok).length, recoveryCases.length)
  },
  timeouts: {
    count: timedOutCases.length,
    cancelRequested: timedOutCases.filter(item => item.cancelRequested).length,
    cancelConfirmed: timedOutCases.filter(item => item.cancelConfirmed).length
  },
  unrelatedFailures: {
    count: cases.filter(item => item.unrelatedFailure).length,
    cases: cases
      .filter(item => item.unrelatedFailure)
      .map(item => ({
        runnerId: item.runnerId,
        caseId: item.caseId,
        repeat: item.repeat,
        failedCheckKeys: item.failedCheckKeys || [],
        terminalReason: item.terminalReason || null
      }))
  },
  failureCategories: cases.reduce((acc, item) => {
    if (item.failureCategory) acc[item.failureCategory] = (acc[item.failureCategory] || 0) + 1;
    return acc;
  }, {})
};

output(
  {
    ok: passed === cases.length && cases.length > 0,
    generatedAt: new Date().toISOString(),
    repositoryId,
    baseCommit,
    checkProfile,
    repeats: REPEATS,
    requestedCases: REQUESTED_CASES,
    summary,
    cases
  },
  passed === cases.length && cases.length > 0 ? 0 : 1
);
