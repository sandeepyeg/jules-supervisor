import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import { createTempGitRepo } from './helpers/mockCli.js';
import {
  prepareDisposableWorkspace,
  collectWorkspaceChange
} from '../src/agent/workspace.js';
import {
  launchRun,
  claimSpecificRun,
  submitRunnerResult,
  launchFollowUpAttempt
} from '../src/agent/runEngine.js';
import {
  getRunById,
  getCheckResults,
  getRunsForTask,
  getRunEvents,
  listReviewApprovals,
  updateRunConditional
} from '../src/agent/runRepository.js';
import { buildTaskPrompt } from '../src/agent/taskInstructions.js';
import {
  setRunnerConfig
} from '../src/agent/runnerConfig.js';
import {
  setRunnerReadiness,
  clearRunnerReadiness
} from '../src/agent/runnerRegistry.js';
import {
  registerCheckProfileDefinition,
  clearCheckProfileDefinitions
} from '../src/agent/checkProfiles.js';
import { runCommandCheck } from '../src/agent/checks.js';
import { checkOpenApiResponseFixtures } from '../src/agent/openapiContractCheck.js';
import {
  verifyRunCandidate
} from '../src/agent/verification.js';
import {
  evaluateReviewGate,
  finalizeVerification,
  approveRunReview,
  assertPublicationAllowed,
  recordCandidateChange,
  ReviewGateError
} from '../src/agent/reviewGate.js';
import { publishRunToDraftPR } from '../src/agent/publication.js';
import { RUN_STATES } from '../src/agent/runStates.js';

const REPO = 'acme/permits';

