import {
  createRunRecord,
  getRunById,
  getRunByTaskAttempt,
  getLatestRunForTask,
  getRunsForTask,
  updateRunConditional,
  appendRunEvent,
  getRunEventByDedupe,
  getRunEvents,
  countRunEvents,
  insertVerificationCheckResult,
  getCheckResults,
  listActiveWorkerRuns,
  findNextQueuedRun
} from './runRepository.js';
import { randomUUID } from 'node:crypto';
import { normalizeVerificationGuard } from './verificationOwnership.js';
import { assertTaskContract } from './taskContract.js';
import {
  RUN_STATES,
  assertTransition,
  canTransition,
  isActiveWorkerState,
  RunConflictError
} from './runStates.js';
import { assertRepositoryAuthorized } from './repositoryAccess.js';
import { resolveRunnerSelection, RunnerUnavailableError } from './runnerConfig.js';
import { resolveLaunchRunner } from './routingPolicy.js';
import {
  normalizeProgressEvent,
  normalizeRunnerResult
} from './runnerContract.js';
import { classifyFailureCategory } from './failureCategories.js';

export class RunNotFoundError extends Error {
  constructor(runId) {
    super(`Run #${runId} not found`);
    this.name = 'RunNotFoundError';
    this.code = 'RUN_NOT_FOUND';
    this.statusCode = 404;
  }
}

function requireWorkerId(workerId) {
  if (typeof workerId !== 'string' || workerId.trim() === '') {
    throw new RunConflictError('workerId is required', 'WORKER_ID_REQUIRED', 400);
  }
  return workerId.trim();
}

function leaseDate(now, leaseMs) {
  return new Date(now.getTime() + leaseMs);
}

