import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { inMemoryDb, resetInMemoryDb } from '../src/db/connection.js';
import * as queries from '../src/db/queries.js';
import { startReadyTasks, resetLaunchThrottlesForTests } from '../src/core/taskManager.js';
import { launchRun } from '../src/agent/runEngine.js';
import { setRunnerConfig } from '../src/agent/runnerConfig.js';
import { setRunnerReadiness, clearRunnerReadiness } from '../src/agent/runnerRegistry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function makeTask(repositoryId = 'acme/permits', taskReference = 'cutover-task') {
  return {
    contractVersion: 1,
    repositoryId,
    taskReference,
    issueReference: null,
    acceptanceCriteria: ['Keep migration additive'],
    approvedScope: { summary: 'Schema check', paths: ['src/db/schema.sql'] },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4'
  };
}

test('AS-05, AS-27 additive migrations preserve legacy tables/IDs and offer cutover guardrails', async (t) => {
  const schema = fs.readFileSync(path.join(root, 'src/db/schema.sql'), 'utf8');
  const productionSchema = fs.readFileSync(path.join(root, 'scripts/schema.sql'), 'utf8');

  await t.test('schema includes new Agent Supervisor tables and preserves legacy Jules tables', () => {
    for (const text of [schema, productionSchema]) {
      for (const legacy of ['epics', 'phases', 'tasks', 'qa_log', 'telegram_pending', 'jules_session_id']) {
        assert.ok(text.includes(legacy), `expected legacy schema detail: ${legacy}`);
      }
      for (const table of [
        'agent_runs',
        'agent_run_events',
        'agent_check_results',
        'agent_review_approvals',
        'agent_publications',
        'repository_runner_configs',
        'repository_policies'
      ]) {
        assert.ok(text.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `expected additive table: ${table}`);
      }
      assert.ok(!/\bDROP\s+TABLE\b/i.test(text), 'migration must not drop tables');
      assert.ok(!/\bTRUNCATE\b/i.test(text), 'migration must not truncate tables');
      assert.ok(!/\bDELETE\s+FROM\b/i.test(text), 'migration must not delete historical rows');
    }
  });

  await t.test('legacy task with Jules session remains untouched when new agent runs are created', async () => {
    resetInMemoryDb();
    process.env.AGENT_REPOSITORY_IDS = 'acme/permits';
    clearRunnerReadiness();
    setRunnerReadiness('claude_code', { configured: true, ready: true, version: 'fake-1' });
    await setRunnerConfig('acme/permits', { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' });
    try {
      inMemoryDb.tasks.push({
        id: 900,
        phase_id: 1,
        title: 'Legacy Jules task',
        description: 'Keep me',
        status: 'running',
        jules_session_id: 'sessions/legacy-123',
        created_at: new Date()
      });
      await launchRun({ task: makeTask() });
      const legacy = inMemoryDb.tasks.find(task => task.id === 900);
      assert.strictEqual(legacy.jules_session_id, 'sessions/legacy-123');
      assert.strictEqual(legacy.status, 'running');
      assert.strictEqual(inMemoryDb.agent_runs.length, 1);
    } finally {
      clearRunnerReadiness();
      delete process.env.AGENT_REPOSITORY_IDS;
    }
  });

  await t.test('AGENT_LEGACY_JULES_ENABLED=false freezes legacy launches without touching queued tasks', async () => {
    resetInMemoryDb();
    resetLaunchThrottlesForTests();
    const phaseId = await queries.createPhase({
      title: 'Legacy Cutover Phase',
      status: 'active',
      phase_branch: 'feature/phase-cutover',
      main_branch: 'feature/epic'
    });
    inMemoryDb.tasks.push({
      id: 901,
      phase_id: phaseId,
      title: 'Queued legacy task',
      description: 'Should not launch',
      status: 'queued',
      sort_order: 0,
      depends_on: JSON.stringify([]),
      jules_session_id: null,
      jules_launched_at: null,
      created_at: new Date(),
      updated_at: new Date()
    });
    let fetchCalled = false;
    globalThis.__mockFetch = async () => {
      fetchCalled = true;
      return { ok: true, json: async () => ({}) };
    };
    process.env.AGENT_LEGACY_JULES_ENABLED = 'false';
    try {
      const started = await startReadyTasks(phaseId, 'feature/phase-cutover');
      assert.strictEqual(started, 0);
      assert.strictEqual(fetchCalled, false);
      const task = inMemoryDb.tasks.find(item => item.id === 901);
      assert.strictEqual(task.status, 'queued');
      assert.strictEqual(task.jules_session_id, null);
    } finally {
      delete process.env.AGENT_LEGACY_JULES_ENABLED;
      delete globalThis.__mockFetch;
    }
  });
});
