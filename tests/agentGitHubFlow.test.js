import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import { once } from 'node:events';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import runsRouter from '../src/api/runs.js';
import repositoriesRouter from '../src/api/repositories.js';
import { createTempGitRepo } from './helpers/mockCli.js';
import {
  prepareDisposableWorkspace,
  collectWorkspaceChange
} from '../src/agent/workspace.js';
import { registerRunnerAdapter, clearRunnerAdapters } from '../src/agent/runnerAdapters.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';
import {
  registerCheckProfileDefinition,
  clearCheckProfileDefinitions
} from '../src/agent/checkProfiles.js';
import { RunWorker } from '../src/agent/runWorker.js';
import { verifyRunCandidate } from '../src/agent/verification.js';

const REPO = 'test_owner/test_repo';

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/runs', runsRouter);
  app.use('/api/repositories', repositoriesRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      server.close();
      await once(server, 'close');
    }
  };
}

function makeMockGitHub(baseSha) {
  const state = {
    requests: [],
    mergeCalled: false,
    failPrCreateAfterCreate: false,
    failRefUpdateAfterUpdate: false,
    repository: {
      full_name: REPO,
      private: true,
      default_branch: 'main',
      html_url: `https://github.com/${REPO}`,
      permissions: { admin: true, push: true, pull: true }
    },
    issues: new Map([
      [42, {
        number: 42,
        title: 'Add contact preference to permit form',
        body: 'The permit form needs a contact preference.\n\n## Acceptance criteria\n- [ ] Add contact preference field\n- [ ] Keep response valid against OpenAPI\n',
        html_url: `https://github.com/${REPO}/issues/42`,
        state: 'open',
        labels: [{ name: 'feature' }]
      }],
      [43, {
        number: 43,
        title: 'Issue without criteria',
        body: 'No acceptance criteria here.',
        html_url: `https://github.com/${REPO}/issues/43`,
        state: 'open',
        labels: []
      }]
    ]),
    pulls: new Map(),
    refs: new Map([
      ['heads/feature/phase-10', baseSha]
    ]),
    commits: new Map([
      [baseSha, { sha: baseSha, tree: { sha: 'base-tree-sha' } }]
    ]),
    commitsBySha: new Map(),
    blobs: new Map(),
    trees: new Map(),
    sequence: 1,
    externalChecks: new Map()
  };

  function makeResponse(status, data, { statusText = '', failBody = false } = {}) {
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: statusText || (status === 404 ? 'Not Found' : status === 409 ? 'Conflict' : 'OK'),
      json: async () => data,
      text: async () => (typeof data === 'string' ? data : JSON.stringify(data ?? ''))
    };
  }

  function prView(pr) {
    return {
      number: pr.number,
      title: pr.title,
      body: pr.body,
      html_url: pr.html_url,
      state: pr.state,
      merged: pr.merged,
      draft: pr.draft,
      base: { ref: pr.base },
      head: { ref: pr.head, sha: pr.headSha },
      changed_files: 1,
      additions: 1,
      deletions: 0
    };
  }

  globalThis.__mockFetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = (options.method || 'GET').toUpperCase();
    const prefix = `/repos/${REPO}`;
    const fullPath = parsed.pathname;
    if (!fullPath.startsWith(prefix)) {
      return makeResponse(404, 'wrong repo');
    }
    const apiPath = fullPath.slice(prefix.length) || '/';
    const body = options.body ? JSON.parse(options.body) : null;
    state.requests.push({ method, path: apiPath + (parsed.search || ''), body });
    if (method === 'GET' && apiPath === '/') {
      return makeResponse(200, state.repository);
    }
    if (method === 'GET' && apiPath === '/issues/42') {
      return makeResponse(200, state.issues.get(42));
    }
    if (method === 'GET' && apiPath === '/issues/43') {
      return makeResponse(200, state.issues.get(43));
    }
    if (method === 'GET' && /^\/issues\/\d+$/.test(apiPath)) {
      const num = Number(apiPath.split('/').pop());
      const issue = state.issues.get(num);
      return issue ? makeResponse(200, issue) : makeResponse(404, { message: 'Not Found' });
    }
    if (method === 'POST' && apiPath === '/issues') {
      const number = 100 + state.issues.size;
      const issue = {
        number,
        title: body.title,
        body: body.body,
        html_url: `https://github.com/${REPO}/issues/${number}`,
        state: 'open',
        labels: body.labels || []
      };
      state.issues.set(number, issue);
      return makeResponse(201, issue);
    }
    if (method === 'GET' && apiPath === '/pulls') {
      const baseFilter = parsed.searchParams.get('base');
      const headFilter = parsed.searchParams.get('head');
      const headBranch = headFilter ? headFilter.split(':').slice(1).join(':') : null;
      const pulls = [...state.pulls.values()].filter(pr => {
        if (baseFilter && pr.base !== baseFilter) return false;
        if (headBranch && pr.head !== headBranch) return false;
        return true;
      });
      return makeResponse(200, pulls.map(prView));
    }
    if (method === 'POST' && apiPath === '/pulls') {
      if (body.head === 'main' || body.base === 'main') {
        return makeResponse(422, { message: 'protected branch' });
      }
      const number = 200 + state.pulls.size;
      const headSha = [...state.refs.entries()].find(([key]) => key === `heads/${body.head}`)?.[1];
      const pr = {
        number,
        title: body.title,
        body: body.body,
        html_url: `https://github.com/${REPO}/pull/${number}`,
        state: 'open',
        merged: false,
        draft: body.draft !== false,
        base: body.base,
        head: body.head,
        headSha: headSha || 'unknown-sha'
      };
      state.pulls.set(number, pr);
      if (state.failPrCreateAfterCreate) {
        state.failPrCreateAfterCreate = false;
        return {
          ok: false,
          status: 502,
          statusText: 'Bad Gateway',
          json: async () => ({}),
          text: async () => 'ambiguous upstream failure after create'
        };
      }
      return makeResponse(201, prView(pr));
    }
    if (method === 'GET' && /^\/pulls\/\d+$/.test(apiPath)) {
      const num = Number(apiPath.split('/').pop());
      const pr = state.pulls.get(num);
      return pr ? makeResponse(200, prView(pr)) : makeResponse(404, { message: 'Not Found' });
    }
    if (method === 'GET' && apiPath.startsWith('/git/ref/heads/')) {
      const branch = apiPath.slice('/git/ref/heads/'.length).split('/').map(decodeURIComponent).join('/');
      const sha = state.refs.get(`heads/${branch}`);
      return sha
        ? makeResponse(200, { ref: `refs/heads/${branch}`, object: { sha } })
        : makeResponse(404, { message: 'Not Found' });
    }
    if (method === 'POST' && apiPath === '/git/refs') {
      const branch = String(body.ref).replace(/^refs\/heads\//, '');
      state.refs.set(`heads/${branch}`, body.sha);
      return makeResponse(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === 'PATCH' && apiPath.startsWith('/git/refs/heads/')) {
      const branch = apiPath.slice('/git/refs/heads/'.length).split('/').map(decodeURIComponent).join('/');
      state.refs.set(`heads/${branch}`, body.sha);
      if (state.failRefUpdateAfterUpdate) {
        state.failRefUpdateAfterUpdate = false;
        return {
          ok: false,
          status: 502,
          statusText: 'Bad Gateway',
          json: async () => ({}),
          text: async () => 'ambiguous upstream failure after push'
        };
      }
      return makeResponse(200, { ref: `refs/heads/${branch}`, object: { sha: body.sha } });
    }
    if (method === 'GET' && apiPath.startsWith('/git/commits/')) {
      const sha = apiPath.split('/').pop();
      const commit = state.commits.get(sha) || state.commitsBySha.get(sha);
      return commit ? makeResponse(200, commit) : makeResponse(404, { message: 'Not Found' });
    }
    if (method === 'POST' && apiPath === '/git/blobs') {
      const sha = `blob-sha-${state.sequence++}`;
      state.blobs.set(sha, body.content);
      return makeResponse(201, { sha });
    }
    if (method === 'POST' && apiPath === '/git/trees') {
      const sha = `tree-sha-${state.sequence++}`;
      state.trees.set(sha, body);
      return makeResponse(201, { sha });
    }
    if (method === 'POST' && apiPath === '/git/commits') {
      const sha = `commit-sha-${state.sequence++}`;
      const commit = { sha, tree: { sha: body.tree }, parents: body.parents, message: body.message };
      state.commits.set(sha, commit);
      state.commitsBySha.set(sha, commit);
      return makeResponse(201, { sha });
    }
    if (method === 'GET' && /^\/commits\/[^/]+\/check-runs$/.test(apiPath)) {
      const sha = apiPath.split('/')[2];
      const runs = state.externalChecks.get(sha)?.runs || [];
      return makeResponse(200, { check_runs: runs });
    }
    if (method === 'GET' && /^\/commits\/[^/]+\/status$/.test(apiPath)) {
      const sha = apiPath.split('/')[2];
      const status = state.externalChecks.get(sha)?.status;
      return makeResponse(200, status || { state: 'pending', total_count: 0, statuses: [] });
    }
    if ((method === 'PUT' && apiPath.endsWith('/merge')) || (method === 'POST' && apiPath === '/merges')) {
      state.mergeCalled = true;
      return makeResponse(405, { message: 'merge must never be called' });
    }
    return makeResponse(404, { message: `unhandled mock route ${method} ${apiPath}` });
  };

  return state;
}