function truncateLog(log, maxChars = 4000) {
  if (log === null || log === undefined) return null;
  const text = String(log);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars]`;
}

function publicEventDedupe(runId, attempt, suffix) {
  return `run:${runId}:attempt:${attempt}:${suffix}`;
}

export function buildCorrectedFollowUpContext(parent, checks = []) {
  if (!parent || !['blocked', 'failed', 'needs_input'].includes(parent.status)) return null;
  const failedChecks = (Array.isArray(checks) ? checks : [])
    .filter(check => ['failed', 'error'].includes(check.status))
    .map(check => ({
      checkKey: check.check_key,
      status: check.status,
      exitCode: check.exit_code,
      logExcerpt: truncateLog(check.log_excerpt, 2000)
    }));
  return {
    correctedFromRunId: parent.id,
    parentRunId: parent.id,
    previousAttempt: parent.attempt,
    previousOutcome: truncateLog(parent.outcome_summary, 3000),
    previousQuestion: parent.question || null,
    previousFailureReason: parent.terminal_reason || parent.status,
    previousFailureCategory: parent.failure_category || null,
    changedFiles: Array.isArray(parent.changed_files) ? parent.changed_files : [],
    failedChecks,
    recordedAt: new Date().toISOString()
  };
}

/**
 * Resolve runner selection, persist it, then queue the run.
 * Duplicate launch requests for the same task attempt are rejected.
 */
export async function launchRun({
  task,
  runnerSelection = null,
  attempt = 1,
  parentRunId = null,
  launchKey = null,
  followUpContext = null,
  selectionSourceOverride = null,
  routingMetadata = null
}) {
  const contract = assertTaskContract(task);
  const repositoryId = contract.repositoryId;
  const taskRef = contract.taskReference;
  assertRepositoryAuthorized(repositoryId);

  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RunConflictError('attempt must be a positive integer', 'INVALID_ATTEMPT', 400);
  }
  if (runnerSelection !== null && runnerSelection !== undefined && typeof runnerSelection !== 'object') {
    throw new RunnerUnavailableError('runnerSelection must be an object', 'INVALID_RUNNER_SELECTION', 400);
  }
  const explicitRunnerId = runnerSelection?.runnerId ?? null;

  const existingAttempt = await getRunByTaskAttempt(repositoryId, taskRef, attempt);
  if (existingAttempt) {
    throw new RunConflictError(
      `A run already exists for ${taskRef} attempt ${attempt}`,
      'DUPLICATE_RUN_LAUNCH',
      409
    );
  }

  const latest = await getLatestRunForTask(repositoryId, taskRef);
  if (latest) {
    if (attempt <= Number(latest.attempt)) {
      throw new RunConflictError(
        `Attempt ${attempt} is not newer than existing attempt ${latest.attempt}`,
        'DUPLICATE_RUN_LAUNCH',
        409
      );
    }
    if (['created', 'queued', 'running', 'verifying'].includes(latest.status)) {
      throw new RunConflictError(
        `Task ${taskRef} already has active attempt ${latest.attempt} (${latest.status})`,
        'ACTIVE_ATTEMPT_EXISTS',
        409
      );
    }
    if (latest.status === RUN_STATES.INTERRUPTED && !latest.reconciled_at) {
      throw new RunConflictError(
        `Attempt ${latest.attempt} was interrupted and must be reconciled before another attempt can start`,
        'RECONCILIATION_REQUIRED',
        409
      );
    }
  }

  const maxTaskCostRaw = process.env.AGENT_MAX_TASK_COST_USD;
  if (maxTaskCostRaw !== undefined && maxTaskCostRaw !== null && String(maxTaskCostRaw).trim() !== '') {
    const maxTaskCost = Number(maxTaskCostRaw);
    if (Number.isFinite(maxTaskCost) && maxTaskCost >= 0) {
      const taskRuns = await getRunsForTask(repositoryId, taskRef);
      if (taskRuns.length > 0) {
        const unknownCost = taskRuns.some(run => run.cost_usd === null || run.cost_usd === undefined || !Number.isFinite(Number(run.cost_usd)));
        if (unknownCost) {
          throw new RunConflictError(
            `Cannot enforce AGENT_MAX_TASK_COST_USD ($${maxTaskCost}) because a previous attempt has unknown cost`,
            'TASK_COST_BUDGET_UNKNOWN',
            409
          );
        }
        const totalCost = taskRuns.reduce((sum, run) => sum + Number(run.cost_usd), 0);
        if (totalCost >= maxTaskCost) {
          throw new RunConflictError(
            `Task cost budget ($${maxTaskCost}) reached for ${taskRef}`,
            'TASK_COST_BUDGET_REACHED',
            409
          );
        }
      }
    }
  }

  const selection = await resolveLaunchRunner({ repositoryId, explicitRunnerId, task: contract });
  const effectiveSelectionSource = selectionSourceOverride || selection.selectionSource;
  const routing = routingMetadata || selection.routing || null;

  let effectiveFollowUpContext = followUpContext;
  if (!effectiveFollowUpContext && parentRunId !== null && parentRunId !== undefined) {
    const parent = await getRunById(parentRunId);
    if (!parent) throw new RunNotFoundError(parentRunId);
    if (parent.repository_id !== repositoryId || parent.task_ref !== taskRef) {
      throw new RunConflictError(
        'parentRunId must reference an earlier attempt of the same repository and task',
        'PARENT_RUN_MISMATCH',
        400
      );
    }
    if (['blocked', 'failed', 'needs_input'].includes(parent.status)) {
      const checks = await getCheckResults(parent.id);
      effectiveFollowUpContext = buildCorrectedFollowUpContext(parent, checks);
    }
  }

  const created = await createRunRecord({
    taskRef,
    repositoryId,
    attempt,
    parentRunId,
    runnerId: selection.runnerId,
    runnerVersion: selection.runnerVersion,
    runnerSelectionSource: effectiveSelectionSource,
    taskContract: contract,
    baseCommit: contract.baseCommit,
    launchKey,
    followUpContext: effectiveFollowUpContext,
    routingPolicyVersion: routing?.policyVersion ?? null,
    routingReason: routing?.reason ?? null,
    routingRecommendation: routing?.recommendation ?? null
  });

  await appendRunEvent(created.id, {
    eventType: 'run.created',
    payload: {
      runId: created.id,
      taskRef,
      attempt,
      runnerId: selection.runnerId,
      runnerVersion: selection.runnerVersion,
      selectionSource: effectiveSelectionSource,
      routingPolicyVersion: routing?.policyVersion ?? null,
      routingReason: routing?.reason ?? null,
      routingRecommendation: routing?.recommendation ?? null,
      baseCommit: contract.baseCommit,
      contractVersion: contract.contractVersion
    },
    dedupeKey: publicEventDedupe(created.id, attempt, 'created')
  });

  return queueRun(created.id, {
    dedupeKey: publicEventDedupe(created.id, attempt, 'queued'),
    eventPayload: { actor: 'operator' }
  });
}

/**
 * Records a human answer to a needs_input run as a new follow-up attempt with
 * retained context. No in-session resume is attempted here.
 */
export async function launchFollowUpAttempt({
  parentRunId,
  humanResponse,
  actor = 'operator',
  runnerSelection = null,
  launchKey = null
}) {
  if (typeof humanResponse !== 'string' || humanResponse.trim() === '') {
    throw new RunConflictError('humanResponse is required', 'HUMAN_RESPONSE_REQUIRED', 400);
  }
  if (typeof actor !== 'string' || actor.trim() === '') {
    throw new RunConflictError('actor is required', 'ACTOR_REQUIRED', 400);
  }

  const parent = await getRunById(parentRunId);
  if (!parent) throw new RunNotFoundError(parentRunId);
  if (parent.status !== RUN_STATES.NEEDS_INPUT) {
    throw new RunConflictError(
      `Run #${parentRunId} is ${parent.status}; only needs_input runs can receive a follow-up attempt`,
      'FOLLOW_UP_NOT_ALLOWED',
      409
    );
  }

  const nextAttempt = Number(parent.attempt) + 1;
  const existingNext = await getRunByTaskAttempt(parent.repository_id, parent.task_ref, nextAttempt);
  if (existingNext) {
    return existingNext;
  }

  const followUpContext = {
    parentRunId: parent.id,
    previousAttempt: parent.attempt,
    previousQuestion: parent.question || null,
    previousSummary: parent.outcome_summary || null,
    humanResponse: humanResponse.trim(),
    actor: actor.trim(),
    recordedAt: new Date().toISOString()
  };

  const followUp = await launchRun({
    task: parent.task_contract,
    runnerSelection,
    attempt: nextAttempt,
    parentRunId: parent.id,
    launchKey,
    followUpContext
  });

  await appendRunEvent(parent.id, {
    eventType: 'human.response',
    payload: {
      actor: actor.trim(),
      humanResponse: followUpContext.humanResponse,
      followUpRunId: followUp.id,
      followUpAttempt: nextAttempt
    },
    dedupeKey: `human-response:${parent.id}:${parent.attempt}`
  });
  await appendRunEvent(followUp.id, {
    eventType: 'follow_up.created',
    payload: {
      parentRunId: parent.id,
      previousAttempt: parent.attempt,
      actor: actor.trim()
    },
    dedupeKey: `follow-up-created:${followUp.id}`
  });

  return await getRunById(followUp.id);
}

