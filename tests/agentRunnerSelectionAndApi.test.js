import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import runsRouter from '../src/api/runs.js';
import repositoriesRouter from '../src/api/repositories.js';
import {
  setRunnerReadiness,
  clearRunnerReadiness
} from '../src/agent/runnerRegistry.js';
import {
  launchRun,
  claimSpecificRun,
  applyWorkerProgress,
  submitRunnerResult,
  recordCheckResult,
  recoverInterruptedRuns
} from '../src/agent/runEngine.js';
import { getRunById, updateRunConditional } from '../src/agent/runRepository.js';
import { RUN_STATES } from '../src/agent/runStates.js';

const REPO_A = 'acme/permits';
const REPO_B = 'acme/other';
const BASE = 'abcdef1234567890abcdef1234567890abcdef12';

function makeTask(repositoryId = REPO_A, taskReference = 'internal-task-1', extra = {}) {
  return {
    contractVersion: 1,
    repositoryId,
    taskReference,
    acceptanceCriteria: ['Acceptance criterion one'],
    approvedScope: { summary: 'Synthetic scope', paths: ['src/'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4',
    ...extra
  };
}

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/runs', runsRouter);
  app.use('/api/repositories', repositoriesRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    async close() {
      server.close();
      await once(server, 'close');
    }
  };
}

function makeFetch(baseUrl) {
  return async function api(path, { method = 'GET', body, key = getPortalSecret(), headers = {} } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(key ? { 'x-portal-key': key } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, body: json };
  };
}

async function configureBothRepos() {
  setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'fake-claude-1.0.0' });
  setRunnerReadiness('codex', { configured: true, ready: true, version: 'fake-codex-1.0.0' });
  setRunnerReadiness('opencode', { configured: true, ready: true, version: 'fake-opencode-1.0.0' });
}