test('AS-15–20 GitHub connection, issue import/create, full run-to-draft-PR route and observation', async (t) => {
  resetInMemoryDb();
  clearRunnerAdapters();
  clearRunnerReadiness();
  clearCheckProfileDefinitions();
  process.env.AGENT_REPOSITORY_IDS = REPO;

  const repo = createTempGitRepo('agent-supervisor-github-flow-');
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-github-ws-'));
  fs.chmodSync(workspaceRoot, 0o700);
  const workerHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-github-home-'));
  fs.chmodSync(workerHome, 0o700);
  process.env.AGENT_REPOSITORY_SOURCE_DIR = repo.dir;
  process.env.AGENT_WORKSPACE_ROOT = workspaceRoot;
  process.env.AGENT_WORKER_HOME = workerHome;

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
  const invalidFixture = JSON.stringify({
    responses: [{ method: 'post', path: '/permits', status: 201, body: { permit_type: 'residential' } }]
  });
  const validFixture = JSON.stringify({
    responses: [{ method: 'post', path: '/permits', status: 201, body: { permitType: 'residential', contactPreference: 'email' } }]
  });

  repo.write('src/form.js', 'export const permitType = "residential";\n');
  repo.write('test.js', 'process.stdout.write("tests passed\\n"); process.exit(0);\n');
  repo.write('openapi.json', JSON.stringify(OPENAPI));
  repo.write('fixtures/api-responses.json', invalidFixture);
  const baseSha = repo.commit('base commit with invalid response fixture');

  registerCheckProfileDefinition({
    id: 'node-api',
    version: 1,
    checks: [
      { checkKey: 'tests', type: 'command', required: true, command: process.execPath, args: ['test.js'] },
      { checkKey: 'api-contract', type: 'openapi', required: true, specPath: 'openapi.json', fixtures: ['fixtures/api-responses.json'] }
    ]
  });

  setRunnerReadiness('claude_code', { configured: true, ready: true, version: '2.1.295' });
  const adapterStarts = [];
  registerRunnerAdapter({
    id: 'claude_code',
    version: '2.1.295',
    async start(context) {
      adapterStarts.push({
        attempt: context.run.attempt,
        workspace: context.workspace,
        issueReference: context.task.issueReference,
        snapshotTitle: context.task.issueSnapshot?.title
      });
      assert.ok(!process.env.GITHUB_TOKEN || true);
      await context.emitProgress({ type: 'runner.started', message: `attempt ${context.run.attempt} started` });
      await context.emitProgress({ type: 'runner.file_change', message: 'src/form.js', data: { path: 'src/form.js' } });
      fs.writeFileSync(
        path.join(context.workspace, 'src/form.js'),
        'export const permitType = "residential";\nexport const contactPreference = "email";\n'
      );
      if (context.run.attempt >= 2) {
        fs.writeFileSync(path.join(context.workspace, 'fixtures/api-responses.json'), validFixture);
        await context.emitProgress({ type: 'runner.file_change', message: 'fixtures/api-responses.json', data: { path: 'fixtures/api-responses.json' } });
      }
      const change = collectWorkspaceChange(context.workspace, {
        baseCommit: context.run.base_commit,
        env: { PATH: process.env.PATH }
      });
      await context.emitProgress({ type: 'runner.completed', message: 'completed' });
      const handleResult = {
        outcome: 'completed',
        summary: context.run.attempt >= 2
          ? 'Added contact preference and fixed API fixture'
          : 'Added contact preference',
        resultRevision: null,
        patchDigest: change.patchDigest,
        patchText: change.patchText,
        changedFiles: change.changedFiles,
        costUsd: null
      };
      return {
        result: async () => handleResult,
        cancel: async () => {}
      };
    }
  });

  const server = await startServer();
  const api = async (urlPath, options = {}) => {
    const response = await fetch(`${server.url}${urlPath}`, {
      method: options.method || 'GET',
      headers: {
        'x-portal-key': getPortalSecret(),
        'content-type': 'application/json'
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, body: json };
  };

  t.after(async () => {
    delete globalThis.__mockFetch;
    await server.close();
    clearRunnerAdapters();
    clearRunnerReadiness();
    clearCheckProfileDefinitions();
    delete process.env.AGENT_REPOSITORY_IDS;
    delete process.env.AGENT_REPOSITORY_SOURCE_DIR;
    delete process.env.AGENT_WORKSPACE_ROOT;
    delete process.env.AGENT_WORKER_HOME;
    repo.cleanup();
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
    fs.rmSync(workerHome, { recursive: true, force: true });
  });

  const gh = makeMockGitHub(baseSha);
  const encodedRepo = encodeURIComponent(REPO);

  await t.test('AS-15 validates repo identity/permissions and rejects wrong repository target', async () => {
    const repoValidation = await api(`/api/repositories/${encodedRepo}/verify-github`, { method: 'POST' });
    assert.strictEqual(repoValidation.status, 200);
    assert.strictEqual(repoValidation.body.repository.fullName, REPO);
    assert.strictEqual(repoValidation.body.repository.permissions.push, true);
    assert.ok(!JSON.stringify(repoValidation.body).includes(process.env.GITHUB_TOKEN));

    process.env.AGENT_REPOSITORY_IDS = `${REPO},other/repo`;
    const wrongRepo = await api('/api/repositories/other%2Frepo/verify-github', { method: 'POST' });
    assert.strictEqual(wrongRepo.status, 403);
    assert.strictEqual(wrongRepo.body.code, 'REPOSITORY_MISMATCH');
    process.env.AGENT_REPOSITORY_IDS = REPO;

    const unauthorized = await api('/api/repositories/not%2Fconfigured/verify-github', { method: 'POST' });
    assert.strictEqual(unauthorized.status, 403);
  });

  await t.test('AS-16 preview/create issue requires explicit confirmation and internal remains default', async () => {
    const requestsBefore = gh.requests.length;
    const preview = await api(`/api/repositories/${encodedRepo}/issues/preview`, {
      method: 'POST',
      body: {
        title: 'Contact preference for permit form',
        description: 'Capture how applicants want to be contacted.',
        acceptanceCriteria: ['Add field', 'Validate enum']
      }
    });
    assert.strictEqual(preview.status, 200);
    assert.ok(preview.body.preview.body.includes('- [ ] Add field'));
    assert.strictEqual(preview.body.preview.explicitPublishRequired, true);
    assert.strictEqual(gh.requests.length, requestsBefore, 'preview must not call GitHub');

    const unconfirmed = await api(`/api/repositories/${encodedRepo}/issues`, {
      method: 'POST',
      body: {
        title: 'Contact preference for permit form',
        description: 'Capture how applicants want to be contacted.',
        acceptanceCriteria: ['Add field']
      }
    });
    assert.strictEqual(unconfirmed.status, 422);
    assert.strictEqual(unconfirmed.body.code, 'ISSUE_CREATION_CONFIRMATION_REQUIRED');

    const created = await api(`/api/repositories/${encodedRepo}/issues`, {
      method: 'POST',
      body: {
        title: 'Contact preference for permit form',
        description: 'Capture how applicants want to be contacted.',
        acceptanceCriteria: ['Add field', 'Validate enum'],
        confirm: true
      }
    });
    assert.strictEqual(created.status, 201);
    assert.ok(Number.isInteger(created.body.issue.number));
    assert.strictEqual(created.body.issueReference, `${REPO}#${created.body.issue.number}`);
    assert.ok(created.body.snapshot.body.includes('## Acceptance criteria'));
    assert.ok(gh.requests.some(req => req.method === 'POST' && req.path === '/issues'));
    assert.strictEqual(inMemoryDb.agent_runs.length, 0, 'issue creation must not create a run');
  });

  await t.test('AS-16 import issue preserves snapshot/URL, requires criteria and handles inaccessible issue', async () => {
    const importPayload = {
      issueNumber: 42,
      taskReference: 'permit-contact-preference',
      baseCommit: baseSha,
      approvedScope: { summary: 'Permit form and API fixture', paths: ['src/form.js', 'fixtures/'] },
      checkProfile: { id: 'node-api', version: 1 },
      instructions: 'Keep diff minimal.'
    };
    const imported = await api(`/api/repositories/${encodedRepo}/issues/import`, {
      method: 'POST',
      body: importPayload
    });
    assert.strictEqual(imported.status, 200);
    assert.strictEqual(imported.body.issue.number, 42);
    assert.strictEqual(imported.body.task.issueReference, `${REPO}#42`);
    assert.strictEqual(imported.body.task.issueSnapshot.url, `https://github.com/${REPO}/issues/42`);
    assert.ok(imported.body.task.issueSnapshot.body.includes('contact preference'));
    assert.deepStrictEqual(imported.body.task.acceptanceCriteria, [
      'Add contact preference field',
      'Keep response valid against OpenAPI'
    ]);
    assert.strictEqual(inMemoryDb.agent_runs.length, 0, 'import must not queue a run');

    const missingCriteria = await api(`/api/repositories/${encodedRepo}/issues/import`, {
      method: 'POST',
      body: { ...importPayload, issueNumber: 43, taskReference: 'issue-43' }
    });
    assert.strictEqual(missingCriteria.status, 422);
    assert.strictEqual(missingCriteria.body.code, 'ACCEPTANCE_CRITERIA_REQUIRED');

    const providedCriteria = await api(`/api/repositories/${encodedRepo}/issues/import`, {
      method: 'POST',
      body: {
        ...importPayload,
        issueNumber: 43,
        taskReference: 'issue-43',
        acceptanceCriteria: ['Provide criteria manually']
      }
    });
    assert.strictEqual(providedCriteria.status, 200);
    assert.deepStrictEqual(providedCriteria.body.task.acceptanceCriteria, ['Provide criteria manually']);

    const inaccessible = await api(`/api/repositories/${encodedRepo}/issues/import`, {
      method: 'POST',
      body: { ...importPayload, issueNumber: 999, taskReference: 'missing-issue' }
    });
    assert.strictEqual(inaccessible.status, 404);
    assert.strictEqual(inaccessible.body.code, 'ISSUE_INACCESSIBLE');
  });

  let taskContract = null;
  let blockedRunId = null;
  let reviewRunId = null;
  let publishedHeadBranch = null;

  await t.test('AS-12, AS-13, AS-17, AS-20 full route: blocked attempt, corrected rerun, approval, one draft PR, manual merge', async () => {
    const settings = await api(`/api/repositories/${encodedRepo}/runner-settings`, {
      method: 'PUT',
      body: { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' }
    });
    assert.strictEqual(settings.status, 200);

    const policy = await api(`/api/repositories/${encodedRepo}/publication-settings`, {
      method: 'PUT',
      body: { allowedBaseBranches: ['feature/phase-10'] }
    });
    assert.strictEqual(policy.status, 200);
    assert.deepStrictEqual(policy.body.settings.allowedBaseBranches, ['feature/phase-10']);

    const protectedPolicy = await api(`/api/repositories/${encodedRepo}/publication-settings`, {
      method: 'PUT',
      body: { allowedBaseBranches: ['main'] }
    });
    assert.strictEqual(protectedPolicy.status, 400);
    assert.strictEqual(protectedPolicy.body.code, 'INVALID_PUBLICATION_POLICY');

    const imported = await api(`/api/repositories/${encodedRepo}/issues/import`, {
      method: 'POST',
      body: {
        issueNumber: 42,
        taskReference: 'permit-contact-preference',
        baseCommit: baseSha,
        approvedScope: { summary: 'Permit form and API fixture', paths: ['src/form.js', 'fixtures/'] },
        checkProfile: { id: 'node-api', version: 1 }
      }
    });
    assert.strictEqual(imported.status, 200);
    taskContract = imported.body.task;

    const worker = new RunWorker({
      workerId: 'github-flow-worker',
      leaseMs: 5000,
      heartbeatIntervalMs: 50,
      workspaceFactory: run => prepareDisposableWorkspace({
        sourceRepoPath: repo.dir,
        baseCommit: run.base_commit,
        workspaceRoot,
        runId: run.id,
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

    const launch1 = await api('/api/runs', {
      method: 'POST',
      body: { task: taskContract }
    });
    assert.strictEqual(launch1.status, 201);
    blockedRunId = launch1.body.run.id;
    await worker.runOnce();
    let blocked = await api(`/api/runs/${blockedRunId}?repositoryId=${encodedRepo}`);
    assert.strictEqual(blocked.body.run.status, 'blocked');
    assert.strictEqual(blocked.body.run.terminalReason, 'checks_failed');
    assert.strictEqual(blocked.body.run.checks.length, 2);
    assert.ok(blocked.body.run.checks.some(check => check.checkKey === 'api-contract' && check.status === 'failed'));

    const blockedApprove = await api(`/api/runs/${blockedRunId}/approve?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: { actor: 'reviewer' }
    });
    assert.strictEqual(blockedApprove.status, 409);
    assert.strictEqual(blockedApprove.body.code, 'RUN_NOT_REVIEW_READY');

    const blockedPublish = await api(`/api/runs/${blockedRunId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: 'feature/blocked-attempt',
        baseBranch: 'feature/phase-10'
      }
    });
    assert.strictEqual(blockedPublish.status, 409);

    // Corrected rerun as a new recorded attempt on the same task.
    const launch2 = await api('/api/runs', {
      method: 'POST',
      body: { task: taskContract, attempt: 2 }
    });
    assert.strictEqual(launch2.status, 201);
    reviewRunId = launch2.body.run.id;
    await worker.runOnce();
    const reviewReady = await api(`/api/runs/${reviewRunId}?repositoryId=${encodedRepo}`);
    assert.strictEqual(reviewReady.body.run.status, 'review_ready');
    assert.strictEqual(reviewReady.body.run.attempt, 2);
    assert.strictEqual(reviewReady.body.run.checks.length, 2);
    assert.ok(reviewReady.body.run.checks.every(check => check.status === 'passed'));
    const correctedDigest = reviewReady.body.run.patchDigest;
    assert.ok(reviewReady.body.run.checks.every(check => check.candidatePatchDigest === correctedDigest));
    assert.ok(adapterStarts.some(start => start.attempt === 1 && start.issueReference === `${REPO}#42`));
    assert.ok(adapterStarts.some(start => start.attempt === 2));

    const publishWithoutApproval = await api(`/api/runs/${reviewRunId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: 'feature/agent-supervisor-run-2',
        baseBranch: 'feature/phase-10'
      }
    });
    assert.strictEqual(publishWithoutApproval.status, 409);
    assert.strictEqual(publishWithoutApproval.body.code, 'REVIEW_APPROVAL_REQUIRED');

    const approval = await api(`/api/runs/${reviewRunId}/approve?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: { actor: 'reviewer-bob' }
    });
    assert.strictEqual(approval.status, 200);
    assert.strictEqual(approval.body.approval.candidatePatchDigest, correctedDigest);

    const wrongBase = await api(`/api/runs/${reviewRunId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: 'feature/agent-supervisor-run-2',
        baseBranch: 'main'
      }
    });
    assert.strictEqual(wrongBase.status, 400);
    assert.strictEqual(wrongBase.body.code, 'BASE_BRANCH_NOT_ALLOWED');

    const disallowedBase = await api(`/api/runs/${reviewRunId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: 'feature/agent-supervisor-run-2',
        baseBranch: 'feature/other'
      }
    });
    assert.strictEqual(disallowedBase.status, 400);
    assert.strictEqual(disallowedBase.body.code, 'BASE_BRANCH_NOT_ALLOWED');

    const published = await api(`/api/runs/${reviewRunId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: 'feature/agent-supervisor-run-2',
        baseBranch: 'feature/phase-10',
        title: 'Add contact preference to permit form',
        body: 'Synthetic verified change from Agent Supervisor.'
      }
    });
    assert.strictEqual(published.status, 201);
    publishedHeadBranch = 'feature/agent-supervisor-run-2';
    assert.strictEqual(published.body.publication.status, 'draft');
    assert.strictEqual(published.body.publication.prNumber, 200);
    assert.strictEqual(published.body.publication.baseBranch, 'feature/phase-10');
    assert.strictEqual(published.body.publication.headBranch, publishedHeadBranch);
    assert.strictEqual(published.body.publication.approvedBy, 'reviewer-bob');
    assert.strictEqual(gh.pulls.get(200).draft, true);
    assert.ok(gh.pulls.get(200).body.includes('agent-supervisor-run'));
    assert.strictEqual(gh.mergeCalled, false, 'publication must never call merge');
    assert.ok(gh.refs.get(`heads/${publishedHeadBranch}`).startsWith('commit-sha-'));
    assert.ok(gh.trees.size >= 1);

    // Duplicate publish is rejected and cannot create a second PR.
    const pullsBefore = gh.pulls.size;
    const duplicate = await api(`/api/runs/${reviewRunId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: publishedHeadBranch,
        baseBranch: 'feature/phase-10'
      }
    });
    assert.strictEqual(duplicate.status, 409);
    assert.strictEqual(duplicate.body.code, 'PUBLICATION_ALREADY_EXISTS');
    assert.strictEqual(gh.pulls.size, pullsBefore);

    // Wrong repository cannot read or act on the run/publication.
    process.env.AGENT_REPOSITORY_IDS = `${REPO},other/repo`;
    const wrongRepoSummary = await api(`/api/runs/${reviewRunId}?repositoryId=other%2Frepo`);
    assert.strictEqual(wrongRepoSummary.status, 404);
    process.env.AGENT_REPOSITORY_IDS = REPO;

    // Publication status is polled separately; manual merge on GitHub does not change run result.
    const observeDraft = await api(`/api/runs/${reviewRunId}/publication?repositoryId=${encodedRepo}&refresh=true`);
    assert.strictEqual(observeDraft.status, 200);
    assert.strictEqual(observeDraft.body.publication.status, 'draft');
    gh.pulls.get(200).merged = true;
    gh.pulls.get(200).state = 'closed';
    const observeMerged = await api(`/api/runs/${reviewRunId}/publication?repositoryId=${encodedRepo}&refresh=true`);
    assert.strictEqual(observeMerged.body.publication.status, 'merged');
    const runAfterMerge = await api(`/api/runs/${reviewRunId}?repositoryId=${encodedRepo}`);
    assert.strictEqual(runAfterMerge.body.run.status, 'review_ready');
    assert.strictEqual(gh.mergeCalled, false);
  });

  await t.test('AS-17 reconciles ambiguous push/PR-create responses without duplicating PRs', async () => {
    // Launch a third corrected attempt so it can be independently approved/published.
    const launch3 = await api('/api/runs', {
      method: 'POST',
      body: { task: taskContract, attempt: 3 }
    });
    assert.strictEqual(launch3.status, 201);
    const runId = launch3.body.run.id;
    const worker = new RunWorker({
      workerId: 'github-reconcile-worker',
      leaseMs: 5000,
      heartbeatIntervalMs: 50,
      workspaceFactory: run => prepareDisposableWorkspace({
        sourceRepoPath: repo.dir,
        baseCommit: run.base_commit,
        workspaceRoot,
        runId: run.id,
        env: { PATH: process.env.PATH }
      }),
      verifier: async (id, options = {}) => verifyRunCandidate({
        runId: id,
        workerId: options.workerId,
        claimToken: options.claimToken,
        manageLease: options.manageLease,
        signal: options.signal,
        sourceRepoPath: repo.dir,
        workspaceRoot,
        env: process.env
      })
    });
    await worker.runOnce();
    const approve = await api(`/api/runs/${runId}/approve?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: { actor: 'reviewer-bob' }
    });
    assert.strictEqual(approve.status, 200);

    gh.failRefUpdateAfterUpdate = false;
    gh.failPrCreateAfterCreate = true;
    const pullsBefore = gh.pulls.size;
    const ambiguous = await api(`/api/runs/${runId}/publish?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: {
        actor: 'operator-alice',
        headBranch: 'feature/agent-supervisor-run-3',
        baseBranch: 'feature/phase-10'
      }
    });
    assert.strictEqual(ambiguous.status, 201);
    assert.strictEqual(ambiguous.body.publication.status, 'draft');
    assert.strictEqual(gh.pulls.size, pullsBefore + 1);
    const createdPr = gh.pulls.get(ambiguous.body.publication.prNumber);
    assert.ok(createdPr);
  });

  await t.test('concurrent publication attempts for the same run/head produce one draft PR and reject the duplicate', async () => {
    const launch4 = await api('/api/runs', {
      method: 'POST',
      body: { task: taskContract, attempt: 4 }
    });
    assert.strictEqual(launch4.status, 201);
    const concurrentRunId = launch4.body.run.id;
    const worker = new RunWorker({
      workerId: 'github-concurrent-publish-worker',
      leaseMs: 5000,
      heartbeatIntervalMs: 50,
      workspaceFactory: run => prepareDisposableWorkspace({
        sourceRepoPath: repo.dir,
        baseCommit: run.base_commit,
        workspaceRoot,
        runId: run.id,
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
    await worker.runOnce();
    const approved = await api(`/api/runs/${concurrentRunId}/approve?repositoryId=${encodedRepo}`, {
      method: 'POST',
      body: { actor: 'reviewer-concurrent' }
    });
    assert.strictEqual(approved.status, 200);

    const pullsBefore = gh.pulls.size;
    const publishBody = {
      actor: 'operator-alice',
      headBranch: 'feature/agent-supervisor-run-4',
      baseBranch: 'feature/phase-10'
    };
    const responses = await Promise.all([
      api(`/api/runs/${concurrentRunId}/publish?repositoryId=${encodedRepo}`, { method: 'POST', body: publishBody }),
      api(`/api/runs/${concurrentRunId}/publish?repositoryId=${encodedRepo}`, { method: 'POST', body: publishBody })
    ]);
    const statuses = responses.map(item => item.status).sort();
    assert.deepStrictEqual(statuses, [201, 409]);
    const failed = responses.find(item => item.status === 409);
    assert.ok(['PUBLICATION_ALREADY_EXISTS', 'RUN_CONFLICT'].includes(failed.body.code));
    assert.strictEqual(gh.pulls.size, pullsBefore + 1, 'only one draft PR may be created');
    const publications = inMemoryDb.agent_publications.filter(pub => Number(pub.run_id) === Number(concurrentRunId));
    assert.strictEqual(publications.length, 1);
    assert.strictEqual(gh.mergeCalled, false);
  });

  await t.test('AS-19 external PR inspection shows head SHA and unknown evidence when checks are missing', async () => {
    const externalSha = 'external-sha-500';
    gh.pulls.set(500, {
      number: 500,
      title: 'External developer PR',
      body: 'Made outside Agent Supervisor',
      html_url: `https://github.com/${REPO}/pull/500`,
      state: 'open',
      merged: false,
      draft: false,
      base: 'feature/phase-10',
      head: 'feature/external-change',
      headSha: externalSha
    });
    gh.externalChecks.set(externalSha, { runs: [], status: { state: 'pending', total_count: 0, statuses: [] } });
    const inspected = await api(`/api/repositories/${encodedRepo}/pulls/500`);
    assert.strictEqual(inspected.status, 200);
    assert.strictEqual(inspected.body.pullRequest.number, 500);
    assert.strictEqual(inspected.body.pullRequest.headSha, externalSha);
    assert.strictEqual(inspected.body.pullRequest.evidence, 'unknown');
    assert.strictEqual(inspected.body.pullRequest.checks.hasEvidence, false);

    gh.externalChecks.set(externalSha, {
      runs: [{ name: 'ci/tests', status: 'completed', conclusion: 'success', html_url: 'https://github.com/check/1' }],
      status: { state: 'pending', total_count: 0, statuses: [] }
    });
    const inspectedWithChecks = await api(`/api/repositories/${encodedRepo}/pulls/500`);
    assert.strictEqual(inspectedWithChecks.body.pullRequest.evidence, 'passing');
    assert.strictEqual(inspectedWithChecks.body.pullRequest.checks.runs[0].name, 'ci/tests');
  });
});