export async function queueRun(runId, { dedupeKey = null, eventPayload = {} } = {}) {
  return transitionRun(runId, RUN_STATES.QUEUED, {
    dedupeKey,
    eventPayload,
    fields: { queued_at: new Date() }
  });
}

/**
 * Conditional atomic state transition. Persists an ordered event when the
 * transition succeeds. Repeated delivery with the same dedupeKey is a no-op.
 */
export async function transitionRun(runId, toStatus, options = {}) {
  const {
    fields = {},
    eventType = null,
    eventPayload = {},
    dedupeKey = null,
    expectedClaimedBy = null,
    expectedClaimToken = null,
    expectedVerificationToken = null,
    expectedStatus = null,
    requireLiveLeaseAt = null,
    leaseExpiresAtOrBefore = null,
    expectedAttempt = null,
    expectedPatchDigest = undefined,
    expectedResultCommit = undefined,
    conflictCode = 'STALE_RUN_STATE',
    conflictMessage = null,
    skipDedupeShortCircuit = false
  } = options;

  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);

  if (expectedStatus && run.status !== expectedStatus) {
    throw new RunConflictError(
      conflictMessage || `Run #${runId} is ${run.status}; expected ${expectedStatus}`,
      conflictCode,
      409
    );
  }

  if (!skipDedupeShortCircuit && dedupeKey) {
    const existingEvent = await getRunEventByDedupe(runId, dedupeKey);
    if (existingEvent) {
      return run;
    }
  }

  if (run.status === RUN_STATES.INTERRUPTED && toStatus === RUN_STATES.QUEUED && !fields.reconciled_by) {
    throw new RunConflictError(
      'Interrupted run must be reconciled by an operator before it can be retried',
      'RECONCILIATION_REQUIRED',
      409
    );
  }

  assertTransition(run.status, toStatus);

  const now = new Date();
  const updateFields = { ...fields, status: toStatus, updated_at: now };

  if (toStatus === RUN_STATES.QUEUED && updateFields.queued_at === undefined) {
    updateFields.queued_at = run.queued_at || now;
  }
  if (toStatus === RUN_STATES.RUNNING && updateFields.started_at === undefined) {
    updateFields.started_at = run.started_at || now;
  }
  if (toStatus === RUN_STATES.VERIFYING && updateFields.verifying_at === undefined) {
    updateFields.verifying_at = now;
  }
  if ([RUN_STATES.FAILED, RUN_STATES.CANCELLED, RUN_STATES.REVIEW_READY].includes(toStatus)
    && updateFields.completed_at === undefined) {
    updateFields.completed_at = now;
  }

  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: expectedStatus || run.status,
    expectedClaimedBy,
    expectedClaimToken,
    expectedVerificationToken,
    requireLiveLeaseAt,
    leaseExpiresAtOrBefore,
    expectedAttempt,
    expectedPatchDigest,
    expectedResultCommit,
    fields: updateFields
  });

  if (affectedRows !== 1) {
    if (!skipDedupeShortCircuit && dedupeKey) {
      const existingEvent = await getRunEventByDedupe(runId, dedupeKey);
      if (existingEvent) {
        return await getRunById(runId);
      }
    }
    throw new RunConflictError(
      conflictMessage || `Run #${runId} state changed concurrently (expected ${run.status} -> ${toStatus})`,
      conflictCode,
      409
    );
  }

  const payload = {
    from: run.status,
    to: toStatus,
    ...eventPayload
  };
  await appendRunEvent(runId, {
    eventType: eventType || `run.${toStatus}`,
    payload,
    dedupeKey
  });

  return await getRunById(runId);
}

