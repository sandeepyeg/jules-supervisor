import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { routes } from '../src/router';
import RunReviewView from '../src/views/RunReviewView.vue';
import { setPortalKey } from '../src/api';
import { permitDemo } from '../src/fixtures/permitDemo';
import type { RepositorySettings, RunEvent } from '../src/types';

const REPO = 'acme/permits';

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

const settings: RepositorySettings = {
  repositoryId: REPO,
  configured: true,
  enabledRunners: ['claude_code'],
  defaultRunner: 'claude_code',
  updatedAt: null,
  githubConfigured: true,
  publicationPolicy: {
    repositoryId: REPO,
    configured: true,
    allowedBaseBranches: ['feature/phase-10'],
    updatedAt: null,
    protectedBaseBranches: ['main', 'master', 'develop']
  },
  runners: [
    { id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null }
  ]
};

function makeEvents(start: number, count: number): RunEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const seq = start + index;
    return {
      id: seq,
      runId: 202,
      seq,
      type: seq === 21 ? 'check.result' : 'runner.tool',
      payload: seq === 21
        ? { checkKey: 'api-contract', status: 'passed' }
        : { message: `Tool event ${seq}`, data: { tool: 'shell' } },
      createdAt: `2026-12-23T00:${String(seq).padStart(2, '0')}:00.000Z`
    };
  });
}

