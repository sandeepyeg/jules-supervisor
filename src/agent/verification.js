import {
  getRunById,
  updateRunConditional
} from './runRepository.js';
import {
  prepareVerificationWorkspace,
  collectWorkspaceChange,
  WorkspaceError
} from './workspace.js';
import {
  getCheckProfileDefinition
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
import { outOfScopePaths } from './scope.js';
import {
  RUN_STATES,
  RunConflictError
} from './runStates.js';

/**
 * Runs the repo's configured checks plus the OpenAPI response contract check in
 * a fresh verification workspace, records evidence bound to the candidate, and
 * finalizes verification through the review gate.
 */
export async function verifyRunCandidate({
  runId,
  workerId = null,
  sourceRepoPath = null,
  workspaceRoot = null,
  workspace = null,
  profileDefinition = null,
  env = process.env,
  cleanup = true,
  leaseMs = 5 * 60 * 1000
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

  // Exactly one verifier may own a verifying run at a time. A worker verifier
  // must match the claim it already holds; an API/manual verify must acquire
  // the unclaimed run atomically before running checks.
  let verificationOwner = null;
  let claimedForThisCall = false;
  if (run.claimed_by) {
    if (typeof workerId !== 'string' || workerId.trim() === '' || run.claimed_by !== workerId.trim()) {
      throw new RunConflictError(
        `Run #${runId} verification is already in progress (claimed by ${run.claimed_by})`,
        'RUN_VERIFICATION_IN_PROGRESS',
        409
      );
    }
    verificationOwner = workerId.trim();
  } else {
    verificationOwner = typeof workerId === 'string' && workerId.trim() !== ''
      ? workerId.trim()
      : `verifier-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const now = new Date();
    const { affectedRows } = await updateRunConditional(runId, {
      expectedStatus: RUN_STATES.VERIFYING,
      requireNoClaim: true,
      fields: {
        claimed_by: verificationOwner,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + leaseMs),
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
    claimedForThisCall = true;
  }

  const releaseOwnedClaimOnError = async () => {
    if (!claimedForThisCall) return;
    try {
      const current = await getRunById(runId);
      if (current?.status === RUN_STATES.VERIFYING && current.claimed_by === verificationOwner) {
        await updateRunConditional(runId, {
          expectedStatus: RUN_STATES.VERIFYING,
          expectedClaimedBy: verificationOwner,
          fields: {
            claimed_by: null,
            heartbeat_at: null,
            lease_expires_at: null,
            updated_at: new Date()
          }
        });
      }
    } catch {
      // claim release is best-effort; lease expiry remains the fallback
    }
  };

  const recordedChecks = [];
  let definition = null;
  let ownedWorkspace = null;
  try {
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
      ownedWorkspace = prepareVerificationWorkspace({
        sourceRepoPath,
        baseCommit: run.base_commit,
        patchText: run.patch_text,
        workspaceRoot,
        runId: run.id,
        env
      });
      verificationWorkspace = ownedWorkspace.path;
    }

    const candidate = collectWorkspaceChange(verificationWorkspace, { baseCommit: run.base_commit, env });
    const violations = outOfScopePaths(run.task_contract.approvedScope, candidate.changedFiles);
    const evidence = {
      candidateRevision: run.result_commit,
      candidatePatchDigest: run.patch_digest
    };
    const block = async (checkKey, logExcerpt) => {
      const check = await recordCheckResult(runId, {
        ...evidence, checkKey, required: true, status: 'failed', logExcerpt
      });
      const result = await finalizeVerification(runId, { expectedRequiredChecks: [checkKey], env });
      return { ...result, checks: [...recordedChecks, check], definition };
    };
    if (!candidate.patchDigest || candidate.patchDigest !== run.patch_digest) {
      return await block('candidate-integrity', 'The verification checkout does not match the candidate patch.');
    }
    if (violations.length) {
      return await block('file-scope', `Changed files outside approved scope: ${violations.join(', ')}`);
    }

    for (const check of definition.checks) {
      const result = await runCheckDefinition(check, { workspace: verificationWorkspace, env });
      const recorded = await recordCheckResult(runId, {
        checkKey: result.checkKey,
        required: result.required,
        status: result.status,
        exitCode: result.exitCode,
        logExcerpt: result.logExcerpt,
        durationMs: result.durationMs,
        candidateRevision: run.result_commit,
        candidatePatchDigest: run.patch_digest
      });
      recordedChecks.push(recorded);
    }

    const verified = collectWorkspaceChange(verificationWorkspace, { baseCommit: run.base_commit, env });
    if (verified.patchDigest !== candidate.patchDigest) {
      return await block('candidate-integrity', 'Verification commands modified the candidate checkout.');
    }

    const expectedRequiredChecks = definition.checks
      .filter(check => check.required !== false)
      .map(check => check.checkKey);
    const { run: updatedRun, gate } = await finalizeVerification(runId, {
      expectedRequiredChecks,
      profileDefinition: definition,
      env
    });
    return {
      run: updatedRun,
      gate,
      checks: recordedChecks,
      definition
    };
  } catch (error) {
    await releaseOwnedClaimOnError();
    throw error;
  } finally {
    if (ownedWorkspace && cleanup) {
      ownedWorkspace.cleanup();
    }
  }
}
