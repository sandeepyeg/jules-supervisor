import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import { pool, resetInMemoryDb } from '../src/db/connection.js';
import * as queries from '../src/db/queries.js';
import * as config from '../src/core/config.js';
import { branchesMatch, isProtectedBranch } from '../src/core/branchPolicy.js';
import * as github from '../src/services/github.js';
import * as prReviewer from '../src/core/prReviewer.js';
import * as poller from '../src/core/poller.js';
import * as sessionHandler from '../src/core/sessionHandler.js';
import tasksRouter from '../src/api/tasks.js';
import { getPortalSecret } from '../src/api/auth.js';
import { bot } from '../src/services/telegram.js';
import { getPRChecks } from '../src/services/github.js';
import { safeFetch } from '../src/services/safeFetch.js';

const CONFIG_KEYS = [
  'TASK_AUTO_MERGE_TO_PHASE_BRANCH',
  'NEVER_MERGE_TO_MAIN',
  'HUMAN_APPROVAL_REQUIRED_FOR_MAIN',
  'BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH',
  'AUTO_MERGE_WITH_NOTES',
  'CREATE_FINAL_DRAFT_PR'
];

function withEnv(values, fn) {
  const saved = {};
  for (const key of Object.keys(values)) {
    saved[key] = process.env[key];
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      config.reloadConfig();
    });
}

function makePr(overrides = {}) {
  return {
    number: 7,
    title: 'Test PR',
    html_url: 'https://github.com/owner/repo/pull/7',
    base: { ref: 'feature/phase-1' },
    head: { ref: 'feature/task-1', sha: 'reviewed-sha-1' },
    state: 'open',
    merged: false,
    mergeable: true,
    ...overrides
  };
}

function installGithubMock(handler) {
  const requests = [];
  globalThis.__mockFetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = (options.method || 'GET').toUpperCase();
    const request = {
      url: String(url),
      path: parsed.pathname + parsed.search,
      method,
      body: options.body ? JSON.parse(options.body) : null
    };
    requests.push(request);
    return handler(request, parsed);
  };
  return requests;
}

function response(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : status === 201 ? 'Created' : status === 403 ? 'Forbidden' : status === 502 ? 'Bad Gateway' : 'Error',
    json: async () => data,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data ?? ''))
  };
}

test('R1.1 shared branch helper compares exact case-sensitive branch identity', () => {
  assert.strictEqual(branchesMatch('feature/phase-1', 'feature/Phase-1'), false);
  assert.strictEqual(branchesMatch('feature/Phase-1', 'feature/phase-1'), false);
  assert.strictEqual(branchesMatch('feature/phase-1', 'feature/phase-1'), true);
  assert.strictEqual(branchesMatch('', ''), false);
  assert.strictEqual(branchesMatch(null, 'feature/phase-1'), false);
  assert.strictEqual(branchesMatch('feature/phase-1 ', 'feature/phase-1'), false);
  // Protected classification remains case-insensitive while identity is exact.
  for (const name of ['main', 'MAIN', 'Master', 'DeVeLoP', ' develop ']) {
    assert.strictEqual(isProtectedBranch(name), true, name);
  }
  assert.strictEqual(isProtectedBranch('feature/main'), false);
});

test('S1 mandatory safety configuration ignores permissive legacy flags', async () => {
  const saved = {};
  for (const key of CONFIG_KEYS) saved[key] = process.env[key];
  try {
    for (const key of CONFIG_KEYS) delete process.env[key];
    config.reloadConfig();
    assert.strictEqual(config.TASK_AUTO_MERGE_TO_PHASE_BRANCH, false);
    assert.strictEqual(config.NEVER_MERGE_TO_MAIN, true);
    assert.strictEqual(config.HUMAN_APPROVAL_REQUIRED_FOR_MAIN, true);
    assert.strictEqual(config.BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH, true);
    assert.strictEqual(config.AUTO_MERGE_WITH_NOTES, false);
    assert.strictEqual(config.CREATE_FINAL_DRAFT_PR, false);

    process.env.TASK_AUTO_MERGE_TO_PHASE_BRANCH = 'true';
    process.env.NEVER_MERGE_TO_MAIN = 'false';
    process.env.HUMAN_APPROVAL_REQUIRED_FOR_MAIN = 'false';
    process.env.BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH = 'false';
    process.env.AUTO_MERGE_WITH_NOTES = 'true';
    process.env.CREATE_FINAL_DRAFT_PR = 'true';
    config.reloadConfig();
    assert.strictEqual(config.TASK_AUTO_MERGE_TO_PHASE_BRANCH, true);
    assert.strictEqual(config.NEVER_MERGE_TO_MAIN, true);
    assert.strictEqual(config.HUMAN_APPROVAL_REQUIRED_FOR_MAIN, true);
    assert.strictEqual(config.BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH, true);
    assert.strictEqual(config.AUTO_MERGE_WITH_NOTES, false);
    assert.strictEqual(config.CREATE_FINAL_DRAFT_PR, false);

    process.env.TASK_AUTO_MERGE_TO_PHASE_BRANCH = 'false';
    config.reloadConfig();
    assert.strictEqual(config.TASK_AUTO_MERGE_TO_PHASE_BRANCH, false);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    config.reloadConfig();
  }
});

