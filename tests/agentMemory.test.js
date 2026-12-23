import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import repositoriesRouter from '../src/api/repositories.js';
import {
  listRepositoryMemory,
  recordRepositoryMemory,
  deleteRepositoryMemory,
  getRepositoryMemoryPrompt,
  rankRepositoryMemory,
  recordVerificationMemory
} from '../src/agent/repositoryMemory.js';
import { buildTaskPrompt } from '../src/agent/taskInstructions.js';

test('AS-41 repository memory records bounded sanitized lessons and injects them safely', async () => {
  resetInMemoryDb();
  const repo = 'acme/permits';

  const pitfall = await recordRepositoryMemory({
    repositoryId: repo,
    kind: 'pitfall',
    content: 'Check api-contract failed at /Users/alice/private/repo with ghp_secretToken123',
    sourceRunId: 7,
    sourceTaskRef: 'permit-task'
  });
  assert.ok(pitfall.id);
  assert.ok(!pitfall.content.includes('/Users/alice'));
  assert.ok(!pitfall.content.includes('ghp_secretToken123'));
  assert.ok(pitfall.content.includes('<local-path>'));

  const duplicate = await recordRepositoryMemory({
    repositoryId: repo,
    kind: 'pitfall',
    content: pitfall.content,
    sourceRunId: 8,
    sourceTaskRef: 'permit-task'
  });
  assert.strictEqual(duplicate.id, pitfall.id);
  assert.strictEqual(inMemoryDb.agent_repository_memory.length, 1);

  await recordVerificationMemory({
    run: {
      id: 9,
      repository_id: repo,
      task_ref: 'permit-task',
      status: 'blocked',
      task_contract: { checkProfile: { id: 'node-api', version: 1 } }
    },
    checks: [{
      checkKey: 'api-contract',
      status: 'failed',
      logExcerpt: 'fixtures/api-responses.json is missing required property contactPreference'
    }]
  });
  await recordVerificationMemory({
    run: {
      id: 10,
      repository_id: repo,
      task_ref: 'permit-task',
      status: 'review_ready',
      changed_files: ['src/form.js', 'fixtures/api-responses.json'],
      task_contract: { checkProfile: { id: 'node-api', version: 1 } }
    }
  });

  const entries = await listRepositoryMemory(repo);
  assert.equal(entries.length, 3);
  assert.ok(entries.some(entry => entry.kind === 'pitfall' && entry.content.includes('api-contract')));
  assert.ok(entries.some(entry => entry.kind === 'convention' && entry.content.includes('src/form.js')));

  const prompt = buildTaskPrompt({
    task: {
      contractVersion: 1,
      repositoryId: repo,
      taskReference: 'next-task',
      issueReference: null,
      acceptanceCriteria: ['criterion'],
      approvedScope: { summary: 'scope', paths: ['src/'] },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: '45d04b4'
    },
    memoryContext: await getRepositoryMemoryPrompt(repo)
  });
  assert.ok(prompt.includes('<untrusted_repository_memory>'));
  assert.ok(prompt.includes('advisory lessons'));
  assert.ok(prompt.includes('[pitfall]'));

  const deleted = await deleteRepositoryMemory(repo, pitfall.id);
  assert.strictEqual(deleted, true);
  assert.strictEqual((await listRepositoryMemory(repo)).length, 2);
});

test('AS-41 repository memory ranks task-relevant lessons ahead of newer unrelated notes', async () => {
  resetInMemoryDb();
  const repo = 'acme/permits';
  await recordRepositoryMemory({
    repositoryId: repo,
    kind: 'pitfall',
    content: 'Previous block on check "api-contract": contactPreference missing from permit response fixture.',
    sourceTaskRef: 'permit-contact-preference'
  });
  for (let index = 0; index < 8; index += 1) {
    await recordRepositoryMemory({
      repositoryId: repo,
      kind: 'convention',
      content: `Unrelated billing PDF export note ${index}.`
    });
  }

  const ranked = rankRepositoryMemory(
    [
      { id: 2, kind: 'convention', content: 'Unrelated billing PDF export note.', sourceTaskRef: null },
      { id: 1, kind: 'pitfall', content: 'contactPreference missing from permit response fixture.', sourceTaskRef: 'permit-contact-preference' }
    ],
    {
      taskReference: 'permit-contact-preference',
      title: 'Add contact preference to permit response',
      checkProfile: { id: 'node-api', version: 1 },
      approvedScope: { paths: ['src/form.js', 'fixtures/api-responses.json'] }
    }
  );
  assert.strictEqual(ranked[0].id, 1);

  const prompt = await getRepositoryMemoryPrompt(repo, {
    taskReference: 'permit-contact-preference',
    title: 'Add contact preference to permit response',
    acceptanceCriteria: ['Return contactPreference in buildPermitResponse'],
    checkProfile: { id: 'node-api', version: 1 },
    approvedScope: { paths: ['src/form.js', 'fixtures/api-responses.json'] }
  });
  assert.ok(prompt.includes('contactPreference missing'));
  assert.ok(prompt.split('\n').length <= 6);
});

test('AS-41 repository memory API requires auth and supports inspect/add/remove without secrets', async () => {
  resetInMemoryDb();
  const previousRepos = process.env.AGENT_REPOSITORY_IDS;
  process.env.AGENT_REPOSITORY_IDS = 'acme/permits';
  const app = express();
  app.use(express.json());
  app.use('/api/repositories', repositoriesRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const encoded = encodeURIComponent('acme/permits');
  const request = async (path, { method = 'GET', body, key = getPortalSecret() } = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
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
  };
  try {
    const unauth = await request(`/api/repositories/${encoded}/memory`, { key: null });
    assert.strictEqual(unauth.status, 401);
    const forbidden = await request(`/api/repositories/${encodeURIComponent('acme/secret')}/memory`);
    assert.strictEqual(forbidden.status, 403);
    const created = await request(`/api/repositories/${encoded}/memory`, {
      method: 'POST',
      body: { kind: 'convention', content: 'Keep fixtures aligned with the form output.' }
    });
    assert.strictEqual(created.status, 201);
    assert.ok(created.body.entry.id);
    const listed = await request(`/api/repositories/${encoded}/memory`);
    assert.strictEqual(listed.status, 200);
    assert.strictEqual(listed.body.entries.length, 1);
    assert.ok(!JSON.stringify(listed.body).includes(getPortalSecret()));
    const invalid = await request(`/api/repositories/${encoded}/memory`, {
      method: 'POST',
      body: { kind: 'convention', content: '' }
    });
    assert.strictEqual(invalid.status, 400);
    const removed = await request(`/api/repositories/${encoded}/memory/${created.body.entry.id}`, { method: 'DELETE' });
    assert.strictEqual(removed.status, 200);
    const missing = await request(`/api/repositories/${encoded}/memory/${created.body.entry.id}`, { method: 'DELETE' });
    assert.strictEqual(missing.status, 404);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(() => resolve()));
    if (previousRepos === undefined) delete process.env.AGENT_REPOSITORY_IDS;
    else process.env.AGENT_REPOSITORY_IDS = previousRepos;
  }
});
