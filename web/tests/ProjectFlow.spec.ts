import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { routes } from '../src/router';
import ProjectView from '../src/views/ProjectView.vue';
import NewTaskView from '../src/views/NewTaskView.vue';
import SettingsView from '../src/views/SettingsView.vue';
import { setPortalKey } from '../src/api';
import { session } from '../src/session';
import type { RepositoryDefaults, RepositorySettings, RunSummary } from '../src/types';
import { permitDemo } from '../src/fixtures/permitDemo';

function makeSettings(repositoryId: string, defaultRunner = 'claude_code', enabled = ['claude_code', 'codex']): RepositorySettings {
  return {
    repositoryId,
    configured: true,
    enabledRunners: enabled,
    defaultRunner,
    updatedAt: null,
    githubConfigured: true,
    publicationPolicy: {
      repositoryId,
      configured: true,
      allowedBaseBranches: ['feature/phase-10'],
      updatedAt: null,
      protectedBaseBranches: ['main', 'master', 'develop']
    },
    runners: [
      { id: 'claude_code', displayName: 'Claude Code', enabled: enabled.includes('claude_code'), isDefault: defaultRunner === 'claude_code', configured: true, ready: true, version: '2.1.295', reason: null },
      { id: 'codex', displayName: 'Codex', enabled: enabled.includes('codex'), isDefault: defaultRunner === 'codex', configured: true, ready: true, version: '0.150.1', reason: null },
      { id: 'opencode', displayName: 'OpenCode', enabled: enabled.includes('opencode'), isDefault: defaultRunner === 'opencode', configured: false, ready: false, version: '2.5.1', reason: 'Not configured' }
    ]
  };
}

function makeDefaults(repositoryId: string, ready = true): RepositoryDefaults {
  return {
    repositoryId,
    ready,
    blockers: ready ? [] : [{ code: 'RUNNER_NOT_READY', message: 'Claude Code is not ready.', nextAction: 'Fix readiness in Project settings.' }],
    project: { repositoryId },
    defaultRunner: { runnerId: 'claude_code', displayName: 'Claude Code', version: '2.1.295', selectionSource: 'repo_default', configured: true, ready, reason: ready ? null : 'Not ready' },
    enabledRunners: ['claude_code'],
    checkProfile: { id: 'node-api', version: 1, source: 'server_configuration', checks: [{ checkKey: 'tests', type: 'command', required: true }, { checkKey: 'api-contract', type: 'openapi', required: true }] },
    targetBranch: { allowedBaseBranches: ['feature/phase-10'], defaultBaseBranch: 'feature/phase-10' },
    baseCommit: { sha: '4f6a1c2d9e8b7a6f5e4d3c2b1a0f9e8d7c6b5a40', source: 'feature/phase-10 (local mirror)' },
    githubConfigured: true
  };
}

function makeRun(id: number, repositoryId: string, status: RunSummary['status'], title: string): RunSummary {
  return {
    ...permitDemo.attempts[1].run,
    id,
    repositoryId,
    status,
    title,
    taskRef: `task-${id}`,
    taskContract: {
      ...permitDemo.attempts[1].run.taskContract,
      repositoryId,
      taskReference: `task-${id}`,
      title,
      description: `Description for ${title}`
    },
    checks: []
  };
}

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