test('S3 mergePR requires explicit non-protected target, reviewed head SHA and confirmed success', async () => {
  try {
    // Rejected before any HTTP call.
    let requests = installGithubMock(() => {
      throw new Error('should not be called');
    });
    for (const protectedBase of ['main', 'master', 'develop', 'MAIN', 'Master', 'DeVeLoP']) {
      await assert.rejects(
        () => github.mergePR(7, 'title', protectedBase, 'reviewed-sha-1'),
        /blocked|forbidden/i
      );
    }
    await assert.rejects(() => github.mergePR(7, 'title', '', 'reviewed-sha-1'), /blocked/i);
    await assert.rejects(() => github.mergePR(7, 'title', 'feature/phase-1', ''), /head SHA/i);
    assert.strictEqual(requests.length, 0);

    // Fresh PR metadata protects against mismatched base/changed head.
    let prState = makePr();
    requests = installGithubMock((req) => {
      if (req.method === 'GET' && req.path.includes('/pulls/7')) return response(200, prState);
      if (req.method === 'PUT' && req.path.includes('/pulls/7/merge')) {
        return response(200, { merged: true, sha: 'merge-sha' });
      }
      return response(404, { message: 'not found' });
    });
    await assert.rejects(
      () => github.mergePR(7, 'title', 'feature/phase-2', 'reviewed-sha-1'),
      /does not match expected branch/
    );
    assert.ok(!requests.some(r => r.method === 'PUT'));

    // Case-only target difference is a different Git ref and must reject before PUT.
    prState = makePr({ base: { ref: 'feature/Phase-1' } });
    await assert.rejects(
      () => github.mergePR(7, 'title', 'feature/phase-1', 'reviewed-sha-1'),
      /does not match expected branch/
    );
    assert.ok(!requests.some(r => r.method === 'PUT'));

    prState = makePr({ base: { ref: 'main' } });
    await assert.rejects(
      () => github.mergePR(7, 'title', 'feature/phase-1', 'reviewed-sha-1'),
      /protected or missing branch|forbidden/i
    );
    assert.ok(!requests.some(r => r.method === 'PUT'));

    prState = makePr({ head: { ref: 'feature/task-1', sha: 'changed-sha-2' } });
    await assert.rejects(
      () => github.mergePR(7, 'title', 'feature/phase-1', 'reviewed-sha-1'),
      /head changed from reviewed/
    );
    assert.ok(!requests.some(r => r.method === 'PUT'));

    prState = makePr({ state: 'closed' });
    await assert.rejects(
      () => github.mergePR(7, 'title', 'feature/phase-1', 'reviewed-sha-1'),
      /not open for merge/
    );
    assert.ok(!requests.some(r => r.method === 'PUT'));

    // 2xx response that does not confirm merged:true is not a successful merge.
    prState = makePr();
    requests = installGithubMock((req) => {
      if (req.method === 'GET' && req.path.includes('/pulls/7')) return response(200, prState);
      if (req.method === 'PUT' && req.path.includes('/pulls/7/merge')) {
        return response(200, { merged: false, message: 'not merged' });
      }
      return response(404, { message: 'not found' });
    });
    await assert.rejects(
      () => github.mergePR(7, 'title', 'feature/phase-1', 'reviewed-sha-1'),
      /not confirmed/
    );

    // Valid low-risk phase-branch merge succeeds and pins the reviewed SHA.
    requests = installGithubMock((req) => {
      if (req.method === 'GET' && req.path.includes('/pulls/7')) return response(200, prState);
      if (req.method === 'PUT' && req.path.includes('/pulls/7/merge')) {
        return response(200, { merged: true, sha: 'merge-sha', message: 'Pull Request successfully merged' });
      }
      return response(404, { message: 'not found' });
    });
    const merged = await github.mergePR(7, 'title', 'feature/phase-1', 'reviewed-sha-1');
    assert.strictEqual(merged.merged, true);
    const puts = requests.filter(r => r.method === 'PUT' && r.path.includes('/pulls/7/merge'));
    assert.strictEqual(puts.length, 1, 'valid merge writes exactly once');
    const put = puts[0];
    assert.strictEqual(put.body.merge_method, 'squash');
    assert.strictEqual(put.body.sha, 'reviewed-sha-1');
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('S3 mergeBranch blocks every protected branch unconditionally and supports explicit non-protected helper use', async () => {
  try {
    let requests = installGithubMock(() => {
      throw new Error('should not be called');
    });
    for (const [head, base] of [
      ['feature/phase-1', 'main'],
      ['feature/phase-1', 'master'],
      ['feature/phase-1', 'develop'],
      ['feature/phase-1', 'MAIN'],
      ['feature/phase-1', 'Master'],
      ['feature/phase-1', 'DeVeLoP'],
      ['main', 'feature/phase-1'],
      ['MAIN', 'feature/phase-1']
    ]) {
      await assert.rejects(
        () => github.mergeBranch(head, base, 'blocked'),
        /protected branch/i
      );
    }
    await assert.rejects(() => github.mergeBranch('', 'feature/phase-1'), /non-empty/);
    assert.strictEqual(requests.length, 0);

    installGithubMock((req) => {
      if (req.method === 'POST' && req.path.endsWith('/merges')) {
        return response(201, { sha: 'branch-merge-sha', merged: true });
      }
      return response(404, { message: 'not found' });
    });
    const merged = await github.mergeBranch('feature/phase-1', 'feature/epic-1', 'explicit merge');
    assert.strictEqual(merged.merged, true);

    installGithubMock((req) => {
      if (req.method === 'POST' && req.path.endsWith('/merges')) {
        return response(201, { merged: false });
      }
      return response(404, { message: 'not found' });
    });
    await assert.rejects(
      () => github.mergeBranch('feature/phase-1', 'feature/epic-1', 'explicit merge'),
      /not confirmed/
    );
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('S2 getPRChecks requires complete affirmative evidence and classifies failures conservatively', async () => {
  const cases = [
    {
      name: 'status success is passing',
      status: { ok: true, data: { state: 'success', total_count: 1 } },
      runs: { ok: true, data: { total_count: 0, check_runs: [] } },
      expected: 'passing'
    },
    {
      name: 'check run success is passing',
      status: { ok: true, data: { state: 'pending', total_count: 0 } },
      runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success' }] } },
      expected: 'passing'
    },
    {
      name: 'success plus skipped is passing',
      status: { ok: true, data: { state: 'pending', total_count: 0 } },
      runs: { ok: true, data: { total_count: 2, check_runs: [
        { status: 'completed', conclusion: 'success' },
        { status: 'completed', conclusion: 'skipped' }
      ] } },
      expected: 'passing'
    },
    { name: 'no CI evidence is unknown', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 0, check_runs: [] } }, expected: 'unknown' },
    { name: 'only neutral/skipped is unknown', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'skipped' }] } }, expected: 'unknown' },
    { name: 'status pending is failing', status: { ok: true, data: { state: 'pending', total_count: 1 } }, runs: { ok: true, data: { total_count: 0, check_runs: [] } }, expected: 'failing' },
    { name: 'status error is failing', status: { ok: true, data: { state: 'error', total_count: 1 } }, runs: { ok: true, data: { total_count: 0, check_runs: [] } }, expected: 'failing' },
    { name: 'failed request on status channel blocks even if checks pass', status: { ok: false, status: 403, data: {} }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success' }] } }, expected: 'unknown' },
    { name: 'failed request on check-run channel blocks even if status passes', status: { ok: true, data: { state: 'success', total_count: 1 } }, runs: { ok: false, status: 403, data: {} }, expected: 'unknown' },
    { name: 'cancelled check is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'cancelled' }] } }, expected: 'failing' },
    { name: 'stale check is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'stale' }] } }, expected: 'failing' },
    { name: 'startup_failure check is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'startup_failure' }] } }, expected: 'failing' },
    { name: 'timed_out check is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'timed_out' }] } }, expected: 'failing' },
    { name: 'action_required check is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'action_required' }] } }, expected: 'failing' },
    { name: 'completed null conclusion is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: null }] } }, expected: 'failing' },
    { name: 'unknown conclusion is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'mystery' }] } }, expected: 'failing' },
    { name: 'pending check is failing', status: { ok: true, data: { state: 'pending', total_count: 0 } }, runs: { ok: true, data: { total_count: 1, check_runs: [{ status: 'in_progress', conclusion: null }] } }, expected: 'failing' },
    {
      name: 'incomplete pagination fails closed',
      status: { ok: true, data: { state: 'pending', total_count: 0 } },
      runs: { ok: true, data: { total_count: 101, check_runs: Array.from({ length: 100 }, () => ({ status: 'completed', conclusion: 'success' })) } },
      expected: 'unknown'
    }
  ];

  try {
    for (const scenario of cases) {
      globalThis.__mockFetch = async (url) => {
        const text = String(url);
        if (/\/pulls\/\d+$/.test(new URL(text).pathname)) {
          return response(200, makePr({ head: { ref: 'feature/task-1', sha: 'sha-checks' } }));
        }
        if (text.includes('/commits/sha-checks/status')) {
          return scenario.status.ok
            ? response(scenario.status.status || 200, scenario.status.data)
            : response(scenario.status.status, scenario.status.data);
        }
        if (text.includes('/commits/sha-checks/check-runs')) {
          const page = Number(new URL(text).searchParams.get('page') || '1');
          if (!scenario.runs.ok) return response(scenario.runs.status, scenario.runs.data);
          if (scenario.name === 'incomplete pagination fails closed' && page > 1) {
            return response(200, { total_count: 101, check_runs: [] });
          }
          return response(scenario.runs.status || 200, scenario.runs.data);
        }
        return response(404, { message: 'not found' });
      };
      const actual = await getPRChecks(7);
      assert.strictEqual(actual, scenario.expected, scenario.name);
    }
  } finally {
    delete globalThis.__mockFetch;
  }
});

async function setupLegacyReviewTask() {
  resetInMemoryDb();
  const [phaseRes] = await pool.query(
    'INSERT INTO phases (title, description, status, phase_branch, main_branch) VALUES (?, ?, ?, ?, ?)',
    ['Merge Safety Phase', 'Safety regression phase', 'active', 'feature/phase-1', 'main']
  );
  const [taskRes] = await pool.query(
    'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    [phaseRes.insertId, 'Low-risk utility task', 'Implement helper', 'ai_assisted', 'pr_open', 1]
  );
  await queries.updateTaskStatus(taskRes.insertId, 'pr_open', {
    pr_number: 7,
    pr_url: 'https://github.com/owner/repo/pull/7',
    jules_session_id: 'session_safety_policy_test',
    pr_revision_count: 0,
    last_reviewed_sha: null,
    last_review_verdict: null
  });
  return { phaseId: phaseRes.insertId, taskId: taskRes.insertId };
}

function installReviewMock({
  baseBranch = 'feature/phase-1',
  filenames = ['src/util/math.js'],
  aiApproved = true,
  aiRisk = 'low',
  aiBlocking = [],
  checks = { state: 'success', total_count: 1 },
  checkRuns = { total_count: 0, check_runs: [] },
  mergeResponse = { ok: true, status: 200, data: { merged: true, sha: 'merge-sha' } },
  changedHeadOnGet = 0
}) {
  const state = {
    requests: [],
    julesMessages: [],
    telegramMessages: [],
    getCount: 0
  };
  const prBase = makePr({
    base: { ref: baseBranch },
    head: { ref: 'feature/task-1', sha: 'reviewed-sha-1' }
  });
  globalThis.__mockFetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname + parsed.search;
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : null;
    state.requests.push({ method, path, body });

    if (path.includes('/pulls/7/files')) {
      return response(200, filenames.map(filename => ({ filename, additions: 2, deletions: 0 })));
    }
    if (path.includes('/pulls/7') && String(options.headers?.Accept || '').includes('diff')) {
      return { ...response(200, {}), text: async () => 'diff --git a/file b/file\n+export const value = 1;\n' };
    }
    if (method === 'GET' && /\/pulls\/7$/.test(path)) {
      state.getCount += 1;
      const sha = changedHeadOnGet > 0 && state.getCount >= changedHeadOnGet ? 'changed-sha-2' : 'reviewed-sha-1';
      return response(200, { ...prBase, head: { ...prBase.head, sha } });
    }
    if (method === 'POST' && path.includes('/pulls/7/reviews')) {
      return response(200, {});
    }
    if (method === 'POST' && path.includes('/issues/7/comments')) {
      return response(201, {});
    }
    if (path.includes('/commits/reviewed-sha-1/status')) {
      return response(200, checks);
    }
    if (path.includes('/commits/reviewed-sha-1/check-runs')) {
      return response(200, checkRuns);
    }
    if (method === 'GET' && path.includes('/pulls?state=open')) {
      return response(200, []);
    }
    if (method === 'PUT' && /\/pulls\/7\/merge$/.test(path)) {
      return response(mergeResponse.status || 200, mergeResponse.data);
    }
    const normalizedUrl = String(url).toLowerCase();
    if (normalizedUrl.includes('generativelanguage.googleapis.com') || normalizedUrl.includes('openrouter.ai')) {
      return response(200, {
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                approved: aiApproved,
                riskLevel: aiRisk,
                summary: 'Synthetic review summary',
                missingRequirements: [],
                filesReviewed: filenames,
                testEvidence: 'Synthetic tests verified',
                blockingIssues: aiBlocking,
                advisoryNotes: [],
                followUpInstructions: ''
              })
            }]
          }
        }]
      });
    }
    if (normalizedUrl.includes('jules.googleapis.com') && normalizedUrl.includes(':sendmessage')) {
      state.julesMessages.push(body.prompt);
      return response(200, {});
    }
    return response(404, { message: `unhandled ${method} ${path}` });
  };
  return state;
}

