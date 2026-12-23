import test from 'node:test';
import assert from 'node:assert';
import { resetInMemoryDb, inMemoryDb } from '../src/db/connection.js';
import {
  listRepositoryMemory,
  recordRepositoryMemory,
  deleteRepositoryMemory,
  getRepositoryMemoryPrompt,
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