async function mountAt(component: any, path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(component, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

describe('Contextual Work, compact composer and project settings', () => {
  let repoA: RepositorySettings;
  let repoB: RepositorySettings;
  let runsByRepo: Record<string, RunSummary[]>;
  let launchBodies: any[];
  let runnerUpdates: any[];
  let policyUpdates: any[];

  beforeEach(() => {
    setPortalKey('test_portal_secret');
    session.repositories = [];
    session.selectedRepositoryId = '';
    repoA = makeSettings('acme/permits');
    repoB = makeSettings('acme/other', 'codex', ['codex']);
    runsByRepo = { 'acme/permits': [], 'acme/other': [] };
    launchBodies = [];
    runnerUpdates = [];
    policyUpdates = [];

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url.pathname === '/api/repositories' && method === 'GET') {
        return json(200, { repositories: [repoA, repoB] });
      }
      let match = url.pathname.match(/^\/api\/repositories\/([^/]+)\/defaults$/);
      if (match && method === 'GET') {
        const repositoryId = decodeURIComponent(match[1]);
        return json(200, { defaults: makeDefaults(repositoryId) });
      }
      match = url.pathname.match(/^\/api\/repositories\/([^/]+)\/runner-settings$/);
      if (match && method === 'PUT') {
        const repositoryId = decodeURIComponent(match[1]);
        runnerUpdates.push({ repositoryId, body });
        const updated = { ...(repositoryId === 'acme/permits' ? repoA : repoB), enabledRunners: body.enabledRunners, defaultRunner: body.defaultRunner };
        if (repositoryId === 'acme/permits') repoA = updated; else repoB = updated;
        return json(200, { settings: updated });
      }
      match = url.pathname.match(/^\/api\/repositories\/([^/]+)\/publication-settings$/);
      if (match && method === 'PUT') {
        const repositoryId = decodeURIComponent(match[1]);
        policyUpdates.push({ repositoryId, body });
        return json(200, { settings: { ...repoA.publicationPolicy, allowedBaseBranches: body.allowedBaseBranches } });
      }
      match = url.pathname.match(/^\/api\/repositories\/([^/]+)\/verify-github$/);
      if (match && method === 'POST') {
        return json(200, { repository: { fullName: repoA.repositoryId, permissions: { push: true } } });
      }
      if (url.pathname === '/api/runs' && method === 'GET') {
        const repositoryId = url.searchParams.get('repositoryId') || '';
        return json(200, { repositoryId, runs: runsByRepo[repositoryId] || [], pagination: { limit: 50, offset: 0, total: runsByRepo[repositoryId]?.length || 0, nextOffset: null } });
      }
      if (url.pathname === '/api/runs' && method === 'POST') {
        launchBodies.push(body);
        return json(201, { run: makeRun(501, body.task.repositoryId, 'queued', body.task.title) });
      }
      return json(404, { error: `Unhandled ${method} ${url.pathname}`, code: 'TEST_NOT_FOUND' });
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
    session.repositories = [];
    session.selectedRepositoryId = '';
  });

  it('Work prioritizes attention, filters/searches honestly and resets on repository switch', async () => {
    runsByRepo['acme/permits'] = [
      makeRun(1, 'acme/permits', 'review_ready', 'Review ready task'),
      makeRun(2, 'acme/permits', 'blocked', 'Blocked task'),
      makeRun(3, 'acme/permits', 'running', 'Running task'),
      makeRun(4, 'acme/permits', 'needs_input', 'Question task')
    ];
    runsByRepo['acme/other'] = [makeRun(9, 'acme/other', 'blocked', 'Other repository task')];
    const { wrapper, router } = await mountAt(ProjectView, '/projects/acme%2Fpermits');
    expect(wrapper.find('h1').text()).toBe('Work');
    expect(wrapper.findAll('.work-run-row')[0].text()).toContain('Blocked task');
    expect(wrapper.text()).toContain('Showing 1–4 of 4 tasks');

    await wrapper.findAll('.filter-button').find(button => button.text() === 'Needs attention')!.trigger('click');
    expect(wrapper.findAll('.work-run-row').length).toBe(2);
    expect(wrapper.text()).toContain('Showing 1–2 of 2 matching tasks');
    await wrapper.find('#work-search').setValue('no-such-task');
    expect(wrapper.text()).toContain('No tasks match these filters');
    await wrapper.findAll('button').find(button => button.text() === 'Clear filters')!.trigger('click');
    expect(wrapper.findAll('.work-run-row').length).toBe(4);

    await router.push('/projects/acme%2Fother');
    await flushPromises();
    expect(wrapper.text()).toContain('Other repository task');
    expect(wrapper.text()).not.toContain('Blocked task');
  });

  it('Work paginates the table and search covers tasks beyond the visible page', async () => {
    const tasks = Array.from({ length: 12 }, (_, index) => {
      const id = index + 1;
      return makeRun(
        id,
        'acme/permits',
        'review_ready',
        id === 1 ? 'Older unique task' : `Task ${id}`
      );
    });
    runsByRepo['acme/permits'] = tasks;
    const { wrapper } = await mountAt(ProjectView, '/projects/acme%2Fpermits');
    expect(wrapper.findAll('.work-run-row')).toHaveLength(10);
    expect(wrapper.text()).toContain('Showing 1–10 of 12 tasks');
    expect(wrapper.find('.page-indicator').text()).toBe('Page 1 of 2');
    expect(wrapper.findAll('.pagination-controls button')[0].attributes('disabled')).toBeDefined();

    await wrapper.findAll('.pagination-controls button')[1].trigger('click');
    expect(wrapper.findAll('.work-run-row')).toHaveLength(2);
    expect(wrapper.text()).toContain('Showing 11–12 of 12 tasks');
    expect(wrapper.find('.page-indicator').text()).toBe('Page 2 of 2');
    expect(wrapper.findAll('.pagination-controls button')[1].attributes('disabled')).toBeDefined();

    // Search resets pagination and finds a task that was on page 2.
    await wrapper.find('#work-search').setValue('Older unique');
    expect(wrapper.findAll('.work-run-row')).toHaveLength(1);
    expect(wrapper.findAll('.work-run-row')[0].text()).toContain('Older unique task');
    expect(wrapper.find('.page-indicator').text()).toBe('Page 1 of 1');
    expect(wrapper.text()).toContain('Showing 1–1 of 1 matching tasks');

    await wrapper.find('#work-search').setValue('');
    await wrapper.find('#work-page-size').setValue('20');
    expect(wrapper.findAll('.work-run-row')).toHaveLength(12);
    expect(wrapper.text()).toContain('Showing 1–12 of 12 tasks');
    expect(wrapper.find('.page-indicator').text()).toBe('Page 1 of 1');
  });

  it('Work shows only the latest attempt per task instead of stale needs-input parents', async () => {
    const parent = {
      ...makeRun(301, 'acme/permits', 'needs_input', 'Permit flow task'),
      taskRef: 'permit-flow',
      attempt: 1,
      parentRunId: null
    };
    const child = {
      ...makeRun(302, 'acme/permits', 'blocked', 'Permit flow task'),
      taskRef: 'permit-flow',
      attempt: 2,
      parentRunId: 301
    };
    runsByRepo['acme/permits'] = [child, parent];
    const { wrapper } = await mountAt(ProjectView, '/projects/acme%2Fpermits');
    const rows = wrapper.findAll('.work-run-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].text()).toContain('Attempt 2');
    expect(rows[0].text()).toContain('Needs a correction');
    expect(rows[0].text()).not.toContain('Needs your answer');
    expect(wrapper.text()).toContain('Showing 1–1 of 1 tasks');
  });

  it('compact composer shows defaults once, rejects incomplete submission and sends title/trusted defaults', async () => {
    const { wrapper, router } = await mountAt(NewTaskView, '/projects/acme%2Fpermits/new');
    expect(wrapper.text()).toContain('Project defaults');
    expect(wrapper.text()).toContain('Complete required fields');
    expect(wrapper.text()).toContain('0 of 4 required fields complete.');
    expect(wrapper.text()).not.toContain('Ready to submit');

    await wrapper.findAll('button').find(button => button.text() === 'Start task')!.trigger('click');
    expect(wrapper.findAll('.field-error').length).toBe(4);
    expect(wrapper.text()).toContain('Complete the highlighted fields');
    expect(launchBodies).toHaveLength(0);

    await wrapper.find('#new-task-title').setValue('Add contact preference to permit response');
    await wrapper.find('#new-task-change').setValue('Return contactPreference from the synthetic response.');
    await wrapper.find('#new-task-criteria').setValue('Response includes contactPreference\nOrdinary tests pass');
    await wrapper.find('#new-task-files').setValue('src/form.js, fixtures/api-responses.json');
    await wrapper.find('#new-task-optional-files').setValue('openapi.json');
    expect(wrapper.text()).toContain('Ready to submit');
    expect(wrapper.text()).not.toContain('Complete required fields');

    await wrapper.findAll('button').find(button => button.text() === 'Start task')!.trigger('click');
    await flushPromises();
    expect(launchBodies).toHaveLength(1);
    expect(launchBodies[0].task).toMatchObject({
      repositoryId: 'acme/permits',
      title: 'Add contact preference to permit response',
      description: 'Return contactPreference from the synthetic response.',
      issueReference: null,
      acceptanceCriteria: ['Response includes contactPreference', 'Ordinary tests pass'],
      approvedScope: {
        summary: 'Add contact preference to permit response',
        paths: ['src/form.js', 'fixtures/api-responses.json', 'openapi.json'],
        mustChange: ['src/form.js', 'fixtures/api-responses.json'],
        mayChange: ['openapi.json'],
        changeCodeAndFixturesTogether: true
      },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: '4f6a1c2d9e8b7a6f5e4d3c2b1a0f9e8d7c6b5a40'
    });
    expect(router.currentRoute.value.name).toBe('run-review');
    expect(router.currentRoute.value.params.runId).toBe('501');
  });

  it('settings keeps configuration secondary and saves runner/publication settings without secrets', async () => {
    const { wrapper } = await mountAt(SettingsView, '/projects/acme%2Fpermits/settings');
    expect(wrapper.find('h1').text()).toBe('Project settings');
    expect(wrapper.text()).toContain('Back to Work');
    await wrapper.findAll('button').find(button => button.text().includes('Verify repository connection'))!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Repository identity and permissions verified.');

    await wrapper.find('#allowed-bases').setValue('feature/phase-10');
    await wrapper.findAll('button').find(button => button.text().includes('Save target branch'))!.trigger('click');
    await flushPromises();
    expect(policyUpdates).toEqual([{ repositoryId: 'acme/permits', body: { allowedBaseBranches: ['feature/phase-10'] } }]);
    expect(wrapper.text()).toContain('Publishing target saved');

    const codexCheckbox = wrapper.findAll('input[type="checkbox"]').find(checkbox => checkbox.element.parentElement?.textContent?.includes('Codex'))!;
    await codexCheckbox.setValue(false);
    await wrapper.findAll('button').find(button => button.text().includes('Save runner settings'))!.trigger('click');
    await flushPromises();
    expect(runnerUpdates.at(-1)).toEqual({ repositoryId: 'acme/permits', body: { enabledRunners: ['claude_code'], defaultRunner: 'claude_code' } });
  });
});
