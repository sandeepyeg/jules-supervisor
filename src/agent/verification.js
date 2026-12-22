import {
  getRunById
} from './runRepository.js';
import {
  prepareVerificationWorkspace,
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
  sourceRepoPath = null,
  workspaceRoot = null,
  workspace = null,
  profileDefinition = null,
  env = process.env,
  cleanup = true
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

  const definition = getCheckProfileDefinition(run.task_contract.checkProfile, {
    env,
    overrides: profileDefinition
      ? { [`${run.task_contract.checkProfile.id}@${run.task_contract.checkProfile.version}`]: profileDefinition }
      : null
  });

  let verificationWorkspace = workspace;
  let ownedWorkspace = null;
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

  const recordedChecks = [];
  try {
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
  } finally {
    if (ownedWorkspace && cleanup) {
      ownedWorkspace.cleanup();
    }
  }
}