test('AS-31, AS-32 and AS-08 runner configuration, launch resolution and scoped run APIs', async (t) => {
  const testServer = await startTestServer();
  const api = makeFetch(testServer.url);

  t.beforeEach(async () => {
    resetInMemoryDb();
    clearRunnerReadiness();
    process.env.AGENT_REPOSITORY_IDS = `${REPO_A},${REPO_B}`;
    await configureBothRepos();
    const resA = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['claude_code', 'codex'], defaultRunner: 'claude_code' }
    });
    assert.strictEqual(resA.status, 200);
    const resB = await api(`/api/repositories/${encodeURIComponent(REPO_B)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['codex', 'opencode'], defaultRunner: 'codex' }
    });
    assert.strictEqual(resB.status, 200);
  });

  t.after(async () => {
    clearRunnerReadiness();
    delete process.env.AGENT_REPOSITORY_IDS;
    await testServer.close();
  });

  await t.test('repository runner settings require auth, validate defaults and never expose secrets', async () => {
    const unauth = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, { key: null });
    assert.strictEqual(unauth.status, 401);

    const list = await api('/api/repositories');
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.body.repositories.length, 2);
    const settingsA = list.body.repositories.find(repo => repo.repositoryId === REPO_A);
    assert.strictEqual(settingsA.defaultRunner, 'claude_code');
    assert.deepStrictEqual(settingsA.enabledRunners, ['claude_code', 'codex']);
    assert.ok(settingsA.runners.every(runner => !('apiKey' in runner) && !('token' in runner)));

    const badDefault = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['claude_code'], defaultRunner: 'codex' }
    });
    assert.strictEqual(badDefault.status, 400);
    assert.strictEqual(badDefault.body.code, 'INVALID_RUNNER_CONFIG');
    const afterBad = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`);
    assert.strictEqual(afterBad.body.settings.defaultRunner, 'claude_code');

    const unknownRunner = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['not_a_runner'], defaultRunner: 'not_a_runner' }
    });
    assert.strictEqual(unknownRunner.status, 400);

    const secretField = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['claude_code'], defaultRunner: 'claude_code', apiKey: 'should-not-store' }
    });
    assert.strictEqual(secretField.status, 400);
    assert.ok(JSON.stringify(secretField.body).includes('secret'));

    const forbiddenRepo = await api('/api/repositories/acme%2Fsecret/runner-settings', {
      method: 'PUT',
      body: { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' }
    });
    assert.strictEqual(forbiddenRepo.status, 403);
    assert.strictEqual(forbiddenRepo.body.code, 'REPOSITORY_NOT_AUTHORIZED');

    const settingsResponse = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`);
    const serialized = JSON.stringify(settingsResponse.body);
    assert.ok(!serialized.includes(process.env.GITHUB_TOKEN));
    assert.ok(!serialized.includes(process.env.JULES_API_KEY));
    assert.ok(!serialized.includes(process.env.PORTAL_SECRET));
  });

  await t.test('launch resolves repo default or explicit override and persists the choice before queueing', async () => {
    const defaultLaunch = await api('/api/runs', {
      method: 'POST',
      body: { task: makeTask(REPO_A, 'default-task') }
    });
    assert.strictEqual(defaultLaunch.status, 201);
    assert.strictEqual(defaultLaunch.body.run.runner.id, 'claude_code');
    assert.strictEqual(defaultLaunch.body.run.runner.version, 'fake-claude-1.0.0');
    assert.strictEqual(defaultLaunch.body.run.runner.selectionSource, 'repo_default');
    assert.strictEqual(defaultLaunch.body.run.status, RUN_STATES.QUEUED);
    assert.strictEqual(defaultLaunch.body.run.taskRef, 'default-task');

    const overrideLaunch = await api('/api/runs', {
      method: 'POST',
      body: {
        task: makeTask(REPO_A, 'override-task'),
        runnerSelection: { runnerId: 'codex' }
      }
    });
    assert.strictEqual(overrideLaunch.status, 201);
    assert.strictEqual(overrideLaunch.body.run.runner.id, 'codex');
    assert.strictEqual(overrideLaunch.body.run.runner.selectionSource, 'manual_override');

    // Changing the repo default affects future runs only.
    const changeDefault = await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['claude_code', 'codex'], defaultRunner: 'codex' }
    });
    assert.strictEqual(changeDefault.status, 200);

    const firstSummary = await api(`/api/runs/${defaultLaunch.body.run.id}?repositoryId=${encodeURIComponent(REPO_A)}`);
    assert.strictEqual(firstSummary.body.run.runner.id, 'claude_code');

    const futureLaunch = await api('/api/runs', {
      method: 'POST',
      body: { task: makeTask(REPO_A, 'future-task') }
    });
    assert.strictEqual(futureLaunch.status, 201);
    assert.strictEqual(futureLaunch.body.run.runner.id, 'codex');
    assert.strictEqual(futureLaunch.body.run.runner.selectionSource, 'repo_default');

    const otherRepoLaunch = await api('/api/runs', {
      method: 'POST',
      body: { task: makeTask(REPO_B, 'other-task') }
    });
    assert.strictEqual(otherRepoLaunch.status, 201);
    assert.strictEqual(otherRepoLaunch.body.run.runner.id, 'codex');

    // Internal tasks are the default: no GitHub issue reference required.
    const internalRun = await launchRun({ task: makeTask(REPO_A, 'internal-only-task') });
    assert.strictEqual(internalRun.task_ref, 'internal-only-task');
    assert.strictEqual(internalRun.task_contract.taskReference, 'internal-only-task');
    assert.strictEqual(internalRun.task_contract.issueReference, null);
  });

  await t.test('disabled, unavailable, unknown and unconfigured runners are rejected without fallback', async () => {
    const beforeCount = inMemoryDb.agent_runs.length;

    const disabled = await api('/api/runs', {
      method: 'POST',
      body: {
        task: makeTask(REPO_A, 'disabled-runner'),
        runnerSelection: { runnerId: 'opencode' }
      }
    });
    assert.strictEqual(disabled.status, 409);
    assert.strictEqual(disabled.body.code, 'RUNNER_NOT_ENABLED');
    assert.strictEqual(inMemoryDb.agent_runs.length, beforeCount);

    setRunnerReadiness('codex', { configured: true, ready: false, version: 'fake-codex-1.0.0', reason: 'CLI missing' });
    await api(`/api/repositories/${encodeURIComponent(REPO_A)}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['claude_code', 'codex'], defaultRunner: 'codex' }
    });
    const unavailableDefault = await api('/api/runs', {
      method: 'POST',
      body: { task: makeTask(REPO_A, 'unavailable-default') }
    });
    assert.strictEqual(unavailableDefault.status, 409);
    assert.strictEqual(unavailableDefault.body.code, 'RUNNER_NOT_READY');
    assert.ok(unavailableDefault.body.details.reason.includes('CLI missing'));
    assert.strictEqual(inMemoryDb.agent_runs.length, beforeCount);

    // Explicit selection of the ready runner still works; there is no fallback by itself.
    const explicitReady = await api('/api/runs', {
      method: 'POST',
      body: {
        task: makeTask(REPO_A, 'explicit-ready'),
        runnerSelection: { runnerId: 'claude_code' }
      }
    });
    assert.strictEqual(explicitReady.status, 201);
    assert.strictEqual(explicitReady.body.run.runner.id, 'claude_code');
    assert.strictEqual(explicitReady.body.run.runner.selectionSource, 'manual_override');

    const unavailableExplicit = await api('/api/runs', {
      method: 'POST',
      body: {
        task: makeTask(REPO_A, 'explicit-unavailable'),
        runnerSelection: { runnerId: 'codex' }
      }
    });
    assert.strictEqual(unavailableExplicit.status, 409);
    assert.strictEqual(unavailableExplicit.body.code, 'RUNNER_NOT_READY');

    const unknown = await api('/api/runs', {
      method: 'POST',
      body: {
        task: makeTask(REPO_A, 'unknown-runner'),
        runnerSelection: { runnerId: 'mystery_runner' }
      }
    });
    assert.strictEqual(unknown.status, 400);
    assert.strictEqual(unknown.body.code, 'RUNNER_NOT_FOUND');

    setRunnerReadiness('codex', { configured: false, ready: false, version: null, reason: 'Not configured' });
    const notConfigured = await api('/api/runs', {
      method: 'POST',
      body: {
        task: makeTask(REPO_A, 'unconfigured-runner'),
        runnerSelection: { runnerId: 'codex' }
      }
    });
    assert.strictEqual(notConfigured.status, 409);
    assert.strictEqual(notConfigured.body.code, 'RUNNER_NOT_CONFIGURED');

    // Clear repo A config to verify a launch without an explicit default is rejected.
    inMemoryDb.repository_runner_configs = inMemoryDb.repository_runner_configs
      .filter(config => config.repository_id !== REPO_A);
    const missingConfig = await api('/api/runs', {
      method: 'POST',
      body: { task: makeTask(REPO_A, 'no-config') }
    });
    assert.strictEqual(missingConfig.status, 409);
    assert.strictEqual(missingConfig.body.code, 'REPO_RUNNER_CONFIG_MISSING');
  });

  await t.test('read APIs scope lookups to configured repositories and paginate ordered events', async () => {
    const runA = await launchRun({ task: makeTask(REPO_A, 'scoped-task') });
    const runB = await launchRun({ task: makeTask(REPO_B, 'other-repo-task') });
    const claimedA = await claimSpecificRun(runA.id, 'worker-api');
    for (let i = 1; i <= 4; i += 1) {
      await applyWorkerProgress(
        runA.id,
        { type: 'runner.tool', message: `tool-${i}` },
        { workerId: 'worker-api', attempt: 1, dedupeKey: `api-progress-${i}` }
      );
    }
    await submitRunnerResult(runA.id, {
      outcome: 'completed',
      summary: 'Scoped candidate ready',
      resultRevision: BASE,
      patchDigest: 'sha256:api-check-patch',
      patchText: 'diff --git a/src/a.js b/src/a.js\n+export const a = 1;\n',
      changedFiles: ['src/a.js']
    }, { workerId: 'worker-api', attempt: 1 });
    const now = new Date();
    const verificationToken = 'api-verification-token';
    const tokenUpdate = await updateRunConditional(runA.id, {
      expectedStatus: RUN_STATES.VERIFYING,
      expectedClaimedBy: claimedA.claimed_by,
      expectedClaimToken: claimedA.claim_token,
      requireNoVerificationClaim: true,
      fields: {
        verification_token: verificationToken,
        heartbeat_at: now,
        lease_expires_at: new Date(now.getTime() + 60000)
      }
    });
    assert.strictEqual(tokenUpdate.affectedRows, 1);
    await recordCheckResult(runA.id, {
      checkKey: 'unit-tests',
      status: 'passed',
      exitCode: 0,
      candidateRevision: BASE,
      candidatePatchDigest: 'sha256:api-check-patch'
    }, {
      verification: {
        owner: claimedA.claimed_by,
        verificationToken,
        attempt: 1,
        candidateRevision: BASE,
        candidatePatchDigest: 'sha256:api-check-patch'
      }
    });

    const listA = await api(`/api/runs?repositoryId=${encodeURIComponent(REPO_A)}`);
    assert.strictEqual(listA.status, 200);
    assert.strictEqual(listA.body.runs.length, 1);
    assert.strictEqual(listA.body.runs[0].id, runA.id);
    assert.strictEqual(listA.body.pagination.total, 1);

    const listB = await api(`/api/runs?repositoryId=${encodeURIComponent(REPO_B)}`);
    assert.strictEqual(listB.body.runs.length, 1);
    assert.strictEqual(listB.body.runs[0].id, runB.id);

    const missingRepo = await api('/api/runs');
    assert.strictEqual(missingRepo.status, 400);
    assert.strictEqual(missingRepo.body.code, 'REPOSITORY_REQUIRED');

    const unauthorized = await api('/api/runs?repositoryId=acme%2Fsecret');
    assert.strictEqual(unauthorized.status, 403);
    assert.strictEqual(unauthorized.body.code, 'REPOSITORY_NOT_AUTHORIZED');

    const summary = await api(`/api/runs/${runA.id}?repositoryId=${encodeURIComponent(REPO_A)}`);
    assert.strictEqual(summary.status, 200);
    assert.strictEqual(summary.body.run.id, runA.id);
    assert.strictEqual(summary.body.run.checks.length, 1);
    assert.strictEqual(summary.body.run.checks[0].checkKey, 'unit-tests');

    const crossRepoSummary = await api(`/api/runs/${runA.id}?repositoryId=${encodeURIComponent(REPO_B)}`);
    assert.strictEqual(crossRepoSummary.status, 404);
    assert.strictEqual(crossRepoSummary.body.code, 'RUN_NOT_FOUND');

    const page1 = await api(`/api/runs/${runA.id}/events?limit=2&offset=0&repositoryId=${encodeURIComponent(REPO_A)}`);
    assert.strictEqual(page1.status, 200);
    assert.strictEqual(page1.body.events.length, 2);
    assert.strictEqual(page1.body.events[0].seq, 1);
    assert.strictEqual(page1.body.events[1].seq, 2);
    assert.strictEqual(page1.body.pagination.nextOffset, 2);
    const totalEvents = page1.body.pagination.total;
    assert.ok(totalEvents >= 6);

    const page2 = await api(`/api/runs/${runA.id}/events?limit=2&offset=2&repositoryId=${encodeURIComponent(REPO_A)}`);
    assert.strictEqual(page2.body.events.length, 2);
    assert.strictEqual(page2.body.events[0].seq, 3);
    assert.strictEqual(page2.body.events[0].seq, page1.body.events[1].seq + 1);

    const lastPage = await api(
      `/api/runs/${runA.id}/events?limit=50&offset=${totalEvents}&repositoryId=${encodeURIComponent(REPO_A)}`
    );
    assert.strictEqual(lastPage.body.events.length, 0);
    assert.strictEqual(lastPage.body.pagination.nextOffset, null);

    const crossRepoEvents = await api(`/api/runs/${runA.id}/events?repositoryId=${encodeURIComponent(REPO_B)}`);
    assert.strictEqual(crossRepoEvents.status, 404);
  });

  await t.test('cancel and reconcile actions enforce repository scope and lifecycle rules', async () => {
    const run = await launchRun({ task: makeTask(REPO_A, 'cancel-api-task') });
    const cancel = await api(`/api/runs/${run.id}/cancel?repositoryId=${encodeURIComponent(REPO_A)}`, {
      method: 'POST',
      body: { reason: 'no longer needed' }
    });
    assert.strictEqual(cancel.status, 200);
    assert.strictEqual(cancel.body.run.status, RUN_STATES.CANCELLED);

    const run2 = await launchRun({ task: makeTask(REPO_A, 'reconcile-api-task') });
    await claimSpecificRun(run2.id, 'worker-api', { leaseMs: 1000 });
    await updateRunConditional(run2.id, {
      expectedStatus: RUN_STATES.RUNNING,
      fields: { lease_expires_at: new Date(Date.now() - 1000) }
    });
    const interrupted = await recoverInterruptedRuns();
    assert.strictEqual(interrupted[0].id, run2.id);

    const crossRepoReconcile = await api(
      `/api/runs/${run2.id}/reconcile?repositoryId=${encodeURIComponent(REPO_B)}`,
      { method: 'POST', body: { action: 'retry', actor: 'operator' } }
    );
    assert.strictEqual(crossRepoReconcile.status, 404);

    const reconcile = await api(
      `/api/runs/${run2.id}/reconcile?repositoryId=${encodeURIComponent(REPO_A)}`,
      { method: 'POST', body: { action: 'retry', actor: 'operator-alice', note: 'checked' } }
    );
    assert.strictEqual(reconcile.status, 200);
    assert.strictEqual(reconcile.body.run.status, RUN_STATES.QUEUED);
    assert.strictEqual(reconcile.body.run.reconciliation.by, 'operator-alice');
    assert.strictEqual((await getRunById(run2.id)).reconciled_by, 'operator-alice');
  });
});