/**
 * Ingest a generic run event with stale/repeated delivery protection.
 */
export async function ingestRunEvent(runId, {
  dedupeKey = null,
  attempt = null,
  expectedStatus = null,
  toStatus = null,
  eventType = 'run.event',
  payload = null,
  fields = {}
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);

  if (dedupeKey) {
    const existing = await getRunEventByDedupe(runId, dedupeKey);
    if (existing) {
      return { applied: false, duplicate: true, stale: false, run, event: existing };
    }
  }

  if (attempt !== null && Number(attempt) !== Number(run.attempt)) {
    return { applied: false, duplicate: false, stale: true, reason: 'attempt_mismatch', run };
  }
  if (expectedStatus && run.status !== expectedStatus) {
    return { applied: false, duplicate: false, stale: true, reason: 'status_mismatch', run };
  }

  if (toStatus) {
    assertTransition(run.status, toStatus);
    const updated = await transitionRun(runId, toStatus, {
      fields,
      eventType,
      eventPayload: payload || {},
      dedupeKey
    });
    const event = dedupeKey ? await getRunEventByDedupe(runId, dedupeKey) : null;
    return { applied: true, duplicate: false, stale: false, run: updated, event };
  }

  const result = await appendRunEvent(runId, {
    eventType,
    payload,
    dedupeKey
  });
  return {
    applied: result.inserted,
    duplicate: !result.inserted,
    stale: false,
    run,
    event: result.event
  };
}

export async function claimSpecificRun(runId, workerId, { leaseMs = 30000 } = {}) {
  const normalizedWorkerId = requireWorkerId(workerId);
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);
  if (run.status !== RUN_STATES.QUEUED) return null;

  const now = new Date();
  const lease = leaseDate(now, leaseMs);
  const claimToken = randomUUID();
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: RUN_STATES.QUEUED,
    fields: {
      status: RUN_STATES.RUNNING,
      claimed_by: normalizedWorkerId,
      claim_token: claimToken,
      verification_token: null,
      heartbeat_at: now,
      lease_expires_at: lease,
      started_at: run.started_at || now,
      updated_at: now
    }
  });
  if (affectedRows !== 1) return null;

  await appendRunEvent(runId, {
    eventType: 'run.running',
    payload: {
      from: RUN_STATES.QUEUED,
      to: RUN_STATES.RUNNING,
      workerId: normalizedWorkerId,
      leaseExpiresAt: lease.toISOString()
    },
    dedupeKey: publicEventDedupe(runId, run.attempt, `claimed:${normalizedWorkerId}`)
  });

  return await getRunById(runId);
}

