import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import { inMemoryDb, resetInMemoryDb } from '../src/db/connection.js';
import {
  launchRun,
  claimNextQueuedRun,
  claimSpecificRun,
  heartbeatRun,
  applyWorkerProgress,
  submitRunnerResult,
  ingestRunEvent,
  cancelRun,
  recoverInterruptedRuns,
  reconcileRun,
  transitionRun,
  recordCheckResult,
  getRunEvents,
  countRunEvents
} from '../src/agent/runEngine.js';
import {
  setRunnerConfig
} from '../src/agent/runnerConfig.js';
import {
  setRunnerReadiness,
  clearRunnerReadiness
} from '../src/agent/runnerRegistry.js';
import {
  registerRunnerAdapter,
  clearRunnerAdapters
} from '../src/agent/runnerAdapters.js';
import {
  getRunById,
  getCheckResults,
  updateRunConditional
} from '../src/agent/runRepository.js';
import { RUN_STATES } from '../src/agent/runStates.js';
import { finalizeVerification } from '../src/agent/reviewGate.js';
import { RunWorker } from '../src/agent/runWorker.js';
import { createFakeRunner } from './helpers/fakeRunner.js';

const REPO = 'acme/permits';
const BASE_REVISION = 'abcdef1234567890abcdef1234567890abcdef12';

function makeTask(issueReference = 'acme/permits#42', overrides = {}) {
  return {
    contractVersion: 1,
    repositoryId: REPO,
    issueReference,
    acceptanceCriteria: ['Reject empty permit type', 'Keep API contract in sync'],
    approvedScope: {
      summary: 'Permit validation and contract',
      paths: ['src/forms/', 'openapi.yaml']
    },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4',
    ...overrides
  };
}

async function configureReadyRunners({ defaultRunner = 'claude_code', enabled = ['claude_code', 'codex'] } = {}) {
  setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'fake-claude-1.0.0' });
  setRunnerReadiness('codex', { configured: true, ready: true, version: 'fake-codex-1.0.0' });
  setRunnerReadiness('opencode', { configured: true, ready: true, version: 'fake-opencode-1.0.0' });
  await setRunnerConfig(REPO, { enabledRunners: enabled, defaultRunner });
}

