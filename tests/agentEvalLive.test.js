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
