import {
  getLatestPublicationForRun,
  getRunById,
  getCheckResults,
  createReviewApproval,
  getActiveReviewApproval,
  invalidateReviewApprovals
} from './runRepository.js';
import {
  getCheckProfileDefinition,
  normalizeCheckProfileDefinition,
  computeCheckDefinitionDigest
} from './checkProfiles.js';
import { normalizeVerificationGuard } from './verificationOwnership.js';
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
export function evaluateReviewGateFromEvidence({
  run,
  checks = [],
  expectedRequiredChecks = null,
  profileDefinition = null,
  env = process.env
}) {
  if (!run) {
    throw new ReviewGateError('Run is required for review gate evaluation', 'RUN_NOT_FOUND', 404);
  }
  const latest = getLatestByCheckKey(Array.isArray(checks) ? checks : []);

  const reasons = [];
  const requiredChecks = [];
  let profileError = null;
  let resolvedDefinition = null;

  if (Array.isArray(expectedRequiredChecks)) {
    for (const key of expectedRequiredChecks) {
      if (typeof key === 'string' && key.trim() !== '' && !requiredChecks.includes(key.trim())) {
        requiredChecks.push(key.trim());
      }
    }
    if (requiredChecks.length === 0) {
      reasons.push('no_required_checks');
    }
    if (profileDefinition) {
      try {
        resolvedDefinition = normalizeCheckProfileDefinition(
          profileDefinition,
          run.task_contract?.checkProfile || null
        );
      } catch (error) {
        profileError = error.message;
        reasons.push('check_profile_unavailable');
      }
    }
  } else {
    // Resolve required checks from the trusted, current profile definition.
    // Never infer a permissive requirement set from arbitrary stored rows.
    try {
      const profile = run.task_contract?.checkProfile;
      const overrides = profileDefinition && profile?.id !== undefined
        ? { [`${profile.id}@${profile.version}`]: profileDefinition }
        : null;
      const definition = getCheckProfileDefinition(profile, { env, overrides });
      resolvedDefinition = definition;
      for (const check of definition.checks) {
        if (check.required !== false && !requiredChecks.includes(check.checkKey)) {
          requiredChecks.push(check.checkKey);
        }
      }
      if (requiredChecks.length === 0) {
        reasons.push('no_required_checks');
      }
    } catch (error) {
      profileError = error.message;
      reasons.push('check_profile_unavailable');
    }
  }

  const expectedDefinitionDigests = new Map();
  if (resolvedDefinition?.checks) {
    for (const check of resolvedDefinition.checks) {
      if (requiredChecks.includes(check.checkKey)) {
        expectedDefinitionDigests.set(check.checkKey, computeCheckDefinitionDigest(check));
      }
    }
  }

  const missing = [];
  const stale = [];
  const failed = [];
  const definitionChanged = [];

  if (!run.patch_digest && !run.result_commit) {
    reasons.push('candidate_missing');
  }

  if (requiredChecks.length > 0 && checks.length === 0) {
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
    const expectedDigest = expectedDefinitionDigests.get(checkKey);
    if (expectedDigest && check.definition_digest !== expectedDigest) {
      definitionChanged.push(checkKey);
      reasons.push(`definition_changed:${checkKey}`);
      continue;
    }
    if (check.status !== 'passed') {
      failed.push({ checkKey, status: check.status });
      reasons.push(`failed:${checkKey}:${check.status}`);
    }
  }

  let code = 'ready';
  if (reasons.includes('check_profile_unavailable')) code = 'check_profile_unavailable';
  else if (reasons.includes('no_required_checks')) code = 'no_required_checks';
  else if (reasons.some(r => r.startsWith('stale:'))) code = 'checks_stale';
  else if (reasons.some(r => r.startsWith('definition_changed:'))) code = 'check_definition_changed';
  else if (reasons.some(r => r.startsWith('failed:'))) code = 'checks_failed';
  else if (missing.length > 0 || reasons.includes('no_check_evidence')) code = 'checks_missing';
  else if (reasons.includes('candidate_missing')) code = 'candidate_missing';
  else if (reasons.length > 0) code = 'gate_blocked';

  return {
    passed: reasons.length === 0,
    code,
    reasons,
    requiredChecks,
    missing,
    stale,
    definitionChanged,
    failed,
    ...(profileError ? { profileError } : {}),
    candidate: {
      revision: run.result_commit || null,
      patchDigest: run.patch_digest || null
    }
  };
}

export async function evaluateReviewGate({
  runId,
  expectedRequiredChecks = null,
  profileDefinition = null,
  env = process.env
}) {
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  const checks = await getCheckResults(runId);
  return evaluateReviewGateFromEvidence({
    run,
    checks,
    expectedRequiredChecks,
    profileDefinition,
    env
  });
}