export async function claimNextQueuedRun(workerId, { leaseMs = 30000 } = {}) {
  const normalizedWorkerId = requireWorkerId(workerId);
  for (let i = 0; i < 25; i += 1) {
    const candidate = await findNextQueuedRun();
    if (!candidate) return null;
    const claimed = await claimSpecificRun(candidate.id, normalizedWorkerId, { leaseMs });
    if (claimed) return claimed;
  }
  return null;
}

export async function heartbeatRun(runId, workerId, { leaseMs = 30000, claimToken = null } = {}) {
  const normalizedWorkerId = requireWorkerId(workerId);
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);

  if (!isActiveWorkerState(run.status) || run.claimed_by !== normalizedWorkerId) {
    throw new RunConflictError(
      `Worker ${normalizedWorkerId} no longer owns run #${runId}`,
      'RUN_CLAIM_LOST',
      409
    );
  }
  if (run.claim_token && claimToken !== run.claim_token) {
    throw new RunConflictError(
      `Worker ${normalizedWorkerId} presented a stale or missing claim token for run #${runId}`,
      'RUN_CLAIM_LOST',
      409
    );
  }

  const now = new Date();
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: run.status,
    expectedClaimedBy: normalizedWorkerId,
    expectedClaimToken: run.claim_token || null,
    requireLiveLeaseAt: now,
    fields: {
      heartbeat_at: now,
      lease_expires_at: leaseDate(now, leaseMs),
      updated_at: now
    }
  });
  if (affectedRows !== 1) {
    throw new RunConflictError(
      `Worker ${normalizedWorkerId} no longer owns run #${runId}`,
      'RUN_CLAIM_LOST',
      409
    );
  }
  return await getRunById(runId);
}

export async function applyWorkerProgress(runId, rawEvent, {
  workerId = null,
  attempt = null,
  dedupeKey = null
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);

  if (attempt !== null && Number(attempt) !== Number(run.attempt)) {
    return { applied: false, duplicate: false, stale: true, reason: 'attempt_mismatch' };
  }
  if (run.status !== RUN_STATES.RUNNING) {
    return { applied: false, duplicate: false, stale: true, reason: 'status_mismatch' };
  }
  if (workerId && run.claimed_by !== workerId) {
    return { applied: false, duplicate: false, stale: true, reason: 'claim_mismatch' };
  }

  if (dedupeKey) {
    const existing = await getRunEventByDedupe(runId, dedupeKey);
    if (existing) {
      return { applied: false, duplicate: true, stale: false, event: existing };
    }
  }

  const normalized = normalizeProgressEvent(rawEvent, { runId, attempt: run.attempt });
  const result = await appendRunEvent(runId, {
    eventType: normalized.type,
    payload: normalized,
    dedupeKey
  });
  return {
    applied: result.inserted,
    duplicate: !result.inserted,
    stale: false,
    event: result.event
  };
}