describe('Task detail UI improvements', () => {
  beforeEach(() => setPortalKey('test_portal_secret'));
  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
  });

  it('renders GitHub-style diff rows, formatted outcome, and paginated activity', async () => {
    const run = {
      ...permitDemo.attempts[1].run,
      id: 202,
      repositoryId: REPO,
      status: 'review_ready' as const,
      outcomeSummary: '## Changes\n\n**`src/form.js`** now returns `contactPreference`.\n\n- Updated form\n- Kept test passing\n\n```json\n{"permitType":"residential","contactPreference":"email"}\n```\n\n<script>alert(1)</script>'
    };
    const manifest = {
      runId: 202,
      attempt: 2,
      taskRef: run.taskRef,
      candidateRevision: null,
      candidatePatchDigest: run.patchDigest,
      changedFiles: ['src/form.js'],
      files: [
        {
          path: 'src/form.js',
          binary: false,
          previewText: [
            'diff --git a/src/form.js b/src/form.js',
            '--- a/src/form.js',
            '+++ b/src/form.js',
            '@@ -1,2 +1,2 @@',
            ' export function buildPermitResponse(permitType = \'residential\') {',
            '-  return { permitType };',
            '+  return { permitType, contactPreference };',
            '}'
          ].join('\n'),
          previewTruncated: false,
          totalChars: 240,
          fullAvailable: true
        }
      ],
      fullPatchChars: 240,
      fullAvailable: true
    };
    const eventRequests: Array<{ limit: string | null; offset: string | null }> = [];

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/runs/202') {
        return json(200, {
          run,
          review: {
            gate: { passed: true, code: 'ready', reasons: [], requiredChecks: ['tests', 'api-contract'], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: run.patchDigest } },
            approval: null,
            publication: null,
            canApprove: true,
            canPublish: false,
            disabledReason: { code: 'REVIEW_APPROVAL_REQUIRED', message: 'Approve this exact candidate before publishing' }
          }
        });
      }
      if (url.pathname === '/api/runs/202/events') {
        const limit = url.searchParams.get('limit');
        const offset = Number(url.searchParams.get('offset') || '0');
        eventRequests.push({ limit, offset: String(offset) });
        const pageSize = Number(limit || '20');
        const total = 25;
        const events = makeEvents(offset + 1, Math.max(0, Math.min(pageSize, total - offset)));
        return json(200, {
          runId: 202,
          events,
          pagination: { limit: pageSize, offset, total, nextOffset: offset + events.length < total ? offset + events.length : null }
        });
      }
      if (url.pathname === `/api/repositories/${encodeURIComponent(REPO)}/runner-settings`) {
        return json(200, { settings });
      }
      if (url.pathname === '/api/runs/202/diff') {
        return json(200, manifest);
      }
      return json(404, { error: `Unhandled ${url.pathname}`, code: 'TEST_NOT_FOUND' });
    }));

    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(`/projects/${encodeURIComponent(REPO)}/runs/202`);
    await router.isReady();
    const wrapper = mount(RunReviewView, { global: { plugins: [router] } });
    await flushPromises();

    // Outcome is structured Markdown, not raw markdown or HTML.
    expect(wrapper.find('.outcome-md-heading').text()).toBe('Changes');
    expect(wrapper.find('.outcome-code-block').text()).toContain('"contactPreference":"email"');
    expect(wrapper.find('script').exists()).toBe(false);

    // Changes tab renders green/red GitHub-style rows with old/new line numbers.
    await wrapper.findAll('button').find(button => button.text() === 'Changes')!.trigger('click');
    expect(wrapper.find('.diff-row-add').text()).toContain('contactPreference');
    expect(wrapper.find('.diff-row-del').text()).toContain('return { permitType }');
    expect(wrapper.find('.diff-row-add .diff-lineno-new').text()).toBe('2');
    expect(wrapper.find('.diff-row-del .diff-lineno-old').text()).toBe('2');
    expect(wrapper.find('.diff-output').attributes('role')).toBe('region');
    expect(wrapper.find('.file-stats').text()).toContain('+1');
    expect(wrapper.find('.file-stats').text()).toContain('−1');
    expect(wrapper.find('.diff-toolbar').text()).toContain('Download full patch');

    // Activity tab paginates at UI level and requests server offsets.
    await wrapper.find('#tab-activity').trigger('click');
    expect(wrapper.findAll('.activity-item')).toHaveLength(20);
    expect(wrapper.find('.page-indicator').text()).toBe('Page 1 of 2');
    expect(wrapper.text()).toContain('Showing 1–20 of 25');
    expect(wrapper.findAll('.pagination-controls button')[0].attributes('disabled')).toBeDefined();
    expect(wrapper.findAll('.pagination-controls button')[1].attributes('disabled')).toBeUndefined();

    await wrapper.findAll('.pagination-controls button')[1].trigger('click');
    await flushPromises();
    expect(eventRequests).toEqual([
      { limit: '20', offset: '0' },
      { limit: '20', offset: '20' }
    ]);
    expect(wrapper.findAll('.activity-item')).toHaveLength(5);
    expect(wrapper.find('.page-indicator').text()).toBe('Page 2 of 2');
    expect(wrapper.text()).toContain('Showing 21–25 of 25');
    expect(wrapper.text()).toContain('Check api-contract passed');
    expect(wrapper.findAll('.pagination-controls button')[1].attributes('disabled')).toBeDefined();

    await wrapper.find('#activity-page-size').setValue('10');
    await flushPromises();
    expect(eventRequests[2]).toEqual({ limit: '10', offset: '0' });
    expect(wrapper.findAll('.activity-item')).toHaveLength(10);
    expect(wrapper.find('.page-indicator').text()).toBe('Page 1 of 3');
  });

  it('renders Markdown in the answer panel and switches to the new follow-up attempt after answering', async () => {
    const question = 'Should I also add `"contactPreference": "email"` to **fixtures/api-responses.json**?';
    const run = {
      ...permitDemo.attempts[0].run,
      id: 203,
      repositoryId: REPO,
      status: 'needs_input' as const,
      question,
      outcomeSummary: null
    };
    const followUpRun = {
      ...run,
      id: 204,
      attempt: 2,
      parentRunId: 203,
      status: 'queued' as const,
      question: null
    };
    let followUpCreated = false;
    const followUpBodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/runs' && (init?.method || 'GET') === 'GET') {
        return json(200, {
          repositoryId: REPO,
          runs: followUpCreated ? [run, followUpRun] : [run],
          pagination: { limit: 200, offset: 0, total: followUpCreated ? 2 : 1, nextOffset: null }
        });
      }
      if (url.pathname === '/api/runs/203' && (init?.method || 'GET') === 'GET') {
        return json(200, {
          run,
          review: {
            gate: { passed: false, code: 'checks_missing', reasons: [], requiredChecks: ['tests', 'api-contract'], missing: ['tests'], stale: [], failed: [], candidate: { revision: null, patchDigest: null } },
            approval: null,
            publication: null,
            canApprove: false,
            canPublish: false,
            disabledReason: { code: 'RUN_NOT_REVIEW_READY', message: 'Run is needs_input' }
          }
        });
      }
      if (url.pathname === '/api/runs/203/follow-up' && init?.method === 'POST') {
        followUpCreated = true;
        followUpBodies.push(JSON.parse(String(init.body || '{}')));
        return json(201, { run: followUpRun });
      }
      if (url.pathname === '/api/runs/203/events') {
        return json(200, { runId: 203, events: [], pagination: { limit: 20, offset: 0, total: 0, nextOffset: null } });
      }
      if (url.pathname === `/api/repositories/${encodeURIComponent(REPO)}/runner-settings`) {
        return json(200, { settings });
      }
      if (url.pathname === '/api/runs/203/diff') {
        return json(200, { runId: 203, attempt: 1, taskRef: run.taskRef, candidateRevision: null, candidatePatchDigest: null, changedFiles: [], files: [], fullPatchChars: 0, fullAvailable: false });
      }
      return json(404, { error: `Unhandled ${url.pathname}`, code: 'TEST_NOT_FOUND' });
    }));

    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(`/projects/${encodeURIComponent(REPO)}/runs/203`);
    await router.isReady();
    const wrapper = mount(RunReviewView, { global: { plugins: [router] } });
    await flushPromises();

    expect(wrapper.find('.next-action-content strong').text()).toBe('Needs your answer');
    expect(wrapper.find('.next-action-content').text()).toContain('waiting for clarification');
    expect(wrapper.find('#human-response').exists()).toBe(true);
    expect(wrapper.find('.answer-panel .md-code').text()).toContain('"contactPreference": "email"');
    expect(wrapper.find('.answer-panel').text()).not.toContain('`');
    expect(wrapper.find('.question-markdown .md-bold').text()).toContain('fixtures/api-responses.json');
    expect(wrapper.find('.question-markdown').text()).not.toContain('**');
    expect(wrapper.text()).toContain('Send answer & start attempt 2');

    await wrapper.find('#human-response').setValue('Yes, update the fixture.');
    await wrapper.findAll('button').find(button => button.text().includes('Send answer & start attempt 2'))!.trigger('click');
    await flushPromises();
    expect(followUpBodies).toEqual([{ humanResponse: 'Yes, update the fixture.', actor: 'operator' }]);
    expect(wrapper.text()).toContain('Answer recorded. Follow-up attempt 2 (run #204) was started.');
    expect(wrapper.find('.next-action-content strong').text()).toBe('Follow-up attempt started');
    expect(wrapper.find('.next-action-content').text()).toContain('Attempt 2 (run #204) is Queued');
    expect(wrapper.find('.answer-panel').exists()).toBe(false);
    const followUpLink = wrapper.findAll('a').find(link => link.text().includes('Open attempt 2 (run #204)'));
    expect(followUpLink).toBeTruthy();
  });

  it('auto-refreshes an active run and stops polling once it reaches review_ready', async () => {
    vi.useFakeTimers();
    try {
      let runFetches = 0;
      const runningRun = {
        ...permitDemo.attempts[0].run,
        id: 301,
        repositoryId: REPO,
        status: 'running' as const,
        checks: [],
        question: null,
        outcomeSummary: null
      };
      const readyRun = {
        ...runningRun,
        status: 'review_ready' as const,
        patchDigest: permitDemo.attempts[1].run.patchDigest,
        changedFiles: ['src/form.js']
      };
      const manifest = {
        runId: 301,
        attempt: 1,
        taskRef: runningRun.taskRef,
        candidateRevision: null,
        candidatePatchDigest: readyRun.patchDigest,
        changedFiles: ['src/form.js'],
        files: [{
          path: 'src/form.js',
          binary: false,
          previewText: 'diff --git a/src/form.js b/src/form.js\n--- a/src/form.js\n+++ b/src/form.js\n@@ -1 +1 @@\n-old\n+new',
          previewTruncated: false,
          totalChars: 100,
          fullAvailable: true
        }],
        fullPatchChars: 100,
        fullAvailable: true
      };
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://localhost');
        if (url.pathname === '/api/runs/301') {
          runFetches += 1;
          const current = runFetches === 1 ? runningRun : readyRun;
          const isReady = runFetches > 1;
          return json(200, {
            run: current,
            review: {
              gate: {
                passed: isReady,
                code: isReady ? 'ready' : 'pending',
                reasons: [],
                requiredChecks: ['tests', 'api-contract'],
                missing: [],
                stale: [],
                failed: [],
                candidate: { revision: null, patchDigest: current.patchDigest }
              },
              approval: null,
              publication: null,
              canApprove: isReady,
              canPublish: false,
              disabledReason: isReady ? null : { code: 'RUN_NOT_REVIEW_READY', message: 'Run is still active' }
            }
          });
        }
        if (url.pathname === '/api/runs/301/events') {
          return json(200, { runId: 301, events: [], pagination: { limit: 20, offset: 0, total: 0, nextOffset: null } });
        }
        if (url.pathname === `/api/repositories/${encodeURIComponent(REPO)}/runner-settings`) {
          return json(200, { settings });
        }
        if (url.pathname === '/api/runs/301/diff') {
          return json(200, manifest);
        }
        return json(404, { error: `Unhandled ${url.pathname}`, code: 'TEST_NOT_FOUND' });
      }));

      const router = createRouter({ history: createMemoryHistory(), routes });
      await router.push(`/projects/${encodeURIComponent(REPO)}/runs/301`);
      await router.isReady();
      const wrapper = mount(RunReviewView, { global: { plugins: [router] } });
      await flushPromises();
      expect(wrapper.text()).toContain('Agent working on the approved scope');
      expect(runFetches).toBe(1);

      await vi.advanceTimersByTimeAsync(2600);
      await flushPromises();
      await vi.advanceTimersByTimeAsync(0);
      await flushPromises();
      expect(runFetches).toBeGreaterThanOrEqual(2);
      expect(wrapper.text()).toContain('Ready for review');
      expect(wrapper.text()).toContain('Approve candidate');

      const fetchesAfterReady = runFetches;
      await vi.advanceTimersByTimeAsync(8000);
      await flushPromises();
      expect(runFetches).toBe(fetchesAfterReady);
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
