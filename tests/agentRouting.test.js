import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import repositoriesRouter from '../src/api/repositories.js';
import runsRouter from '../src/api/runs.js';
import {
  launchRun,
  claimSpecificRun,
  submitRunnerResult,
  recordCheckResult,
  heartbeatRun,
  recoverInterruptedRuns,
  reconcileRun,
  getRunEvents
} from '../src/agent/runEngine.js';
import {
  getRunById,
  updateRunConditional
} from '../src/agent/runRepository.js';
import {
  setRunnerConfig
} from '../src/agent/runnerConfig.js';
import {
  setRunnerReadiness,
  clearRunnerReadiness
} from '../src/agent/runnerRegistry.js';
import {
  setRoutingPolicy,
  getRoutingPolicy,
  recommendRunner,
  validateRoutingPolicyInput
} from '../src/agent/routingPolicy.js';
import { collectRoutingEvidence } from '../src/agent/routingEvidence.js';
import { launchFallbackAttempt } from '../src/agent/routingFallback.js';
import { finalizeVerification } from '../src/agent/reviewGate.js';
import { buildTaskPrompt } from '../src/agent/taskInstructions.js';
import { RUN_STATES } from '../src/agent/runStates.js';

const REPO = 'acme/permits';

function makeTask(taskReference = 'routing-task', overrides = {}) {
  return {
    contractVersion: 1,
    repositoryId: REPO,
    taskReference,
    issueReference: `${REPO}#42`,
    issueSnapshot: { url: `https://github.com/${REPO}/issues/42`, title: 'Routing task', body: 'Body' },
    acceptanceCriteria: ['One', 'Two'],
    approvedScope: { summary: 'Routing scope', paths: ['src/routing.js'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4',
    ...overrides
  };
}

async function readyAll() {
  setRunnerReadiness('claude_code', { configured: true, ready: true, version: '1.0.0' });
  setRunnerReadiness('codex', { configured: true, ready: true, version: '2.0.0' });
  setRunnerReadiness('opencode', { configured: true, ready: true, version: '3.0.0' });
  await setRunnerConfig(REPO, {
    enabledRunners: ['claude_code', 'codex', 'opencode'],
    defaultRunner: 'claude_code'
  });
}

async function attachVerificationClaim(runId, claimed) {
  const now = new Date();
  const verificationToken = `test-verification-${Date.now()}-${Math.random()}`;
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: RUN_STATES.VERIFYING,
    expectedClaimedBy: claimed.claimed_by,
    expectedClaimToken: claimed.claim_token,
    requireNoVerificationClaim: true,
    fields: {
      verification_token: verificationToken,
      heartbeat_at: now,
      lease_expires_at: new Date(now.getTime() + 60000)
    }
  });
  assert.strictEqual(affectedRows, 1);
  const updated = await getRunById(runId);
  return {
    owner: claimed.claimed_by,
    verificationToken,
    attempt: updated.attempt,
    candidateRevision: updated.result_commit ?? null,
    candidatePatchDigest: updated.patch_digest ?? null
  };
}

async function makeFailedRun(taskReference, { reason = 'timeout', summary = 'Previous summary', costUsd = 0.02, runnerSelection = null } = {}) {
  const run = await launchRun({
    task: makeTask(taskReference),
    ...(runnerSelection ? { runnerSelection } : {})
  });
  await claimSpecificRun(run.id, 'worker-routing');
  await submitRunnerResult(run.id, {
    outcome: 'failed',
    reason,
    summary,
    costUsd
  }, { workerId: 'worker-routing', attempt: 1 });
  return getRunById(run.id);
}