export async function submitRunnerResult(runId, rawResult, {
  workerId = null,
  attempt = null,
  dedupeKey = null
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);

  const effectiveDedupe = dedupeKey || publicEventDedupe(runId, run.attempt, 'runner-result');
  const existing = await getRunEventByDedupe(runId, effectiveDedupe);
  if (existing) {
    return { applied: false, duplicate: true, stale: false, run, event: existing };
  }

  if (attempt !== null && Number(attempt) !== Number(run.attempt)) {
    return { applied: false, duplicate: false, stale: true, reason: 'attempt_mismatch', run };
  }
  if (run.status !== RUN_STATES.RUNNING) {
    return { applied: false, duplicate: false, stale: true, reason: 'status_mismatch', run };
  }
  if (workerId && run.claimed_by !== workerId) {
    return { applied: false, duplicate: false, stale: true, reason: 'claim_mismatch', run };
  }

  const result = normalizeRunnerResult(rawResult);
  const rawMaxRunCost = process.env.AGENT_MAX_COST_USD_PER_RUN;
  const parsedMaxRunCost = rawMaxRunCost === undefined || rawMaxRunCost === null || String(rawMaxRunCost).trim() === ''
    ? null
    : Number(rawMaxRunCost);
  const maxRunCost = parsedMaxRunCost !== null && Number.isFinite(parsedMaxRunCost) && parsedMaxRunCost >= 0
    ? parsedMaxRunCost
    : null;
  const costLimitExceeded = maxRunCost !== null && result.costUsd !== null && result.costUsd > maxRunCost;
  const effectiveOutcome = costLimitExceeded ? 'failed' : result.outcome;
  const effectiveSummary = costLimitExceeded
    ? `Run cost $${result.costUsd} exceeded AGENT_MAX_COST_USD_PER_RUN ($${maxRunCost})`
    : result.summary;
  const effectiveReason = costLimitExceeded ? 'cost_budget_exceeded' : result.reason;
  const approvalEventPayload = costLimitExceeded
    ? {
        outcome: effectiveOutcome,
        summary: effectiveSummary,
        resultRevision: result.resultRevision,
        patchDigest: result.patchDigest,
        reason: effectiveReason,
        failureCategory: 'cost_limit'
      }
    : {
        outcome: result.outcome,
        summary: result.summary,
        resultRevision: result.resultRevision,
        patchDigest: result.patchDigest
      };
  const commonFields = {
    outcome_summary: effectiveSummary || null,
    result_commit: result.resultRevision,
    patch_digest: result.patchDigest,
    patch_text: result.patchText,
    changed_files: result.changedFiles.length > 0 ? JSON.stringify(result.changedFiles) : null,
    cost_usd: result.costUsd,
    usage_json: result.usage ? JSON.stringify(result.usage) : null
  };
  const clearClaim = {
    claimed_by: null,
    claim_token: null,
    verification_token: null,
    heartbeat_at: null,
    lease_expires_at: null
  };

  let toStatus;
  let fields;
  let eventPayload = approvalEventPayload;

  if (effectiveOutcome === 'completed') {
    toStatus = RUN_STATES.VERIFYING;
    fields = { ...commonFields, verification_token: null, question: null };
  } else if (effectiveOutcome === 'needs_input') {
    toStatus = RUN_STATES.NEEDS_INPUT;
    fields = { ...commonFields, ...clearClaim, question: result.question };
    eventPayload.question = result.question;
  } else if (effectiveOutcome === 'blocked') {
    toStatus = RUN_STATES.BLOCKED;
    fields = { ...commonFields, ...clearClaim, terminal_reason: effectiveReason || 'runner_blocked' };
    eventPayload.reason = fields.terminal_reason;
  } else if (effectiveOutcome === 'failed') {
    toStatus = RUN_STATES.FAILED;
    const failureCategory = costLimitExceeded
      ? 'cost_limit'
      : (result.failureCategory || classifyFailureCategory({
          reason: effectiveReason,
          summary: effectiveSummary
        }));
    fields = {
      ...commonFields,
      ...clearClaim,
      terminal_reason: effectiveReason || 'runner_failed',
      failure_category: failureCategory
    };
    eventPayload.reason = fields.terminal_reason;
    eventPayload.failureCategory = failureCategory;
  } else {
    toStatus = RUN_STATES.CANCELLED;
    fields = { ...commonFields, ...clearClaim, terminal_reason: effectiveReason || 'cancelled' };
    eventPayload.reason = fields.terminal_reason;
  }

  const updated = await transitionRun(runId, toStatus, {
    fields,
    eventType: 'runner.result',
    eventPayload,
    dedupeKey: effectiveDedupe
  });

  return {
    applied: true,
    duplicate: false,
    stale: false,
    run: updated,
    event: await getRunEventByDedupe(runId, effectiveDedupe)
  };
}

/**
 * Cancels inactive runs immediately. For a run with an active worker, records a
 * cancellation request so the worker can stop the runner through its cancel().
 */
