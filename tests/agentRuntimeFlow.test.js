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
import { createTempGitRepo, writeMockCli } from './helpers/mockCli.js';
import { prepareDisposableWorkspace } from '../src/agent/workspace.js';
import { createClaudeCodeAdapter } from '../src/agent/adapters/claudeCode.js';
import { registerRunnerAdapter, clearRunnerAdapters } from '../src/agent/runnerAdapters.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';
import { registerCheckProfileDefinition, clearCheckProfileDefinitions } from '../src/agent/checkProfiles.js';
import { RunWorker } from '../src/agent/runWorker.js';
import { verifyRunCandidate } from '../src/agent/verification.js';

const REPO = 'acme/synthetic-permits';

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

test('AS-09–12 normal authenticated launch path executes Claude adapter and independent verification', async (t) => {
  resetInMemoryDb();
  clearRunnerAdapters();
  clearRunnerReadiness();
  clearCheckProfileDefinitions();
  process.env.AGENT_REPOSITORY_IDS = REPO;

  const repo = createTempGitRepo('agent-supervisor-runtime-repo-');
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-runtime-ws-'));
  fs.chmodSync(workspaceRoot, 0o700);
  const workerHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-runtime-home-'));
  fs.chmodSync(workerHome, 0o700);
  const server = await startServer();

  const repoFiles = {
    'src/form.js': 'export const permitType = "residential";\n',
    'test.js': 'process.stdout.write("tests passed\\n"); process.exit(0);\n',
    'openapi.json': JSON.stringify({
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
    }),
    'fixtures/api-responses.json': JSON.stringify({
      responses: [
        {
          method: 'post',
          path: '/permits',
          status: 201,
          body: { permitType: 'residential', contactPreference: 'email' }
        }
      ]
    })
  };
  for (const [file, content] of Object.entries(repoFiles)) repo.write(file, content);
  const baseSha = repo.commit('base');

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

  const cli = writeMockCli('claude-runtime', `
    const fs = require('fs');
    if (process.env.GITHUB_TOKEN || process.env.PORTAL_SECRET) { process.stderr.write('secret leaked'); process.exit(3); }
    fs.writeFileSync('src/form.js', 'export const permitType = "residential";\\nexport const contactPreference = "email";\\n');
    const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
    out({ type: 'system', subtype: 'init', model: 'claude-test' });
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Added contact preference' }, { type: 'tool_use', name: 'Edit', input: { file_path: 'src/form.js' } }] } });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'Added contact preference to the permit form', total_cost_usd: 0.01 });
  `);

  setRunnerReadiness('claude_code', { configured: true, ready: true, version: '2.1.295' });
  registerRunnerAdapter(createClaudeCodeAdapter({
    version: '2.1.295',
    command: cli.file,
    model: 'claude-test-model',
    allowedTools: 'Read,Edit',
    workerHome,
    providerEnv: { ANTHROPIC_API_KEY: 'test-key' },
    baseEnv: { PATH: process.env.PATH, GITHUB_TOKEN: 'should-not-leak', PORTAL_SECRET: 'nope' }
  }));

  t.after(async () => {
    await server.close();
    clearRunnerAdapters();
    clearRunnerReadiness();
    clearCheckProfileDefinitions();
    delete process.env.AGENT_REPOSITORY_IDS;
    cli.cleanup();
    repo.cleanup();
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
    fs.rmSync(workerHome, { recursive: true, force: true });
  });

  const api = async (urlPath, options = {}) => {
    const response = await fetch(`${server.url}${urlPath}`, {
      method: options.method || 'GET',
      headers: {
        'x-portal-key': getPortalSecret(),
        'content-type': 'application/json'
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    return { status: response.status, body: await response.json() };
  };

  const settings = await api(`/api/repositories/${encodeURIComponent(REPO)}/runner-settings`, {
    method: 'PUT',
    body: { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' }
  });
  assert.strictEqual(settings.status, 200);

  const task = {
    contractVersion: 1,
    repositoryId: REPO,
    taskReference: 'synthetic-permit-contact-preference',
    issueReference: 'acme/synthetic-permits#42',
    issueSnapshot: {
      url: 'https://github.com/acme/synthetic-permits/issues/42',
      title: 'Add contact preference to the permit form',
      body: 'Add contact preference and keep responses valid against OpenAPI.'
    },
    acceptanceCriteria: ['Add contact preference field', 'Keep response valid against OpenAPI'],
    approvedScope: { summary: 'Permit form and contract', paths: ['src/form.js', 'fixtures/'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: baseSha
  };

  const launch = await api('/api/runs', { method: 'POST', body: { task } });
  assert.strictEqual(launch.status, 201);
  const runId = launch.body.run.id;
  assert.strictEqual(launch.body.run.status, 'queued');
  assert.strictEqual(launch.body.run.runner.id, 'claude_code');

  let workspaceCreated = null;
  const worker = new RunWorker({
    workerId: 'runtime-worker',
    leaseMs: 5000,
    heartbeatIntervalMs: 50,
    workspaceFactory: run => {
      const ws = prepareDisposableWorkspace({
        sourceRepoPath: repo.dir,
        baseCommit: run.base_commit,
        workspaceRoot,
        runId: run.id,
        env: { PATH: process.env.PATH }
      });
      workspaceCreated = ws.path;
      return ws;
    },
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

  worker.start({ pollIntervalMs: 20 });
  const deadline = Date.now() + 5000;
  let finalRun = null;
  while (Date.now() < deadline) {
    const current = await api(`/api/runs/${runId}?repositoryId=${encodeURIComponent(REPO)}`);
    if (current.body.run.status === 'review_ready' || current.body.run.status === 'blocked' || current.body.run.status === 'failed') {
      finalRun = current.body.run;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  await worker.stop();

  assert.ok(finalRun, 'run should reach a reviewable/terminal state from the normal launch path');
  assert.strictEqual(finalRun.status, 'review_ready');
  assert.strictEqual(finalRun.runner.id, 'claude_code');
  assert.strictEqual(finalRun.runner.version, '2.1.295');
  assert.strictEqual(finalRun.runner.selectionSource, 'repo_default');
  assert.ok(finalRun.patchDigest.startsWith('sha256:'));
  assert.deepStrictEqual(finalRun.changedFiles, ['src/form.js']);
  assert.strictEqual(finalRun.checks.length, 2);
  assert.ok(finalRun.checks.every(check => check.status === 'passed'));
  assert.ok(finalRun.checks.every(check => check.candidatePatchDigest === finalRun.patchDigest));
  assert.ok(workspaceCreated && !fs.existsSync(workspaceCreated), 'disposable runner workspace is cleaned up');

  const events = await api(`/api/runs/${runId}/events?limit=100&repositoryId=${encodeURIComponent(REPO)}`);
  const eventTypes = events.body.events.map(event => event.type);
  for (const expected of ['run.created', 'run.queued', 'run.running', 'runner.started', 'runner.message', 'runner.file_change', 'runner.result', 'check.result', 'run.review_ready']) {
    assert.ok(eventTypes.includes(expected), `expected event ${expected}`);
  }
  const createdEvent = events.body.events.find(event => event.type === 'run.created');
  assert.strictEqual(createdEvent.payload.runnerId, 'claude_code');
  assert.strictEqual(inMemoryDb.agent_runs.length, 1);
});
