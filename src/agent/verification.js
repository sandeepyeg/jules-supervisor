import { randomUUID } from 'node:crypto';
import {
  getRunById,
  updateRunConditional,
  renewVerificationLease,
  releaseVerificationClaim
} from './runRepository.js';
import {
  prepareVerificationWorkspaceAsync,
  collectWorkspaceChangeAsync,
  WorkspaceError
} from './workspace.js';
import {
  getCheckProfileDefinition,
  computeCheckDefinitionDigest
} from './checkProfiles.js';
import {
  runCheckDefinition
} from './checks.js';
import {
  recordCheckResult
} from './runEngine.js';
import {
  finalizeVerification
} from './reviewGate.js';
import { scopeViolations } from './scope.js';
import {
  RUN_STATES,
  RunConflictError
} from './runStates.js';
import { maybeAutoRepairBlockedRun } from './autoRepair.js';
import { recordVerificationMemory } from './repositoryMemory.js';

const MAX_LEASE_MS = 24 * 60 * 60 * 1000;

function normalizeLeaseOptions(leaseMs, renewIntervalMs) {
  const ms = Number(leaseMs);
  if (!Number.isFinite(ms) || ms < 2 || ms > MAX_LEASE_MS) {
    throw new RunConflictError(
      `Verification leaseMs must be between 2 and ${MAX_LEASE_MS} milliseconds`,
      'INVALID_VERIFICATION_LEASE',
      400
    );
  }
  const normalizedLeaseMs = Math.floor(ms);
  const interval = renewIntervalMs === null || renewIntervalMs === undefined
    ? Math.max(1, Math.min(Math.floor(normalizedLeaseMs / 3), 30000))
    : Number(renewIntervalMs);
  if (!Number.isFinite(interval) || interval <= 0 || interval >= normalizedLeaseMs) {
    throw new RunConflictError(
      'Verification renewIntervalMs must be positive and shorter than leaseMs',
      'INVALID_VERIFICATION_LEASE',
      400
    );
  }
  return { leaseMs: normalizedLeaseMs, renewIntervalMs: Math.floor(interval) };
}

/**
 * Runs the repo's configured checks plus the OpenAPI response contract check in
 * a fresh verification workspace, records evidence bound to the candidate, and
 * finalizes verification through the review gate.
 *
 * A verification invocation owns a unique verification_token (per invocation,
 * not just a worker ID). Manual/API claims renew their lease while checks run;
 * worker-driven verification delegates renewal to the worker heartbeat
 * (manageLease=false) using the same claim token. All evidence inserts and the
 * final blocked/review_ready transition are fenced atomically on current
 * ownership, verifying state, live lease, attempt and candidate.
 */