export async function finalizeVerification(runId, options = {}) {
  const {
    expectedRequiredChecks = null,
    profileDefinition = null,
    verification = null,
    env = process.env
  } = options;
  const rawVerification = verification
    || options.verificationContext
    || options.verificationGuard
    || ((options.owner || options.verificationToken || options.claimToken) ? options : null);
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  if (run.status !== RUN_STATES.VERIFYING) {
    throw new RunConflictError(
      `Run #${runId} is ${run.status}; verification can only finalize verifying runs`,
      'RUN_NOT_VERIFYING',
      409
    );
  }
  const guard = normalizeVerificationGuard(run, rawVerification);
  if (run.claimed_by !== guard.owner || run.verification_token !== guard.verificationToken) {
    throw new RunConflictError(
      `Verification ownership for run #${runId} is no longer valid`,
      'VERIFICATION_OWNERSHIP_LOST',
      409
    );
  }
  const gate = await evaluateReviewGate({
    runId,
    expectedRequiredChecks,
    profileDefinition,
    env
  });

  const fence = {
    expectedStatus: RUN_STATES.VERIFYING,
    expectedClaimedBy: guard.owner,
    expectedVerificationToken: guard.verificationToken,
    requireLiveLeaseAt: new Date(),
    expectedAttempt: guard.attempt,
    expectedPatchDigest: run.patch_digest ?? null,
    expectedResultCommit: run.result_commit ?? null,
    conflictCode: 'VERIFICATION_OWNERSHIP_LOST',
    conflictMessage: `Verification ownership, live lease, or candidate/attempt no longer valid for run #${runId}`,
    skipDedupeShortCircuit: true
  };
  const clearClaimFields = {
    claimed_by: null,
    claim_token: null,
    verification_token: null,
    heartbeat_at: null,
    lease_expires_at: null
  };

  if (gate.passed) {
    const updated = await transitionRun(runId, RUN_STATES.REVIEW_READY, {
      ...fence,
      fields: clearClaimFields,
      eventType: 'run.review_ready',
      eventPayload: { gateCode: gate.code, candidate: gate.candidate },
      dedupeKey: `run:${runId}:attempt:${run.attempt}:review_ready:${gate.candidate.patchDigest || gate.candidate.revision || 'none'}`
    });
    return { run: updated, gate };
  }

  const updated = await transitionRun(runId, RUN_STATES.BLOCKED, {
    ...fence,
    fields: {
      ...clearClaimFields,
      terminal_reason: gate.code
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

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function presentApproval(row, run) {
  if (!row) return null;
  return {
    id: row.id,
    actor: row.actor,
    candidateRevision: row.candidate_revision ?? null,
    candidatePatchDigest: row.candidate_patch_digest ?? null,
    approvedAt: toIso(row.approved_at),
    matchesCandidate: candidateMatches(row, run)
  };
}

/**
 * Authoritative review state for the run detail/action UI. Gate and approval
 * are derived server-side from trusted definitions and current candidate; the
 * client must not infer publication eligibility from local state.
 */
export async function getRunReviewState(runId, {
  env = process.env,
  expectedRequiredChecks = null,
  profileDefinition = null
} = {}) {
  const run = await getRunById(runId);
  if (!run) throw new ReviewGateError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);
  const [gate, activeApproval, latestPublication] = await Promise.all([
    evaluateReviewGate({ runId, expectedRequiredChecks, profileDefinition, env }),
    getActiveReviewApproval(runId),
    getLatestPublicationForRun(runId)
  ]);
  const approval = presentApproval(activeApproval, run);
  const approvalMatches = Boolean(approval?.matchesCandidate);
  const publication = latestPublication
    ? {
        id: latestPublication.id,
        status: latestPublication.status,
        prNumber: latestPublication.pr_number ?? null,
        prUrl: latestPublication.pr_url ?? null,
        headBranch: latestPublication.head_branch ?? null,
        baseBranch: latestPublication.base_branch ?? null,
        candidatePatchDigest: latestPublication.candidate_patch_digest ?? null,
        updatedAt: toIso(latestPublication.updated_at)
      }
    : null;

  let disabledReason = null;
  let canApprove = false;
  let canPublish = false;
  if (run.status !== RUN_STATES.REVIEW_READY) {
    disabledReason = {
      code: 'RUN_NOT_REVIEW_READY',
      message: `Run #${runId} is ${run.status}; review actions require review_ready`
    };
  } else if (!gate.passed) {
    disabledReason = {
      code: 'REVIEW_GATE_BLOCKED',
      message: `Checks or verification evidence are not current: ${gate.code}`
    };
  } else if (publication?.prNumber) {
    disabledReason = {
      code: 'PUBLICATION_ALREADY_EXISTS',
      message: 'A draft PR already exists for this run; open/reconcile the existing publication instead of publishing again'
    };
  } else if (!approval) {
    canApprove = true;
    disabledReason = {
      code: 'REVIEW_APPROVAL_REQUIRED',
      message: 'Approve this exact candidate before publishing'
    };
  } else if (!approvalMatches) {
    canApprove = true;
    disabledReason = {
      code: 'REVIEW_APPROVAL_STALE',
      message: 'The active approval is for a different candidate revision or patch digest'
    };
  } else {
    canPublish = true;
  }

  return {
    gate,
    approval,
    publication,
    canApprove,
    canPublish,
    disabledReason
  };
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
