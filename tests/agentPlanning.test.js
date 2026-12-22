import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { createPublicationRecord, updatePublicationRecord } from '../src/agent/runRepository.js';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import planningRouter from '../src/api/planning.js';
import { setRunnerConfig } from '../src/agent/runnerConfig.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';
import { claimSpecificRun, submitRunnerResult } from '../src/agent/runEngine.js';

const REPO = 'acme/permits';
const REPO_B = 'acme/other';

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/planning', planningRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  async function api(path, { method = 'GET', body, key = getPortalSecret() } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(key ? { 'x-portal-key': key } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    let json = null;
    try { json = await response.json(); } catch { json = null; }
    return { status: response.status, body: json };
  }
  return {
    api,
    async close() {
      server.close();
      await once(server, 'close');
    }
  };
}

function readyTaskFields(overrides = {}) {
  return {
    taskReference: 'plan-api-task',
    acceptanceCriteria: ['Add contact preference field', 'Keep contract valid'],
    approvedScope: { summary: 'Permit form', paths: ['src/form.js'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4',
    ...overrides
  };
}

test('expanded planning screens API: epics, stories/tasks, issue options, dependencies and gated run start', async (t) => {
  resetInMemoryDb();
  clearRunnerReadiness();
  process.env.AGENT_REPOSITORY_IDS = `${REPO},${REPO_B}`;
  setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'plan-1.0.0' });
  await setRunnerConfig(REPO, { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' });
  await setRunnerConfig(REPO_B, { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' });

  const server = await startServer();
  t.after(async () => {
    await server.close();
    clearRunnerReadiness();
    delete process.env.AGENT_REPOSITORY_IDS;
  });

  const encodedRepo = encodeURIComponent(REPO);

  await t.test('requires portal auth and configured repository scope', async () => {
    const noAuth = await server.api(`/api/planning/board?repositoryId=${encodedRepo}`, { key: null });
    assert.strictEqual(noAuth.status, 401);
    const forbidden = await server.api('/api/planning/board?repositoryId=acme%2Fsecret');
    assert.strictEqual(forbidden.status, 403);
    assert.strictEqual(forbidden.body.code, 'REPOSITORY_NOT_AUTHORIZED');
  });

  let epicId;
  let apiTaskId;
  let uiTaskId;
  let otherRepoEpicId;
  let otherRepoItemId;

  await t.test('creates epic and internal story/task with internal as default issue mode', async () => {
    const epic = await server.api('/api/planning/epics', {
      method: 'POST',
      body: { repositoryId: REPO, title: 'Permit form uplift', description: 'Epic for contact preference work' }
    });
    assert.strictEqual(epic.status, 201);
    epicId = epic.body.epic.id;
    assert.strictEqual(epic.body.epic.status, 'open');

    const story = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: { type: 'story', title: 'Add contact preference', description: 'Story container' }
    });
    assert.strictEqual(story.status, 201);
    assert.strictEqual(story.body.item.issueMode, 'internal');
    assert.strictEqual(story.body.item.status, 'planned');

    const apiTask = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: {
        type: 'task',
        title: 'API: expose contactPreference',
        description: 'Internal API task',
        ...readyTaskFields({ taskReference: 'plan-api-task' })
      }
    });
    assert.strictEqual(apiTask.status, 201);
    apiTaskId = apiTask.body.item.id;
    assert.strictEqual(apiTask.body.item.issueMode, 'internal');
    assert.strictEqual(apiTask.body.item.issueReference, null);

    const uiTask = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: {
        type: 'task',
        title: 'UI: show contact preference',
        description: 'Depends on API change',
        ...readyTaskFields({ taskReference: 'plan-ui-task' })
      }
    });
    assert.strictEqual(uiTask.status, 201);
    uiTaskId = uiTask.body.item.id;

    // Internal item rejects a GitHub reference.
    const internalWithIssue = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: {
        type: 'task',
        title: 'Bad internal item',
        issueMode: 'internal',
        issueReference: `${REPO}#9`,
        ...readyTaskFields({ taskReference: 'bad-internal' })
      }
    });
    assert.strictEqual(internalWithIssue.status, 400);
    assert.strictEqual(internalWithIssue.body.code, 'INVALID_ISSUE_MODE');
  });

  await t.test('supports linked and created GitHub issue items with snapshots; linked requires reference', async () => {
    const linkedMissing = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: { type: 'task', title: 'Linked without ref', issueMode: 'linked' }
    });
    assert.strictEqual(linkedMissing.status, 400);
    assert.strictEqual(linkedMissing.body.code, 'ISSUE_REFERENCE_REQUIRED');

    const linked = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: {
        type: 'story',
        title: 'Linked issue story',
        issueMode: 'linked',
        issueReference: `${REPO}#42`,
        issueUrl: `https://github.com/${REPO}/issues/42`,
        issueSnapshot: { url: `https://github.com/${REPO}/issues/42`, title: 'Linked issue', body: 'Snapshot body' },
        acceptanceCriteria: ['Criterion from issue']
      }
    });
    assert.strictEqual(linked.status, 201);
    assert.strictEqual(linked.body.item.issueMode, 'linked');
    assert.strictEqual(linked.body.item.issueReference, `${REPO}#42`);
    assert.strictEqual(linked.body.item.issueSnapshot.title, 'Linked issue');

    const created = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: {
        type: 'story',
        title: 'Created issue story',
        issueMode: 'created',
        issueReference: `${REPO}#43`,
        issueUrl: `https://github.com/${REPO}/issues/43`,
        issueSnapshot: { url: `https://github.com/${REPO}/issues/43`, title: 'Created issue', body: 'New issue body' },
        acceptanceCriteria: ['Criterion from created issue']
      }
    });
    assert.strictEqual(created.status, 201);
    assert.strictEqual(created.body.item.issueMode, 'created');

    const board = await server.api(`/api/planning/board?repositoryId=${encodedRepo}`);
    assert.strictEqual(board.status, 200);
    assert.strictEqual(board.body.epics.length, 1);
    assert.ok(board.body.epics[0].items.length >= 5);
  });

  await t.test('sets dependencies, rejects self/cycles/cross-repo, and blocks run until dependency is done', async () => {
    const addDep = await server.api(`/api/planning/items/${uiTaskId}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId: apiTaskId }
    });
    assert.strictEqual(addDep.status, 201);
    assert.deepStrictEqual(addDep.body.item.dependencies, [apiTaskId]);

    const duplicate = await server.api(`/api/planning/items/${uiTaskId}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId: apiTaskId }
    });
    assert.strictEqual(duplicate.status, 409);
    assert.strictEqual(duplicate.body.code, 'DEPENDENCY_EXISTS');

    const self = await server.api(`/api/planning/items/${uiTaskId}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId: uiTaskId }
    });
    assert.strictEqual(self.status, 400);

    const cycle = await server.api(`/api/planning/items/${apiTaskId}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId: uiTaskId }
    });
    assert.strictEqual(cycle.status, 409);
    assert.strictEqual(cycle.body.code, 'DEPENDENCY_CYCLE');

    // Cross-repository dependency is rejected.
    const otherEpic = await server.api('/api/planning/epics', {
      method: 'POST',
      body: { repositoryId: REPO_B, title: 'Other repo epic' }
    });
    otherRepoEpicId = otherEpic.body.epic.id;
    const otherItem = await server.api(`/api/planning/epics/${otherRepoEpicId}/items`, {
      method: 'POST',
      body: { type: 'task', title: 'Other repo task' }
    });
    otherRepoItemId = otherItem.body.item.id;
    const crossRepo = await server.api(`/api/planning/items/${uiTaskId}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId: otherRepoItemId }
    });
    assert.strictEqual(crossRepo.status, 400);
    assert.strictEqual(crossRepo.body.code, 'CROSS_REPOSITORY_DEPENDENCY');

    // Blocked until dependency done.
    const blockedStart = await server.api(`/api/planning/items/${uiTaskId}/start-run`, { method: 'POST', body: {} });
    assert.strictEqual(blockedStart.status, 409);
    assert.strictEqual(blockedStart.body.code, 'DEPENDENCIES_INCOMPLETE');
    assert.strictEqual(blockedStart.body.details.blocking[0].itemId, apiTaskId);
    assert.strictEqual(inMemoryDb.agent_runs.length, 0);

    const markDone = await server.api(`/api/planning/items/${apiTaskId}`, {
      method: 'PATCH',
      body: { status: 'done' }
    });
    assert.strictEqual(markDone.status, 200);
    assert.strictEqual(markDone.body.item.status, 'done');

    const started = await server.api(`/api/planning/items/${uiTaskId}/start-run`, {
      method: 'POST',
      body: { actor: 'planner-alice' }
    });
    assert.strictEqual(started.status, 201);
    assert.strictEqual(started.body.run.status, 'queued');
    assert.strictEqual(started.body.run.runner.id, 'claude_code');
    assert.strictEqual(started.body.item.status, 'in_progress');
    assert.strictEqual(started.body.item.currentRunId, started.body.run.id);
    assert.strictEqual(started.body.item.currentRunStatus, 'queued');
    assert.strictEqual(inMemoryDb.agent_runs.length, 1);
    assert.strictEqual(inMemoryDb.agent_runs[0].task_ref, 'plan-ui-task');
    assert.strictEqual(JSON.parse(inMemoryDb.agent_runs[0].task_contract).issueReference, null);
  });

  await t.test('pins a dependent run to the live base only if it contains the merged prerequisite', async () => {
    const upstream = inMemoryDb.agent_runs[0];
    const phaseBranch = 'feature/phase-10';
    const publication = await createPublicationRecord({
      runId: upstream.id,
      repositoryId: REPO,
      headBranch: 'feature/upstream',
      baseBranch: phaseBranch,
      title: 'Upstream',
      status: 'open'
    });
    await updatePublicationRecord(publication.id, { pr_number: 55 });
    const downstream = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: { type: 'task', title: 'Downstream', ...readyTaskFields({ taskReference: 'downstream-ref' }) }
    });
    const id = downstream.body.item.id;
    await server.api(`/api/planning/items/${id}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId: uiTaskId }
    });

    const originalFetch = globalThis.__mockFetch;
    const originalOwner = process.env.GITHUB_OWNER;
    const originalRepo = process.env.GITHUB_REPO;
    const mergeSha = 'a'.repeat(40);
    const currentSha = 'b'.repeat(40);
    let comparison = 'diverged';
    process.env.GITHUB_OWNER = 'acme';
    process.env.GITHUB_REPO = 'permits';
    globalThis.__mockFetch = async url => {
      if (url.endsWith('/git/ref/heads/feature/phase-10')) return new Response(JSON.stringify({ object: { sha: currentSha } }));
      if (url.endsWith('/pulls/55')) return new Response(JSON.stringify({
        number: 55, merged: true, merge_commit_sha: mergeSha, base: { ref: phaseBranch }
      }));
      if (url.endsWith(`/compare/${mergeSha}...${currentSha}`)) return new Response(JSON.stringify({ status: comparison }));
      throw new Error(`Unexpected GitHub URL: ${url}`);
    };
    try {
      const start = () => server.api(`/api/planning/items/${id}/start-run`, { method: 'POST', body: {} });
      const blocked = await start();
      assert.strictEqual(blocked.status, 409);
      assert.strictEqual(blocked.body.code, 'DEPENDENCY_MERGE_NOT_IN_BASE');
      comparison = 'ahead';
      const started = await start();
      assert.strictEqual(started.status, 201, JSON.stringify(started.body));
      assert.strictEqual(started.body.item.baseCommit, currentSha);
      assert.strictEqual(inMemoryDb.agent_runs.at(-1).base_commit, currentSha);
    } finally {
      globalThis.__mockFetch = originalFetch;
      process.env.GITHUB_OWNER = originalOwner;
      process.env.GITHUB_REPO = originalRepo;
    }
  });

  await t.test('reworking a blocked planning item records corrected instructions and the parent run', async () => {
    const created = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: {
        type: 'task',
        title: 'Blocked contract mismatch rework',
        ...readyTaskFields({ taskReference: 'plan-rework-task' })
      }
    });
    assert.strictEqual(created.status, 201);
    const itemId = created.body.item.id;

    const first = await server.api(`/api/planning/items/${itemId}/start-run`, {
      method: 'POST',
      body: { actor: 'planner-alice' }
    });
    assert.strictEqual(first.status, 201);
    const firstRunId = first.body.run.id;
    assert.strictEqual(first.body.run.attempt, 1);
    assert.strictEqual(first.body.run.parentRunId, null);

    const claimed = await claimSpecificRun(firstRunId, 'planning-worker');
    assert.strictEqual(claimed.status, 'running');
    const blocked = await submitRunnerResult(firstRunId, {
      outcome: 'blocked',
      reason: 'contract_mismatch',
      summary: 'The response fixture does not match the contract'
    }, {
      workerId: 'planning-worker',
      attempt: 1
    });
    assert.strictEqual(blocked.applied, true);
    assert.strictEqual(blocked.run.status, 'blocked');

    const correctedInstructions = 'Update src/form.js to return contactPreference and update fixtures/api-responses.json to match the actual response.';
    const patched = await server.api(`/api/planning/items/${itemId}`, {
      method: 'PATCH',
      body: { instructions: correctedInstructions }
    });
    assert.strictEqual(patched.status, 200);
    assert.strictEqual(patched.body.item.instructions, correctedInstructions);

    const retry = await server.api(`/api/planning/items/${itemId}/start-run`, {
      method: 'POST',
      body: { actor: 'planner-bob' }
    });
    assert.strictEqual(retry.status, 201, JSON.stringify(retry.body));
    assert.strictEqual(retry.body.run.attempt, 2);
    assert.strictEqual(retry.body.run.parentRunId, firstRunId);
    assert.strictEqual(retry.body.run.status, 'queued');
    assert.strictEqual(retry.body.run.taskContract.instructions, correctedInstructions);
    assert.strictEqual(retry.body.item.currentRunId, retry.body.run.id);
    assert.strictEqual(inMemoryDb.agent_runs.at(-1).parent_run_id, firstRunId);
    assert.strictEqual(inMemoryDb.agent_runs.find(run => run.id === firstRunId).status, 'blocked');
  });

  await t.test('rejects start-run without criteria/fields and validates issue snapshot route shape', async () => {
    const incomplete = await server.api(`/api/planning/epics/${epicId}/items`, {
      method: 'POST',
      body: { type: 'task', title: 'Incomplete task', taskReference: 'incomplete-task' }
    });
    assert.strictEqual(incomplete.status, 201);
    const start = await server.api(`/api/planning/items/${incomplete.body.item.id}/start-run`, {
      method: 'POST',
      body: {}
    });
    assert.strictEqual(start.status, 422);
    assert.strictEqual(start.body.code, 'ACCEPTANCE_CRITERIA_REQUIRED');
  });
});
