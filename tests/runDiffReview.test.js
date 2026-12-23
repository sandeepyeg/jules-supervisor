import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { resetInMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import runsRouter from '../src/api/runs.js';
import { getCheckProfileDefinition, computeCheckDefinitionDigest } from '../src/agent/checkProfiles.js';
import {
  createRunRecord,
  updateRunConditional,
  insertCheckResult,
  createReviewApproval
} from '../src/agent/runRepository.js';

const REPO_A = 'acme/permits';
const REPO_B = 'acme/other';
const TASK_REF = 'diff-review-task';

const SAMPLE_PATCH = `diff --git a/src/form.js b/src/form.js
--- a/src/form.js
+++ b/src/form.js
@@ -1,2 +1,3 @@
-export const x = 1;
+export const y = "<script>alert(1)</script>";
+export const x = 2;
diff --git a/fixtures/api-responses.json b/fixtures/api-responses.json
--- a/fixtures/api-responses.json
+++ b/fixtures/api-responses.json
@@ -1,1 +1,1 @@
-{"body":{"permitType":"residential"}}
+{"body":{"permitType":"residential","contactPreference":"email"}}
diff --git a/assets/logo.png b/assets/logo.png
new file mode 100644
index 0000000..1111111
GIT binary patch
literal 4
Lc$@(0000000000000000000000
`;

function taskContract(repositoryId, taskReference = TASK_REF) {
  return {
    contractVersion: 1,
    repositoryId,
    taskReference,
    issueReference: null,
    acceptanceCriteria: ['Inspect candidate'],
    approvedScope: { summary: 'Synthetic scope', paths: ['src/', 'fixtures/', 'assets/'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4'
  };
}

async function createFixtureRun({
  repositoryId = REPO_A,
  status = 'review_ready',
  patchText = SAMPLE_PATCH,
  patchDigest = 'sha256:candidate-new',
  changedFiles = ['src/form.js', 'fixtures/api-responses.json', 'assets/logo.png']
} = {}) {
  const run = await createRunRecord({
    taskRef: TASK_REF,
    repositoryId,
    attempt: 1,
    runnerId: 'claude_code',
    runnerVersion: '1.0.0',
    runnerSelectionSource: 'repo_default',
    taskContract: taskContract(repositoryId),
    baseCommit: '45d04b4'
  });
  await updateRunConditional(run.id, {
    fields: {
      status,
      patch_text: patchText,
      patch_digest: patchDigest,
      changed_files: JSON.stringify(changedFiles),
      result_commit: null
    }
  });
  return run;
}

async function addPassingChecks(runId, digest) {
  const profile = getCheckProfileDefinition({ id: 'node-api', version: 1 }, { env: process.env });
  for (const checkKey of ['tests', 'api-contract']) {
    const definition = profile.checks.find(check => check.checkKey === checkKey);
    await insertCheckResult({
      runId,
      checkKey,
      required: true,
      status: 'passed',
      candidatePatchDigest: digest,
      definitionDigest: definition ? computeCheckDefinitionDigest(definition) : null,
      logExcerpt: `${checkKey} passed`
    });
  }
}

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/runs', runsRouter);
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

async function request(url, path, { method = 'GET', key = getPortalSecret() } = {}) {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: key ? { 'x-portal-key': key } : {}
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.status, json, text, headers: response.headers };
}

test('authenticated candidate diff/full-patch and authoritative review state', async (t) => {
  const server = await startTestServer();
  t.after(async () => {
    delete process.env.AGENT_DIFF_PREVIEW_MAX_CHARS;
    delete process.env.AGENT_DIFF_FULL_MAX_CHARS;
    delete process.env.AGENT_REPOSITORY_IDS;
    await server.close();
  });

  t.beforeEach(() => {
    resetInMemoryDb();
    process.env.AGENT_REPOSITORY_IDS = `${REPO_A},${REPO_B}`;
    delete process.env.AGENT_DIFF_PREVIEW_MAX_CHARS;
    delete process.env.AGENT_DIFF_FULL_MAX_CHARS;
  });

  await t.test('diff manifest is repo/run authorized, per-file, bounded and identifies binary content', async () => {
    const run = await createFixtureRun();
    const repoQuery = `repositoryId=${encodeURIComponent(REPO_A)}`;

    const unauth = await request(server.url, `/api/runs/${run.id}/diff?${repoQuery}`, { key: null });
    assert.strictEqual(unauth.status, 401);

    const wrongRepo = await request(server.url, `/api/runs/${run.id}/diff?repositoryId=${encodeURIComponent(REPO_B)}`);
    assert.strictEqual(wrongRepo.status, 404);
    assert.strictEqual(wrongRepo.json.code, 'RUN_NOT_FOUND');

    const forbidden = await request(server.url, `/api/runs/${run.id}/diff?repositoryId=${encodeURIComponent('acme/secret')}`);
    assert.strictEqual(forbidden.status, 403);

    process.env.AGENT_DIFF_PREVIEW_MAX_CHARS = '160';
    const manifest = await request(server.url, `/api/runs/${run.id}/diff?${repoQuery}`);
    assert.strictEqual(manifest.status, 200);
    assert.strictEqual(manifest.headers.get('cache-control'), 'no-store');
    assert.strictEqual(manifest.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(manifest.json.candidatePatchDigest, 'sha256:candidate-new');
    assert.strictEqual(manifest.json.files.length, 3);
    const form = manifest.json.files.find(file => file.path === 'src/form.js');
    assert.ok(form);
    assert.strictEqual(form.binary, false);
    assert.strictEqual(form.previewTruncated, true);
    assert.strictEqual(form.previewText.length, 160);
    assert.ok(form.totalChars > form.previewText.length);
    assert.strictEqual(form.fullAvailable, true);
    // JSON response keeps untrusted candidate text as text; the client must
    // escape it when rendering (never inject it as HTML).
    assert.ok(manifest.text.includes('\\u003cscript>') || manifest.text.includes('<script>'));
    const binary = manifest.json.files.find(file => file.path === 'assets/logo.png');
    assert.ok(binary);
    assert.strictEqual(binary.binary, true);
    assert.strictEqual(binary.previewText, null);
  });

  await t.test('full-patch endpoint returns complete text or attachment and enforces size limit', async () => {
    const run = await createFixtureRun();
    const repoQuery = `repositoryId=${encodeURIComponent(REPO_A)}`;

    const inline = await request(server.url, `/api/runs/${run.id}/diff/full?${repoQuery}`);
    assert.strictEqual(inline.status, 200);
    assert.match(inline.headers.get('content-type'), /^text\/plain/);
    assert.match(inline.headers.get('content-disposition'), /^inline; filename="run-\d+-attempt-1-candidate\.patch"$/);
    assert.strictEqual(inline.headers.get('cache-control'), 'no-store');
    assert.strictEqual(inline.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(inline.text, SAMPLE_PATCH);

    const download = await request(server.url, `/api/runs/${run.id}/diff/full?${repoQuery}&download=true`);
    assert.strictEqual(download.status, 200);
    assert.match(download.headers.get('content-disposition'), /^attachment; filename="run-\d+-attempt-1-candidate\.patch"$/);
    assert.strictEqual(download.text, SAMPLE_PATCH);

    process.env.AGENT_DIFF_FULL_MAX_CHARS = '40';
    const manifest = await request(server.url, `/api/runs/${run.id}/diff?${repoQuery}`);
    assert.strictEqual(manifest.status, 200);
    assert.strictEqual(manifest.json.fullAvailable, false);
    assert.ok(manifest.json.files.every(file => file.fullAvailable === false));
    const tooLarge = await request(server.url, `/api/runs/${run.id}/diff/full?${repoQuery}`);
    assert.strictEqual(tooLarge.status, 413);
    assert.strictEqual(tooLarge.json.code, 'DIFF_TOO_LARGE');
    assert.strictEqual(tooLarge.json.details.maxChars, 40);
  });

  await t.test('missing candidate patch artifact is reported explicitly, not as an empty diff', async () => {
    const run = await createFixtureRun({ patchText: null, patchDigest: null, changedFiles: [] });
    const repoQuery = `repositoryId=${encodeURIComponent(REPO_A)}`;
    const manifest = await request(server.url, `/api/runs/${run.id}/diff?${repoQuery}`);
    assert.strictEqual(manifest.status, 409);
    assert.strictEqual(manifest.json.code, 'DIFF_ARTIFACT_UNAVAILABLE');
    const full = await request(server.url, `/api/runs/${run.id}/diff/full?${repoQuery}`);
    assert.strictEqual(full.status, 409);
    assert.strictEqual(full.json.code, 'DIFF_ARTIFACT_UNAVAILABLE');
  });

  await t.test('run detail/review exposes authoritative gate, approvals and stale-candidate fencing', async () => {
    const run = await createFixtureRun({ patchDigest: 'sha256:candidate-new' });
    const repoQuery = `repositoryId=${encodeURIComponent(REPO_A)}`;

    // No checks yet -> gate blocked, no local-state inference.
    let detail = await request(server.url, `/api/runs/${run.id}?${repoQuery}`);
    assert.strictEqual(detail.status, 200);
    assert.strictEqual(detail.json.review.gate.passed, false);
    assert.strictEqual(detail.json.review.canApprove, false);
    assert.strictEqual(detail.json.review.canPublish, false);
    assert.strictEqual(detail.json.review.disabledReason.code, 'REVIEW_GATE_BLOCKED');

    await addPassingChecks(run.id, 'sha256:candidate-new');
    detail = await request(server.url, `/api/runs/${run.id}?${repoQuery}`);
    assert.strictEqual(detail.json.review.gate.passed, true);
    assert.strictEqual(detail.json.review.gate.code, 'ready');
    assert.strictEqual(detail.json.review.approval, null);
    assert.strictEqual(detail.json.review.canApprove, true);
    assert.strictEqual(detail.json.review.canPublish, false);
    assert.strictEqual(detail.json.review.disabledReason.code, 'REVIEW_APPROVAL_REQUIRED');

    const approval = await createReviewApproval({
      runId: run.id,
      actor: 'reviewer-alice',
      candidateRevision: null,
      candidatePatchDigest: 'sha256:candidate-new'
    });
    detail = await request(server.url, `/api/runs/${run.id}?${repoQuery}`);
    assert.strictEqual(detail.json.review.approval.id, approval.id);
    assert.strictEqual(detail.json.review.approval.matchesCandidate, true);
    assert.strictEqual(detail.json.review.canApprove, false);
    assert.strictEqual(detail.json.review.canPublish, true);
    assert.strictEqual(detail.json.review.disabledReason, null);

    const reviewOnly = await request(server.url, `/api/runs/${run.id}/review?${repoQuery}`);
    assert.strictEqual(reviewOnly.status, 200);
    assert.deepStrictEqual(reviewOnly.json.review, detail.json.review);

    // Candidate changes while a stale approval remains active: publication must
    // remain fenced until fresh approval for the new digest.
    await updateRunConditional(run.id, {
      fields: { patch_digest: 'sha256:candidate-changed', patch_text: SAMPLE_PATCH }
    });
    await addPassingChecks(run.id, 'sha256:candidate-changed');
    detail = await request(server.url, `/api/runs/${run.id}?${repoQuery}`);
    assert.strictEqual(detail.json.review.gate.passed, true);
    assert.strictEqual(detail.json.review.approval.matchesCandidate, false);
    assert.strictEqual(detail.json.review.canApprove, true);
    assert.strictEqual(detail.json.review.canPublish, false);
    assert.strictEqual(detail.json.review.disabledReason.code, 'REVIEW_APPROVAL_STALE');
  });
});