const OPENAPI = {
  openapi: '3.0.0',
  paths: {
    '/permits': {
      post: {
        responses: {
          '201': {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['permitType', 'contactPreference'],
                  additionalProperties: false,
                  properties: {
                    permitType: { type: 'string', enum: ['residential', 'commercial'] },
                    contactPreference: { type: 'string', enum: ['email', 'phone'] }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
};

function fixtureData(body) {
  return JSON.stringify({
    responses: [{ method: 'post', path: '/permits', status: 201, body }]
  });
}

function makeTask(baseCommit, overrides = {}) {
  return {
    contractVersion: 1,
    repositoryId: REPO,
    taskReference: 'permit-contact-preference',
    issueReference: 'acme/permits#42',
    acceptanceCriteria: ['Add contact preference', 'Keep OpenAPI contract valid'],
    approvedScope: { summary: 'Permit form and fixtures', paths: ['src/', 'fixtures/'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit,
    ...overrides
  };
}

function registerProfile() {
  registerCheckProfileDefinition({
    id: 'node-api',
    version: 1,
    checks: [
      {
        checkKey: 'tests',
        type: 'command',
        required: true,
        command: process.execPath,
        args: ['test.js']
      },
      {
        checkKey: 'api-contract',
        type: 'openapi',
        required: true,
        specPath: 'openapi.json',
        fixtures: ['fixtures/api-responses.json']
      }
    ]
  });
}

async function createVerifyingRun({ repo, baseSha, workspaceRoot, patchBuilder, taskOverrides = {} }) {
  const workspace = prepareDisposableWorkspace({
    sourceRepoPath: repo.dir,
    baseCommit: baseSha,
    workspaceRoot,
    runId: `candidate-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    env: { PATH: process.env.PATH }
  });
  try {
    patchBuilder(workspace.path);
    const change = collectWorkspaceChange(workspace.path, {
      baseCommit: baseSha,
      env: { PATH: process.env.PATH }
    });
    const run = await launchRun({ task: makeTask(baseSha, { taskReference: `task-${Date.now()}-${Math.random()}`, ...taskOverrides }) });
    const claimed = await claimSpecificRun(run.id, 'worker-verify');
    await submitRunnerResult(run.id, {
      outcome: 'completed',
      summary: 'Candidate patch ready',
      resultRevision: null,
      patchDigest: change.patchDigest,
      patchText: change.patchText,
      changedFiles: change.changedFiles
    }, { workerId: 'worker-verify', attempt: 1 });
    return {
      run: await getRunById(run.id),
      change,
      workerId: claimed.claimed_by,
      claimToken: claimed.claim_token
    };
  } finally {
    workspace.cleanup();
  }
}

async function attachTestVerificationClaim(runId, verificationToken = 'test-verification-token') {
  const current = await getRunById(runId);
  const now = new Date();
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: RUN_STATES.VERIFYING,
    fields: {
      verification_token: verificationToken,
      heartbeat_at: now,
      lease_expires_at: new Date(now.getTime() + 60000)
    }
  });
  assert.strictEqual(affectedRows, 1);
  const updated = await getRunById(runId);
  return {
    owner: updated.claimed_by || 'worker-verify',
    verificationToken,
    attempt: current.attempt,
    candidateRevision: updated.result_commit ?? null,
    candidatePatchDigest: updated.patch_digest ?? null
  };
}

async function buildCorrectedPatch({ repo, baseSha, workspaceRoot }) {
  const workspace = prepareDisposableWorkspace({
    sourceRepoPath: repo.dir,
    baseCommit: baseSha,
    workspaceRoot,
    runId: `corrected-${Date.now()}`,
    env: { PATH: process.env.PATH }
  });
  try {
    fs.writeFileSync(
      path.join(workspace.path, 'src/form.js'),
      'export const permitType = "residential";\nexport const contactPreference = "email";\n'
    );
    fs.writeFileSync(
      path.join(workspace.path, 'fixtures/api-responses.json'),
      fixtureData({ permitType: 'residential', contactPreference: 'email' })
    );
    return collectWorkspaceChange(workspace.path, {
      baseCommit: baseSha,
      env: { PATH: process.env.PATH }
    });
  } finally {
    workspace.cleanup();
  }
}

test('AS-12 response-vs-OpenAPI contract check passes and fails deterministically', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-contract-'));
  try {
    fs.writeFileSync(path.join(dir, 'openapi.json'), JSON.stringify(OPENAPI));
    fs.mkdirSync(path.join(dir, 'fixtures'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'fixtures/api-responses.json'),
      fixtureData({ permitType: 'residential', contactPreference: 'email' })
    );
    const passing = checkOpenApiResponseFixtures({
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json'],
      cwd: dir
    });
    assert.strictEqual(passing.ok, true);
    assert.strictEqual(passing.checkedResponses, 1);

    fs.writeFileSync(
      path.join(dir, 'fixtures/api-responses.json'),
      fixtureData({ permit_type: 'residential' })
    );
    const failing = checkOpenApiResponseFixtures({
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json'],
      cwd: dir
    });
    assert.strictEqual(failing.ok, false);
    assert.ok(failing.errors.some(error => error.includes('permitType')));
    assert.ok(failing.errors.some(error => error.includes('contactPreference')));
    assert.ok(failing.errors.some(error => error.includes('additional property')));

    const missingSpec = checkOpenApiResponseFixtures({
      specPath: 'missing-openapi.json',
      fixturePaths: ['fixtures/api-responses.json'],
      cwd: dir
    });
    assert.strictEqual(missingSpec.ok, false);
    assert.ok(missingSpec.errors[0].includes('not found'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AS-12–13 verification, review gate, corrected rerun and candidate invalidation', async (t) => {
  const repo = createTempGitRepo();
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-verify-ws-'));
  fs.chmodSync(workspaceRoot, 0o700);

  repo.write('src/form.js', 'export const permitType = "residential";\n');
  repo.write('test.js', 'process.stdout.write("all tests passed\\n"); process.exit(0);\n');
  repo.write('openapi.json', JSON.stringify(OPENAPI));
  repo.write(
    'fixtures/api-responses.json',
    fixtureData({ permit_type: 'residential' })
  );
  const baseSha = repo.commit('base with invalid contract fixture');

  t.beforeEach(async () => {
    resetInMemoryDb();
    clearRunnerReadiness();
    clearCheckProfileDefinitions();
    process.env.AGENT_REPOSITORY_IDS = REPO;
    registerProfile();
    setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'fake-1.0.0' });
    await setRunnerConfig(REPO, { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' });
  });

  t.after(() => {
    clearRunnerReadiness();
    clearCheckProfileDefinitions();
    delete process.env.AGENT_REPOSITORY_IDS;
    repo.cleanup();
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  await t.test('blocks an actual out-of-scope patch before executing checks', async () => {
    const { run, claimToken } = await createVerifyingRun({
      repo, baseSha, workspaceRoot,
      patchBuilder: workspace => fs.writeFileSync(path.join(workspace, 'outside.txt'), 'outside scope')
    });
    const result = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken,
      sourceRepoPath: repo.dir,
      workspaceRoot
    });
    assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
    assert.deepStrictEqual(result.checks.map(check => check.check_key), ['file-scope']);
    assert.match(result.checks[0].log_excerpt, /outside\.txt/);
  });

  await t.test('enforces required deliverables and must-leave-alone paths against the final diff', async () => {
    const { run, claimToken } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      taskOverrides: {
        approvedScope: {
          summary: 'Required form change with forbidden fixture edit',
          paths: ['src/', 'fixtures/', 'test.js'],
          mustChange: ['src/form.js'],
          mayChange: ['fixtures/api-responses.json'],
          mustLeaveAlone: ['fixtures/api-responses.json']
        }
      },
      patchBuilder: workspace => {
        fs.writeFileSync(
          path.join(workspace, 'fixtures/api-responses.json'),
          fixtureData({ permitType: 'residential', contactPreference: 'email' })
        );
      }
    });
    const result = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken,
      sourceRepoPath: repo.dir,
      workspaceRoot
    });
    assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
    assert.ok(result.checks.some(check => check.check_key === 'file-scope' && check.status === 'failed'));
    const scopeCheck = result.checks.find(check => check.check_key === 'file-scope');
    assert.match(scopeCheck.log_excerpt, /required deliverables not changed: src\/form\.js/i);
    assert.match(scopeCheck.log_excerpt, /must leave alone were changed: fixtures\/api-responses\.json/i);
  });

  await t.test('failing required contract check blocks publication even when agent reports success', async () => {
    const { run, claimToken } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(
          path.join(workspace, 'src/form.js'),
          'export const permitType = "";\n'
        );
      }
    });

    const result = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      env: process.env
    });
    assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
    assert.strictEqual(result.run.terminal_reason, 'checks_failed');
    assert.strictEqual(result.gate.passed, false);
    assert.strictEqual(result.gate.code, 'checks_failed');
    assert.ok(result.gate.failed.some(item => item.checkKey === 'api-contract'));

    const checks = await getCheckResults(run.id);
    assert.strictEqual(checks.length, 2);
    const contractCheck = checks.find(check => check.check_key === 'api-contract');
    assert.strictEqual(contractCheck.status, 'failed');
    assert.strictEqual(contractCheck.candidate_patch_digest, run.patch_digest);
    assert.ok(contractCheck.log_excerpt.includes('permitType'));
    const testCheck = checks.find(check => check.check_key === 'tests');
    assert.strictEqual(testCheck.status, 'passed');
    assert.strictEqual(testCheck.candidate_patch_digest, run.patch_digest);

    await assert.rejects(
      () => approveRunReview(run.id, { actor: 'reviewer' }),
      error => error instanceof ReviewGateError && error.code === 'RUN_NOT_REVIEW_READY'
    );
    await assert.rejects(
      () => assertPublicationAllowed(run.id),
      error => error instanceof ReviewGateError && error.code === 'RUN_NOT_REVIEW_READY'
    );
  });

  await t.test('corrected attempt inherits failed check context for the runner prompt', async () => {
    const workspace = prepareDisposableWorkspace({
      sourceRepoPath: repo.dir,
      baseCommit: baseSha,
      workspaceRoot,
      runId: `corrected-context-${Date.now()}`,
      env: { PATH: process.env.PATH }
    });
    try {
      fs.writeFileSync(path.join(workspace.path, 'src/form.js'), 'export const permitType = "";\n');
      const change = collectWorkspaceChange(workspace.path, {
        baseCommit: baseSha,
        env: { PATH: process.env.PATH }
      });
      const taskRef = `corrected-context-${Date.now()}`;
      const run = await launchRun({ task: makeTask(baseSha, { taskReference: taskRef }) });
      const claimed = await claimSpecificRun(run.id, 'worker-verify');
      await submitRunnerResult(run.id, {
        outcome: 'completed',
        summary: 'Candidate patch ready',
        resultRevision: null,
        patchDigest: change.patchDigest,
        patchText: change.patchText,
        changedFiles: change.changedFiles
      }, { workerId: 'worker-verify', attempt: 1 });
      const blocked = await verifyRunCandidate({
        runId: run.id,
        workerId: 'worker-verify',
        claimToken: claimed.claim_token,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        env: process.env
      });
      assert.strictEqual(blocked.run.status, RUN_STATES.BLOCKED);

      const corrected = await launchRun({
        task: makeTask(baseSha, { taskReference: taskRef, instructions: 'Fix the failed contract check.' }),
        attempt: 2,
        parentRunId: run.id
      });
      assert.ok(corrected.follow_up_context);
      assert.strictEqual(corrected.follow_up_context.correctedFromRunId, run.id);
      assert.ok(Array.isArray(corrected.follow_up_context.failedChecks));
      assert.ok(corrected.follow_up_context.failedChecks.some(check => check.checkKey === 'api-contract'));
      assert.strictEqual(corrected.follow_up_context.previousFailureReason, 'checks_failed');
      const prompt = buildTaskPrompt({
        task: corrected.task_contract,
        followUp: corrected.follow_up_context
      });
      assert.ok(prompt.includes('Previous attempt failure context'));
      assert.ok(prompt.includes('api-contract (failed'));
    } finally {
      workspace.cleanup();
    }
  });

  await t.test('opt-in bounded auto-repair queues a corrected attempt with failure context', async () => {
    const previous = {
      enabled: process.env.AGENT_AUTO_REPAIR_ENABLED,
      maxAttempts: process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS
    };
    process.env.AGENT_AUTO_REPAIR_ENABLED = 'true';
    process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS = '2';
    try {
      const { run, claimToken } = await createVerifyingRun({
        repo,
        baseSha,
        workspaceRoot,
        patchBuilder: workspace => {
          fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "";\n');
        }
      });
      const result = await verifyRunCandidate({
        runId: run.id,
        workerId: 'worker-verify',
        claimToken,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        env: process.env
      });
      assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
      const runs = await getRunsForTask(REPO, run.task_ref);
      assert.strictEqual(runs.length, 2);
      const repaired = runs.find(item => item.attempt === 2);
      assert.ok(repaired);
      assert.strictEqual(repaired.parent_run_id, run.id);
      assert.strictEqual(repaired.status, RUN_STATES.QUEUED);
      assert.ok(repaired.follow_up_context.failedChecks.some(check => check.checkKey === 'api-contract'));
      const events = (await getRunById(run.id));
      assert.strictEqual(events.status, RUN_STATES.BLOCKED);
    } finally {
      if (previous.enabled === undefined) delete process.env.AGENT_AUTO_REPAIR_ENABLED;
      else process.env.AGENT_AUTO_REPAIR_ENABLED = previous.enabled;
      if (previous.maxAttempts === undefined) delete process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS;
      else process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS = previous.maxAttempts;
    }
  });

  await t.test('auto-repair stays gated when a configured cost budget cannot be enforced', async () => {
    const previous = {
      enabled: process.env.AGENT_AUTO_REPAIR_ENABLED,
      maxAttempts: process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS,
      maxCost: process.env.AGENT_AUTO_REPAIR_MAX_COST_USD
    };
    process.env.AGENT_AUTO_REPAIR_ENABLED = 'true';
    process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS = '2';
    process.env.AGENT_AUTO_REPAIR_MAX_COST_USD = '0.01';
    try {
      const { run, claimToken } = await createVerifyingRun({
        repo,
        baseSha,
        workspaceRoot,
        patchBuilder: workspace => {
          fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "";\n');
        }
      });
      const result = await verifyRunCandidate({
        runId: run.id,
        workerId: 'worker-verify',
        claimToken,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        env: process.env
      });
      assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
      assert.strictEqual(result.run.cost_usd, null);
      const runs = await getRunsForTask(REPO, run.task_ref);
      assert.strictEqual(runs.length, 1, 'no corrected attempt should launch when cost budget is unknown');
    } finally {
      if (previous.enabled === undefined) delete process.env.AGENT_AUTO_REPAIR_ENABLED;
      else process.env.AGENT_AUTO_REPAIR_ENABLED = previous.enabled;
      if (previous.maxAttempts === undefined) delete process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS;
      else process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS = previous.maxAttempts;
      if (previous.maxCost === undefined) delete process.env.AGENT_AUTO_REPAIR_MAX_COST_USD;
      else process.env.AGENT_AUTO_REPAIR_MAX_COST_USD = previous.maxCost;
    }
  });

  await t.test('candidate-integrity failure routes to Supervisor diagnostics instead of auto-repair', async () => {
    const previous = {
      enabled: process.env.AGENT_AUTO_REPAIR_ENABLED,
      maxAttempts: process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS
    };
    process.env.AGENT_AUTO_REPAIR_ENABLED = 'true';
    process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS = '2';
    registerCheckProfileDefinition({
      id: 'integrity-profile',
      version: 1,
      checks: [
        {
          checkKey: 'tests',
          type: 'command',
          required: true,
          command: process.execPath,
          args: ['-e', "require('fs').writeFileSync('dirty-during-verification.txt', 'changed')"]
        }
      ]
    });
    try {
      const { run, claimToken } = await createVerifyingRun({
        repo,
        baseSha,
        workspaceRoot,
        taskOverrides: { checkProfile: { id: 'integrity-profile', version: 1 } },
        patchBuilder: workspace => {
          fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "";\n');
        }
      });
      const result = await verifyRunCandidate({
        runId: run.id,
        workerId: 'worker-verify',
        claimToken,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        env: process.env
      });
      assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
      assert.ok(result.checks.some(check => check.check_key === 'candidate-integrity'));
      const runs = await getRunsForTask(REPO, run.task_ref);
      assert.strictEqual(runs.length, 1, 'integrity failure must not trigger automatic retry');
      const events = await getRunEvents(run.id, { limit: 100 });
      assert.ok(events.some(event => event.event_type === 'supervisor.diagnostics_required'));
      const skipped = events.find(event => event.event_type === 'auto_repair.skipped');
      assert.strictEqual(skipped?.payload?.reason, 'integrity_diagnostics_required');
    } finally {
      if (previous.enabled === undefined) delete process.env.AGENT_AUTO_REPAIR_ENABLED;
      else process.env.AGENT_AUTO_REPAIR_ENABLED = previous.enabled;
      if (previous.maxAttempts === undefined) delete process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS;
      else process.env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS = previous.maxAttempts;
    }
  });

  await t.test('changing a check definition under the same profile key invalidates prior evidence', async () => {
    const { run, claimToken } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "residential";\nexport const contactPreference = "email";\n');
        fs.writeFileSync(
          path.join(workspace, 'fixtures/api-responses.json'),
          fixtureData({ permitType: 'residential', contactPreference: 'email' })
        );
      }
    });
    const verified = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      env: process.env
    });
    assert.strictEqual(verified.run.status, RUN_STATES.REVIEW_READY);

    registerCheckProfileDefinition({
      id: 'node-api',
      version: 1,
      checks: [
        {
          checkKey: 'tests',
          type: 'command',
          required: true,
          command: process.execPath,
          args: ['-e', 'console.log("changed test definition")']
        },
        {
          checkKey: 'api-contract',
          type: 'openapi',
          required: true,
          specPath: 'openapi.json',
          fixtures: ['fixtures/api-responses.json']
        }
      ]
    });
    await assert.rejects(
      () => approveRunReview(run.id, { actor: 'reviewer' }),
      error => {
        assert.ok(error instanceof ReviewGateError);
        assert.strictEqual(error.code, 'REVIEW_GATE_BLOCKED');
        assert.strictEqual(error.details?.gate?.code, 'check_definition_changed');
        assert.ok(error.details?.gate?.definitionChanged?.includes('tests'));
        return true;
      }
    );
  });

  await t.test('corrected rerun passes, approval binds candidate, and candidate change invalidates evidence/approval', async () => {
    const { run, change: firstChange, claimToken } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "";\n');
      }
    });
    const firstVerify = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      env: process.env
    });
    assert.strictEqual(firstVerify.run.status, RUN_STATES.BLOCKED);

    const corrected = await buildCorrectedPatch({ repo, baseSha, workspaceRoot });
    assert.ok(corrected.patchDigest);
    assert.notStrictEqual(corrected.patchDigest, firstChange.patchDigest);

    const changed = await recordCandidateChange(run.id, {
      candidateRevision: null,
      candidatePatchDigest: corrected.patchDigest,
      patchText: corrected.patchText,
      changedFiles: corrected.changedFiles,
      actor: 'operator-alice',
      reason: 'fixed contract fixture'
    });
    assert.strictEqual(changed.status, RUN_STATES.VERIFYING);
    assert.strictEqual(changed.patch_digest, corrected.patchDigest);

    // Old evidence from candidate 1 is now stale for candidate 2.
    const staleGate = await evaluateReviewGate({
      runId: run.id,
      expectedRequiredChecks: ['tests', 'api-contract']
    });
    assert.strictEqual(staleGate.passed, false);
    assert.strictEqual(staleGate.code, 'checks_stale');

    const correctedVerify = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken: null,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      env: process.env
    });
    assert.strictEqual(correctedVerify.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual(correctedVerify.gate.passed, true);
    assert.strictEqual(correctedVerify.gate.code, 'ready');
    const latestChecks = (await getCheckResults(run.id)).filter(check => check.candidate_patch_digest === corrected.patchDigest);
    assert.ok(latestChecks.some(check => check.check_key === 'tests' && check.status === 'passed'));
    assert.ok(latestChecks.some(check => check.check_key === 'api-contract' && check.status === 'passed'));

    await assert.rejects(
      () => assertPublicationAllowed(run.id),
      error => error instanceof ReviewGateError && error.code === 'REVIEW_APPROVAL_REQUIRED'
    );

    const approval = await approveRunReview(run.id, { actor: 'reviewer-bob' });
    assert.strictEqual(approval.gate.passed, true);
    assert.strictEqual(approval.approval.actor, 'reviewer-bob');
    assert.strictEqual(approval.approval.candidate_patch_digest, corrected.patchDigest);
    const allowed = await assertPublicationAllowed(run.id);
    assert.strictEqual(allowed.gate.passed, true);

    // A candidate change invalidates approval and check evidence.
    const nextChange = await recordCandidateChange(run.id, {
      candidatePatchDigest: 'sha256:different-candidate-artifact',
      patchText: firstChange.patchText,
      changedFiles: firstChange.changedFiles,
      actor: 'operator-alice',
      reason: 'new candidate revision'
    });
    assert.strictEqual(nextChange.status, RUN_STATES.VERIFYING);
    const approvals = await listReviewApprovals(run.id);
    assert.ok(approvals.some(item => item.actor === 'reviewer-bob' && item.invalidated_at));
    await assert.rejects(
      () => assertPublicationAllowed(run.id),
      error => error instanceof ReviewGateError && error.code === 'RUN_NOT_REVIEW_READY'
    );
    const gateAfterChange = await evaluateReviewGate({
      runId: run.id,
      expectedRequiredChecks: ['tests', 'api-contract']
    });
    assert.strictEqual(gateAfterChange.passed, false);
    assert.strictEqual(gateAfterChange.code, 'checks_stale');
  });

  await t.test('missing required check evidence blocks finalization', async () => {
    const { run } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "residential";\n');
      }
    });
    const verification = await attachTestVerificationClaim(run.id, 'worker-verify');
    const finalized = await finalizeVerification(run.id, {
      expectedRequiredChecks: ['tests', 'api-contract'],
      verification
    });
    assert.strictEqual(finalized.run.status, RUN_STATES.BLOCKED);
    assert.strictEqual(finalized.gate.code, 'checks_missing');
    assert.deepStrictEqual(finalized.gate.missing.sort(), ['api-contract', 'tests']);
  });

  async function createReadyRun() {
    const { run, claimToken } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "residential";\nexport const contactPreference = "email";\n');
        fs.writeFileSync(
          path.join(workspace, 'fixtures/api-responses.json'),
          fixtureData({ permitType: 'residential', contactPreference: 'email' })
        );
      }
    });
    const verified = await verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-verify',
      claimToken,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      env: process.env
    });
    assert.strictEqual(verified.run.status, RUN_STATES.REVIEW_READY);
    return run.id;
  }

  await t.test('changed profile definition requiring a new check blocks approval and publication with zero GitHub writes', async () => {
    const runId = await createReadyRun();
    registerCheckProfileDefinition({
      id: 'node-api',
      version: 1,
      checks: [
        { checkKey: 'tests', type: 'command', required: true, command: process.execPath, args: ['test.js'] },
        { checkKey: 'api-contract', type: 'openapi', required: true, specPath: 'openapi.json', fixtures: ['fixtures/api-responses.json'] },
        { checkKey: 'security-scan', type: 'command', required: true, command: process.execPath, args: ['-e', 'process.exit(0)'] }
      ]
    });

    await assert.rejects(
      () => approveRunReview(runId, { actor: 'reviewer' }),
      error => error instanceof ReviewGateError
        && error.code === 'REVIEW_GATE_BLOCKED'
        && error.details.gate.code === 'checks_missing'
        && error.details.gate.missing.includes('security-scan')
    );

    const requests = [];
    globalThis.__mockFetch = async (url) => {
      requests.push(String(url));
      throw new Error('GitHub must not be called');
    };
    try {
      await assert.rejects(
        () => publishRunToDraftPR({
          runId,
          actor: 'operator-alice',
          headBranch: 'feature/run-profile-change',
          baseBranch: 'feature/phase-10',
          env: process.env
        }),
        error => error instanceof ReviewGateError
          && error.code === 'REVIEW_GATE_BLOCKED'
          && error.details.gate.code === 'checks_missing'
      );
      assert.strictEqual(requests.length, 0);
    } finally {
      delete globalThis.__mockFetch;
    }
  });

  await t.test('optional-only or missing/invalid profile definitions fail closed for approval and publication', async () => {
    const runId = await createReadyRun();

    registerCheckProfileDefinition({
      id: 'node-api',
      version: 1,
      checks: [
        { checkKey: 'optional-only', type: 'command', required: false, command: process.execPath, args: ['-e', 'process.exit(0)'] }
      ]
    });
    await assert.rejects(
      () => approveRunReview(runId, { actor: 'reviewer' }),
      error => error instanceof ReviewGateError
        && error.code === 'REVIEW_GATE_BLOCKED'
        && error.details.gate.code === 'no_required_checks'
    );
    await assert.rejects(
      () => assertPublicationAllowed(runId, { env: process.env }),
      error => error instanceof ReviewGateError
        && error.code === 'REVIEW_GATE_BLOCKED'
        && error.details.gate.code === 'no_required_checks'
    );

    // Invalid explicit profile configuration must not fall back to permissive inference.
    clearCheckProfileDefinitions();
    const previousProfiles = process.env.AGENT_CHECK_PROFILES_JSON;
    process.env.AGENT_CHECK_PROFILES_JSON = '{ invalid json';
    try {
      await assert.rejects(
        () => approveRunReview(runId, { actor: 'reviewer' }),
        error => error instanceof ReviewGateError
          && error.code === 'REVIEW_GATE_BLOCKED'
          && error.details.gate.code === 'check_profile_unavailable'
      );
    } finally {
      if (previousProfiles === undefined) delete process.env.AGENT_CHECK_PROFILES_JSON;
      else process.env.AGENT_CHECK_PROFILES_JSON = previousProfiles;
    }

    registerProfile();
    const storedRun = inMemoryDb.agent_runs.find(item => Number(item.id) === Number(runId));
    const originalContract = storedRun.task_contract;
    storedRun.task_contract = { ...originalContract, checkProfile: null };
    try {
      await assert.rejects(
        () => approveRunReview(runId, { actor: 'reviewer' }),
        error => error instanceof ReviewGateError
          && error.code === 'REVIEW_GATE_BLOCKED'
          && error.details.gate.code === 'check_profile_unavailable'
      );
    } finally {
      storedRun.task_contract = originalContract;
    }
  });

  await t.test('overlapping verification is rejected for non-owners and duplicate claims fail atomically', async () => {
    const { run } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "residential";\nexport const contactPreference = "email";\n');
      }
    });

    await assert.rejects(
      () => verifyRunCandidate({ runId: run.id, sourceRepoPath: repo.dir, workspaceRoot, env: process.env }),
      error => error.code === 'RUN_VERIFICATION_IN_PROGRESS'
    );
    assert.strictEqual((await getCheckResults(run.id)).length, 0);

    // Simulate an unclaimed verifying run that an API and another caller try to claim at once.
    await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: { claimed_by: null, claim_token: null, verification_token: null, lease_expires_at: null }
    });
    const slowDefinition = {
      id: 'node-api',
      version: 1,
      checks: [
        { checkKey: 'tests', type: 'command', required: true, command: process.execPath, args: ['-e', 'setTimeout(() => {}, 200)'] }
      ]
    };
    const results = await Promise.allSettled([
      verifyRunCandidate({ runId: run.id, sourceRepoPath: repo.dir, workspaceRoot, profileDefinition: slowDefinition, env: process.env }),
      verifyRunCandidate({ runId: run.id, sourceRepoPath: repo.dir, workspaceRoot, profileDefinition: slowDefinition, env: process.env })
    ]);
    const fulfilled = results.filter(result => result.status === 'fulfilled');
    const rejected = results.filter(result => result.status === 'rejected');
    assert.strictEqual(fulfilled.length, 1);
    assert.strictEqual(rejected.length, 1);
    assert.strictEqual(rejected[0].reason.code, 'RUN_VERIFICATION_IN_PROGRESS');
    assert.strictEqual((await getRunById(run.id)).status, RUN_STATES.REVIEW_READY);
  });

  await t.test('needs_input produces recorded follow-up attempt with retained context', async () => {
    const run = await launchRun({
      task: makeTask(baseSha, {
        taskReference: 'follow-up-task',
        instructions: 'Ask when unclear.'
      })
    });
    await claimSpecificRun(run.id, 'worker-follow-up');
    await submitRunnerResult(run.id, {
      outcome: 'needs_input',
      summary: 'Need clarification',
      question: 'Which fields are required for commercial permits?'
    }, { workerId: 'worker-follow-up', attempt: 1 });
    const needsInput = await getRunById(run.id);
    assert.strictEqual(needsInput.status, RUN_STATES.NEEDS_INPUT);
    assert.strictEqual(needsInput.question, 'Which fields are required for commercial permits?');

    const followUp = await launchFollowUpAttempt({
      parentRunId: run.id,
      humanResponse: 'Only contact preference is required for commercial permits.',
      actor: 'operator-alice'
    });
    assert.strictEqual(followUp.attempt, 2);
    assert.strictEqual(followUp.parent_run_id, run.id);
    assert.strictEqual(followUp.status, RUN_STATES.QUEUED);
    assert.strictEqual(followUp.follow_up_context.parentRunId, run.id);
    assert.strictEqual(followUp.follow_up_context.previousAttempt, 1);
    assert.strictEqual(followUp.follow_up_context.previousQuestion, 'Which fields are required for commercial permits?');
    assert.strictEqual(
      followUp.follow_up_context.humanResponse,
      'Only contact preference is required for commercial permits.'
    );
    assert.strictEqual(
      inMemoryDb.agent_runs.filter(item => item.task_ref === 'follow-up-task').length,
      2
    );

    // Repeated follow-up request returns the existing recorded attempt without creating a third.
    const repeated = await launchFollowUpAttempt({
      parentRunId: run.id,
      humanResponse: 'Only contact preference is required for commercial permits.',
      actor: 'operator-alice'
    });
    assert.strictEqual(repeated.id, followUp.id);
    assert.strictEqual(inMemoryDb.agent_runs.filter(item => item.task_ref === 'follow-up-task').length, 2);

    const parentEvents = inMemoryDb.agent_run_events
      .filter(event => event.run_id === run.id)
      .map(event => event.event_type);
    assert.ok(parentEvents.includes('human.response'));
    const childEvents = inMemoryDb.agent_run_events
      .filter(event => event.run_id === followUp.id)
      .map(event => event.event_type);
    assert.ok(childEvents.includes('follow_up.created'));
  });
});

test('OpenAPI verification rejects an input symlink/junction leaving its workspace', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-boundary-'));
  try {
    const workspace = path.join(root, 'checkout');
    fs.mkdirSync(workspace);
    const outsideDir = path.join(root, 'outside');
    fs.mkdirSync(outsideDir);
    fs.writeFileSync(path.join(outsideDir, 'openapi.json'), JSON.stringify(OPENAPI));
    let specPath = 'openapi.json';
    if (process.platform === 'win32') {
      // File symlinks on Windows require elevated privileges; a directory
      // junction exercises the same realpath boundary without elevation.
      fs.symlinkSync(outsideDir, path.join(workspace, 'linked'), 'junction');
      specPath = 'linked/openapi.json';
    } else {
      fs.symlinkSync(path.join(outsideDir, 'openapi.json'), path.join(workspace, 'openapi.json'));
    }
    const result = checkOpenApiResponseFixtures({
      cwd: workspace,
      specPath,
      fixturePaths: ['response.json']
    });
    assert.strictEqual(result.ok, false);
    assert.match(result.errors[0], /OpenAPI spec not found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('verification commands cannot read a sentinel outside their checkout', {
  skip: process.platform !== 'darwin' || !fs.existsSync('/usr/bin/sandbox-exec')
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-boundary-'));
  try {
    const workspace = path.join(root, 'checkout');
    fs.mkdirSync(workspace);
    const sentinel = path.join(root, 'sibling-sentinel.txt');
    fs.writeFileSync(sentinel, 'synthetic sentinel');
    const result = await runCommandCheck({
      command: process.execPath,
      args: ['-e', `
        const fs = require('node:fs');
        if (fs.existsSync(process.argv[1])) {
          try { fs.readFileSync(process.argv[1]); process.exit(2); }
          catch (error) { if (!['EACCES','EPERM'].includes(error.code)) throw error; }
        }
        fs.writeFileSync('local-output.txt', 'ok');
      `, sentinel],
      cwd: workspace,
      env: { PATH: process.env.PATH, AGENT_SANDBOX_ENABLED: 'true' }
    });
    assert.strictEqual(result.status, 'passed', JSON.stringify(result));
    assert.strictEqual(fs.readFileSync(path.join(workspace, 'local-output.txt'), 'utf8'), 'ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('verification command caches stay outside the candidate checkout', {
  skip: process.platform !== 'darwin' || !fs.existsSync('/usr/bin/sandbox-exec')
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-scratch-'));
  try {
    const workspace = path.join(root, 'checkout');
    fs.mkdirSync(workspace, { mode: 0o700 });
    fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({
      name: 'verification-scratch-regression',
      version: '1.0.0',
      private: true,
      scripts: { test: 'node -e "console.log(\'scratch verification passed\')"' }
    }, null, 2));
    const result = await runCommandCheck({
      command: 'npm',
      args: ['test'],
      cwd: workspace,
      env: { PATH: process.env.PATH, AGENT_SANDBOX_ENABLED: 'true' },
      timeoutMs: 30000
    });
    assert.strictEqual(result.status, 'passed', JSON.stringify(result));
    assert.match(result.logExcerpt || '', /scratch verification passed/);
    assert.deepStrictEqual(fs.readdirSync(workspace), ['package.json']);
    const leftovers = fs.readdirSync(root).filter(name => name.startsWith('.agent-supervisor-check-'));
    assert.deepStrictEqual(leftovers, [], 'verification scratch directory must be cleaned up');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