test('AS-36–39 routing evidence, recommendation, automatic selection and controlled fallback', async (t) => {
  t.beforeEach(async () => {
    resetInMemoryDb();
    clearRunnerReadiness();
    process.env.AGENT_REPOSITORY_IDS = REPO;
    await readyAll();
  });

  t.after(() => {
    clearRunnerReadiness();
    delete process.env.AGENT_REPOSITORY_IDS;
  });

  await t.test('AS-36 evidence reports elapsed/check/rework/cost and keeps unknowns explicit', async () => {
    await setRoutingPolicy(REPO, { mode: 'off', policy: { version: 1 } });

    // Claude run reaches review_ready with passing required checks and known cost.
    const run1 = await launchRun({ task: makeTask('evidence-claude') });
    const claimed1 = await claimSpecificRun(run1.id, 'worker-evidence');
    await submitRunnerResult(run1.id, {
      outcome: 'completed',
      summary: 'done',
      resultRevision: 'rev-1',
      patchDigest: 'sha256:evidence-patch',
      costUsd: 0.02
    }, { workerId: 'worker-evidence', attempt: 1 });
    const verification1 = await attachVerificationClaim(run1.id, claimed1);
    await recordCheckResult(run1.id, {
      checkKey: 'tests',
      status: 'passed',
      exitCode: 0,
      candidateRevision: 'rev-1',
      candidatePatchDigest: 'sha256:evidence-patch'
    }, { verification: verification1 });
    const finalized = await finalizeVerification(run1.id, {
      expectedRequiredChecks: ['tests'],
      verification: verification1
    });
    assert.strictEqual(finalized.run.status, RUN_STATES.REVIEW_READY);

    // Codex failed run with unknown cost and no check evidence.
    const run2 = await makeFailedRun('evidence-codex', {
      reason: 'timeout',
      costUsd: null,
      runnerSelection: { runnerId: 'codex' }
    });
    assert.strictEqual(run2.status, RUN_STATES.FAILED);

    // Attempt 2 marks rework on the second task.
    await launchRun({ task: makeTask('evidence-claude'), attempt: 2, parentRunId: run1.id });

    const evidence = await collectRoutingEvidence({ repositoryId: REPO });
    assert.strictEqual(evidence.repositoryId, REPO);
    assert.strictEqual(evidence.totalRuns, 3);
    assert.ok(evidence.caution.includes('representative'));
    const claude = evidence.runners.find(item => item.runnerId === 'claude_code');
    assert.strictEqual(claude.totalRuns, 2);
    assert.strictEqual(claude.outcomes.reviewReady, 1);
    assert.strictEqual(claude.requiredChecks.passed, 1);
    assert.strictEqual(claude.requiredChecks.passRate, 1);
    assert.strictEqual(claude.costUsd.status, 'partial');
    assert.strictEqual(claude.costUsd.knownTotal, 0.02);
    assert.strictEqual(claude.costUsd.unknownRuns, 1);
    assert.strictEqual(claude.reviewRework.attempts, 1);
    assert.ok(claude.reviewRework.rate > 0);
    assert.ok(claude.elapsedTimeMs.samples >= 1);

    const codex = evidence.runners.find(item => item.runnerId === 'codex');
    assert.strictEqual(codex.totalRuns, 1);
    assert.strictEqual(codex.costUsd.status, 'unknown');
    assert.strictEqual(codex.costUsd.unknownRuns, 1);
    assert.strictEqual(codex.requiredChecks.unknown, 0);
    assert.strictEqual(evidence.unknownFields.cost, true);
  });

  await t.test('AS-37 policy validation and recommendation mode proposes runner without changing launch', async () => {
    assert.throws(
      () => validateRoutingPolicyInput({ mode: 'always' }),
      error => error.code === 'INVALID_ROUTING_POLICY'
    );
    assert.throws(
      () => validateRoutingPolicyInput({ mode: 'automatic', policy: { preferredOrder: ['not_a_runner'] } }),
      error => error.code === 'INVALID_ROUTING_POLICY'
    );
    assert.throws(
      () => validateRoutingPolicyInput({ mode: 'automatic', policy: { fallback: { shareContext: ['hostSecrets'] } } }),
      error => error.code === 'INVALID_ROUTING_POLICY'
    );
    assert.throws(
      () => validateRoutingPolicyInput({ mode: 'off', policy: { apiKey: 'secret' } }),
      error => error.code === 'INVALID_ROUTING_POLICY'
    );

    const policy = await setRoutingPolicy(REPO, {
      mode: 'recommend',
      policy: {
        version: 2,
        preferredOrder: ['codex'],
        rules: [
          { runnerId: 'codex', when: { checkProfileId: 'node-api', maxAcceptanceCriteria: 2 } },
          { runnerId: 'opencode', when: { pathPrefix: 'billing/' } }
        ]
      }
    });
    assert.strictEqual(policy.mode, 'recommend');
    assert.strictEqual(policy.version, 2);

    const matched = await recommendRunner({ repositoryId: REPO, task: makeTask('rule-match') });
    assert.strictEqual(matched.mode, 'recommend');
    assert.strictEqual(matched.policyVersion, 2);
    assert.strictEqual(matched.recommendation.runnerId, 'codex');
    assert.ok(matched.recommendation.reason.includes('rule matched'));
    assert.deepStrictEqual(matched.eligibleRunners.sort(), ['claude_code', 'codex', 'opencode']);

    const preferred = await recommendRunner({
      repositoryId: REPO,
      task: makeTask('many-criteria', { acceptanceCriteria: ['1', '2', '3', '4'] })
    });
    assert.strictEqual(preferred.recommendation.runnerId, 'codex');
    assert.strictEqual(preferred.reason, 'preferred_order');

    const billing = await recommendRunner({
      repositoryId: REPO,
      task: makeTask('billing-task', {
        acceptanceCriteria: ['1', '2', '3', '4'],
        approvedScope: { summary: 'billing', paths: ['billing/invoice.js'] }
      })
    });
    assert.strictEqual(billing.recommendation.runnerId, 'opencode', 'billing path rule matches after the more specific criteria rule does not');

    // Ineligible codex is filtered out and recommendation picks next eligible.
    setRunnerReadiness('codex', { configured: true, ready: false, version: '2.0.0', reason: 'CLI missing' });
    const filtered = await recommendRunner({ repositoryId: REPO, task: makeTask('codex-down') });
    assert.strictEqual(filtered.recommendation.runnerId, 'claude_code');
    assert.ok(filtered.excluded.some(item => item.runnerId === 'codex' && item.reason === 'not_ready'));

    // Recommend mode does not automatically change launch selection.
    setRunnerReadiness('codex', { configured: true, ready: true, version: '2.0.0' });
    const launched = await launchRun({ task: makeTask('recommend-no-auto') });
    assert.strictEqual(launched.runner_id, 'claude_code');
    assert.strictEqual(launched.runner_selection_source, 'repo_default');
    assert.strictEqual(launched.routing_policy_version, null);

    const off = await setRoutingPolicy(REPO, { mode: 'off', policy: { version: 3 } });
    assert.strictEqual(off.mode, 'off');
    const offRecommendation = await recommendRunner({ repositoryId: REPO, task: makeTask('off-task') });
    assert.strictEqual(offRecommendation.recommendation, null);
    assert.strictEqual(offRecommendation.reason.startsWith('Routing policy is off'), true);
  });

  await t.test('AS-38 automatic selection records policy version/reason; manual choice stays authoritative', async () => {
    await setRoutingPolicy(REPO, {
      mode: 'automatic',
      policy: {
        version: 5,
        preferredOrder: ['codex'],
        rules: [{ runnerId: 'opencode', when: { taskReferencePattern: '^auto-opencode-' } }]
      }
    });

    const auto = await launchRun({ task: makeTask('auto-normal') });
    assert.strictEqual(auto.runner_id, 'codex');
    assert.strictEqual(auto.runner_selection_source, 'routing_policy');
    assert.strictEqual(auto.routing_policy_version, 5);
    assert.strictEqual(auto.routing_recommendation, 'codex');
    assert.ok(auto.routing_reason.includes('Policy v5 preferred order'));
    const events = await getRunEvents(auto.id, { limit: 20 });
    const createdEvent = events.find(event => event.event_type === 'run.created');
    assert.strictEqual(createdEvent.payload.routingPolicyVersion, 5);
    assert.strictEqual(createdEvent.payload.selectionSource, 'routing_policy');

    const ruleAuto = await launchRun({ task: makeTask('auto-opencode-form') });
    assert.strictEqual(ruleAuto.runner_id, 'opencode');
    assert.strictEqual(ruleAuto.runner_selection_source, 'routing_policy');

    // Manual choice overrides automatic policy.
    const manual = await launchRun({
      task: makeTask('auto-manual'),
      runnerSelection: { runnerId: 'claude_code' }
    });
    assert.strictEqual(manual.runner_id, 'claude_code');
    assert.strictEqual(manual.runner_selection_source, 'manual_override');
    assert.strictEqual(manual.routing_policy_version, null);

    // Automatic recommendation filters out unavailable preferred runner.
    setRunnerReadiness('codex', { configured: true, ready: false, version: '2.0.0', reason: 'down' });
    const fallbackAuto = await launchRun({ task: makeTask('auto-codex-down') });
    assert.strictEqual(fallbackAuto.runner_id, 'claude_code');
    assert.strictEqual(fallbackAuto.runner_selection_source, 'routing_policy');
    assert.ok(fallbackAuto.routing_reason.includes('Policy v5 has no matching rule'));
  });

  await t.test('AS-38/39 routing settings and recommendation APIs require auth and reject secrets/wrong repo', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/runs', runsRouter);
    app.use('/api/repositories', repositoriesRouter);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const encoded = encodeURIComponent(REPO);
      const request = async (path, options = {}) => {
        const response = await fetch(`${baseUrl}${path}`, {
          method: options.method || 'GET',
          headers: {
            'x-portal-key': getPortalSecret(),
            ...(options.body ? { 'content-type': 'application/json' } : {})
          },
          body: options.body ? JSON.stringify(options.body) : undefined
        });
        return { status: response.status, body: await response.json() };
      };
      const settings = await request(`/api/repositories/${encoded}/routing-settings`, {
        method: 'PUT',
        body: { mode: 'recommend', policy: { version: 1, preferredOrder: ['codex'] } }
      });
      assert.strictEqual(settings.status, 200);
      assert.strictEqual(settings.body.settings.mode, 'recommend');
      const bad = await request(`/api/repositories/${encoded}/routing-settings`, {
        method: 'PUT',
        body: { mode: 'automatic', policy: { apiKey: 'nope' } }
      });
      assert.strictEqual(bad.status, 400);
      const recommendation = await request(`/api/repositories/${encoded}/routing-recommendation`, {
        method: 'POST',
        body: { task: makeTask('api-recommend') }
      });
      assert.strictEqual(recommendation.status, 200);
      assert.strictEqual(recommendation.body.recommendation.runnerId, 'codex');
      assert.strictEqual(inMemoryDb.agent_runs.length, 0, 'recommendation must not create a run');
      const evidence = await request(`/api/repositories/${encoded}/routing-evidence`);
      assert.strictEqual(evidence.status, 200);
      assert.strictEqual(evidence.body.evidence.totalRuns, 0);
      const forbidden = await request('/api/repositories/acme%2Fsecret/routing-settings', { method: 'PUT', body: { mode: 'off' } });
      assert.strictEqual(forbidden.status, 403);
    } finally {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(() => resolve()));
    }
  });

  await t.test('AS-39 controlled fallback requires approval, allowed failure, budget/attempt limits and no concurrent duplicate work', async () => {
    await setRoutingPolicy(REPO, {
      mode: 'off',
      policy: {
        version: 7,
        fallback: {
          enabled: true,
          requireApproval: true,
          maxAttemptsPerTask: 3,
          maxCostUsdPerTask: 0.05,
          allowedFailureReasons: ['timeout', 'runner_failed'],
          deniedRunners: ['opencode'],
          shareContext: ['previousSummary']
        }
      }
    });

    const failed = await makeFailedRun('fallback-task', {
      reason: 'timeout',
      summary: 'Private previous summary',
      costUsd: 0.02
    });
    assert.strictEqual(failed.status, RUN_STATES.FAILED);

    await assert.rejects(
      () => launchFallbackAttempt({ runId: failed.id, actor: 'operator-alice', nextRunnerId: 'codex' }),
      error => error.code === 'FALLBACK_APPROVAL_REQUIRED'
    );
    await assert.rejects(
      () => launchFallbackAttempt({ runId: failed.id, actor: 'operator-alice', nextRunnerId: 'opencode', approved: true }),
      error => error.code === 'FALLBACK_RUNNER_DENIED'
    );
    await assert.rejects(
      () => launchFallbackAttempt({ runId: failed.id, actor: 'operator-alice', nextRunnerId: 'claude_code', approved: true }),
      error => error.code === 'FALLBACK_SAME_RUNNER'
    );

    const cancelledRun = await launchRun({ task: makeTask('fallback-cancelled') });
    await claimSpecificRun(cancelledRun.id, 'worker-routing');
    await submitRunnerResult(cancelledRun.id, {
      outcome: 'cancelled',
      reason: 'cancelled_by_operator',
      summary: 'cancelled'
    }, { workerId: 'worker-routing', attempt: 1 });
    await assert.rejects(
      () => launchFallbackAttempt({ runId: cancelledRun.id, actor: 'operator-alice', nextRunnerId: 'codex', approved: true }),
      error => error.code === 'FALLBACK_REASON_NOT_ALLOWED'
    );

    // Interrupted run requires reconciliation before fallback.
    const interruptedRun = await launchRun({ task: makeTask('fallback-interrupted') });
    await claimSpecificRun(interruptedRun.id, 'worker-interrupted', { leaseMs: 1000 });
    await updateRunConditional(interruptedRun.id, {
      expectedStatus: RUN_STATES.RUNNING,
      fields: { lease_expires_at: new Date(Date.now() - 1000) }
    });
    await recoverInterruptedRuns();
    await assert.rejects(
      () => launchFallbackAttempt({ runId: interruptedRun.id, actor: 'operator-alice', nextRunnerId: 'codex', approved: true }),
      error => error.code === 'RECONCILIATION_REQUIRED'
    );
    await reconcileRun(interruptedRun.id, { actor: 'operator-alice', action: 'fail', note: 'worker stopped' });
    await assert.rejects(
      () => launchFallbackAttempt({ runId: interruptedRun.id, actor: 'operator-alice', nextRunnerId: 'codex', approved: true }),
      error => error.code === 'FALLBACK_REASON_NOT_ALLOWED'
    );

    const fallback = await launchFallbackAttempt({
      runId: failed.id,
      actor: 'operator-alice',
      nextRunnerId: 'codex',
      approved: true
    });
    assert.strictEqual(fallback.attempt, 2);
    assert.strictEqual(fallback.parent_run_id, failed.id);
    assert.strictEqual(fallback.runner_id, 'codex');
    assert.strictEqual(fallback.runner_selection_source, 'fallback');
    assert.strictEqual(fallback.routing_policy_version, 7);
    assert.ok(fallback.routing_reason.includes('Fallback from run'));
    assert.strictEqual(fallback.status, RUN_STATES.QUEUED);
    assert.strictEqual(fallback.follow_up_context.fallbackFromRunId, failed.id);
    assert.strictEqual(fallback.follow_up_context.previousFailureReason, 'timeout');
    assert.strictEqual(fallback.follow_up_context.sharedContext.previousSummary, 'Private previous summary');
    assert.strictEqual(fallback.follow_up_context.sharedContext.previousQuestion, undefined);
    const prompt = buildTaskPrompt({ task: fallback.task_contract, followUp: fallback.follow_up_context });
    assert.ok(prompt.includes('Fallback context'));
    assert.ok(prompt.includes('Private previous summary'));
    const priorEvents = await getRunEvents(failed.id, { limit: 20 });
    assert.ok(priorEvents.some(event => event.event_type === 'fallback.created'));

    const categoryFallback = await launchRun({ task: makeTask('fallback-category-match') });
    await claimSpecificRun(categoryFallback.id, 'worker-routing');
    await submitRunnerResult(categoryFallback.id, {
      outcome: 'failed',
      reason: 'upstream_error',
      summary: 'HTTP 429 Too Many Requests',
      costUsd: 0.01
    }, { workerId: 'worker-routing', attempt: 1 });
    const categoryPrior = await getRunById(categoryFallback.id);
    assert.strictEqual(categoryPrior.failure_category, 'rate_limit');
    await setRoutingPolicy(REPO, {
      mode: 'off',
      policy: {
        version: 8,
        fallback: {
          enabled: true,
          requireApproval: false,
          maxAttemptsPerTask: 2,
          allowedFailureReasons: ['rate_limit'],
          deniedRunners: [],
          shareContext: []
        }
      }
    });
    const categoryFallbackRun = await launchFallbackAttempt({
      runId: categoryFallback.id,
      actor: 'operator-alice',
      nextRunnerId: 'codex',
      approved: true
    });
    assert.strictEqual(categoryFallbackRun.attempt, 2);
    assert.strictEqual(categoryFallbackRun.runner_id, 'codex');

    // Restore policy for the rest of this scenario.
    await setRoutingPolicy(REPO, {
      mode: 'off',
      policy: {
        version: 7,
        fallback: {
          enabled: true,
          requireApproval: true,
          maxAttemptsPerTask: 3,
          maxCostUsdPerTask: 0.05,
          allowedFailureReasons: ['timeout', 'runner_failed'],
          deniedRunners: ['opencode'],
          shareContext: ['previousSummary']
        }
      }
    });

    // Concurrent duplicate work is prevented while fallback attempt is active.
    await assert.rejects(
      () => launchFallbackAttempt({
        runId: failed.id,
        actor: 'operator-alice',
        nextRunnerId: 'codex',
        approved: true
      }),
      error => error.code === 'RUN_NOT_STOPPED' || error.code === 'ACTIVE_ATTEMPT_EXISTS'
    );

    // Attempt limit: fail attempt 2 then attempt 3; a fourth attempt is rejected.
    await claimSpecificRun(fallback.id, 'worker-routing-2');
    await submitRunnerResult(fallback.id, {
      outcome: 'failed',
      reason: 'runner_failed',
      summary: 'second failed',
      costUsd: 0.01
    }, { workerId: 'worker-routing-2', attempt: 2 });
    const fallback2 = await launchFallbackAttempt({
      runId: fallback.id,
      actor: 'operator-alice',
      nextRunnerId: 'claude_code',
      approved: true
    });
    assert.strictEqual(fallback2.attempt, 3);
    await claimSpecificRun(fallback2.id, 'worker-routing-3');
    await submitRunnerResult(fallback2.id, {
      outcome: 'failed',
      reason: 'runner_failed',
      summary: 'third failed',
      costUsd: 0.01
    }, { workerId: 'worker-routing-3', attempt: 3 });
    await assert.rejects(
      () => launchFallbackAttempt({
        runId: fallback2.id,
        actor: 'operator-alice',
        nextRunnerId: 'codex',
        approved: true
      }),
      error => error.code === 'FALLBACK_ATTEMPT_LIMIT'
    );

    // Budget limit test on a fresh task/policy.
    await setRoutingPolicy(REPO, {
      mode: 'off',
      policy: {
        version: 8,
        fallback: {
          enabled: true,
          requireApproval: false,
          maxAttemptsPerTask: 3,
          maxCostUsdPerTask: 0.01,
          allowedFailureReasons: ['timeout']
        }
      }
    });
    const expensive = await makeFailedRun('fallback-budget', { reason: 'timeout', costUsd: 0.02 });
    await assert.rejects(
      () => launchFallbackAttempt({ runId: expensive.id, actor: 'operator-alice', nextRunnerId: 'codex' }),
      error => error.code === 'FALLBACK_BUDGET_EXCEEDED'
    );
    const unknownCost = await makeFailedRun('fallback-budget-unknown', { reason: 'timeout', costUsd: null });
    await assert.rejects(
      () => launchFallbackAttempt({ runId: unknownCost.id, actor: 'operator-alice', nextRunnerId: 'codex' }),
      error => error.code === 'FALLBACK_BUDGET_UNKNOWN'
    );
  });
});