export async function verifyRunCandidate({
  runId,
  workerId = null,
  claimToken = null,
  sourceRepoPath = null,
  workspaceRoot = null,
  workspace = null,
  profileDefinition = null,
  env = process.env,
  cleanup = true,
  leaseMs = 5 * 60 * 1000,
  renewIntervalMs = null,
  manageLease = true,
  signal = null
}) {
  const run = await getRunById(runId);
  if (!run) {
    throw new WorkspaceError(`Run #${runId} not found`, 'RUN_NOT_FOUND');
  }
  if (run.status !== RUN_STATES.VERIFYING) {
    throw new RunConflictError(
      `Run #${runId} is ${run.status}; only verifying runs can be verified`,
      'RUN_NOT_VERIFYING',
      409
    );
  }

  const leaseOptions = normalizeLeaseOptions(leaseMs, renewIntervalMs);
  if (signal?.aborted) {
    throw new RunConflictError(
      `Verification for run #${runId} was cancelled`,
      'VERIFICATION_CANCELLED',
      409
    );
  }
  const verificationToken = randomUUID();
  const now = new Date();
  const normalizedWorkerId = typeof workerId === 'string' && workerId.trim() !== ''
    ? workerId.trim()
    : null;
  const normalizedClaimToken = typeof claimToken === 'string' && claimToken.trim() !== ''
    ? claimToken
    : null;

  let owner;
  let ownsRunClaim = false;

  if (run.claimed_by) {
    // Worker/runner-owned verifying run: require the exact claim token as well
    // as the worker ID, and acquire a fresh per-invocation verification token.
    if (!normalizedWorkerId || normalizedWorkerId !== run.claimed_by
      || !run.claim_token || normalizedClaimToken !== run.claim_token) {
      throw new RunConflictError(
        `Run #${runId} verification is already in progress (claimed by ${run.claimed_by})`,
        'RUN_VERIFICATION_IN_PROGRESS',
        409
      );
    }
    if (run.verification_token) {
      throw new RunConflictError(
        `Run #${runId} verification is already in progress`,
        'RUN_VERIFICATION_IN_PROGRESS',
        409
      );
    }
    owner = normalizedWorkerId;
    const { affectedRows } = await updateRunConditional(runId, {
      expectedStatus: RUN_STATES.VERIFYING,
      expectedClaimedBy: owner,
      expectedClaimToken: run.claim_token,
      requireNoVerificationClaim: true,
      requireLiveLeaseAt: now,
      expectedAttempt: run.attempt,
      expectedPatchDigest: run.patch_digest ?? null,
      expectedResultCommit: run.result_commit ?? null,
      fields: {
        verification_token: verificationToken,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + leaseOptions.leaseMs),
        updated_at: now
      }
    });
    if (affectedRows !== 1) {
      const latest = await getRunById(runId);
      if (!latest || latest.status !== RUN_STATES.VERIFYING) {
        throw new RunConflictError(
          `Run #${runId} is ${latest?.status || 'missing'}; only verifying runs can be verified`,
          'RUN_NOT_VERIFYING',
          409
        );
      }
      if (latest.verification_token) {
        throw new RunConflictError(
          `Run #${runId} verification is already in progress`,
          'RUN_VERIFICATION_IN_PROGRESS',
          409
        );
      }
      throw new RunConflictError(
        `Run #${runId} verification claim or live lease is no longer valid`,
        'VERIFICATION_OWNERSHIP_LOST',
        409
      );
    }
  } else {
    // Manual/API verification claims an unclaimed verifying run atomically and
    // mints both a run claim token and a per-invocation verification token.
    owner = normalizedWorkerId || `verifier-${process.pid}-${randomUUID()}`;
    const { affectedRows } = await updateRunConditional(runId, {
      expectedStatus: RUN_STATES.VERIFYING,
      requireNoClaim: true,
      requireNoVerificationClaim: true,
      expectedAttempt: run.attempt,
      expectedPatchDigest: run.patch_digest ?? null,
      expectedResultCommit: run.result_commit ?? null,
      fields: {
        claimed_by: owner,
        claim_token: null,
        verification_token: verificationToken,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + leaseOptions.leaseMs),
        updated_at: now
      }
    });
    if (affectedRows !== 1) {
      const latest = await getRunById(runId);
      if (!latest || latest.status !== RUN_STATES.VERIFYING) {
        throw new RunConflictError(
          `Run #${runId} is ${latest?.status || 'missing'}; only verifying runs can be verified`,
          'RUN_NOT_VERIFYING',
          409
        );
      }
      throw new RunConflictError(
        `Run #${runId} verification is already in progress`,
        'RUN_VERIFICATION_IN_PROGRESS',
        409
      );
    }
    ownsRunClaim = true;
  }

  const guard = {
    owner,
    verificationToken,
    attempt: Number(run.attempt),
    candidateRevision: run.result_commit ?? null,
    candidatePatchDigest: run.patch_digest ?? null
  };

  const abortController = new AbortController();
  let lostError = null;
  let renewalStopped = false;
  let renewalTimer = null;
  let renewalInFlight = null;
  let externalAbortListener = null;

  const triggerOwnershipLoss = (error) => {
    if (!lostError) lostError = error;
    if (!abortController.signal.aborted) abortController.abort();
  };

  const assertOwned = () => {
    if (lostError) throw lostError;
  };

  const renewLease = async () => {
    if (renewalStopped || lostError) return;
    if (renewalInFlight) return renewalInFlight;
    renewalInFlight = (async () => {
      try {
        if (signal?.aborted) {
          triggerOwnershipLoss(new RunConflictError(
            `Verification for run #${runId} was cancelled`,
            'VERIFICATION_CANCELLED',
            409
          ));
          return null;
        }
        const updated = await renewVerificationLease(runId, {
          ...guard,
          leaseMs: leaseOptions.leaseMs,
          now: new Date()
        });
        if (updated?.cancel_requested_at) {
          triggerOwnershipLoss(new RunConflictError(
            `Verification for run #${runId} was cancelled`,
            'VERIFICATION_CANCELLED',
            409
          ));
        }
        return updated;
      } catch (error) {
        if (!renewalStopped) triggerOwnershipLoss(error);
        return null;
      } finally {
        renewalInFlight = null;
      }
    })();
    return renewalInFlight;
  };

  const stopRenewal = async () => {
    renewalStopped = true;
    if (renewalTimer) {
      clearInterval(renewalTimer);
      renewalTimer = null;
    }
    if (signal && externalAbortListener) {
      signal.removeEventListener('abort', externalAbortListener);
      externalAbortListener = null;
    }
    if (renewalInFlight) {
      try { await renewalInFlight; } catch { /* handled by triggerOwnershipLoss */ }
    }
  };

  if (signal) {
    if (signal.aborted) {
      triggerOwnershipLoss(new RunConflictError(
        `Verification for run #${runId} was cancelled`,
        'VERIFICATION_CANCELLED',
        409
      ));
    } else {
      externalAbortListener = () => {
        triggerOwnershipLoss(new RunConflictError(
          `Verification for run #${runId} was cancelled`,
          'VERIFICATION_CANCELLED',
          409
        ));
      };
      signal.addEventListener('abort', externalAbortListener, { once: true });
    }
  }

  if (manageLease && !lostError) {
    renewalTimer = setInterval(() => {
      void renewLease();
    }, leaseOptions.renewIntervalMs);
    renewalTimer.unref?.();
  }

  const recordedChecks = [];
  let definition = null;
  let ownedWorkspace = null;
  const verificationContext = { verification: guard };

  try {
    assertOwned();
    definition = getCheckProfileDefinition(run.task_contract.checkProfile, {
      env,
      overrides: profileDefinition
        ? { [`${run.task_contract.checkProfile.id}@${run.task_contract.checkProfile.version}`]: profileDefinition }
        : null
    });

    let verificationWorkspace = workspace;
    if (!verificationWorkspace) {
      if (!sourceRepoPath) {
        throw new WorkspaceError('sourceRepoPath or workspace is required for verification', 'VERIFICATION_WORKSPACE_REQUIRED');
      }
      ownedWorkspace = await prepareVerificationWorkspaceAsync({
        sourceRepoPath,
        baseCommit: run.base_commit,
        patchText: run.patch_text,
        workspaceRoot,
        runId: run.id,
        env
      });
      verificationWorkspace = ownedWorkspace.path;
    }

    assertOwned();
    const candidate = await collectWorkspaceChangeAsync(verificationWorkspace, { baseCommit: run.base_commit, env });
    const violations = scopeViolations(run.task_contract.approvedScope, candidate.changedFiles);
    const blockDefinitionDigest = computeCheckDefinitionDigest({ checkKey: 'verifier', type: 'verifier', required: true });
    const evidence = {
      candidateRevision: run.result_commit ?? null,
      candidatePatchDigest: run.patch_digest ?? null
    };
    const block = async (checkKey, logExcerpt) => {
      assertOwned();
      const check = await recordCheckResult(runId, {
        ...evidence,
        checkKey,
        required: true,
        status: 'failed',
        logExcerpt,
        definitionDigest: computeCheckDefinitionDigest({
          checkKey,
          type: 'verifier',
          required: true,
          ...(checkKey === 'candidate-integrity' ? { rule: 'candidate-integrity' } : { rule: 'scope' })
        })
      }, verificationContext);
      assertOwned();
      await stopRenewal();
      assertOwned();
      const result = await finalizeVerification(runId, {
        expectedRequiredChecks: [checkKey],
        verification: guard,
        env
      });
      if (result.run?.status === RUN_STATES.BLOCKED) {
        await recordVerificationMemory({ run: result.run, checks: [...recordedChecks, check] });
        try {
          await maybeAutoRepairBlockedRun({ runId, env });
        } catch {
          // Auto-repair must never alter or fail the primary verification result.
        }
      }
      return { ...result, checks: [...recordedChecks, check], definition };
    };
    if (!candidate.patchDigest || candidate.patchDigest !== run.patch_digest) {
      return await block('candidate-integrity', 'The verification checkout does not match the candidate patch.');
    }
    if (violations.outOfScope.length || violations.missingRequired.length || violations.forbidden.length) {
      const details = [
        violations.outOfScope.length ? `outside approved paths: ${violations.outOfScope.join(', ')}` : null,
        violations.missingRequired.length ? `required deliverables not changed: ${violations.missingRequired.join(', ')}` : null,
        violations.forbidden.length ? `paths marked must leave alone were changed: ${violations.forbidden.join(', ')}` : null
      ].filter(Boolean);
      return await block('file-scope', `Scope verification failed: ${details.join('; ')}`);
    }

    for (const check of definition.checks) {
      assertOwned();
      const result = await runCheckDefinition(check, {
        workspace: verificationWorkspace,
        env,
        signal: abortController.signal
      });
      assertOwned();
      const recorded = await recordCheckResult(runId, {
        checkKey: result.checkKey,
        required: result.required,
        status: result.status,
        exitCode: result.exitCode,
        logExcerpt: result.logExcerpt,
        durationMs: result.durationMs,
        candidateRevision: run.result_commit ?? null,
        candidatePatchDigest: run.patch_digest ?? null,
        definitionDigest: result.definitionDigest || null
      }, verificationContext);
      recordedChecks.push(recorded);
    }

    assertOwned();
    const verified = await collectWorkspaceChangeAsync(verificationWorkspace, { baseCommit: run.base_commit, env });
    if (verified.patchDigest !== candidate.patchDigest) {
      return await block('candidate-integrity', 'Verification commands modified the candidate checkout.');
    }

    const expectedRequiredChecks = definition.checks
      .filter(check => check.required !== false)
      .map(check => check.checkKey);
    assertOwned();
    await stopRenewal();
    assertOwned();
    const { run: updatedRun, gate } = await finalizeVerification(runId, {
      expectedRequiredChecks,
      profileDefinition: definition,
      verification: guard,
      env
    });
    if (updatedRun?.status === RUN_STATES.BLOCKED) {
      await recordVerificationMemory({ run: updatedRun, checks: recordedChecks });
      try {
        await maybeAutoRepairBlockedRun({ runId, env });
      } catch {
        // Auto-repair must never alter or fail the primary verification result.
      }
    } else if (updatedRun?.status === RUN_STATES.REVIEW_READY) {
      await recordVerificationMemory({ run: updatedRun, checks: recordedChecks });
    }
    return {
      run: updatedRun,
      gate,
      checks: recordedChecks,
      definition
    };
  } catch (error) {
    await stopRenewal();
    try {
      await releaseVerificationClaim(runId, {
        owner: guard.owner,
        verificationToken: guard.verificationToken,
        releaseRunClaim: ownsRunClaim
      });
    } catch {
      // best-effort release; fencing prevents touching a replacement owner
    }
    throw error;
  } finally {
    await stopRenewal();
    if (ownedWorkspace && cleanup) {
      ownedWorkspace.cleanup();
    }
  }
}