async function withMockedTelegram(fn) {
  const original = bot.sendMessage;
  const messages = [];
  bot.sendMessage = async (chatId, text) => {
    messages.push(text);
    return { message_id: messages.length };
  };
  try {
    return await fn(messages);
  } finally {
    bot.sendMessage = original;
  }
}

test('R1.3 reviewer blocks a case-only wrong phase target with no writes or downstream release', async () => {
  try {
    await withEnv({
      TASK_AUTO_MERGE_TO_PHASE_BRANCH: 'true',
      BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH: 'false'
    }, async () => {
      config.reloadConfig();
      await withMockedTelegram(async () => {
        const { phaseId, taskId } = await setupLegacyReviewTask();
        const [depRes] = await pool.query(
          'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order, depends_on) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [phaseId, 'Dependent after review', 'Must stay queued', 'ai_assisted', 'queued', 2, JSON.stringify([taskId])]
        );
        const mock = installReviewMock({
          baseBranch: 'feature/Phase-1',
          filenames: ['src/util/math.js']
        });
        const task = await queries.getTask(taskId);
        const result = await prReviewer.reviewAndMerge(task);

        assert.strictEqual(result.merged, false);
        assert.strictEqual(result.blocked, true);
        assert.ok(!mock.requests.some(r => r.method === 'PUT' && r.path.includes('/merge')), 'no merge write');
        assert.ok(!mock.requests.some(r => r.method === 'POST' && r.path.includes('/pulls/7/reviews')), 'no approval write');
        assert.ok(mock.julesMessages.some(message => message.includes('Retarget the PR to feature/phase-1')));
        const updated = await queries.getTask(taskId);
        assert.strictEqual(updated.status, 'pr_open');
        assert.notStrictEqual(updated.status, 'merged');
        const dependent = await queries.getTask(depRes.insertId);
        assert.strictEqual(dependent.status, 'queued');
        poller.stopPoller(phaseId);
      });
    });
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('R1.5 manual mark-merged rejects a case-different phase target without merged state or dependent launch', async () => {
  resetInMemoryDb();
  const [phaseRes] = await pool.query(
    'INSERT INTO phases (title, description, status, phase_branch, main_branch) VALUES (?, ?, ?, ?, ?)',
    ['Manual R1 Phase', 'Manual target check', 'active', 'feature/phase-1', 'main']
  );
  const phaseId = phaseRes.insertId;
  const [taskRes] = await pool.query(
    'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    [phaseId, 'Manual merge task', 'Manual merged check', 'ai_assisted', 'pr_open', 1]
  );
  const taskId = taskRes.insertId;
  const [depRes] = await pool.query(
    'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order, depends_on) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [phaseId, 'Manual dependent', 'Must remain queued', 'ai_assisted', 'queued', 2, JSON.stringify([taskId])]
  );
  await queries.updateTaskStatus(taskId, 'pr_open', {
    pr_number: 7,
    pr_url: 'https://github.com/owner/repo/pull/7',
    jules_session_id: 'session_manual_r1'
  });
  installGithubMock((req) => {
    if (req.method === 'GET' && /\/pulls\/7$/.test(req.path)) {
      return response(200, makePr({
        base: { ref: 'feature/Phase-1' },
        state: 'closed',
        merged: true
      }));
    }
    return response(404, { message: `unhandled ${req.method} ${req.path}` });
  });
  try {
    const req = {
      method: 'POST',
      url: `/${taskId}/mark-merged`,
      params: { id: String(taskId) },
      headers: { 'x-portal-key': getPortalSecret() }
    };
    let responseStatus = 200;
    let responseBody = null;
    const res = {
      status(code) { responseStatus = code; return this; },
      json(data) { responseBody = data; return this; }
    };
    await new Promise((resolve) => {
      const originalJson = res.json;
      res.json = (data) => {
        originalJson.call(res, data);
        resolve();
        return res;
      };
      tasksRouter(req, res, () => resolve());
    });
    assert.strictEqual(responseStatus, 400);
    assert.match(responseBody.error, /feature\/phase-1/);
    const updated = await queries.getTask(taskId);
    assert.strictEqual(updated.status, 'pr_open');
    assert.notStrictEqual(updated.status, 'merged');
    assert.strictEqual((await queries.getTask(depRes.insertId)).status, 'queued');
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('R1.6 mixed-case protected names stay blocked under permissive legacy env values', async () => {
  try {
    await withEnv({
      NEVER_MERGE_TO_MAIN: 'false',
      HUMAN_APPROVAL_REQUIRED_FOR_MAIN: 'false',
      BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH: 'false',
      TASK_AUTO_MERGE_TO_PHASE_BRANCH: 'true'
    }, async () => {
      config.reloadConfig();
      const requests = installGithubMock(() => {
        throw new Error('should not be called');
      });
      for (const protectedName of ['MaIn', 'MASTER', 'DeVeLoP']) {
        assert.strictEqual(isProtectedBranch(protectedName), true);
        await assert.rejects(
          () => github.mergePR(7, 'title', protectedName, 'reviewed-sha-1'),
          /blocked/i
        );
        await assert.rejects(
          () => github.mergeBranch('feature/phase-1', protectedName, 'blocked'),
          /protected branch/i
        );
      }
      assert.strictEqual(requests.length, 0, 'protected mixed-case names must produce no GitHub calls');
    });
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('R1.7 exact matching low-risk phase merge with affirmative CI succeeds once with SHA precondition', async () => {
  try {
    await withEnv({
      TASK_AUTO_MERGE_TO_PHASE_BRANCH: 'true',
      BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH: 'false'
    }, async () => {
      config.reloadConfig();
      await withMockedTelegram(async () => {
        const { phaseId, taskId } = await setupLegacyReviewTask();
        const mock = installReviewMock({
          baseBranch: 'feature/phase-1',
          filenames: ['src/util/math.js']
        });
        const task = await queries.getTask(taskId);
        const result = await prReviewer.reviewAndMerge(task);
        assert.strictEqual(result.merged, true);
        const puts = mock.requests.filter(r => r.method === 'PUT' && r.path.includes('/pulls/7/merge'));
        assert.strictEqual(puts.length, 1);
        assert.strictEqual(puts[0].body.sha, 'reviewed-sha-1');
        assert.strictEqual((await queries.getTask(taskId)).status, 'merged');
        poller.stopPoller(phaseId);
      });
    });
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('S2/M1 matrix: high-risk, ordinary-looking-with-high-AI-risk, and unknown CI never auto-merge', async () => {
  try {
    await withEnv({
      TASK_AUTO_MERGE_TO_PHASE_BRANCH: 'true',
      BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH: 'false',
      AUTO_MERGE_WITH_NOTES: 'true'
    }, async () => {
      config.reloadConfig();
      await withMockedTelegram(async () => {
        const scenarios = [
          {
            name: 'high-risk path, AI says low risk',
            filenames: ['src/core/auth.js'],
            aiRisk: 'low',
            checks: { state: 'success', total_count: 1 },
            checkRuns: { total_count: 0, check_runs: [] },
            expectedEscalated: true,
            expectedStatus: 'pr_open'
          },
          {
            name: 'ordinary path, AI flags high risk',
            filenames: ['src/util/math.js'],
            aiRisk: 'high',
            checks: { state: 'success', total_count: 1 },
            checkRuns: { total_count: 0, check_runs: [] },
            expectedEscalated: true,
            expectedStatus: 'pr_open'
          },
          {
            name: 'unknown/no CI evidence blocks automation',
            filenames: ['src/util/math.js'],
            aiRisk: 'low',
            checks: { state: 'pending', total_count: 0 },
            checkRuns: { total_count: 0, check_runs: [] },
            expectedEscalated: false,
            expectedStatus: 'pr_open'
          },
          {
            name: 'pending CI blocks automation',
            filenames: ['src/util/math.js'],
            aiRisk: 'low',
            checks: { state: 'pending', total_count: 1 },
            checkRuns: { total_count: 0, check_runs: [] },
            expectedEscalated: undefined,
            expectedStatus: 'running'
          }
        ];
        for (const scenario of scenarios) {
          const { phaseId, taskId } = await setupLegacyReviewTask();
          const mock = installReviewMock({
            filenames: scenario.filenames,
            aiRisk: scenario.aiRisk,
            checks: scenario.checks,
            checkRuns: scenario.checkRuns
          });
          const task = await queries.getTask(taskId);
          const result = await prReviewer.reviewAndMerge(task);
          assert.strictEqual(result.merged, false, scenario.name);
          assert.ok(!mock.requests.some(r => r.method === 'PUT' && r.path.includes('/merge')), `${scenario.name}: no merge write`);
          const updated = await queries.getTask(taskId);
          assert.strictEqual(updated.status, scenario.expectedStatus, scenario.name);
          assert.notStrictEqual(updated.status, 'merged', scenario.name);
          if (scenario.expectedEscalated !== undefined) {
            assert.strictEqual(updated.escalated, scenario.expectedEscalated, scenario.name);
          }
          poller.stopPoller(phaseId);
        }
      });
    });
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('S3 reviewer merge response ambiguity and changed head do not mark task merged', async () => {
  try {
    await withEnv({
      TASK_AUTO_MERGE_TO_PHASE_BRANCH: 'true',
      BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH: 'false'
    }, async () => {
      config.reloadConfig();
      await withMockedTelegram(async () => {
        {
          const { phaseId, taskId } = await setupLegacyReviewTask();
          const mock = installReviewMock({
            mergeResponse: { ok: true, status: 200, data: { merged: false, message: 'not merged' } }
          });
          const task = await queries.getTask(taskId);
          await assert.rejects(() => prReviewer.reviewAndMerge(task), /not confirmed/i);
          assert.ok(!mock.requests.some(r => r.method === 'PUT' && r.path.includes('/merge') && r.body?.merged === true));
          const updated = await queries.getTask(taskId);
          assert.notStrictEqual(updated.status, 'merged');
          assert.strictEqual(updated.status, 'pr_open');
          poller.stopPoller(phaseId);
        }
        {
          const { phaseId, taskId } = await setupLegacyReviewTask();
          const mock = installReviewMock({ changedHeadOnGet: 3 });
          const task = await queries.getTask(taskId);
          await assert.rejects(() => prReviewer.reviewAndMerge(task), /head changed from reviewed/i);
          assert.ok(!mock.requests.some(r => r.method === 'PUT' && r.path.includes('/merge')));
          const updated = await queries.getTask(taskId);
          assert.strictEqual(updated.status, 'pr_open');
          poller.stopPoller(phaseId);
        }
      });
    });
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('S3 reconciliation only marks a task merged for the validated phase branch and never releases dependents on protected targets', async () => {
  try {
    resetInMemoryDb();
    const [phaseRes] = await pool.query(
      'INSERT INTO phases (title, description, status, phase_branch, main_branch) VALUES (?, ?, ?, ?, ?)',
      ['Reconcile Safety Phase', 'Reconciliation test', 'active', 'feature/phase-1', 'main']
    );
    const phaseId = phaseRes.insertId;
    const [taskRes] = await pool.query(
      'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      [phaseId, 'Merged PR task', 'Check reconciliation', 'ai_assisted', 'pr_open', 1]
    );
    const taskId = taskRes.insertId;
    const [dependentRes] = await pool.query(
      'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order, depends_on) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [phaseId, 'Dependent task', 'Waits for parent', 'ai_assisted', 'queued', 2, JSON.stringify([taskId])]
    );
    const dependentId = dependentRes.insertId;
    await queries.updateTaskStatus(taskId, 'pr_open', {
      pr_number: 7,
      pr_url: 'https://github.com/owner/repo/pull/7',
      jules_session_id: 'session_reconcile_test'
    });

    let prBase = 'main';
    installGithubMock((req) => {
      if (req.method === 'GET' && /\/pulls\/7$/.test(req.path)) {
        return response(200, makePr({ base: { ref: prBase }, state: 'closed', merged: true }));
      }
      return response(404, { message: `unhandled ${req.method} ${req.path}` });
    });

    await withMockedTelegram(async () => {
      await sessionHandler.handleSession(await queries.getTask(taskId));
      let updated = await queries.getTask(taskId);
      assert.strictEqual(updated.status, 'pr_open', 'PR merged into main must not mark task merged');
      assert.match(updated.last_review_feedback || '', /does not match valid phase branch/);
      assert.strictEqual((await queries.getTask(dependentId)).status, 'queued');

      prBase = 'feature/Phase-1';
      await sessionHandler.handleSession(await queries.getTask(taskId));
      updated = await queries.getTask(taskId);
      assert.strictEqual(updated.status, 'pr_open', 'case-different phase target must not mark task merged');
      assert.strictEqual((await queries.getTask(dependentId)).status, 'queued');

      prBase = 'feature/phase-1';
      await sessionHandler.handleSession(await queries.getTask(taskId));
      updated = await queries.getTask(taskId);
      assert.strictEqual(updated.status, 'merged', 'merged PR targeting validated phase branch can reconcile');
    });
    poller.stopPoller(phaseId);
  } finally {
    delete globalThis.__mockFetch;
  }
});

test('M2 test mode intercepts unexpected service network access and accepts explicit test mocks', async () => {
  const savedMock = globalThis.__mockFetch;
  try {
    delete globalThis.__mockFetch;
    assert.throws(
      () => safeFetch('https://api.github.com/repos/owner/repo'),
      /test mode/i
    );
    globalThis.__mockFetch = async (url) => ({ ok: true, url });
    const response = await safeFetch('https://example.invalid/mocked');
    assert.strictEqual(response.ok, true);
  } finally {
    if (savedMock === undefined) delete globalThis.__mockFetch;
    else globalThis.__mockFetch = savedMock;
  }
});

test('S4 phase completion never merges/opens a final PR and bases dependent phase on parent phase branch', async () => {
  try {
    resetInMemoryDb();
    await withEnv({ CREATE_FINAL_DRAFT_PR: 'true' }, async () => {
      config.reloadConfig();
      await withMockedTelegram(async (messages) => {
        const [parentRes] = await pool.query(
          'INSERT INTO phases (title, description, status, phase_branch, main_branch) VALUES (?, ?, ?, ?, ?)',
          ['Parent Phase', 'Completed parent', 'active', 'feature/phase-parent', 'feature/epic-base']
        );
        const parentId = parentRes.insertId;
        const [taskRes] = await pool.query(
          'INSERT INTO tasks (phase_id, title, description, mode, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
          [parentId, 'Parent Task', 'Done', 'ai_assisted', 'merged', 1]
        );
        const [childRes] = await pool.query(
          'INSERT INTO phases (title, description, status, depends_on_phase_id, main_branch) VALUES (?, ?, ?, ?, ?)',
          ['Child Phase', 'Depends on parent', 'queued', parentId, 'feature/epic-base']
        );
        const childId = childRes.insertId;

        const requests = installGithubMock((req) => {
          if (req.method === 'GET' && req.path.endsWith('/git/ref/heads/feature/phase-parent')) {
            return response(200, { object: { sha: 'parent-phase-sha' } });
          }
          if (req.method === 'POST' && req.path.endsWith('/git/refs')) {
            return response(201, { ref: req.body.ref, object: { sha: req.body.sha } });
          }
          if (req.method === 'POST' && req.path.endsWith('/merges')) {
            return response(201, { merged: true, sha: 'forbidden-merge' });
          }
          if (req.method === 'POST' && req.path.endsWith('/pulls')) {
            return response(201, { number: 99 });
          }
          return response(404, { message: `unhandled ${req.method} ${req.path}` });
        });

        const result = await poller.runPollCycle(parentId);
        assert.strictEqual(result.completed, true);
        const parent = await queries.getPhase(parentId);
        assert.strictEqual(parent.status, 'complete');
        const child = await queries.getPhase(childId);
        assert.strictEqual(child.status, 'active');
        assert.strictEqual(child.main_branch, 'feature/phase-parent');
        assert.ok(child.phase_branch);
        assert.ok(!requests.some(r => r.path.endsWith('/merges')), 'no direct branch merge');
        assert.ok(!requests.some(r => r.method === 'POST' && r.path.endsWith('/pulls')), 'no final PR');
        const branchCreate = requests.find(r => r.method === 'POST' && r.path.endsWith('/git/refs'));
        assert.ok(branchCreate);
        assert.strictEqual(branchCreate.body.sha, 'parent-phase-sha');
        assert.match(branchCreate.body.ref, new RegExp(`^refs/heads/${child.phase_branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
        assert.ok(messages.some(text => text.includes('No final PR or merge was performed automatically') || text.includes('human developer must review')));
        poller.stopPoller(parentId);
        poller.stopPoller(childId);
      });
    });
  } finally {
    delete globalThis.__mockFetch;
  }
});