export async function cancelRun(runId, { reason = 'cancelled_by_operator', actor = 'operator' } = {}) {
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);

  if (run.status === RUN_STATES.CANCELLED) {
    return { run, alreadyCancelled: true, cancellationRequested: false };
  }
  if (run.status === RUN_STATES.FAILED) {
    throw new RunConflictError('Failed runs cannot be cancelled', 'RUN_ALREADY_TERMINAL', 409);
  }

  if (isActiveWorkerState(run.status)) {
    const now = new Date();
    const { affectedRows } = await updateRunConditional(runId, {
      expectedStatus: run.status,
      fields: { cancel_requested_at: now, updated_at: now }
    });
    if (affectedRows !== 1) {
      throw new RunConflictError('Run state changed concurrently', 'STALE_RUN_STATE', 409);
    }
    await appendRunEvent(runId, {
      eventType: 'run.cancel_requested',
      payload: { actor, reason },
      dedupeKey: publicEventDedupe(runId, run.attempt, 'cancel-requested')
    });
    return { run: await getRunById(runId), alreadyCancelled: false, cancellationRequested: true };
  }

  const fields = {
    terminal_reason: reason,
    claimed_by: null,
    heartbeat_at: null,
    lease_expires_at: null,
    completed_at: new Date()
  };
  const updated = await transitionRun(runId, RUN_STATES.CANCELLED, {
    fields,
    eventPayload: { actor, reason },
    dedupeKey: publicEventDedupe(runId, run.attempt, 'cancelled')
  });
  return { run: updated, alreadyCancelled: false, cancellationRequested: false };
}

/**
 * Marks active runs whose worker lease expired as interrupted. Such runs need
 * explicit operator reconciliation before retry.
 */
export async function recoverInterruptedRuns({ now = new Date() } = {}) {
  const activeRuns = await listActiveWorkerRuns();
  const interrupted = [];
  for (const run of activeRuns) {
    if (!run.lease_expires_at) continue;
    const leaseExpiry = new Date(run.lease_expires_at).getTime();
    if (Number.isNaN(leaseExpiry) || leaseExpiry > now.getTime()) continue;
    try {
      const updated = await transitionRun(run.id, RUN_STATES.INTERRUPTED, {
        expectedStatus: run.status,
        expectedClaimedBy: run.claimed_by || null,
        expectedClaimToken: run.claim_token || null,
        expectedVerificationToken: run.verification_token || null,
        leaseExpiresAtOrBefore: now,
        skipDedupeShortCircuit: false,
        conflictCode: 'LEASE_RENEWED',
        conflictMessage: `Run #${run.id} lease was renewed before recovery could interrupt it`,
        fields: {
          terminal_reason: 'worker_exit_uncertain',
          claimed_by: null,
          claim_token: null,
          verification_token: null,
          heartbeat_at: null,
          lease_expires_at: null
        },
        eventType: 'run.interrupted',
        eventPayload: {
          previousStatus: run.status,
          previousClaimedBy: run.claimed_by,
          leaseExpiredAt: new Date(run.lease_expires_at).toISOString()
        },
        dedupeKey: `run:${run.id}:attempt:${run.attempt}:interrupted:${new Date(run.lease_expires_at).getTime()}`
      });
      interrupted.push(updated);
    } catch (error) {
      if (!(error instanceof RunConflictError) && error.code !== 'INVALID_RUN_TRANSITION') {
        throw error;
      }
    }
  }
  return interrupted;
}

export async function reconcileRun(runId, {
  actor,
  action = 'retry',
  note = ''
} = {}) {
  if (typeof actor !== 'string' || actor.trim() === '') {
    throw new RunConflictError('actor is required for reconciliation', 'ACTOR_REQUIRED', 400);
  }
  if (!['retry', 'fail', 'cancel'].includes(action)) {
    throw new RunConflictError('action must be retry, fail, or cancel', 'INVALID_RECONCILIATION_ACTION', 400);
  }

  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);
  if (run.status !== RUN_STATES.INTERRUPTED) {
    throw new RunConflictError(
      `Only interrupted runs can be reconciled; run #${runId} is ${run.status}`,
      'RUN_NOT_INTERRUPTED',
      409
    );
  }

  const now = new Date();
  const reconciliationFields = {
    reconciled_by: actor.trim(),
    reconciled_at: now,
    reconciliation_note: note || null,
    claimed_by: null,
    heartbeat_at: null,
    lease_expires_at: null
  };
  const payload = { actor: actor.trim(), action, note: note || null };

  if (action === 'retry') {
    return transitionRun(runId, RUN_STATES.QUEUED, {
      fields: { ...reconciliationFields, queued_at: now },
      eventType: 'run.reconciled',
      eventPayload: payload,
      dedupeKey: publicEventDedupe(runId, run.attempt, `reconciled-retry:${now.getTime()}`)
    });
  }

  if (action === 'fail') {
    return transitionRun(runId, RUN_STATES.FAILED, {
      fields: {
        ...reconciliationFields,
        terminal_reason: note || 'interrupted_reconciled_failed',
        completed_at: now
      },
      eventType: 'run.reconciled',
      eventPayload: payload,
      dedupeKey: publicEventDedupe(runId, run.attempt, `reconciled-fail:${now.getTime()}`)
    });
  }

  return transitionRun(runId, RUN_STATES.CANCELLED, {
    fields: {
      ...reconciliationFields,
      terminal_reason: note || 'interrupted_reconciled_cancelled',
      completed_at: now
    },
    eventType: 'run.reconciled',
    eventPayload: payload,
    dedupeKey: publicEventDedupe(runId, run.attempt, `reconciled-cancel:${now.getTime()}`)
  });
}

