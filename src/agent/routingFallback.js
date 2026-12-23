import {
  getRunById,
  getRunsForTask,
  appendRunEvent
} from './runRepository.js';
import {
  launchRun
} from './runEngine.js';
import {
  getRoutingPolicy
} from './routingPolicy.js';
import {
  resolveRunnerSelection
} from './runnerConfig.js';
import {
  RUN_STATES
} from './runStates.js';

export class FallbackError extends Error {
  constructor(message, code = 'FALLBACK_REJECTED', statusCode = 409, details = {}) {
    super(message);
    this.name = 'FallbackError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const ACTIVE_STATES = [
  RUN_STATES.CREATED,
  RUN_STATES.QUEUED,
  RUN_STATES.RUNNING,
  RUN_STATES.VERIFYING
];

/**
 * Controlled fallback (AS-39): starts a distinct recorded attempt on another
 * runner only after the prior attempt stopped/reconciled and policy permits it.
 */
export async function launchFallbackAttempt({
  runId,
  actor,
  nextRunnerId,
  approved = false,
  env = process.env
}) {
  if (typeof actor !== 'string' || actor.trim() === '') {
    throw new FallbackError('actor is required for fallback', 'ACTOR_REQUIRED', 400);
  }
  const prior = await getRunById(runId);
  if (!prior) throw new FallbackError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);

  if (ACTIVE_STATES.includes(prior.status)) {
    throw new FallbackError(
      `Prior run #${prior.id} is still ${prior.status}; stop or reconcile it before fallback`,
      'RUN_NOT_STOPPED',
      409
    );
  }
  if (prior.status === RUN_STATES.INTERRUPTED && !prior.reconciled_at) {
    throw new FallbackError(
      `Interrupted run #${prior.id} must be reconciled before fallback`,
      'RECONCILIATION_REQUIRED',
      409
    );
  }

  const policyRecord = await getRoutingPolicy(prior.repository_id);
  const fallbackPolicy = policyRecord?.policy?.fallback;
  if (!fallbackPolicy?.enabled) {
    throw new FallbackError(
      `Fallback is not enabled for ${prior.repository_id}`,
      'FALLBACK_NOT_ENABLED',
      409
    );
  }
  if (fallbackPolicy.requireApproval !== false && approved !== true) {
    throw new FallbackError(
      'Fallback requires explicit approver confirmation (approved: true)',
      'FALLBACK_APPROVAL_REQUIRED',
      403
    );
  }

  const failureReason = prior.terminal_reason || 'unknown';
  const failureCategory = prior.failure_category || null;
  const reasonAllowed = fallbackPolicy.allowedFailureReasons.includes(failureReason)
    || (failureCategory && fallbackPolicy.allowedFailureReasons.includes(failureCategory));
  if (!reasonAllowed) {
    throw new FallbackError(
      `Failure reason "${failureReason}"${failureCategory ? ` / category "${failureCategory}"` : ''} is not permitted for automatic/controlled fallback`,
      'FALLBACK_REASON_NOT_ALLOWED',
      409,
      { failureReason, failureCategory, allowedFailureReasons: fallbackPolicy.allowedFailureReasons }
    );
  }

  if (typeof nextRunnerId !== 'string' || !nextRunnerId) {
    throw new FallbackError('nextRunnerId is required', 'NEXT_RUNNER_REQUIRED', 400);
  }
  if (fallbackPolicy.deniedRunners.includes(nextRunnerId)) {
    throw new FallbackError(
      `Runner "${nextRunnerId}" is denied by the fallback policy`,
      'FALLBACK_RUNNER_DENIED',
      403
    );
  }
  if (nextRunnerId === prior.runner_id) {
    throw new FallbackError(
      'Fallback must target a different runner from the failed attempt',
      'FALLBACK_SAME_RUNNER',
      400
    );
  }
  // Validate runner enabled/configured/ready before creating any attempt.
  const selection = await resolveRunnerSelection({
    repositoryId: prior.repository_id,
    explicitRunnerId: nextRunnerId
  });

  const taskRuns = await getRunsForTask(prior.repository_id, prior.task_ref);
  if (taskRuns.some(run => ACTIVE_STATES.includes(run.status))) {
    throw new FallbackError(
      `Task ${prior.task_ref} already has an active attempt; duplicate work is prevented`,
      'ACTIVE_ATTEMPT_EXISTS',
      409
    );
  }
  if (taskRuns.length >= fallbackPolicy.maxAttemptsPerTask) {
    throw new FallbackError(
      `Attempt limit (${fallbackPolicy.maxAttemptsPerTask}) reached for task ${prior.task_ref}`,
      'FALLBACK_ATTEMPT_LIMIT',
      409,
      { attempts: taskRuns.length, maxAttemptsPerTask: fallbackPolicy.maxAttemptsPerTask }
    );
  }
  if (fallbackPolicy.maxCostUsdPerTask !== null && fallbackPolicy.maxCostUsdPerTask !== undefined) {
    const knownCost = taskRuns.reduce((sum, run) => {
      const value = Number(run.cost_usd);
      return Number.isFinite(value) && run.cost_usd !== null ? sum + value : sum;
    }, 0);
    const unknownCost = taskRuns.some(run => run.cost_usd === null || run.cost_usd === undefined);
    if (unknownCost) {
      throw new FallbackError(
        'Cannot enforce fallback cost budget because prior attempt cost is unknown',
        'FALLBACK_BUDGET_UNKNOWN',
        409
      );
    }
    if (knownCost >= fallbackPolicy.maxCostUsdPerTask) {
      throw new FallbackError(
        `Fallback budget limit ($${fallbackPolicy.maxCostUsdPerTask}) reached for task ${prior.task_ref}`,
        'FALLBACK_BUDGET_EXCEEDED',
        409,
        { knownCostUsd: knownCost, maxCostUsdPerTask: fallbackPolicy.maxCostUsdPerTask }
      );
    }
  }

  const shareContext = new Set(fallbackPolicy.shareContext || []);
  const shared = {};
  if (shareContext.has('previousSummary') && prior.outcome_summary) {
    shared.previousSummary = prior.outcome_summary;
  }
  if (shareContext.has('previousQuestion') && prior.question) {
    shared.previousQuestion = prior.question;
  }
  if (shareContext.has('issueSnapshot') && prior.task_contract?.issueSnapshot) {
    shared.issueSnapshot = prior.task_contract.issueSnapshot;
  }

  const nextAttempt = Math.max(...taskRuns.map(run => Number(run.attempt))) + 1;
  const followUpContext = {
    fallbackFromRunId: prior.id,
    previousAttempt: prior.attempt,
    previousRunnerId: prior.runner_id,
    previousFailureReason: failureReason,
    actor: actor.trim(),
    approved: true,
    sharedContext: shared
  };

  const nextRun = await launchRun({
    task: prior.task_contract,
    runnerSelection: { runnerId: selection.runnerId },
    attempt: nextAttempt,
    parentRunId: prior.id,
    followUpContext,
    selectionSourceOverride: 'fallback',
    routingMetadata: {
      policyVersion: policyRecord.version,
      reason: `Fallback from run #${prior.id} (${failureReason}) to ${selection.runnerId}`,
      recommendation: selection.runnerId
    }
  });

  await appendRunEvent(prior.id, {
    eventType: 'fallback.created',
    payload: {
      actor: actor.trim(),
      nextRunId: nextRun.id,
      nextAttempt,
      nextRunnerId: selection.runnerId,
      previousFailureReason: failureReason,
      policyVersion: policyRecord.version
    },
    dedupeKey: `fallback:${prior.id}:${nextRun.id}`
  });

  return nextRun;
}
