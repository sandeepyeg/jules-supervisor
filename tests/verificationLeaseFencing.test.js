import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resetInMemoryDb, inMemoryDb, pool } from '../src/db/connection.js';
import { createTempGitRepo } from './helpers/mockCli.js';
import { createFakeRunner } from './helpers/fakeRunner.js';
import {
  prepareDisposableWorkspace,
  collectWorkspaceChange
} from '../src/agent/workspace.js';
import {
  launchRun,
  claimSpecificRun,
  submitRunnerResult,
  recordCheckResult,
  heartbeatRun,
  recoverInterruptedRuns
} from '../src/agent/runEngine.js';
import {
  getRunById,
  getCheckResults,
  getRunEvents,
  updateRunConditional
} from '../src/agent/runRepository.js';
import { verifyRunCandidate } from '../src/agent/verification.js';
import { finalizeVerification } from '../src/agent/reviewGate.js';
import { setRunnerConfig } from '../src/agent/runnerConfig.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';
import { registerRunnerAdapter, clearRunnerAdapters } from '../src/agent/runnerAdapters.js';
import { clearCheckProfileDefinitions, registerCheckProfileDefinition } from '../src/agent/checkProfiles.js';
import { RUN_STATES } from '../src/agent/runStates.js';
import { RunWorker } from '../src/agent/runWorker.js';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(check, { timeout = 5000, interval = 5, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function commandCheck(checkKey, command, args = [], timeoutMs = 10000) {
  return { checkKey, type: 'command', required: true, command, args, timeoutMs };
}

function profile(checks) {
  return { id: 'node-api', version: 1, checks };
}

test('R2 verification lease renewal and stale-owner fencing', async (t) => {
  const repo = createTempGitRepo('verification-lease-repo-');
  repo.write('src/form.js', 'export const permitType = "residential";\n');
  const baseSha = repo.commit('base');
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'verification-lease-workspace-'));
  fs.chmodSync(workspaceRoot, 0o700);
  const tempDirs = [];
  let taskCounter = 0;

  const resetHarness = async () => {
    resetInMemoryDb();
    clearRunnerReadiness();
    clearRunnerAdapters();
    clearCheckProfileDefinitions();
    process.env.AGENT_REPOSITORY_IDS = 'acme/verify';
    setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'fake-1.0.0' });
    await setRunnerConfig('acme/verify', {
      enabledRunners: ['claude_code'],
      defaultRunner: 'claude_code'
    });
  };

  t.beforeEach(resetHarness);
  t.after(() => {
    repo.cleanup();
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
    for (const dir of tempDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    delete process.env.AGENT_REPOSITORY_IDS;
  });

  const createVerifyingRun = async ({
    patchBuilder = null,
    approvedScopePaths = ['src/'],
    taskSuffix = ''
  } = {}) => {
    taskCounter += 1;
    const task = {
      contractVersion: 1,
      repositoryId: 'acme/verify',
      taskReference: `verify-task-${taskCounter}-${taskSuffix}`,
      issueReference: null,
      acceptanceCriteria: ['Verify safety'],
      approvedScope: { summary: 'Verification scope', paths: approvedScopePaths },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: baseSha
    };
    const workspace = prepareDisposableWorkspace({
      sourceRepoPath: repo.dir,
      baseCommit: baseSha,
      workspaceRoot,
      runId: `candidate-${taskCounter}`,
      env: { PATH: process.env.PATH }
    });
    let change;
    try {
      if (patchBuilder) {
        patchBuilder(workspace.path);
      } else {
        fs.writeFileSync(
          path.join(workspace.path, 'src/form.js'),
          'export const permitType = "residential";\nexport const contactPreference = "email";\n'
        );
      }
      change = collectWorkspaceChange(workspace.path, {
        baseCommit: baseSha,
        env: { PATH: process.env.PATH }
      });
    } finally {
      workspace.cleanup();
    }
    const run = await launchRun({ task });
    const claimed = await claimSpecificRun(run.id, 'worker-verify');
    await submitRunnerResult(run.id, {
      outcome: 'completed',
      summary: 'Candidate patch ready',
      resultRevision: null,
      patchDigest: change.patchDigest,
      patchText: change.patchText,
      changedFiles: change.changedFiles
    }, { workerId: 'worker-verify', attempt: 1 });
    return { run: await getRunById(run.id), change, claimed };
  };

  const makeManualVerifyingRun = async (options = {}) => {
    const created = await createVerifyingRun(options);
    await updateRunConditional(created.run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: {
        claimed_by: null,
        claim_token: null,
        verification_token: null,
        heartbeat_at: null,
        lease_expires_at: null
      }
    });
    return { ...created, run: await getRunById(created.run.id) };
  };

  const makeBarrier = (name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `verification-barrier-${name}-`));
    tempDirs.push(dir);
    const script = path.join(dir, 'barrier-check.cjs');
    const started = path.join(dir, 'started');
    const release = path.join(dir, 'release');
    const completed = path.join(dir, 'completed');
    fs.writeFileSync(script, `
      const fs = require('fs');
      const [started, release, completed] = process.argv.slice(2);
      fs.writeFileSync(started, '1');
      const timer = setInterval(() => {
        if (fs.existsSync(release)) {
          clearInterval(timer);
          fs.writeFileSync(completed, '1');
          process.exit(0);
        }
      }, 5);
      process.on('SIGTERM', () => { try { process.exit(143); } catch (_) {} });
    `);
    return {
      dir,
      script,
      started,
      release,
      completed,
      check: commandCheck(name, process.execPath, [script, started, release, completed])
    };
  };

  await t.test('R2.1 API/manual check longer than initial lease renews during the command and recovery does not interrupt', async () => {
    const { run } = await makeManualVerifyingRun();
    const barrier = makeBarrier('r21');
    const verificationPromise = verifyRunCandidate({
      runId: run.id,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 120,
      renewIntervalMs: 25,
      profileDefinition: profile([barrier.check])
    });
    await waitFor(() => fs.existsSync(barrier.started), { label: 'R2.1 check started' });
    const initial = await getRunById(run.id);
    const initialLease = new Date(initial.lease_expires_at).getTime();
    const initialHeartbeat = new Date(initial.heartbeat_at).getTime();
    assert.ok(initial.verification_token);

    await waitFor(async () => {
      const current = await getRunById(run.id);
      return new Date(current.lease_expires_at).getTime() > initialLease
        || new Date(current.heartbeat_at).getTime() > initialHeartbeat;
    }, { label: 'R2.1 lease renewal during command' });

    // Prove the original lease expiry instant has passed while the command is still running.
    await waitFor(() => Date.now() > initialLease + 15, { label: 'R2.1 original lease expiry passed' });
    const interrupted = await recoverInterruptedRuns();
    assert.ok(!interrupted.some(item => item.id === run.id), 'recovery must not interrupt a renewed live verification lease');
    const mid = await getRunById(run.id);
    assert.strictEqual(mid.status, RUN_STATES.VERIFYING);
    assert.strictEqual(mid.verification_token, initial.verification_token);

    fs.writeFileSync(barrier.release, '1');
    const result = await verificationPromise;
    assert.strictEqual(result.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual(result.checks.length, 1);
    assert.strictEqual(result.checks[0].status, 'passed');
    assert.ok(fs.existsSync(barrier.completed));
    const events = await getRunEvents(run.id, { limit: 100 });
    assert.strictEqual(events.filter(event => event.event_type === 'run.review_ready').length, 1);
    assert.strictEqual((await getCheckResults(run.id)).length, 1);
    const finalRun = await getRunById(run.id);
    assert.strictEqual(finalRun.claimed_by, null);
    assert.strictEqual(finalRun.claim_token, null);
    assert.strictEqual(finalRun.verification_token, null);
    assert.strictEqual(finalRun.lease_expires_at, null);
  });

  await t.test('R2.2 two checks whose total duration exceeds initial lease continue renewing and finalize once', async () => {
    const { run } = await makeManualVerifyingRun();
    const firstCheck = makeBarrier('r22-first');
    const secondCheck = makeBarrier('r22-second');
    const startedAt = Date.now();
    const verificationPromise = verifyRunCandidate({
      runId: run.id,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 100,
      renewIntervalMs: 20,
      profileDefinition: profile([firstCheck.check, secondCheck.check])
    });
    await waitFor(() => fs.existsSync(firstCheck.started), { label: 'R2.2 first check started' });
    const firstRun = await getRunById(run.id);
    const firstLease = new Date(firstRun.lease_expires_at).getTime();
    await waitFor(async () => {
      const current = await getRunById(run.id);
      return new Date(current.lease_expires_at).getTime() > firstLease;
    }, { label: 'R2.2 lease renewed during first check' });
    await waitFor(() => Date.now() > firstLease + 10, { label: 'R2.2 original lease expiry passed during first check' });
    fs.writeFileSync(firstCheck.release, '1');
    await waitFor(() => fs.existsSync(secondCheck.started), { label: 'R2.2 second check started' });
    const secondStartRun = await getRunById(run.id);
    const secondLease = new Date(secondStartRun.lease_expires_at).getTime();
    await waitFor(async () => {
      const current = await getRunById(run.id);
      return new Date(current.lease_expires_at).getTime() > secondLease;
    }, { label: 'R2.2 lease renewed during second check' });
    fs.writeFileSync(secondCheck.release, '1');
    const result = await verificationPromise;
    assert.ok(Date.now() - startedAt > 100, 'verification total duration should exceed initial lease');
    assert.strictEqual(result.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual(result.checks.length, 2);
    assert.ok(result.checks.every(check => check.status === 'passed'));
    const events = await getRunEvents(run.id, { limit: 100 });
    assert.strictEqual(events.filter(event => event.event_type === 'run.review_ready').length, 1);
    assert.strictEqual(events.filter(event => event.event_type === 'check.result').length, 2);
  });

  await t.test('R2.3 lease expiry during in-flight check aborts command and produces no accepted evidence or finalization', async () => {
    const { run } = await makeManualVerifyingRun();
    const barrier = makeBarrier('r23');
    const verificationPromise = verifyRunCandidate({
      runId: run.id,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 120,
      renewIntervalMs: 20,
      profileDefinition: profile([barrier.check])
    });
    await waitFor(() => fs.existsSync(barrier.started), { label: 'R2.3 check started' });
    const active = await getRunById(run.id);
    const expired = await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      expectedClaimedBy: active.claimed_by,
      expectedVerificationToken: active.verification_token,
      fields: { lease_expires_at: new Date(Date.now() - 1000) }
    });
    assert.strictEqual(expired.affectedRows, 1);

    await assert.rejects(
      () => verificationPromise,
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    assert.strictEqual((await getCheckResults(run.id)).length, 0);
    const events = await getRunEvents(run.id, { limit: 100 });
    assert.ok(!events.some(event => event.event_type === 'check.result'));
    assert.ok(!events.some(event => event.event_type === 'run.review_ready'));
    assert.ok(!events.some(event => event.event_type === 'run.blocked'));
    assert.ok(!fs.existsSync(barrier.completed), 'in-flight command must not complete normally after lease loss');
    const after = await getRunById(run.id);
    assert.strictEqual(after.status, RUN_STATES.VERIFYING);
    assert.strictEqual(after.claimed_by, null);
    assert.strictEqual(after.verification_token, null);
    assert.strictEqual(after.lease_expires_at, null);
  });

  await t.test('R2.4 verifier A loses ownership, B acquires a new claim, then A delayed result cannot mutate B run or evidence', async () => {
    const { run } = await makeManualVerifyingRun();
    const barrierA = makeBarrier('r24-a');
    const barrierB = makeBarrier('r24-b');
    const promiseA = verifyRunCandidate({
      runId: run.id,
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 5000,
      manageLease: false,
      profileDefinition: profile([barrierA.check])
    });
    await waitFor(() => fs.existsSync(barrierA.started), { label: 'R2.4 A check started' });
    const runA = await getRunById(run.id);
    assert.ok(runA.verification_token);

    const now = new Date();
    const replaced = await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: {
        claimed_by: 'worker-b',
        claim_token: 'claim-b',
        verification_token: null,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + 60000)
      }
    });
    assert.strictEqual(replaced.affectedRows, 1);

    const promiseB = verifyRunCandidate({
      runId: run.id,
      workerId: 'worker-b',
      claimToken: 'claim-b',
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 5000,
      manageLease: false,
      profileDefinition: profile([barrierB.check])
    });
    await waitFor(() => fs.existsSync(barrierB.started), { label: 'R2.4 B check started' });
    const runB = await getRunById(run.id);
    assert.strictEqual(runB.claimed_by, 'worker-b');
    const tokenB = runB.verification_token;
    assert.ok(tokenB && tokenB !== runA.verification_token);
    const leaseB = new Date(runB.lease_expires_at).getTime();

    // Let A's delayed check result return after B owns the run.
    fs.writeFileSync(barrierA.release, '1');
    await assert.rejects(
      () => promiseA,
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    const afterA = await getRunById(run.id);
    assert.strictEqual(afterA.status, RUN_STATES.VERIFYING);
    assert.strictEqual(afterA.claimed_by, 'worker-b');
    assert.strictEqual(afterA.verification_token, tokenB);
    assert.strictEqual(new Date(afterA.lease_expires_at).getTime(), leaseB);
    assert.strictEqual((await getCheckResults(run.id)).length, 0);
    const eventsAfterA = await getRunEvents(run.id, { limit: 100 });
    assert.ok(!eventsAfterA.some(event => event.event_type === 'check.result'));
    assert.ok(!eventsAfterA.some(event => event.event_type === 'run.review_ready'));
    assert.ok(!eventsAfterA.some(event => event.event_type === 'run.blocked'));

    fs.writeFileSync(barrierB.release, '1');
    const resultB = await promiseB;
    assert.strictEqual(resultB.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual((await getCheckResults(run.id)).length, 1);
    assert.strictEqual((await getCheckResults(run.id))[0].check_key, 'r24-b');
    const finalEvents = await getRunEvents(run.id, { limit: 100 });
    assert.strictEqual(finalEvents.filter(event => event.event_type === 'run.review_ready').length, 1);
  });

  await t.test('R2.5 stable worker ID reused across two verification invocations does not authorize stale overlap/writes', async () => {
    const { run } = await makeManualVerifyingRun();
    const barrierA = makeBarrier('r25-a');
    const barrierB = makeBarrier('r25-b');
    const promiseA = verifyRunCandidate({
      runId: run.id,
      workerId: 'reused-worker',
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 5000,
      manageLease: false,
      profileDefinition: profile([barrierA.check])
    });
    await waitFor(() => fs.existsSync(barrierA.started), { label: 'R2.5 A check started' });
    const runA = await getRunById(run.id);
    assert.strictEqual(runA.claimed_by, 'reused-worker');
    const tokenA = runA.verification_token;
    assert.ok(tokenA);

    // New claim generation for the same stable worker ID after A's claim was lost.
    const now = new Date();
    const replaced = await updateRunConditional(run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: {
        claimed_by: 'reused-worker',
        claim_token: 'claim-generation-2',
        verification_token: null,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + 60000)
      }
    });
    assert.strictEqual(replaced.affectedRows, 1);
    await assert.rejects(
      () => verifyRunCandidate({
        runId: run.id,
        workerId: 'reused-worker',
        sourceRepoPath: repo.dir,
        workspaceRoot,
        leaseMs: 5000,
        manageLease: false,
        profileDefinition: profile([barrierB.check])
      }),
      error => error.code === 'VERIFICATION_OWNERSHIP_REQUIRED' || error.code === 'RUN_VERIFICATION_IN_PROGRESS'
    );

    // B uses the new claim token and gets a distinct per-invocation verification token.
    const promiseB = verifyRunCandidate({
      runId: run.id,
      workerId: 'reused-worker',
      claimToken: 'claim-generation-2',
      sourceRepoPath: repo.dir,
      workspaceRoot,
      leaseMs: 5000,
      manageLease: false,
      profileDefinition: profile([barrierB.check])
    });
    await waitFor(() => fs.existsSync(barrierB.started), { label: 'R2.5 B check started' });
    const runB = await getRunById(run.id);
    const tokenB = runB.verification_token;
    assert.ok(tokenB && tokenB !== tokenA);
    assert.strictEqual(runB.claimed_by, 'reused-worker');

    fs.writeFileSync(barrierA.release, '1');
    await assert.rejects(
      () => promiseA,
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    const afterA = await getRunById(run.id);
    assert.strictEqual(afterA.claimed_by, 'reused-worker');
    assert.strictEqual(afterA.claim_token, 'claim-generation-2');
    assert.strictEqual(afterA.verification_token, tokenB);
    assert.strictEqual((await getCheckResults(run.id)).length, 0);

    fs.writeFileSync(barrierB.release, '1');
    const resultB = await promiseB;
    assert.strictEqual(resultB.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual((await getCheckResults(run.id)).length, 1);
    assert.strictEqual((await getCheckResults(run.id))[0].check_key, 'r25-b');
  });

  await t.test('R2.6 ownership change between validation and check insert/final transition is rejected by conditional write', async () => {
    // Check insert race.
    {
      const { run } = await makeManualVerifyingRun();
      const now = new Date();
      const acquired = await updateRunConditional(run.id, {
        expectedStatus: RUN_STATES.VERIFYING,
        requireNoClaim: true,
        requireNoVerificationClaim: true,
        fields: {
          claimed_by: 'owner-a',
          claim_token: null,
          verification_token: 'token-a',
          heartbeat_at: now,
          lease_expires_at: new Date(now.getTime() + 60000)
        }
      });
      assert.strictEqual(acquired.affectedRows, 1);
      const guard = {
        owner: 'owner-a',
        verificationToken: 'token-a',
        attempt: run.attempt,
        candidateRevision: run.result_commit ?? null,
        candidatePatchDigest: run.patch_digest ?? null
      };
      const originalQuery = pool.query;
      let intervened = false;
      pool.query = async (sql, params) => {
        if (!intervened && typeof sql === 'string'
          && sql.startsWith('INSERT INTO agent_check_results')
          && /FROM agent_runs/i.test(sql)) {
          intervened = true;
          const row = inMemoryDb.agent_runs.find(item => Number(item.id) === Number(run.id));
          row.claimed_by = 'owner-b';
          row.claim_token = 'claim-b';
          row.verification_token = 'token-b';
          row.heartbeat_at = new Date();
          row.lease_expires_at = new Date(Date.now() + 60000);
        }
        return originalQuery.call(pool, sql, params);
      };
      try {
        await assert.rejects(
          () => recordCheckResult(run.id, {
            checkKey: 'tests',
            status: 'passed'
          }, { verification: guard }),
          error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
        );
      } finally {
        pool.query = originalQuery;
      }
      assert.ok(intervened);
      assert.strictEqual((await getCheckResults(run.id)).length, 0);
      const after = await getRunById(run.id);
      assert.strictEqual(after.status, RUN_STATES.VERIFYING);
      assert.strictEqual(after.claimed_by, 'owner-b');
      assert.strictEqual(after.verification_token, 'token-b');
    }

    // Finalization race.
    {
      const { run } = await makeManualVerifyingRun();
      const now = new Date();
      const acquired = await updateRunConditional(run.id, {
        expectedStatus: RUN_STATES.VERIFYING,
        requireNoClaim: true,
        requireNoVerificationClaim: true,
        fields: {
          claimed_by: 'owner-a',
          claim_token: null,
          verification_token: 'token-a',
          heartbeat_at: now,
          lease_expires_at: new Date(now.getTime() + 60000)
        }
      });
      assert.strictEqual(acquired.affectedRows, 1);
      const guard = {
        owner: 'owner-a',
        verificationToken: 'token-a',
        attempt: run.attempt,
        candidateRevision: run.result_commit ?? null,
        candidatePatchDigest: run.patch_digest ?? null
      };
      await recordCheckResult(run.id, {
        checkKey: 'tests',
        status: 'passed'
      }, { verification: guard });
      assert.strictEqual((await getCheckResults(run.id)).length, 1);

      const originalQuery = pool.query;
      let intervened = false;
      pool.query = async (sql, params) => {
        if (!intervened && typeof sql === 'string' && sql.startsWith('UPDATE agent_runs SET')) {
          intervened = true;
          const row = inMemoryDb.agent_runs.find(item => Number(item.id) === Number(run.id));
          row.claimed_by = 'owner-b';
          row.claim_token = 'claim-b';
          row.verification_token = 'token-b';
          row.heartbeat_at = new Date();
          row.lease_expires_at = new Date(Date.now() + 60000);
        }
        return originalQuery.call(pool, sql, params);
      };
      try {
        await assert.rejects(
          () => finalizeVerification(run.id, {
            expectedRequiredChecks: ['tests'],
            verification: guard
          }),
          error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
        );
      } finally {
        pool.query = originalQuery;
      }
      assert.ok(intervened);
      const after = await getRunById(run.id);
      assert.strictEqual(after.status, RUN_STATES.VERIFYING);
      assert.strictEqual(after.claimed_by, 'owner-b');
      assert.strictEqual(after.verification_token, 'token-b');
      const events = await getRunEvents(run.id, { limit: 100 });
      assert.ok(!events.some(event => event.event_type === 'run.review_ready'));
      assert.ok(!events.some(event => event.event_type === 'run.blocked'));
      assert.strictEqual((await getCheckResults(run.id)).length, 1);
    }
  });

  await t.test('R2.7 recovery stale lease snapshot cannot interrupt a live claim renewed by heartbeat', async () => {
    const { run } = await createVerifyingRun();
    const renewed = await heartbeatRun(run.id, 'worker-verify', {
      leaseMs: 5000,
      claimToken: run.claim_token
    });
    assert.ok(new Date(renewed.lease_expires_at).getTime() > Date.now() + 3000);

    const staleNow = new Date();
    const staleSnapshot = {
      ...run,
      lease_expires_at: new Date(staleNow.getTime() - 5000)
    };
    const originalQuery = pool.query;
    let servedSnapshot = false;
    pool.query = async (sql, params) => {
      if (!servedSnapshot && typeof sql === 'string'
        && sql.includes("SELECT * FROM agent_runs WHERE status IN ('running', 'verifying')")) {
        servedSnapshot = true;
        return [[staleSnapshot]];
      }
      return originalQuery.call(pool, sql, params);
    };
    try {
      const interrupted = await recoverInterruptedRuns({ now: staleNow });
      assert.strictEqual(interrupted.length, 0, 'stale recovery must not interrupt renewed claim');
    } finally {
      pool.query = originalQuery;
    }
    assert.ok(servedSnapshot);
    const current = await getRunById(run.id);
    assert.strictEqual(current.status, RUN_STATES.VERIFYING);
    assert.strictEqual(current.claimed_by, 'worker-verify');
    assert.strictEqual(current.claim_token, run.claim_token);
    assert.ok(new Date(current.lease_expires_at).getTime() > staleNow.getTime());
  });

  await t.test('R2.8 ownership lost before candidate-integrity/file-scope block cannot block new owner', async () => {
    for (const mode of ['file-scope', 'candidate-integrity']) {
      await resetHarness();
      const created = mode === 'file-scope'
        ? await makeManualVerifyingRun({
            patchBuilder: workspace => fs.writeFileSync(path.join(workspace, 'outside.txt'), 'outside scope')
          })
        : await makeManualVerifyingRun();
      if (mode === 'candidate-integrity') {
        const changed = await updateRunConditional(created.run.id, {
          expectedStatus: RUN_STATES.VERIFYING,
          fields: { patch_digest: 'sha256:different-expected-candidate' }
        });
        assert.strictEqual(changed.affectedRows, 1);
      }
      const originalQuery = pool.query;
      let intervened = false;
      pool.query = async (sql, params) => {
        const result = await originalQuery.call(pool, sql, params);
        if (!intervened && typeof sql === 'string'
          && sql.startsWith('UPDATE agent_runs SET')
          && sql.includes('verification_token = ?')
          && sql.includes('claimed_by = ?')
          && sql.includes('claim_token = ?')) {
          intervened = true;
          const row = inMemoryDb.agent_runs.find(item => Number(item.id) === Number(created.run.id));
          row.claimed_by = 'new-owner';
          row.claim_token = 'new-claim-token';
          row.verification_token = 'new-verification-token';
          row.heartbeat_at = new Date();
          row.lease_expires_at = new Date(Date.now() + 60000);
        }
        return result;
      };
      try {
        await assert.rejects(
          () => verifyRunCandidate({
            runId: created.run.id,
            sourceRepoPath: repo.dir,
            workspaceRoot,
            leaseMs: 5000,
            manageLease: false,
            profileDefinition: profile([
              commandCheck('tests', process.execPath, ['-e', 'process.exit(0)'])
            ])
          }),
          error => error.code === 'VERIFICATION_OWNERSHIP_LOST',
          mode
        );
      } finally {
        pool.query = originalQuery;
      }
      assert.ok(intervened, mode);
      const after = await getRunById(created.run.id);
      assert.strictEqual(after.status, RUN_STATES.VERIFYING, mode);
      assert.strictEqual(after.claimed_by, 'new-owner', mode);
      assert.strictEqual(after.verification_token, 'new-verification-token', mode);
      assert.strictEqual((await getCheckResults(created.run.id)).length, 0, mode);
      const events = await getRunEvents(created.run.id, { limit: 100 });
      assert.ok(!events.some(event => event.event_type === 'check.result'), mode);
      assert.ok(!events.some(event => event.event_type === 'run.blocked'), mode);
      assert.ok(!events.some(event => event.event_type === 'run.review_ready'), mode);
    }
  });

  await t.test('R2.9 success, failed checks, thrown setup error and cancellation clean timers/listeners and avoid late writes', async () => {
    const quickProfile = (exitCode = 0) => profile([
      commandCheck('tests', process.execPath, ['-e', `process.exit(${exitCode})`])
    ]);

    const assertStoppedAfterReturn = async (runId, eventsBefore) => {
      await sleep(50);
      const current = await getRunById(runId);
      assert.strictEqual(current.claimed_by, null);
      assert.strictEqual(current.claim_token, null);
      assert.strictEqual(current.verification_token, null);
      assert.strictEqual(current.heartbeat_at, null);
      assert.strictEqual(current.lease_expires_at, null);
      const eventsAfter = await getRunEvents(runId, { limit: 100 });
      assert.strictEqual(eventsAfter.length, eventsBefore, 'no writes/events after verification return');
    };

    // Success path.
    {
      const { run } = await makeManualVerifyingRun();
      const result = await verifyRunCandidate({
        runId: run.id,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        leaseMs: 80,
        renewIntervalMs: 15,
        profileDefinition: quickProfile(0)
      });
      assert.strictEqual(result.run.status, RUN_STATES.REVIEW_READY);
      const eventsBefore = (await getRunEvents(run.id, { limit: 100 })).length;
      await assertStoppedAfterReturn(run.id, eventsBefore);
    }

    // Failed check path.
    await resetHarness();
    {
      const { run } = await makeManualVerifyingRun();
      const result = await verifyRunCandidate({
        runId: run.id,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        leaseMs: 80,
        renewIntervalMs: 15,
        profileDefinition: quickProfile(1)
      });
      assert.strictEqual(result.run.status, RUN_STATES.BLOCKED);
      const eventsBefore = (await getRunEvents(run.id, { limit: 100 })).length;
      await assertStoppedAfterReturn(run.id, eventsBefore);
    }

    // Thrown setup/profile error path.
    await resetHarness();
    {
      const { run } = await makeManualVerifyingRun();
      const eventsBefore = (await getRunEvents(run.id, { limit: 100 })).length;
      await assert.rejects(
        () => verifyRunCandidate({
          runId: run.id,
          sourceRepoPath: repo.dir,
          workspaceRoot,
          leaseMs: 80,
          renewIntervalMs: 15,
          profileDefinition: { id: 'node-api', version: 1, checks: [] }
        }),
        /non-empty checks array|profile/i
      );
      await assertStoppedAfterReturn(run.id, eventsBefore);
      assert.strictEqual((await getCheckResults(run.id)).length, 0);
    }

    // External cancellation during an in-flight command.
    await resetHarness();
    {
      const { run } = await makeManualVerifyingRun();
      const barrier = makeBarrier('r29-cancel');
      const controller = new AbortController();
      const eventsBefore = (await getRunEvents(run.id, { limit: 100 })).length;
      const promise = verifyRunCandidate({
        runId: run.id,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        leaseMs: 100,
        renewIntervalMs: 20,
        signal: controller.signal,
        profileDefinition: profile([barrier.check])
      });
      await waitFor(() => fs.existsSync(barrier.started), { label: 'R2.9 cancelled check started' });
      controller.abort();
      await assert.rejects(
        () => promise,
        error => error.code === 'VERIFICATION_CANCELLED'
      );
      assert.ok(!fs.existsSync(barrier.completed), 'cancelled command must not complete normally');
      assert.strictEqual((await getCheckResults(run.id)).length, 0);
      await assertStoppedAfterReturn(run.id, eventsBefore);
      // Aborting again after cleanup must be harmless.
      controller.abort();
    }
  });

  await t.test('R2.10 normal worker-driven verification still uses forwarded claim identity and finalizes once', async () => {
    registerCheckProfileDefinition({
      id: 'node-api',
      version: 1,
      checks: [
        commandCheck('tests', process.execPath, ['-e', 'process.exit(0)'])
      ]
    });
    const fake = createFakeRunner({
      id: 'claude_code',
      version: 'fake-1.0.0',
      events: context => {
        fs.writeFileSync(
          path.join(context.workspace, 'src/form.js'),
          'export const permitType = "residential";\nexport const contactPreference = "email";\n'
        );
        return [
          { type: 'runner.started', message: 'fake worker started' },
          { type: 'runner.file_change', message: 'src/form.js', data: { path: 'src/form.js' } },
          { type: 'runner.completed', message: 'fake worker completed' }
        ];
      },
      result: context => {
        const change = collectWorkspaceChange(context.workspace, {
          baseCommit: context.run.base_commit,
          env: { PATH: process.env.PATH }
        });
        return {
          outcome: 'completed',
          summary: 'Worker candidate ready',
          resultRevision: null,
          patchDigest: change.patchDigest,
          patchText: change.patchText,
          changedFiles: change.changedFiles,
          costUsd: null
        };
      }
    });
    registerRunnerAdapter(fake.adapter);
    const task = {
      contractVersion: 1,
      repositoryId: 'acme/verify',
      taskReference: 'worker-verification-r210',
      issueReference: null,
      acceptanceCriteria: ['Worker verification'],
      approvedScope: { summary: 'Worker scope', paths: ['src/'] },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: baseSha
    };
    const run = await launchRun({ task });
    const worker = new RunWorker({
      workerId: 'worker-r210',
      leaseMs: 5000,
      heartbeatIntervalMs: 25,
      workspaceFactory: item => prepareDisposableWorkspace({
        sourceRepoPath: repo.dir,
        baseCommit: item.base_commit,
        workspaceRoot,
        runId: item.id,
        env: { PATH: process.env.PATH }
      }),
      verifier: async (runId, options = {}) => verifyRunCandidate({
        runId,
        workerId: options.workerId,
        claimToken: options.claimToken,
        manageLease: options.manageLease,
        signal: options.signal,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        env: process.env
      })
    });
    const execution = await worker.runOnce();
    assert.strictEqual(execution.runId, run.id);
    assert.ok(execution.verification);
    assert.ok(!execution.verificationError);
    assert.strictEqual(execution.verification.run.status, RUN_STATES.REVIEW_READY);
    const finished = await getRunById(run.id);
    assert.strictEqual(finished.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual(finished.claimed_by, null);
    assert.strictEqual(finished.claim_token, null);
    assert.strictEqual(finished.verification_token, null);
    assert.strictEqual(finished.lease_expires_at, null);
    const checks = await getCheckResults(run.id);
    assert.strictEqual(checks.length, 1);
    assert.strictEqual(checks[0].status, 'passed');
    assert.strictEqual(checks[0].candidate_patch_digest, finished.patch_digest);
    const events = await getRunEvents(run.id, { limit: 100 });
    assert.strictEqual(events.filter(event => event.event_type === 'run.review_ready').length, 1);
    assert.strictEqual(events.filter(event => event.event_type === 'check.result').length, 1);
  });
});