export async function recordCheckResult(runId, input = {}, options = {}) {
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);
  if (typeof input.checkKey !== 'string' || input.checkKey.trim() === '') {
    throw new RunConflictError('checkKey is required', 'INVALID_CHECK_RESULT', 400);
  }
  if (!['passed', 'failed', 'error', 'skipped'].includes(input.status)) {
    throw new RunConflictError('check status must be passed, failed, error, or skipped', 'INVALID_CHECK_RESULT', 400);
  }

  const candidateRevision = input.candidateRevision ?? run.result_commit ?? null;
  const candidatePatchDigest = input.candidatePatchDigest ?? run.patch_digest ?? null;
  if (!candidateRevision && !candidatePatchDigest) {
    throw new RunConflictError(
      'Check evidence must be bound to a candidate revision or patch digest',
      'CHECK_EVIDENCE_UNBOUND',
      400
    );
  }

  const rawVerification = options.verification
    || options.verificationContext
    || options.verificationGuard
    || input.verification
    || ((options.owner || options.verificationToken || options.claimToken) ? options : null)
    || ((input.owner || input.verificationToken || input.claimToken) ? input : null);
  if (!rawVerification) {
    throw new RunConflictError(
      'Verification check evidence requires the active verification ownership context',
      'VERIFICATION_OWNERSHIP_REQUIRED',
      409
    );
  }
  if (run.status !== RUN_STATES.VERIFYING) {
    throw new RunConflictError(
      `Run #${runId} is ${run.status}; verification evidence requires a verifying run`,
      'VERIFICATION_OWNERSHIP_LOST',
      409
    );
  }
  const guard = normalizeVerificationGuard(run, rawVerification);
  const record = await insertVerificationCheckResult({
    runId,
    checkKey: input.checkKey.trim(),
    required: input.required !== false,
    status: input.status,
    exitCode: Number.isInteger(input.exitCode) ? input.exitCode : null,
    logExcerpt: truncateLog(input.logExcerpt ?? null),
    durationMs: Number.isFinite(input.durationMs) ? Math.round(input.durationMs) : null,
    candidateRevision,
    candidatePatchDigest,
    definitionDigest: typeof input.definitionDigest === 'string' ? input.definitionDigest : null,
    owner: guard.owner,
    verificationToken: guard.verificationToken,
    attempt: guard.attempt,
    now: new Date()
  });
  if (!record) {
    throw new RunConflictError(
      `Verification ownership, live lease, or candidate/attempt no longer valid for run #${runId}`,
      'VERIFICATION_OWNERSHIP_LOST',
      409
    );
  }
  await appendRunEvent(runId, {
    eventType: 'check.result',
    payload: {
      checkKey: record.check_key,
      status: record.status,
      required: Boolean(record.required),
      exitCode: record.exit_code,
      durationMs: record.duration_ms,
      candidateRevision: record.candidate_revision,
      candidatePatchDigest: record.candidate_patch_digest
    },
    dedupeKey: input.dedupeKey || `run:${runId}:attempt:${run.attempt}:check:${record.check_key}:${record.id}`
  });
  return record;
}

export async function getRunDetails(runId) {
  const run = await getRunById(runId);
  if (!run) throw new RunNotFoundError(runId);
  const [events, checks] = await Promise.all([
    getRunEvents(runId, { limit: 500, offset: 0 }),
    getCheckResults(runId)
  ]);
  return { run, events, checks };
}

export { canTransition };
export { getRunEvents, countRunEvents, getCheckResults };
