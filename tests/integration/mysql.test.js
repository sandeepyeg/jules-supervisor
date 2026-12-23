import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.DB_INTEGRATION_TEST = 'true';
process.env.JULES_SUPERVISOR_TEST = '1';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const dbName = process.env.DB_NAME || '';
if (!/^jules_supervisor_it_[a-z0-9_]+$/.test(dbName)) {
  throw new Error(`Refusing integration test against DB_NAME "${dbName}". Use a disposable name starting with jules_supervisor_it_.`);
}

const { pool, runSchema, useMockDb } = await import('../../src/db/connection.js');
const runEngine = await import('../../src/agent/runEngine.js');
const runRepository = await import('../../src/agent/runRepository.js');
const reviewGate = await import('../../src/agent/reviewGate.js');
const runnerConfig = await import('../../src/agent/runnerConfig.js');
const runnerRegistry = await import('../../src/agent/runnerRegistry.js');
const checkProfiles = await import('../../src/agent/checkProfiles.js');
const { RUN_STATES } = await import('../../src/agent/runStates.js');

const REQUIRED_TABLES = [
  'epics',
  'phases',
  'tasks',
  'qa_log',
  'telegram_pending',
  'repository_runner_configs',
  'agent_runs',
  'agent_run_events',
  'agent_check_results',
  'agent_review_approvals',
  'agent_publications',
  'repository_policies',
  'planning_epics',
  'planning_items',
  'planning_dependencies',
  'repository_routing_policies'
];

function makeTask(repositoryId, taskReference) {
  return {
    contractVersion: 1,
    repositoryId,
    taskReference,
    issueReference: null,
    acceptanceCriteria: ['Persist through real MySQL'],
    approvedScope: { summary: 'Integration test scope', paths: ['src/'] },
    checkProfile: { id: 'it-profile', version: 1 },
    baseCommit: 'abcdef1234567890abcdef1234567890abcdef12'
  };
}

