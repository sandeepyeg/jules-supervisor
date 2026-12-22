import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { once } from 'node:events';
import { resetInMemoryDb } from '../src/db/connection.js';
import { getPortalSecret } from '../src/api/auth.js';
import repositoriesRouter from '../src/api/repositories.js';
import { setRunnerConfig } from '../src/agent/runnerConfig.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';
import { setPublicationPolicy } from '../src/agent/publicationPolicy.js';
import { validateTaskContract, assertTaskContract } from '../src/agent/taskContract.js';
import { buildTaskPrompt } from '../src/agent/taskInstructions.js';
import { presentRun } from '../src/agent/runPresenter.js';
import { createTempGitRepo } from './helpers/mockCli.js';

const REPO = 'acme/permits';

async function request(base, path, key = getPortalSecret()) {
  const response = await fetch(`${base}${path}`, { headers: key ? { 'x-portal-key': key } : {} });
  return { status: response.status, body: await response.json() };
}

test('repository defaults and title metadata are trusted, scoped and additive', async (t) => {
  const app = express();
  app.use(express.json());
  app.use('/api/repositories', repositoriesRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const repo = createTempGitRepo('defaults-repo-');
  const originalEnv = {
    AGENT_REPOSITORY_IDS: process.env.AGENT_REPOSITORY_IDS,
    GITHUB_OWNER: process.env.GITHUB_OWNER,
    GITHUB_REPO: process.env.GITHUB_REPO,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    AGENT_REPOSITORY_SOURCE_DIR: process.env.AGENT_REPOSITORY_SOURCE_DIR,
    AGENT_CHECK_PROFILES_JSON: process.env.AGENT_CHECK_PROFILES_JSON
  };
  t.after(async () => {
    repo.cleanup();
    clearRunnerReadiness();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    server.close();
    await once(server, 'close');
  });

  repo.write('src/form.js', 'export const ok = true;\n');
  const sha = repo.commit('base');
  repo.run(['branch', 'feature/phase-10']);

  resetInMemoryDb();
  process.env.AGENT_REPOSITORY_IDS = REPO;
  process.env.GITHUB_OWNER = 'acme';
  process.env.GITHUB_REPO = 'permits';
  process.env.GITHUB_TOKEN = 'fake-token';
  process.env.AGENT_REPOSITORY_SOURCE_DIR = repo.dir;
  delete process.env.AGENT_CHECK_PROFILES_JSON;
  setRunnerReadiness('claude_code', { configured: true, ready: true, version: '2.1.295' });
  await setRunnerConfig(REPO, { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' });
  await setPublicationPolicy(REPO, { allowedBaseBranches: ['feature/phase-10'] });

  const unauth = await request(base, `/api/repositories/${encodeURIComponent(REPO)}/defaults`, null);
  assert.strictEqual(unauth.status, 401);
  const forbidden = await request(base, `/api/repositories/${encodeURIComponent('acme/secret')}/defaults`);
  assert.strictEqual(forbidden.status, 403);

  const result = await request(base, `/api/repositories/${encodeURIComponent(REPO)}/defaults`);
  assert.strictEqual(result.status, 200);
  assert.strictEqual(result.body.defaults.ready, true, JSON.stringify(result.body.defaults.blockers));
  assert.deepStrictEqual(result.body.defaults.blockers, []);
  assert.strictEqual(result.body.defaults.defaultRunner.runnerId, 'claude_code');
  assert.strictEqual(result.body.defaults.defaultRunner.version, '2.1.295');
  assert.strictEqual(result.body.defaults.checkProfile.id, 'node-api');
  assert.deepStrictEqual(result.body.defaults.checkProfile.checks.map(check => check.checkKey), ['tests', 'api-contract']);
  assert.deepStrictEqual(result.body.defaults.targetBranch.allowedBaseBranches, ['feature/phase-10']);
  assert.strictEqual(result.body.defaults.targetBranch.defaultBaseBranch, 'feature/phase-10');
  assert.strictEqual(result.body.defaults.baseCommit.sha, sha);
  assert.match(result.body.defaults.baseCommit.source, /feature\/phase-10/);
  assert.strictEqual(result.body.defaults.githubConfigured, true);
  assert.ok(!JSON.stringify(result.body).includes('fake-token'));

  // Missing mirror/readiness/target are explicit blockers rather than guessed defaults.
  process.env.AGENT_REPOSITORY_SOURCE_DIR = `${repo.dir}-missing`;
  setRunnerReadiness('claude_code', { configured: true, ready: false, version: '2.1.295', reason: 'CLI missing' });
  await setPublicationPolicy(REPO, { allowedBaseBranches: ['feature/phase-10'] });
  const blocked = await request(base, `/api/repositories/${encodeURIComponent(REPO)}/defaults`);
  assert.strictEqual(blocked.body.defaults.ready, false);
  assert.ok(blocked.body.defaults.blockers.some(blocker => blocker.code === 'RUNNER_NOT_READY'));
  assert.ok(blocked.body.defaults.blockers.some(blocker => blocker.code === 'BASE_COMMIT_UNAVAILABLE'));
  assert.strictEqual(blocked.body.defaults.baseCommit, null);

  // Additive title/description contract metadata drives prompt and presenter titles.
  const withTitle = assertTaskContract({
    contractVersion: 1,
    repositoryId: REPO,
    taskReference: 'permit-contact-preference',
    title: '  Add contact preference to permit response  ',
    description: 'Return contactPreference from the permit response.',
    issueReference: null,
    acceptanceCriteria: ['Response includes contactPreference'],
    approvedScope: { summary: 'Permit form logic', paths: ['src/form.js'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: sha
  });
  assert.strictEqual(withTitle.title, 'Add contact preference to permit response');
  const prompt = buildTaskPrompt({ task: withTitle });
  assert.match(prompt, /Task title: Add contact preference to permit response/);
  assert.match(prompt, /What should change:\nReturn contactPreference from the permit response\./);
  const presented = presentRun({
    id: 9,
    task_ref: 'permit-contact-preference',
    repository_id: REPO,
    attempt: 1,
    status: 'queued',
    runner_id: 'claude_code',
    runner_version: '2.1.295',
    runner_selection_source: 'repo_default',
    task_contract: withTitle,
    base_commit: sha
  });
  assert.strictEqual(presented.title, 'Add contact preference to permit response');
  assert.strictEqual(presented.description, 'Return contactPreference from the permit response.');

  assert.strictEqual(validateTaskContract({
    contractVersion: 1,
    repositoryId: REPO,
    taskReference: 'bad',
    title: 'x'.repeat(161),
    acceptanceCriteria: ['a'],
    approvedScope: { summary: 's', paths: [] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: sha
  }).ok, false);
});
