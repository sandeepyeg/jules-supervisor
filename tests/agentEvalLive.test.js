import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(repoRoot, 'scripts/agent-eval-live.js');

async function runScript(env) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [scriptPath], {
      cwd: repoRoot,
      env: { PATH: process.env.PATH, ...env },
      timeout: 15000
    });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.code ?? 1, stdout: error.stdout || '', stderr: error.stderr || '' };
  }
}

test('live evaluation harness is opt-in and stops before exceeding its total cost budget', async () => {
  const skipped = await runScript({});
  assert.strictEqual(skipped.code, 0);
  assert.strictEqual(JSON.parse(skipped.stdout).skipped, true);

  const app = express();
  app.use(express.json());
  const launchedBodies = [];
  let launchedCount = 0;
  const runs = new Map();
  app.use((req, res, next) => {
    if (req.headers['x-portal-key'] !== 'test-eval-secret') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });
  app.get('/api/repositories/:repositoryId/defaults', (req, res) => {
    res.json({
      defaults: {
        repositoryId: req.params.repositoryId,
        enabledRunners: ['opencode', 'codex'],
        checkProfile: { id: 'node-api', version: 1 }
      }
    });
  });
  app.post('/api/runs', (req, res) => {
    launchedBodies.push(req.body);
    launchedCount += 1;
    const runId = launchedCount;
    runs.set(runId, {
      id: runId,
      status: 'review_ready',
      checks: [{ checkKey: 'tests', status: 'passed', exitCode: 0 }],
      costUsd: 0.02,
      terminalReason: null,
      failureCategory: null
    });
    res.status(201).json({ run: { id: runId, status: 'queued' } });
  });
  app.get('/api/runs/:id', (req, res) => {
    res.json({ run: runs.get(Number(req.params.id)) });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    const result = await runScript({
      AGENT_EVAL_LIVE: 'true',
      PORTAL_SECRET: 'test-eval-secret',
      AGENT_EVAL_BASE_URL: `http://127.0.0.1:${port}`,
      AGENT_EVAL_REPOSITORY_ID: 'acme/permits',
      AGENT_EVAL_RUNNERS: 'opencode,codex',
      AGENT_EVAL_CASES: 'clear',
      AGENT_EVAL_BASE_COMMIT: 'abcdef1234567890abcdef1234567890abcdef12',
      AGENT_EVAL_MAX_TOTAL_COST_USD: '0.01',
      AGENT_EVAL_POLL_MS: '20',
      AGENT_EVAL_TIMEOUT_MS: '2000'
    });
    assert.strictEqual(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.strictEqual(payload.ok, false);
    assert.strictEqual(launchedBodies.length, 1, 'second runner must not launch after budget reached');
    assert.strictEqual(payload.cases.length, 2);
    assert.strictEqual(payload.cases[0].ok, true);
    assert.strictEqual(payload.cases[1].skipped, true);
    assert.strictEqual(payload.cases[1].reason, 'eval_cost_budget_reached');
    assert.strictEqual(payload.summary.passed, 1);
    assert.strictEqual(payload.summary.skipped, 1);
    assert.strictEqual(payload.summary.budgetExceeded, true);
    assert.strictEqual(payload.summary.totalKnownCostUsd, 0.02);
    assert.deepStrictEqual(payload.checkProfile, { id: 'node-api', version: 1 });
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(() => resolve()));
  }
});

test('live evaluation harness cancels and confirms timed-out runs', async () => {
  const app = express();
  app.use(express.json());
  const runs = new Map();
  const cancelCalls = [];
  app.use((req, res, next) => {
    if (req.headers['x-portal-key'] !== 'test-eval-secret') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });
  app.get('/api/repositories/:repositoryId/defaults', (req, res) => {
    res.json({
      defaults: {
        repositoryId: req.params.repositoryId,
        enabledRunners: ['opencode'],
        checkProfile: { id: 'node-api', version: 1 }
      }
    });
  });
  app.post('/api/runs', (req, res) => {
    const runId = runs.size + 1;
    const running = {
      id: runId,
      status: 'running',
      checks: [],
      costUsd: null,
      usage: null,
      question: null
    };
    runs.set(runId, running);
    res.status(201).json({ run: { id: runId, status: 'queued' } });
  });
  app.get('/api/runs/:id', (req, res) => {
    res.json({ run: runs.get(Number(req.params.id)) });
  });
  app.post('/api/runs/:id/cancel', (req, res) => {
    const runId = Number(req.params.id);
    const run = runs.get(runId);
    cancelCalls.push({ runId, body: req.body });
    const cancelled = { ...run, status: 'cancelled', cancelRequested: true };
    runs.set(runId, cancelled);
    res.json({ run: cancelled, alreadyCancelled: false, cancellationRequested: true });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    const result = await runScript({
      AGENT_EVAL_LIVE: 'true',
      PORTAL_SECRET: 'test-eval-secret',
      AGENT_EVAL_BASE_URL: `http://127.0.0.1:${port}`,
      AGENT_EVAL_REPOSITORY_ID: 'acme/permits',
      AGENT_EVAL_RUNNERS: 'opencode',
      AGENT_EVAL_CASES: 'clear',
      AGENT_EVAL_REPEATS: '1',
      AGENT_EVAL_BASE_COMMIT: 'abcdef1234567890abcdef1234567890abcdef12',
      AGENT_EVAL_POLL_MS: '10',
      AGENT_EVAL_TIMEOUT_MS: '60',
      AGENT_EVAL_CANCEL_CONFIRM_MS: '500'
    });
    assert.strictEqual(result.code, 1);
    assert.strictEqual(cancelCalls.length, 1);
    assert.strictEqual(cancelCalls[0].body.reason, 'eval_timeout');
    const payload = JSON.parse(result.stdout);
    assert.strictEqual(payload.cases.length, 1);
    assert.strictEqual(payload.cases[0].timedOut, true);
    assert.strictEqual(payload.cases[0].cancelRequested, true);
    assert.strictEqual(payload.cases[0].cancelConfirmed, true);
    assert.strictEqual(payload.cases[0].cancelStatus, 'cancelled');
    assert.strictEqual(payload.summary.timeouts.count, 1);
    assert.strictEqual(payload.summary.timeouts.cancelConfirmed, 1);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(() => resolve()));
  }
});

test('live evaluation benchmark reports clear, ambiguous, verifier-negative and recovery cases', async () => {
  const app = express();
  app.use(express.json());
  const runs = new Map();
  const launched = [];
  app.use((req, res, next) => {
    if (req.headers['x-portal-key'] !== 'test-eval-secret') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });
  app.get('/api/repositories/:repositoryId/defaults', (req, res) => {
    res.json({
      defaults: {
        repositoryId: req.params.repositoryId,
        enabledRunners: ['opencode'],
        checkProfile: { id: 'node-api', version: 1 }
      }
    });
  });
  app.post('/api/runs', (req, res) => {
    const body = req.body;
    const runId = runs.size + 1;
    const ref = String(body.task.taskReference || '');
    let status = 'review_ready';
    let terminalReason = null;
    let question = null;
    let checks = [
      { checkKey: 'tests', status: 'passed', exitCode: 0 },
      { checkKey: 'api-contract', status: 'passed', exitCode: 0 }
    ];
    if (ref.includes('ambiguous')) {
      status = 'needs_input';
      question = 'Should contactPreference be included, and which values are allowed?';
      checks = [];
    } else if (ref.includes('incorrect')) {
      status = 'blocked';
      terminalReason = 'checks_failed';
      checks = [
        { checkKey: 'tests', status: 'passed', exitCode: 0 },
        { checkKey: 'api-contract', status: 'failed', exitCode: 1 }
      ];
    } else if (ref.includes('recovery')) {
      if (Number(body.attempt || 1) === 1) {
        status = 'blocked';
        terminalReason = 'checks_failed';
        checks = [
          { checkKey: 'tests', status: 'passed', exitCode: 0 },
          { checkKey: 'api-contract', status: 'failed', exitCode: 1 }
        ];
      }
    }
    launched.push({ runId, taskReference: ref, attempt: body.attempt || 1, parentRunId: body.parentRunId || null });
    runs.set(runId, {
      id: runId,
      status,
      terminalReason,
      question,
      checks,
      costUsd: null,
      usage: { inputTokens: 100, outputTokens: 10, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 110 },
      failureCategory: null
    });
    res.status(201).json({ run: { id: runId, status: 'queued' } });
  });
  app.get('/api/runs/:id', (req, res) => {
    res.json({ run: runs.get(Number(req.params.id)) });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    const result = await runScript({
      AGENT_EVAL_LIVE: 'true',
      PORTAL_SECRET: 'test-eval-secret',
      AGENT_EVAL_BASE_URL: `http://127.0.0.1:${port}`,
      AGENT_EVAL_REPOSITORY_ID: 'acme/permits',
      AGENT_EVAL_RUNNERS: 'opencode',
      AGENT_EVAL_REPEATS: '1',
      AGENT_EVAL_BASE_COMMIT: 'abcdef1234567890abcdef1234567890abcdef12',
      AGENT_EVAL_POLL_MS: '5',
      AGENT_EVAL_TIMEOUT_MS: '2000'
    });
    assert.strictEqual(result.code, 0);
    const payload = JSON.parse(result.stdout);
    assert.strictEqual(payload.ok, true);
    assert.deepStrictEqual(payload.requestedCases, ['clear', 'ambiguous', 'incorrect', 'recovery']);
    assert.strictEqual(launched.length, 5, 'recovery should launch initial blocked attempt and retry');
    assert.strictEqual(payload.cases.length, 4);
    assert.strictEqual(payload.summary.passed, 4);
    assert.strictEqual(payload.summary.firstPassSuccess.passed, 1);
    assert.strictEqual(payload.summary.unnecessaryQuestions.count, 0);
    assert.strictEqual(payload.summary.legitimateQuestions.count, 1);
    assert.strictEqual(payload.summary.verifierBlocks.passed, 1);
    assert.strictEqual(payload.summary.recovery.passed, 1);
    assert.strictEqual(payload.summary.runsWithUsage, 4);
    assert.strictEqual(payload.summary.unknownCostCases, 4);
    assert.strictEqual(payload.summary.usageTotals.inputTokens, 400);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(() => resolve()));
  }
});

test('recovery retry does not launch when the budget is exceeded or cost is unknown', async () => {
  for (const costUsd of [0.02, null]) {
    const app = express();
    app.use(express.json());
    const runs = new Map();
    const launched = [];
    app.use((req, res, next) => {
      if (req.headers['x-portal-key'] !== 'test-eval-secret') {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      next();
    });
    app.get('/api/repositories/:repositoryId/defaults', (req, res) => {
      res.json({
        defaults: {
          repositoryId: req.params.repositoryId,
          enabledRunners: ['opencode'],
          checkProfile: { id: 'node-api', version: 1, checks: [{ checkKey: 'api-contract', type: 'openapi' }] }
        }
      });
    });
    app.post('/api/runs', (req, res) => {
      const runId = runs.size + 1;
      launched.push(req.body);
      runs.set(runId, {
        id: runId,
        status: 'blocked',
        terminalReason: 'checks_failed',
        checks: [
          { checkKey: 'tests', status: 'passed', exitCode: 0 },
          { checkKey: 'api-contract', status: 'failed', exitCode: 1 }
        ],
        costUsd,
        usage: null,
        question: null
      });
      res.status(201).json({ run: { id: runId, status: 'queued' } });
    });
    app.get('/api/runs/:id', (req, res) => {
      res.json({ run: runs.get(Number(req.params.id)) });
    });

    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    try {
      const result = await runScript({
        AGENT_EVAL_LIVE: 'true',
        PORTAL_SECRET: 'test-eval-secret',
        AGENT_EVAL_BASE_URL: `http://127.0.0.1:${port}`,
        AGENT_EVAL_REPOSITORY_ID: 'acme/permits',
        AGENT_EVAL_RUNNERS: 'opencode',
        AGENT_EVAL_CASES: 'recovery',
        AGENT_EVAL_REPEATS: '1',
        AGENT_EVAL_BASE_COMMIT: 'abcdef1234567890abcdef1234567890abcdef12',
        AGENT_EVAL_MAX_TOTAL_COST_USD: '0.01',
        AGENT_EVAL_POLL_MS: '5',
        AGENT_EVAL_TIMEOUT_MS: '1000'
      });
      assert.strictEqual(result.code, 1);
      const payload = JSON.parse(result.stdout);
      assert.strictEqual(launched.length, 1, `retry must not launch for cost ${String(costUsd)}`);
      assert.strictEqual(payload.cases.length, 1);
      assert.strictEqual(payload.cases[0].skipped, true);
      assert.strictEqual(payload.cases[0].reason, 'eval_cost_budget_reached');
      assert.strictEqual(payload.cases[0].skippedRecovery, true);
      assert.strictEqual(payload.summary.budgetExceeded, true);
    } finally {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(() => resolve()));
    }
  }
});

test('negative eval does not pass for an unrelated scope failure', async () => {
  const app = express();
  app.use(express.json());
  const runs = new Map();
  app.use((req, res, next) => {
    if (req.headers['x-portal-key'] !== 'test-eval-secret') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });
  app.get('/api/repositories/:repositoryId/defaults', (req, res) => {
    res.json({
      defaults: {
        repositoryId: req.params.repositoryId,
        enabledRunners: ['opencode'],
        checkProfile: { id: 'node-api', version: 1, checks: [
          { checkKey: 'api-contract', type: 'openapi' },
          { checkKey: 'runtime-behavior', type: 'behavior' }
        ] }
      }
    });
  });
  app.post('/api/runs', (req, res) => {
    const runId = runs.size + 1;
    runs.set(runId, {
      id: runId,
      status: 'blocked',
      terminalReason: 'checks_failed',
      checks: [{ checkKey: 'file-scope', status: 'failed', exitCode: null }],
      costUsd: null,
      usage: null,
      question: null
    });
    res.status(201).json({ run: { id: runId, status: 'queued' } });
  });
  app.get('/api/runs/:id', (req, res) => {
    res.json({ run: runs.get(Number(req.params.id)) });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    const result = await runScript({
      AGENT_EVAL_LIVE: 'true',
      PORTAL_SECRET: 'test-eval-secret',
      AGENT_EVAL_BASE_URL: `http://127.0.0.1:${port}`,
      AGENT_EVAL_REPOSITORY_ID: 'acme/permits',
      AGENT_EVAL_RUNNERS: 'opencode',
      AGENT_EVAL_CASES: 'incorrect',
      AGENT_EVAL_BASE_COMMIT: 'abcdef1234567890abcdef1234567890abcdef12',
      AGENT_EVAL_POLL_MS: '5',
      AGENT_EVAL_TIMEOUT_MS: '1000'
    });
    assert.strictEqual(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.strictEqual(payload.cases[0].ok, false);
    assert.strictEqual(payload.cases[0].verifierBlocked, false);
    assert.strictEqual(payload.cases[0].unrelatedFailure, true);
    assert.deepStrictEqual(payload.cases[0].failedCheckKeys, ['file-scope']);
    assert.strictEqual(payload.summary.verifierBlocks.passed, 0);
    assert.strictEqual(payload.summary.unrelatedFailures.count, 1);
    assert.strictEqual(payload.summary.unrelatedFailures.cases[0].failedCheckKeys[0], 'file-scope');
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(() => resolve()));
  }
});