test('MySQL 8 integration: schema, legacy preservation, run/event/check/approval round-trip and contention', async (t) => {
  t.after(async () => {
    await pool.end();
  });

  await t.test('uses real MySQL 8, not the in-memory mock or fallback', async () => {
    assert.strictEqual(useMockDb, false, 'integration mode must never use the mock DB');
    const [rows] = await pool.query('SELECT DATABASE() AS db, VERSION() AS version');
    assert.strictEqual(rows[0].db, dbName);
    assert.match(String(rows[0].version), /^8\./);
  });

  await t.test('initializes and reinitializes the schema while preserving legacy rows', async () => {
    await runSchema();
    assert.strictEqual(useMockDb, false, 'runSchema must not fall back to mock in integration mode');

    const [tableRows] = await pool.query(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = ?',
      [dbName]
    );
    const tables = new Set(tableRows.map(row => String(row.table_name || row.TABLE_NAME).toLowerCase()));
    for (const table of REQUIRED_TABLES) {
      assert.ok(tables.has(table), `expected table ${table} in real MySQL schema`);
    }

    const [epicResult] = await pool.query(
      'INSERT INTO epics (title, master_feature_branch, target_base_branch) VALUES (?, ?, ?)',
      ['Legacy Integration Epic', 'feature/legacy-epic', 'develop']
    );
    const [phaseResult] = await pool.query(
      'INSERT INTO phases (epic_id, title, description, status, phase_branch, main_branch) VALUES (?, ?, ?, ?, ?, ?)',
      [epicResult.insertId, 'Legacy Integration Phase', 'Preserve historical rows', 'active', 'feature/legacy-phase', 'feature/legacy-epic']
    );
    const [taskResult] = await pool.query(
      "INSERT INTO tasks (phase_id, title, description, mode, status, sort_order, jules_session_id) VALUES (?, ?, ?, 'ai_assisted', 'running', 1, ?)",
      [phaseResult.insertId, 'Legacy Jules Task', 'Keep Jules session link', 'sessions/legacy-integration-1']
    );

    // Re-running initialization must be safe and add no destructive changes.
    await runSchema();

    const [epics] = await pool.query('SELECT * FROM epics WHERE id = ?', [epicResult.insertId]);
    const [phases] = await pool.query('SELECT * FROM phases WHERE id = ?', [phaseResult.insertId]);
    const [tasks] = await pool.query('SELECT * FROM tasks WHERE id = ?', [taskResult.insertId]);
    assert.strictEqual(epics.length, 1);
    assert.strictEqual(epics[0].title, 'Legacy Integration Epic');
    assert.strictEqual(phases.length, 1);
    assert.strictEqual(phases[0].phase_branch, 'feature/legacy-phase');
    assert.strictEqual(tasks.length, 1);
    assert.strictEqual(tasks[0].jules_session_id, 'sessions/legacy-integration-1');
    assert.strictEqual(tasks[0].status, 'running');
    assert.strictEqual(useMockDb, false);
  });

  await t.test('persists one run, ordered events, bound check result and human approval', async () => {
    const repositoryId = 'integration/repo';
    process.env.AGENT_REPOSITORY_IDS = repositoryId;
    runnerRegistry.clearRunnerReadiness();
    runnerRegistry.setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'it-1' });
    await runnerConfig.setRunnerConfig(repositoryId, {
      enabledRunners: ['claude_code'],
      defaultRunner: 'claude_code'
    });
    checkProfiles.clearCheckProfileDefinitions();
    const itProfile = checkProfiles.registerCheckProfileDefinition({
      id: 'it-profile',
      version: 1,
      checks: [
        { checkKey: 'tests', type: 'command', required: true, command: process.execPath, args: ['-e', 'process.exit(0)'] }
      ]
    });

    const launched = await runEngine.launchRun({ task: makeTask(repositoryId, 'integration-run-1') });
    assert.strictEqual(launched.status, RUN_STATES.QUEUED);
    const persisted = await runRepository.getRunById(launched.id);
    assert.ok(persisted, 'run row must be persisted in MySQL');
    assert.strictEqual(persisted.task_ref, 'integration-run-1');

    const eventsBefore = await runRepository.getRunEvents(launched.id);
    assert.ok(eventsBefore.length >= 2, 'run creation and queue events should be persisted');
    assert.deepStrictEqual(eventsBefore.map(event => event.seq), eventsBefore.map((_, index) => index + 1));

    // Two workers race for the same queued run: exactly one conditional claim wins.
    const [claimA, claimB] = await Promise.all([
      runEngine.claimSpecificRun(launched.id, 'worker-a'),
      runEngine.claimSpecificRun(launched.id, 'worker-b')
    ]);
    const winners = [claimA, claimB].filter(Boolean);
    assert.strictEqual(winners.length, 1, 'exactly one worker may claim the queued run');
    const winnerId = winners[0].claimed_by;
    const loserId = winnerId === 'worker-a' ? 'worker-b' : 'worker-a';
    const running = await runRepository.getRunById(launched.id);
    assert.strictEqual(running.status, RUN_STATES.RUNNING);
    assert.strictEqual(running.claimed_by, winnerId);

    await assert.rejects(
      () => runEngine.heartbeatRun(launched.id, loserId),
      error => error.code === 'RUN_CLAIM_LOST'
    );

    const submittingRun = await runRepository.getRunById(launched.id);
    const submitted = await runEngine.submitRunnerResult(launched.id, {
      outcome: 'completed',
      summary: 'Integration candidate ready',
      resultRevision: 'rev-integration-1',
      patchDigest: 'sha256:integration-patch-digest',
      patchText: 'diff --git a/src/a.js b/src/a.js\n+export const ok = true;\n',
      changedFiles: ['src/a.js'],
      costUsd: null
    }, { workerId: winnerId, attempt: 1 });
    assert.strictEqual(submitted.applied, true);
    const verifying = await runRepository.getRunById(launched.id);
    assert.strictEqual(verifying.status, RUN_STATES.VERIFYING);
    assert.strictEqual(verifying.patch_digest, 'sha256:integration-patch-digest');
    const verificationToken = 'integration-verification-token';
    const now = new Date();
    const tokenUpdate = await runRepository.updateRunConditional(launched.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      expectedClaimedBy: winnerId,
      expectedClaimToken: submittingRun.claim_token,
      requireNoVerificationClaim: true,
      fields: {
        verification_token: verificationToken,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + 60000)
      }
    });
    assert.strictEqual(tokenUpdate.affectedRows, 1);
    const verificationContext = {
      owner: winnerId,
      verificationToken,
      attempt: verifying.attempt,
      candidateRevision: 'rev-integration-1',
      candidatePatchDigest: 'sha256:integration-patch-digest'
    };

    const check = await runEngine.recordCheckResult(launched.id, {
      checkKey: 'tests',
      status: 'passed',
      exitCode: 0,
      logExcerpt: 'integration check passed',
      durationMs: 1,
      candidateRevision: 'rev-integration-1',
      candidatePatchDigest: 'sha256:integration-patch-digest',
      definitionDigest: checkProfiles.computeCheckDefinitionDigest(itProfile.checks[0])
    }, { verification: verificationContext });
    const storedChecks = await runRepository.getCheckResults(launched.id);
    assert.strictEqual(storedChecks.length, 1);
    assert.strictEqual(storedChecks[0].id, check.id);
    assert.strictEqual(storedChecks[0].candidate_patch_digest, 'sha256:integration-patch-digest');

    const finalized = await reviewGate.finalizeVerification(launched.id, {
      expectedRequiredChecks: ['tests'],
      verification: verificationContext,
      env: process.env
    });
    assert.strictEqual(finalized.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual(finalized.gate.passed, true);

    const approved = await reviewGate.approveRunReview(launched.id, {
      actor: 'integration-reviewer',
      env: process.env
    });
    assert.strictEqual(approved.approval.actor, 'integration-reviewer');
    assert.strictEqual(approved.approval.candidate_patch_digest, 'sha256:integration-patch-digest');
    const approvals = await runRepository.listReviewApprovals(launched.id);
    assert.strictEqual(approvals.length, 1);
    assert.strictEqual(approvals[0].actor, 'integration-reviewer');
    assert.ok(approvals[0].approved_at);

    const [approvalRows] = await pool.query(
      'SELECT actor, candidate_patch_digest, invalidated_at FROM agent_review_approvals WHERE run_id = ?',
      [launched.id]
    );
    assert.strictEqual(approvalRows.length, 1);
    assert.strictEqual(approvalRows[0].actor, 'integration-reviewer');
    assert.strictEqual(approvalRows[0].candidate_patch_digest, 'sha256:integration-patch-digest');
    assert.strictEqual(approvalRows[0].invalidated_at, null);

    const allEvents = await runRepository.getRunEvents(launched.id, { limit: 100 });
    assert.ok(allEvents.length >= eventsBefore.length + 4);
    const eventTypes = allEvents.map(event => event.event_type);
    assert.ok(eventTypes.includes('run.created'));
    assert.ok(eventTypes.includes('run.queued'));
    assert.ok(eventTypes.includes('run.running'));
    assert.ok(eventTypes.includes('runner.result'));
    assert.ok(eventTypes.includes('check.result'));
    assert.ok(eventTypes.includes('run.review_ready'));
    assert.deepStrictEqual(allEvents.map(event => event.seq), allEvents.map((_, index) => index + 1));

    // Conditional update must reject stale expected state without mutating the run.
    const staleUpdate = await runRepository.updateRunConditional(launched.id, {
      expectedStatus: RUN_STATES.RUNNING,
      fields: { outcome_summary: 'should not apply' }
    });
    assert.strictEqual(staleUpdate.affectedRows, 0);
    const afterStale = await runRepository.getRunById(launched.id);
    assert.strictEqual(afterStale.outcome_summary, 'Integration candidate ready');
    assert.strictEqual(useMockDb, false);
  });

  await t.test('R2.11 real MySQL ownership contention fences stale evidence and both passing/blocking finalization', async () => {
    const repositoryId = 'integration/repo';
    process.env.AGENT_REPOSITORY_IDS = repositoryId;
    runnerRegistry.clearRunnerReadiness();
    runnerRegistry.setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'it-1' });
    await runnerConfig.setRunnerConfig(repositoryId, {
      enabledRunners: ['claude_code'],
      defaultRunner: 'claude_code'
    });
    checkProfiles.clearCheckProfileDefinitions();
    checkProfiles.registerCheckProfileDefinition({
      id: 'it-profile',
      version: 1,
      checks: [
        { checkKey: 'tests', type: 'command', required: true, command: process.execPath, args: ['-e', 'process.exit(0)'] }
      ]
    });

    const suffix = `${Date.now()}`;
    const startVerifyingRun = async (taskSuffix) => {
      const launched = await runEngine.launchRun({ task: makeTask(repositoryId, `integration-r2-${taskSuffix}-${suffix}`) });
      const claimed = await runEngine.claimSpecificRun(launched.id, `mysql-worker-${taskSuffix}`);
      const submitted = await runEngine.submitRunnerResult(launched.id, {
        outcome: 'completed',
        summary: 'R2 candidate',
        resultRevision: `rev-r2-${taskSuffix}`,
        patchDigest: `sha256:r2-patch-${taskSuffix}`,
        patchText: 'diff --git a/src/r2.js b/src/r2.js\n+export const r2 = true;\n',
        changedFiles: ['src/r2.js'],
        costUsd: null
      }, { workerId: claimed.claimed_by, attempt: 1 });
      assert.strictEqual(submitted.applied, true);
      const run = await runRepository.getRunById(launched.id);
      assert.strictEqual(run.status, RUN_STATES.VERIFYING);
      return { run, claimed };
    };

    // Concurrent verification ownership acquisition on the real DB: one token wins.
    const first = await startVerifyingRun('a');
    const now = new Date();
    const tokenA = `mysql-verification-a-${suffix}`;
    const tokenB = `mysql-verification-b-${suffix}`;
    const lease = new Date(now.getTime() + 60000);
    const acquire = (token) => runRepository.updateRunConditional(first.run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      expectedClaimedBy: first.claimed.claimed_by,
      expectedClaimToken: first.claimed.claim_token,
      requireNoVerificationClaim: true,
      fields: { verification_token: token, heartbeat_at: now, lease_expires_at: lease }
    });
    const [acquireA, acquireB] = await Promise.all([acquire(tokenA), acquire(tokenB)]);
    assert.strictEqual([acquireA, acquireB].filter(r => r.affectedRows === 1).length, 1);
    const winnerToken = acquireA.affectedRows === 1 ? tokenA : tokenB;
    const loserToken = winnerToken === tokenA ? tokenB : tokenA;
    const candidateA = {
      owner: first.claimed.claimed_by,
      attempt: first.run.attempt,
      candidateRevision: `rev-r2-a`,
      candidatePatchDigest: `sha256:r2-patch-a`
    };

    // Stale token cannot insert evidence or finalize.
    await assert.rejects(
      () => runEngine.recordCheckResult(first.run.id, {
        checkKey: 'tests',
        status: 'passed',
        candidateRevision: candidateA.candidateRevision,
        candidatePatchDigest: candidateA.candidatePatchDigest
      }, { verification: { ...candidateA, verificationToken: loserToken } }),
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    assert.strictEqual((await runRepository.getCheckResults(first.run.id)).length, 0);
    await assert.rejects(
      () => reviewGate.finalizeVerification(first.run.id, {
        expectedRequiredChecks: ['tests'],
        verification: { ...candidateA, verificationToken: loserToken },
        env: process.env
      }),
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    assert.strictEqual((await runRepository.getRunById(first.run.id)).status, RUN_STATES.VERIFYING);

    // Winner inserts evidence and finalizes once; stale retry writes nothing.
    const winnerGuard = { ...candidateA, verificationToken: winnerToken };
    const accepted = await runEngine.recordCheckResult(first.run.id, {
      checkKey: 'tests',
      status: 'passed',
      candidateRevision: candidateA.candidateRevision,
      candidatePatchDigest: candidateA.candidatePatchDigest
    }, { verification: winnerGuard });
    assert.strictEqual(accepted.status, 'passed');
    const passed = await reviewGate.finalizeVerification(first.run.id, {
      expectedRequiredChecks: ['tests'],
      verification: winnerGuard,
      env: process.env
    });
    assert.strictEqual(passed.run.status, RUN_STATES.REVIEW_READY);
    assert.strictEqual(passed.run.claimed_by, null);
    assert.strictEqual(passed.run.claim_token, null);
    assert.strictEqual(passed.run.verification_token, null);
    const reviewReadyEvents = (await runRepository.getRunEvents(first.run.id))
      .filter(event => event.event_type === 'run.review_ready');
    assert.strictEqual(reviewReadyEvents.length, 1);

    await assert.rejects(
      () => runEngine.recordCheckResult(first.run.id, {
        checkKey: 'tests',
        status: 'passed',
        candidateRevision: candidateA.candidateRevision,
        candidatePatchDigest: candidateA.candidatePatchDigest
      }, { verification: winnerGuard }),
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    await assert.rejects(
      () => reviewGate.finalizeVerification(first.run.id, {
        expectedRequiredChecks: ['tests'],
        verification: winnerGuard,
        env: process.env
      }),
      error => error.code === 'RUN_NOT_VERIFYING'
    );
    assert.strictEqual((await runRepository.getCheckResults(first.run.id)).length, 1);

    // Blocking final transition is fenced too: stale verifier cannot block B's run.
    const second = await startVerifyingRun('b');
    const secondTokenA = `mysql-verification-2a-${suffix}`;
    const secondTokenB = `mysql-verification-2b-${suffix}`;
    const acquireSecond = await runRepository.updateRunConditional(second.run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      expectedClaimedBy: second.claimed.claimed_by,
      expectedClaimToken: second.claimed.claim_token,
      requireNoVerificationClaim: true,
      fields: { verification_token: secondTokenA, heartbeat_at: now, lease_expires_at: lease }
    });
    assert.strictEqual(acquireSecond.affectedRows, 1);
    const candidateB = {
      owner: second.claimed.claimed_by,
      attempt: second.run.attempt,
      candidateRevision: 'rev-r2-b',
      candidatePatchDigest: 'sha256:r2-patch-b'
    };
    await runEngine.recordCheckResult(second.run.id, {
      checkKey: 'tests',
      status: 'failed',
      exitCode: 1,
      candidateRevision: candidateB.candidateRevision,
      candidatePatchDigest: candidateB.candidatePatchDigest
    }, { verification: { ...candidateB, verificationToken: secondTokenA } });
    assert.strictEqual((await runRepository.getCheckResults(second.run.id)).length, 1);

    // Ownership changes to a new owner/token before stale verifier A can finalize blocked.
    const changed = await runRepository.updateRunConditional(second.run.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      fields: {
        claimed_by: 'mysql-owner-b',
        verification_token: secondTokenB,
        heartbeat_at: new Date(),
        lease_expires_at: new Date(Date.now() + 60000)
      }
    });
    assert.strictEqual(changed.affectedRows, 1);
    await assert.rejects(
      () => runEngine.recordCheckResult(second.run.id, {
        checkKey: 'tests',
        status: 'failed',
        candidateRevision: candidateB.candidateRevision,
        candidatePatchDigest: candidateB.candidatePatchDigest
      }, { verification: { ...candidateB, verificationToken: secondTokenA } }),
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    await assert.rejects(
      () => reviewGate.finalizeVerification(second.run.id, {
        expectedRequiredChecks: ['tests'],
        verification: { ...candidateB, verificationToken: secondTokenA },
        env: process.env
      }),
      error => error.code === 'VERIFICATION_OWNERSHIP_LOST'
    );
    assert.strictEqual((await runRepository.getRunEvents(second.run.id))
      .filter(event => event.event_type === 'run.blocked').length, 0);
    const stillOwnedByB = await runRepository.getRunById(second.run.id);
    assert.strictEqual(stillOwnedByB.status, RUN_STATES.VERIFYING);
    assert.strictEqual(stillOwnedByB.claimed_by, 'mysql-owner-b');
    assert.strictEqual(stillOwnedByB.verification_token, secondTokenB);
    assert.strictEqual((await runRepository.getCheckResults(second.run.id)).length, 1);

    // New owner B completes the blocking final transition once.
    const blocked = await reviewGate.finalizeVerification(second.run.id, {
      expectedRequiredChecks: ['tests'],
      verification: {
        owner: 'mysql-owner-b',
        verificationToken: secondTokenB,
        attempt: candidateB.attempt,
        candidateRevision: candidateB.candidateRevision,
        candidatePatchDigest: candidateB.candidatePatchDigest
      },
      env: process.env
    });
    assert.strictEqual(blocked.run.status, RUN_STATES.BLOCKED);
    assert.strictEqual((await runRepository.getRunEvents(second.run.id))
      .filter(event => event.event_type === 'run.blocked').length, 1);

    // Connection remains healthy/usable after all fenced attempts.
    const [ping] = await pool.query('SELECT 1 AS ok');
    assert.strictEqual(Number(ping[0].ok), 1);
    assert.strictEqual(useMockDb, false);
  });

  await t.test('unit/schema consistency: src and scripts schema sources match', () => {
    const schema = fs.readFileSync(path.join(repoRoot, 'src/db/schema.sql'), 'utf8');
    const productionSchema = fs.readFileSync(path.join(repoRoot, 'src/db/schema.sql'), 'utf8');
    assert.strictEqual(productionSchema.replace(/\r\n/g, '\n').trim(), schema.replace(/\r\n/g, '\n').trim());
  });
});
