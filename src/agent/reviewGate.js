import {
  getRunById,
  getCheckResults,
  createReviewApproval,
  getActiveReviewApproval,
  invalidateReviewApprovals
} from './runRepository.js';
import { getCheckProfileDefinition } from './checkProfiles.js';
import { RUN_STATES, RunConflictError } from './runStates.js';
import { transitionRun } from './runEngine.js';

export class ReviewGateError extends Error {
  constructor(message, code = 'REVIEW_GATE_BLOCKED', statusCode = 409, details = {}) {
    super(message);
    this.name = 'ReviewGateError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function candidateMatches(record, run) {
  if (run.patch_digest) {
    return Boolean(record.candidate_patch_digest) && record.candidate_patch_digest === run.patch_digest;
  }
  if (run.result_commit) {
    return Boolean(record.candidate_revision) && record.candidate_revision === run.result_commit;
  }
  return false;
}

function getLatestByCheckKey(checks) {
  const latest = new Map();
  for (const check of checks) {
    const existing = latest.get(check.check_key);
    if (!existing || Number(check.id) > Number(existing.id)) {
      latest.set(check.check_key, check);
    }
  }
  return latest;
}

/**
 * Evaluates whether required check evidence exists, passes, and is bound to
 * the current candidate revision or patch digest.
 */
export async function evaluateReviewGate({
  runId,
  expectedRequiredChecks = null,
  profileDefinition = null,
  env = process.env
}) {
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  const checks = await getCheckResults(runId);
  const latest = getLatestByCheckKey(checks);

  let requiredChecks = expectedRequiredChecks;
  if (!requiredChecks) {
    if (profileDefinition) {
      const definition = getCheckProfileDefinition(run.task_contract.checkProfile, {
        env,
        overrides: { [`${run.task_contract.checkProfile.id}@${run.task_contract.checkProfile.version}`]: profileDefinition }
      });
      requiredChecks = definition.checks.filter(check => check.required !== false).map(check => check.checkKey);
    } else if (checks.length > 0) {
      requiredChecks = [...latest.values()]
        .filter(check => Boolean(check.required))
        .map(check => check.check_key);
    } else {
      requiredChecks = [];
    }
  }

  const reasons = [];
  const missing = [];
  const stale = [];
  const failed = [];

  if (!run.patch_digest && !run.result_commit) {
    reasons.push('candidate_missing');
  }

  if (requiredChecks.length === 0 && checks.length === 0) {
    reasons.push('no_check_evidence');
  }

  for (const checkKey of requiredChecks) {
    const check = latest.get(checkKey);
    if (!check) {
      missing.push(checkKey);
      reasons.push(`missing:${checkKey}`);
      continue;
    }
    if (!candidateMatches(check, run)) {
      stale.push(checkKey);
      reasons.push(`stale:${checkKey}`);
      continue;
    }
    if (check.status !== 'passed') {
      failed.push({ checkKey, status: check.status });
      reasons.push(`failed:${checkKey}:${check.status}`);
    }
  }

  // If no explicit required list was provided, ensure at least one passing bound check exists.
  if (requiredChecks.length === 0 && checks.length > 0) {
    const boundPassed = [...latest.values()].some(check => candidateMatches(check, run) && check.status === 'passed');
    if (!boundPassed) reasons.push('no_passing_bound_evidence');
  }

  const code = reasons.some(r => r.startsWith('stale:')) ? 'checks_stale'
    : reasons.some(r => r.startsWith('failed:')) ? 'checks_failed'
      : missing.length > 0 ? 'checks_missing'
        : reasons.includes('no_check_evidence') || reasons.includes('no_passing_bound_evidence') ? 'checks_missing'
          : reasons.includes('candidate_missing') ? 'candidate_missing'
            : 'ready';

  return {
    passed: reasons.length === 0,
    code,
    reasons,
    requiredChecks,
    missing,
    stale,
    failed,
    candidate: {
      revision: run.result_commit || null,
      patchDigest: run.patch_digest || null
    }
  };
}

export async function finalizeVerification(runId, {
  expectedRequiredChecks = null,
  profileDefinition = null,
  env = process.env
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  if (run.status !== RUN_STATES.VERIFYING) {
    throw new RunConflictError(
      `Run #${runId} is ${run.status}; verification can only finalize verifying runs`,
      'RUN_NOT_VERIFYING',
      409
    );
  }
  const gate = await evaluateReviewGate({
    runId,
    expectedRequiredChecks,
    profileDefinition,
    env
  });

  if (gate.passed) {
    const updated = await transitionRun(runId, RUN_STATES.REVIEW_READY, {
      fields: { claimed_by: null, heartbeat_at: null, lease_expires_at: null },
      eventType: 'run.review_ready',
      eventPayload: { gateCode: gate.code, candidate: gate.candidate },
      dedupeKey: `run:${runId}:attempt:${run.attempt}:review_ready:${gate.candidate.patchDigest || gate.candidate.revision || 'none'}`
    });
    return { run: updated, gate };
  }

  const updated = await transitionRun(runId, RUN_STATES.BLOCKED, {
    fields: {
      terminal_reason: gate.code,
      claimed_by: null,
      heartbeat_at: null,
      lease_expires_at: null
    },
    eventType: 'run.blocked',
    eventPayload: { gateCode: gate.code, reasons: gate.reasons, candidate: gate.candidate },
    dedupeKey: `run:${runId}:attempt:${run.attempt}:blocked:${gate.code}:${gate.candidate.patchDigest || gate.candidate.revision || 'none'}`
  });
  return { run: updated, gate };
}

export async function recordCandidateChange(runId, {
  candidateRevision = null,
  candidatePatchDigest = null,
  patchText = undefined,
  changedFiles = undefined,
  actor = 'operator',
  reason = 'candidate_changed'
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  if (![RUN_STATES.REVIEW_READY, RUN_STATES.BLOCKED, RUN_STATES.VERIFYING].includes(run.status)) {
    throw new RunConflictError(
      `Candidate changes are only allowed during verification/review (run is ${run.status})`,
      'CANDIDATE_CHANGE_NOT_ALLOWED',
      409
    );
  }
  const invalidatedApprovals = await invalidateReviewApprovals(runId, reason);
  const fields = {
    result_commit: candidateRevision ?? run.result_commit,
    patch_digest: candidatePatchDigest ?? run.patch_digest,
    updated_at: new Date()
  };
  if (patchText !== undefined) fields.patch_text = patchText;
  if (changedFiles !== undefined) fields.changed_files = Array.isArray(changedFiles) ? JSON.stringify(changedFiles) : changedFiles;

  let updated;
  if (run.status === RUN_STATES.VERIFYING) {
    const { updateRunConditional } = await import('./runRepository.js');
    const { affectedRows } = await updateRunConditional(runId, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields
    });
    if (affectedRows !== 1) {
      throw new RunConflictError('Run state changed concurrently', 'STALE_RUN_STATE', 409);
    }
    updated = await getRunById(runId);
    const { appendRunEvent } = await import('./runRepository.js');
    await appendRunEvent(runId, {
      eventType: 'run.candidate_changed',
      payload: {
        actor,
        reason,
        candidateRevision: updated.result_commit,
        candidatePatchDigest: updated.patch_digest,
        invalidatedApprovals
      }
    });
    return updated;
  }

  updated = await transitionRun(runId, RUN_STATES.VERIFYING, {
    fields,
    eventType: 'run.candidate_changed',
    eventPayload: {
      actor,
      reason,
      candidateRevision: fields.result_commit,
      candidatePatchDigest: fields.patch_digest,
      invalidatedApprovals
    }
  });
  return updated;
}

export async function approveRunReview(runId, {
  actor,
  expectedRequiredChecks = null,
  profileDefinition = null,
  env = process.env
} = {}) {
  if (typeof actor !== 'string' || actor.trim() === '') {
    throw new ReviewGateError('actor is required for review approval', 'ACTOR_REQUIRED', 400);
  }
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  if (run.status !== RUN_STATES.REVIEW_READY) {
    throw new ReviewGateError(
      `Run #${runId} is ${run.status}; only review_ready runs can be approved`,
      'RUN_NOT_REVIEW_READY',
      409
    );
  }

  const gate = await evaluateReviewGate({
    runId,
    expectedRequiredChecks,
    profileDefinition,
    env
  });
  if (!gate.passed) {
    throw new ReviewGateError(
      `Review gate blocked approval: ${gate.code}`,
      'REVIEW_GATE_BLOCKED',
      409,
      { gate }
    );
  }

  const approval = await createReviewApproval({
    runId,
    actor: actor.trim(),
    candidateRevision: run.result_commit || null,
    candidatePatchDigest: run.patch_digest || null
  });
  return { run, gate, approval };
}

export async function assertPublicationAllowed(runId, {
  expectedRequiredChecks = null,
  profileDefinition = null,
  env = process.env
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  if (run.status !== RUN_STATES.REVIEW_READY) {
    throw new ReviewGateError(
      `Run #${runId} is ${run.status}; publication requires review_ready`,
      'RUN_NOT_REVIEW_READY',
      409
    );
  }
  const gate = await evaluateReviewGate({
    runId,
    expectedRequiredChecks,
    profileDefinition,
    env
  });
  if (!gate.passed) {
    throw new ReviewGateError(
      `Publication blocked by review gate: ${gate.code}`,
      'REVIEW_GATE_BLOCKED',
      409,
      { gate }
    );
  }
  const approval = await getActiveReviewApproval(runId);
  if (!approval) {
    throw new ReviewGateError(
      'Publication requires explicit human review approval',
      'REVIEW_APPROVAL_REQUIRED',
      409,
      { gate }
    );
  }
  const approvalMatches = (approval.candidate_patch_digest || null) === (run.patch_digest || null)
    && (approval.candidate_revision || null) === (run.result_commit || null);
  if (!approvalMatches) {
    throw new ReviewGateError(
      'Review approval is stale for the current candidate',
      'REVIEW_APPROVAL_STALE',
      409,
      { gate, approval }
    );
  }
  return { run, gate, approval };
}