async function waitFor(predicate, { timeoutMs = 1500, intervalMs = 10 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

test('AS-05–08 durable run lifecycle with a fake runner', async (t) => {
  t.beforeEach(async () => {
    resetInMemoryDb();
    clearRunnerAdapters();
    clearRunnerReadiness();
    process.env.AGENT_REPOSITORY_IDS = REPO;
    await configureReadyRunners();
  });

  t.after(() => {
    clearRunnerAdapters();
    clearRunnerReadiness();
    delete process.env.AGENT_REPOSITORY_IDS;
  });

  await t.test('fake runner goes created -> queued -> running -> verifying -> review_ready with ordered events and checks', async () => {
    const fake = createFakeRunner({ id: 'claude_code', version: 'fake-claude-1.0.0' });
    registerRunnerAdapter(fake.adapter);

    const queued = await launchRun({ task: makeTask() });
    assert.strictEqual(queued.status, RUN_STATES.QUEUED);
    assert.strictEqual(queued.runner_id, 'claude_code');
    assert.strictEqual(queued.runner_version, 'fake-claude-1.0.0');
    assert.strictEqual(queued.runner_selection_source, 'repo_default');
    assert.strictEqual(queued.attempt, 1);
    assert.strictEqual(queued.base_commit, '45d04b4');
    assert.strictEqual(queued.task_contract.issueReference, 'acme/permits#42');

    const workspace = '/tmp/agent-supervisor-synthetic-workspace';
    const worker = new RunWorker({
      workerId: 'worker-1',
      leaseMs: 1000,
      heartbeatIntervalMs: 25,
      workspaceFactory: () => workspace
    });
    const execution = await worker.runOnce();
    assert.strictEqual(execution.runId, queued.id);
    assert.strictEqual(execution.result.outcome, 'completed');
    assert.strictEqual(fake.state.starts.length, 1);
    assert.strictEqual(fake.state.starts[0].workspace, workspace);

    let run = await getRunById(queued.id);
    assert.strictEqual(run.status, RUN_STATES.VERIFYING);
    assert.strictEqual(run.result_commit, BASE_REVISION);
    assert.strictEqual(run.patch_digest, 'sha256:fake-patch-digest');
    const verificationContext = {
      owner: run.claimed_by,
      verificationToken: 'lifecycle-verification-token'
    };
    await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: { verification_token: verificationContext.verificationToken }
    });

    const passed = await recordCheckResult(run.id, {
      checkKey: 'unit-tests',
      status: 'passed',
      exitCode: 0,
      durationMs: 123,
      logExcerpt: 'all tests passed',
      candidateRevision: BASE_REVISION,
      candidatePatchDigest: 'sha256:fake-patch-digest'
    }, { verification: verificationContext });
    assert.strictEqual(passed.status, 'passed');
    await recordCheckResult(run.id, {
      checkKey: 'openapi-contract',
      status: 'passed',
      exitCode: 0,
      candidateRevision: BASE_REVISION
    }, { verification: verificationContext });
    const checks = await getCheckResults(run.id);
    assert.strictEqual(checks.length, 2);
    assert.ok(checks.every(check => check.candidate_revision === BASE_REVISION));

    const finalizeResult = await finalizeVerification(run.id, {
      expectedRequiredChecks: ['unit-tests', 'openapi-contract'],
      verification: verificationContext
    });
    run = finalizeResult.run;
    assert.strictEqual(run.status, RUN_STATES.REVIEW_READY);
    assert.ok(run.completed_at);

    const events = await getRunEvents(run.id, { limit: 100, offset: 0 });
    const seqs = events.map(event => event.seq);
    assert.deepStrictEqual(seqs, seqs.map((_, idx) => idx + 1));
    const types = events.map(event => event.event_type);
    assert.ok(types.includes('run.created'));
    assert.ok(types.includes('run.queued'));
    assert.ok(types.includes('run.running'));
    assert.ok(types.includes('runner.started'));
    assert.ok(types.includes('runner.file_change'));
    assert.ok(types.includes('runner.completed'));
    assert.ok(types.includes('runner.result'));
    assert.ok(types.includes('check.result'));
    assert.ok(types.includes('run.review_ready'));
    assert.strictEqual(events.at(-1).event_type, 'run.review_ready');
  });

  await t.test('rejects invalid transitions, stale events and repeated delivery safely', async () => {
    const queued = await launchRun({ task: makeTask('acme/permits#43') });

    await assert.rejects(
      () => transitionRun(queued.id, RUN_STATES.REVIEW_READY),
      error => error.code === 'INVALID_RUN_TRANSITION' && error.statusCode === 409
    );

    const claimed = await claimSpecificRun(queued.id, 'worker-1');
    assert.strictEqual(claimed.status, RUN_STATES.RUNNING);

    const staleAttempt = await ingestRunEvent(queued.id, {
      dedupeKey: 'stale-attempt-event',
      attempt: 2,
      eventType: 'runner.message',
      payload: { message: 'from old attempt' }
    });
    assert.strictEqual(staleAttempt.applied, false);
    assert.strictEqual(staleAttempt.stale, true);
    assert.strictEqual(staleAttempt.reason, 'attempt_mismatch');

    const staleStatus = await ingestRunEvent(queued.id, {
      dedupeKey: 'stale-status-event',
      expectedStatus: RUN_STATES.QUEUED,
      eventType: 'runner.message',
      payload: { message: 'from old status' }
    });
    assert.strictEqual(staleStatus.applied, false);
    assert.strictEqual(staleStatus.stale, true);
    assert.strictEqual(staleStatus.reason, 'status_mismatch');

    const firstProgress = await applyWorkerProgress(
      queued.id,
      { type: 'runner.tool', message: 'running tests' },
      { workerId: 'worker-1', attempt: 1, dedupeKey: 'progress-1' }
    );
    const repeatedProgress = await applyWorkerProgress(
      queued.id,
      { type: 'runner.tool', message: 'running tests' },
      { workerId: 'worker-1', attempt: 1, dedupeKey: 'progress-1' }
    );
    assert.strictEqual(firstProgress.applied, true);
    assert.strictEqual(repeatedProgress.applied, false);
    assert.strictEqual(repeatedProgress.duplicate, true);
    const toolEvents = (await getRunEvents(queued.id, { limit: 100 })).filter(e => e.event_type === 'runner.tool');
    assert.strictEqual(toolEvents.length, 1);

    const firstResult = await submitRunnerResult(
      queued.id,
      { outcome: 'completed', summary: 'done', resultRevision: BASE_REVISION, patchDigest: 'sha256:patch' },
      { workerId: 'worker-1', attempt: 1 }
    );
    const repeatedResult = await submitRunnerResult(
      queued.id,
      { outcome: 'completed', summary: 'done', resultRevision: BASE_REVISION, patchDigest: 'sha256:patch' },
      { workerId: 'worker-1', attempt: 1 }
    );
    assert.strictEqual(firstResult.applied, true);
    assert.strictEqual(repeatedResult.applied, false);
    assert.strictEqual(repeatedResult.duplicate, true);
    assert.strictEqual((await getRunById(queued.id)).status, RUN_STATES.VERIFYING);

    const staleAfterFinish = await applyWorkerProgress(
      queued.id,
      { type: 'runner.message', message: 'late progress' },
      { workerId: 'worker-1', attempt: 1 }
    );
    assert.strictEqual(staleAfterFinish.stale, true);
    assert.strictEqual((await getRunById(queued.id)).status, RUN_STATES.VERIFYING);

    const resultEvents = (await getRunEvents(queued.id, { limit: 100 })).filter(e => e.event_type === 'runner.result');
    assert.strictEqual(resultEvents.length, 1);
  });

  await t.test('duplicate launch requests cannot create a second run for the same attempt', async () => {
    const task = makeTask('acme/permits#44');
    const first = await launchRun({ task });
    assert.strictEqual(first.status, RUN_STATES.QUEUED);

    await assert.rejects(
      () => launchRun({ task }),
      error => error.code === 'DUPLICATE_RUN_LAUNCH' && error.statusCode === 409
    );
    await assert.rejects(
      () => launchRun({ task, attempt: 2 }),
      error => error.code === 'ACTIVE_ATTEMPT_EXISTS' && error.statusCode === 409
    );
    assert.strictEqual(inMemoryDb.agent_runs.filter(run => run.task_ref === 'acme/permits#44').length, 1);
  });

  await t.test('queued work is claimed atomically and duplicate claims get nothing', async () => {
    const runA = await launchRun({ task: makeTask('acme/permits#45') });
    const runB = await launchRun({ task: makeTask('acme/permits#46') });

    const claimA = await claimNextQueuedRun('worker-a');
    const claimB = await claimNextQueuedRun('worker-b');
    const noWork = await claimNextQueuedRun('worker-c');

    assert.strictEqual(claimA.id, runA.id);
    assert.strictEqual(claimA.claimed_by, 'worker-a');
    assert.strictEqual(claimB.id, runB.id);
    assert.strictEqual(claimB.claimed_by, 'worker-b');
    assert.strictEqual(noWork, null);

    const duplicate = await claimSpecificRun(runA.id, 'worker-b');
    assert.strictEqual(duplicate, null);
    assert.strictEqual((await getRunById(runA.id)).claimed_by, 'worker-a');

    const runningEvents = (await getRunEvents(runA.id, { limit: 100 })).filter(e => e.event_type === 'run.running');
    assert.strictEqual(runningEvents.length, 1);
  });

  await t.test('heartbeat tracks ownership and uncertain worker exit requires reconciliation before retry', async () => {
    const run = await launchRun({ task: makeTask('acme/permits#47') });
    const claimed = await claimSpecificRun(run.id, 'worker-1', { leaseMs: 5000 });

    const heartbeat = await heartbeatRun(run.id, 'worker-1', {
      leaseMs: 5000,
      claimToken: claimed.claim_token
    });
    assert.ok(heartbeat.heartbeat_at);
    assert.ok(heartbeat.lease_expires_at);
    await assert.rejects(
      () => heartbeatRun(run.id, 'wrong-worker', { claimToken: claimed.claim_token }),
      error => error.code === 'RUN_CLAIM_LOST'
    );
    await assert.rejects(
      () => heartbeatRun(run.id, 'worker-1', { leaseMs: 5000, claimToken: 'stale-token' }),
      error => error.code === 'RUN_CLAIM_LOST'
    );

    // Force the lease into the past to simulate a worker process that disappeared.
    await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.RUNNING,
      fields: { lease_expires_at: new Date(Date.now() - 1000) }
    });

    // A fresh worker restart recovers expired work as interrupted, not queued.
    const restartedWorker = new RunWorker({ workerId: 'worker-2', leaseMs: 1000 });
    const interrupted = await restartedWorker.recoverExpiredRuns();
    assert.strictEqual(interrupted.length, 1);
    assert.strictEqual(interrupted[0].status, RUN_STATES.INTERRUPTED);
    assert.strictEqual(interrupted[0].terminal_reason, 'worker_exit_uncertain');

    // Direct retry and a second attempt are blocked until an operator reconciles.
    await assert.rejects(
      () => transitionRun(run.id, RUN_STATES.QUEUED),
      error => error.code === 'RECONCILIATION_REQUIRED' && error.statusCode === 409
    );
    await assert.rejects(
      () => launchRun({ task: makeTask('acme/permits#47'), attempt: 2 }),
      error => error.code === 'RECONCILIATION_REQUIRED' && error.statusCode === 409
    );
    assert.strictEqual(await claimNextQueuedRun('worker-2'), null);

    const reconciled = await reconcileRun(run.id, {
      actor: 'operator-alice',
      action: 'retry',
      note: 'confirmed old worker stopped'
    });
    assert.strictEqual(reconciled.status, RUN_STATES.QUEUED);
    assert.strictEqual(reconciled.reconciled_by, 'operator-alice');
    assert.ok(reconciled.reconciled_at);

    const reclaimed = await claimNextQueuedRun('worker-2');
    assert.strictEqual(reclaimed.id, run.id);
    assert.strictEqual(reclaimed.attempt, 1);
    assert.strictEqual(reclaimed.claimed_by, 'worker-2');
  });

  await t.test('restarted worker completes a reconciled run with the fake runner', async () => {
    const fake = createFakeRunner({ id: 'claude_code', version: 'fake-claude-1.0.0' });
    registerRunnerAdapter(fake.adapter);
    const task = makeTask('acme/permits#48');
    const run = await launchRun({ task });

    // Simulate worker-1 claiming and then dying without releasing its lease.
    await claimSpecificRun(run.id, 'worker-1', { leaseMs: 50 });
    await new Promise(resolve => setTimeout(resolve, 80));

    const worker2 = new RunWorker({ workerId: 'worker-2', leaseMs: 1000, heartbeatIntervalMs: 25 });
    const interrupted = await worker2.recoverExpiredRuns();
    assert.strictEqual(interrupted.length, 1);
    assert.strictEqual(fake.state.starts.length, 0);

    await reconcileRun(run.id, { actor: 'operator-alice', action: 'retry', note: 'safe to retry' });
    const execution = await worker2.runOnce();
    assert.strictEqual(execution.runId, run.id);
    assert.strictEqual((await getRunById(run.id)).status, RUN_STATES.VERIFYING);
    assert.strictEqual(fake.state.starts.length, 1);
  });

  await t.test('active run cancellation signals the runner and ends cancelled', async () => {
    const fake = createFakeRunner({ id: 'claude_code', version: 'fake-claude-1.0.0', hang: true });
    registerRunnerAdapter(fake.adapter);
    const run = await launchRun({ task: makeTask('acme/permits#49') });

    const worker = new RunWorker({
      workerId: 'worker-cancel',
      leaseMs: 1000,
      heartbeatIntervalMs: 15
    });
    const executionPromise = worker.runOnce();
    assert.ok(await waitFor(() => fake.state.starts.length === 1), 'runner should start');

    const cancelResult = await cancelRun(run.id, { reason: 'operator cancelled', actor: 'operator-bob' });
    assert.strictEqual(cancelResult.cancellationRequested, true);
    assert.strictEqual(cancelResult.run.status, RUN_STATES.RUNNING);
    assert.ok(cancelResult.run.cancel_requested_at);

    const execution = await executionPromise;
    assert.strictEqual(execution.result.outcome, 'cancelled');
    const finalRun = await getRunById(run.id);
    assert.strictEqual(finalRun.status, RUN_STATES.CANCELLED);
    assert.strictEqual(finalRun.terminal_reason, 'cancelled_by_operator');
    assert.ok(fake.state.cancelCalls >= 1);

    const types = (await getRunEvents(run.id, { limit: 100 })).map(e => e.event_type);
    assert.ok(types.includes('run.cancel_requested'));
    assert.ok(types.includes('runner.result'));
  });

  await t.test('queued run cancellation is immediate and idempotent', async () => {
    const run = await launchRun({ task: makeTask('acme/permits#50') });
    const first = await cancelRun(run.id, { reason: 'not needed', actor: 'operator' });
    assert.strictEqual(first.run.status, RUN_STATES.CANCELLED);
    assert.strictEqual(first.cancellationRequested, false);
    const second = await cancelRun(run.id, { reason: 'not needed', actor: 'operator' });
    assert.strictEqual(second.alreadyCancelled, true);
    assert.strictEqual((await getRunEvents(run.id, { limit: 100 })).filter(e => e.event_type === 'run.cancelled').length, 1);
  });

  await t.test('worker handles missing runner result and malformed adapter failures as failed runs', async () => {
    const missing = createFakeRunner({
      id: 'claude_code',
      version: 'fake-claude-1.0.0',
      missingResult: true
    });
    registerRunnerAdapter(missing.adapter);
    const run1 = await launchRun({ task: makeTask('acme/permits#51') });
    const worker = new RunWorker({ workerId: 'worker-missing', leaseMs: 1000, heartbeatIntervalMs: 50 });
    const exec1 = await worker.runOnce();
    assert.strictEqual(exec1.result.outcome, 'failed');
    const failedRun = await getRunById(run1.id);
    assert.strictEqual(failedRun.status, RUN_STATES.FAILED);
    assert.strictEqual(failedRun.terminal_reason, 'missing_runner_result');
    assert.strictEqual(failedRun.failure_category, 'malformed_output');

    const crashing = createFakeRunner({
      id: 'claude_code',
      version: 'fake-claude-1.0.0',
      failStart: true,
      startError: 'boom'
    });
    registerRunnerAdapter(crashing.adapter);
    const run2 = await launchRun({ task: makeTask('acme/permits#52') });
    const exec2 = await worker.runOnce();
    assert.strictEqual(exec2.result.outcome, 'failed');
    const crashedRun = await getRunById(run2.id);
    assert.strictEqual(crashedRun.status, RUN_STATES.FAILED);
    assert.strictEqual(crashedRun.terminal_reason, 'runner_start_error');
  });

  await t.test('runner result over per-run cost budget fails with cost_limit category', async () => {
    const previous = process.env.AGENT_MAX_COST_USD_PER_RUN;
    process.env.AGENT_MAX_COST_USD_PER_RUN = '0.01';
    try {
      const run = await launchRun({ task: makeTask('acme/permits#54') });
      await claimSpecificRun(run.id, 'worker-cost');
      await submitRunnerResult(run.id, {
        outcome: 'completed',
        summary: 'done but expensive',
        resultRevision: 'rev-cost',
        patchDigest: 'sha256:cost-patch',
        costUsd: 0.5
      }, { workerId: 'worker-cost', attempt: 1 });
      const finalRun = await getRunById(run.id);
      assert.strictEqual(finalRun.status, RUN_STATES.FAILED);
      assert.strictEqual(finalRun.terminal_reason, 'cost_budget_exceeded');
      assert.strictEqual(finalRun.failure_category, 'cost_limit');
    } finally {
      if (previous === undefined) delete process.env.AGENT_MAX_COST_USD_PER_RUN;
      else process.env.AGENT_MAX_COST_USD_PER_RUN = previous;
    }
  });

  await t.test('runner token usage is persisted separately when USD cost is unknown', async () => {
    const run = await launchRun({ task: makeTask('acme/permits#55') });
    await claimSpecificRun(run.id, 'worker-usage');
    await submitRunnerResult(run.id, {
      outcome: 'completed',
      summary: 'done with unknown cost',
      resultRevision: 'rev-usage',
      patchDigest: 'sha256:usage-patch',
      costUsd: null,
      usage: {
        inputTokens: 4522,
        outputTokens: 3,
        reasoningTokens: 0,
        cacheReadTokens: 512,
        cacheWriteTokens: 0,
        totalTokens: 5037
      }
    }, { workerId: 'worker-usage', attempt: 1 });
    const finalRun = await getRunById(run.id);
    assert.strictEqual(finalRun.cost_usd, null);
    assert.strictEqual(finalRun.usage_json.inputTokens, 4522);
    assert.strictEqual(finalRun.usage_json.outputTokens, 3);
    assert.strictEqual(finalRun.usage_json.cacheReadTokens, 512);
    assert.strictEqual(finalRun.usage_json.totalTokens, 5037);
  });

  await t.test('check evidence must be bound to candidate revision or patch digest and truncates logs', async () => {
    const run = await launchRun({ task: makeTask('acme/permits#53') });
    await claimSpecificRun(run.id, 'worker-1');

    await assert.rejects(
      () => recordCheckResult(run.id, { checkKey: 'unit-tests', status: 'passed' }),
      error => error.code === 'CHECK_EVIDENCE_UNBOUND'
    );

    await submitRunnerResult(run.id, {
      outcome: 'completed',
      summary: 'done',
      resultRevision: null,
      patchDigest: 'sha256:candidate-patch',
      patchText: 'diff --git a/src/a.js b/src/a.js\n+export const a = 1;\n',
      changedFiles: ['src/a.js']
    }, { workerId: 'worker-1', attempt: 1 });
    const now = new Date();
    const tokenUpdate = await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: {
        verification_token: 'log-check-verification-token',
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + 60000)
      }
    });
    assert.strictEqual(tokenUpdate.affectedRows, 1);
    const longLog = 'x'.repeat(5000);
    const check = await recordCheckResult(run.id, {
      checkKey: 'unit-tests',
      status: 'failed',
      exitCode: 1,
      logExcerpt: longLog,
      candidatePatchDigest: 'sha256:candidate-patch'
    }, {
      verification: {
        owner: 'worker-1',
        verificationToken: 'log-check-verification-token',
        attempt: 1,
        candidateRevision: null,
        candidatePatchDigest: 'sha256:candidate-patch'
      }
    });
    assert.strictEqual(check.status, 'failed');
    assert.strictEqual(check.candidate_patch_digest, 'sha256:candidate-patch');
    assert.ok(check.log_excerpt.length < longLog.length);
    assert.ok(check.log_excerpt.includes('[truncated'));
    assert.ok(await countRunEvents(run.id) >= 4);
  });
});
