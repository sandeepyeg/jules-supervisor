import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resetInMemoryDb } from '../src/db/connection.js';
import { createTempGitRepo, writeMockCli } from './helpers/mockCli.js';
import { prepareDisposableWorkspace } from '../src/agent/workspace.js';
import { createClaudeCodeAdapter } from '../src/agent/adapters/claudeCode.js';
import { createCodexAdapter } from '../src/agent/adapters/codex.js';
import { createOpenCodeAdapter } from '../src/agent/adapters/opencode.js';
import { registerRunnerAdapter, clearRunnerAdapters } from '../src/agent/runnerAdapters.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';
import { setRunnerConfig } from '../src/agent/runnerConfig.js';
import { registerCheckProfileDefinition, clearCheckProfileDefinitions } from '../src/agent/checkProfiles.js';
import { RunWorker } from '../src/agent/runWorker.js';
import { verifyRunCandidate } from '../src/agent/verification.js';
import { launchRun, getRunDetails } from '../src/agent/runEngine.js';
import {
  approveRunReview,
  assertPublicationAllowed
} from '../src/agent/reviewGate.js';

const REPO = 'acme/permits';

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
                    permitType: { type: 'string' },
                    contactPreference: { type: 'string' }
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

function makeTask(baseSha, taskReference) {
  return {
    contractVersion: 1,
    repositoryId: REPO,
    taskReference,
    issueReference: `${REPO}#42`,
    acceptanceCriteria: ['Add contact preference field', 'Keep API contract valid'],
    approvedScope: { summary: 'Permit form and fixture', paths: ['src/form.js', 'fixtures/'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: baseSha
  };
}

test('AS-35 manual runner selection end-to-end for Claude Code, Codex and OpenCode produces same review data and gate', async (t) => {
  resetInMemoryDb();
  clearRunnerAdapters();
  clearRunnerReadiness();
  clearCheckProfileDefinitions();
  process.env.AGENT_REPOSITORY_IDS = REPO;

  const repo = createTempGitRepo('agent-supervisor-multi-runner-');
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-multi-ws-'));
  fs.chmodSync(workspaceRoot, 0o700);
  const workerHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-multi-home-'));
  fs.chmodSync(workerHome, 0o700);
  const opencodeConfigDir = path.join(workerHome, 'opencode-config');
  fs.mkdirSync(opencodeConfigDir, { recursive: true, mode: 0o700 });

  repo.write('src/form.js', 'export const permitType = "residential";\n');
  repo.write('test.js', 'process.exit(0);\n');
  repo.write('openapi.json', JSON.stringify(OPENAPI));
  repo.write(
    'fixtures/api-responses.json',
    JSON.stringify({
      responses: [{ method: 'post', path: '/permits', status: 201, body: { permitType: 'residential', contactPreference: 'email' } }]
    })
  );
  const baseSha = repo.commit('base');

  registerCheckProfileDefinition({
    id: 'node-api',
    version: 1,
    checks: [
      { checkKey: 'tests', type: 'command', required: true, command: process.execPath, args: ['test.js'] },
      { checkKey: 'api-contract', type: 'openapi', required: true, specPath: 'openapi.json', fixtures: ['fixtures/api-responses.json'] }
    ]
  });
  await setRunnerConfig(REPO, {
    enabledRunners: ['claude_code', 'codex', 'opencode'],
    defaultRunner: 'claude_code'
  });

  const targetContent = 'export const permitType = "residential";\\nexport const contactPreference = "email";\\n';
  const writeScript = `
    const fs = require('fs');
    if (process.env.GITHUB_TOKEN) { process.stderr.write('leaked'); process.exit(3); }
    fs.writeFileSync('src/form.js', '${targetContent}');
  `;
  const cliClaude = writeMockCli('multi-claude', `
    ${writeScript}
    const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
    out({ type: 'system', subtype: 'init', model: 'claude-test' });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'Added contact preference' });
  `);
  const cliCodex = writeMockCli('multi-codex', `
    const fs = require('fs');
    const args = process.argv.slice(2);
    const outFile = args[args.indexOf('--output-last-message') + 1];
    let input = '';
    process.stdin.on('data', c => { input += c; });
    process.stdin.on('end', () => {
      if (process.env.GITHUB_TOKEN) { process.stderr.write('leaked'); process.exit(3); }
      fs.writeFileSync('src/form.js', '${targetContent}');
      const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
      out({ type: 'thread.started', thread_id: 't' });
      out({ type: 'item.completed', item: { type: 'agent_message', text: 'Added contact preference' } });
      fs.writeFileSync(outFile, 'Added contact preference');
      out({ type: 'turn.completed' });
    });
  `);
  const cliOpenCode = writeMockCli('multi-opencode', `
    ${writeScript}
    const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
    out({ type: 'step_start' });
    out({ type: 'text', part: { type: 'text', text: 'Added contact preference' } });
    out({ type: 'step_finish' });
  `);

  setRunnerReadiness('claude_code', { configured: true, ready: true, version: '2.1.295' });
  setRunnerReadiness('codex', { configured: true, ready: true, version: '0.150.1' });
  setRunnerReadiness('opencode', { configured: true, ready: true, version: '2.5.1' });

  registerRunnerAdapter(createClaudeCodeAdapter({
    version: '2.1.295',
    command: cliClaude.file,
    model: 'claude-test',
    allowedTools: 'Read,Edit',
    workerHome,
    providerEnv: { ANTHROPIC_API_KEY: 'k' },
    baseEnv: { PATH: process.env.PATH, GITHUB_TOKEN: 'nope' }
  }));
  registerRunnerAdapter(createCodexAdapter({
    version: '0.150.1',
    command: cliCodex.file,
    model: 'codex-test',
    sandbox: 'workspace-write',
    workerHome,
    providerEnv: { OPENAI_API_KEY: 'k' },
    baseEnv: { PATH: process.env.PATH, GITHUB_TOKEN: 'nope' }
  }));
  registerRunnerAdapter(createOpenCodeAdapter({
    version: '2.5.1',
    command: cliOpenCode.file,
    model: 'openai/gpt-test',
    workerHome,
    providerEnv: { OPENAI_API_KEY: 'k' },
    env: { OPENCODE_CONFIG_DIR: opencodeConfigDir },
    baseEnv: { PATH: process.env.PATH, GITHUB_TOKEN: 'nope' }
  }));

  t.after(() => {
    clearRunnerAdapters();
    clearRunnerReadiness();
    clearCheckProfileDefinitions();
    delete process.env.AGENT_REPOSITORY_IDS;
    cliClaude.cleanup();
    cliCodex.cleanup();
    cliOpenCode.cleanup();
    repo.cleanup();
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
    fs.rmSync(workerHome, { recursive: true, force: true });
  });

  const worker = new RunWorker({
    workerId: 'multi-runner-worker',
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

  const results = [];
  for (const runnerId of ['claude_code', 'codex', 'opencode']) {
    const run = await launchRun({
      task: makeTask(baseSha, `multi-runner-${runnerId}`),
      runnerSelection: { runnerId }
    });
    await worker.runOnce();
    const details = await getRunDetails(run.id);
    assert.strictEqual(details.run.status, 'review_ready', `${runnerId} should be review ready`);
    assert.strictEqual(details.run.runner_id, runnerId);
    assert.strictEqual(details.run.runner_selection_source, 'manual_override');
    assert.deepStrictEqual(details.run.changed_files, ['src/form.js']);
    assert.strictEqual(details.checks.length, 2);
    assert.ok(details.checks.every(check => check.status === 'passed'));
    assert.ok(details.checks.every(check => check.candidate_patch_digest === details.run.patch_digest));
    assert.ok(details.events.some(event => event.event_type === 'run.review_ready'));
    assert.ok(details.events.some(event => event.event_type === 'publication.not_called' || event.event_type === 'run.review_ready'));

    await assert.rejects(
      () => assertPublicationAllowed(run.id),
      error => error.code === 'REVIEW_APPROVAL_REQUIRED'
    );
    const approval = await approveRunReview(run.id, { actor: 'reviewer-multi' });
    assert.strictEqual(approval.gate.passed, true);
    const allowed = await assertPublicationAllowed(run.id);
    assert.strictEqual(allowed.gate.passed, true);

    results.push({
      runnerId,
      patchDigest: details.run.patch_digest,
      changedFiles: details.run.changed_files,
      checkStatuses: details.checks.map(check => `${check.check_key}:${check.status}`).sort(),
      gateCode: allowed.gate.code
    });
  }

  assert.strictEqual(new Set(results.map(result => result.patchDigest)).size, 1, 'same patch should produce same digest across adapters');
  for (const result of results) {
    assert.deepStrictEqual(result.changedFiles, ['src/form.js']);
    assert.deepStrictEqual(result.checkStatuses, ['api-contract:passed', 'tests:passed']);
    assert.strictEqual(result.gateCode, 'ready');
  }
  assert.deepStrictEqual(results.map(result => result.runnerId), ['claude_code', 'codex', 'opencode']);
});
