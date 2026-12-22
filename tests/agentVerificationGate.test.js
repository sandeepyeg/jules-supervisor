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
  listReviewApprovals,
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

async function createVerifyingRun({ repo, baseSha, workspaceRoot, patchBuilder }) {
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
    const run = await launchRun({ task: makeTask(baseSha, { taskReference: `task-${Date.now()}-${Math.random()}` }) });
    await claimSpecificRun(run.id, 'worker-verify');
    await submitRunnerResult(run.id, {
      outcome: 'completed',
      summary: 'Candidate patch ready',
      resultRevision: null,
      patchDigest: change.patchDigest,
      patchText: change.patchText,
      changedFiles: change.changedFiles
    }, { workerId: 'worker-verify', attempt: 1 });
    return { run: await getRunById(run.id), change };
  } finally {
    workspace.cleanup();
  }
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
    const { run } = await createVerifyingRun({
      repo, baseSha, workspaceRoot,
      patchBuilder: workspace => fs.writeFileSync(path.join(workspace, 'outside.txt'), 'outside scope')
    });
    const result = await verifyRunCandidate({ runId: run.id, sourceRepoPath: repo.dir, workspaceRoot });
    assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
    assert.deepStrictEqual(result.checks.map(check => check.check_key), ['file-scope']);
    assert.match(result.checks[0].log_excerpt, /outside\.txt/);
  });

  await t.test('failing required contract check blocks publication even when agent reports success', async () => {
    const { run } = await createVerifyingRun({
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

  await t.test('corrected rerun passes, approval binds candidate, and candidate change invalidates evidence/approval', async () => {
    const { run, change: firstChange } = await createVerifyingRun({
      repo,
      baseSha,
      workspaceRoot,
      patchBuilder: workspace => {
        fs.writeFileSync(path.join(workspace, 'src/form.js'), 'export const permitType = "";\n');
      }
    });
    const firstVerify = await verifyRunCandidate({
      runId: run.id,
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
    const finalized = await finalizeVerification(run.id, {
      expectedRequiredChecks: ['tests', 'api-contract']
    });
    assert.strictEqual(finalized.run.status, RUN_STATES.BLOCKED);
    assert.strictEqual(finalized.gate.code, 'checks_missing');
    assert.deepStrictEqual(finalized.gate.missing.sort(), ['api-contract', 'tests']);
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

test('OpenAPI verification rejects an input symlink leaving its workspace', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-boundary-'));
  try {
    const workspace = path.join(root, 'checkout');
    fs.mkdirSync(workspace);
    const sentinel = path.join(root, 'outside.json');
    fs.writeFileSync(sentinel, JSON.stringify(OPENAPI));
    fs.symlinkSync(sentinel, path.join(workspace, 'openapi.json'));
    const result = checkOpenApiResponseFixtures({
      cwd: workspace,
      specPath: 'openapi.json',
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
