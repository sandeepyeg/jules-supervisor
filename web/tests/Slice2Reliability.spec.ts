import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import IssueImportPanel from '../src/components/IssueImportPanel.vue';
import ProjectView from '../src/views/ProjectView.vue';
import RunReviewView from '../src/views/RunReviewView.vue';
import { routes } from '../src/router';
import { setPortalKey } from '../src/api';
import { permitDemo } from '../src/fixtures/permitDemo';
import type { RepositorySettings } from '../src/types';

function jsonResponse(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function repo(repositoryId: string): RepositorySettings {
  return {
    repositoryId,
    configured: true,
    enabledRunners: ['claude_code'],
    defaultRunner: 'claude_code',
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
      { id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null }
    ]
  };
}

describe('Slice 2 reliability: preview invalidation, stale routes, and blocked correction', () => {
  beforeEach(() => setPortalKey('test_portal_secret'));
  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
  });

  it('invalidates prepared task/issue previews after edits and publishes the reviewed issue snapshot', async () => {
    const createdIssues: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url.includes('/issues/preview')) {
        return jsonResponse(200, {
          preview: {
            title: body.title,
            body: `${body.description}\n\n## Acceptance criteria\n${body.acceptanceCriteria.map((c: string) => `- [ ] ${c}`).join('\n')}`,
            labels: [],
            acceptanceCriteria: body.acceptanceCriteria,
            explicitPublishRequired: true
          }
        });
      }
      if (url.endsWith('/issues') && init?.method === 'POST') {
        createdIssues.push(body);
        return jsonResponse(201, {
          issue: { number: 88, title: body.title, body: body.description, state: 'open', url: 'https://github.com/acme/permits/issues/88', labels: [] },
          issueReference: 'acme/permits#88',
          snapshot: {}
        });
      }
      return jsonResponse(404, { error: `Unhandled ${url}`, code: 'TEST_NOT_FOUND' });
    }));

    const wrapper = mount(IssueImportPanel, { props: { repositoryId: 'acme/permits' } });
    await wrapper.find('#criteria').setValue('Criterion one');
    await wrapper.find('#base-commit').setValue('45d04b4');
    await wrapper.find('#scope-paths').setValue('src/form.js');
    await wrapper.findAll('button').find(button => button.text() === 'Prepare internal task')!.trigger('click');
    expect(wrapper.emitted('task-ready')).toHaveLength(1);
    await wrapper.find('#criteria').setValue('Criterion changed');
    expect(wrapper.emitted('task-invalidated')).toHaveLength(1);

    await wrapper.find('input[type="radio"][value="create"]').setValue(true);
    await wrapper.find('#issue-title').setValue('Reviewed title');
    await wrapper.find('#issue-description').setValue('Reviewed description');
    await wrapper.find('#criteria').setValue('Reviewed criterion');
    await wrapper.findAll('button').find(button => button.text() === 'Preview issue')!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Issue preview (not published)');
    expect(wrapper.text()).toContain('Reviewed description');

    // Editing after preview invalidates it and removes the publish action.
    await wrapper.find('#issue-description').setValue('Unreviewed edit');
    expect(wrapper.find('.preview-box').exists()).toBe(false);
    expect(wrapper.findAll('button').some(button => button.text() === 'Publish issue to GitHub')).toBe(false);

    await wrapper.find('#issue-description').setValue('Second reviewed description');
    await wrapper.findAll('button').find(button => button.text() === 'Preview issue')!.trigger('click');
    await flushPromises();
    await wrapper.find('#issue-description').setValue('Changed after preview again');
    // Publish is unavailable after the edit; restore review then publish.
    expect(wrapper.find('.preview-box').exists()).toBe(false);
    await wrapper.find('#issue-description').setValue('Second reviewed description');
    await wrapper.findAll('button').find(button => button.text() === 'Preview issue')!.trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find(button => button.text() === 'Publish issue to GitHub')!.trigger('click');
    await flushPromises();
    expect(createdIssues).toHaveLength(1);
    expect(createdIssues[0]).toMatchObject({
      title: 'Reviewed title',
      description: 'Second reviewed description',
      acceptanceCriteria: ['Reviewed criterion'],
      confirm: true
    });

    await wrapper.find('input[type="radio"][value="internal"]').setValue(true);
    await wrapper.find('#criteria').setValue('Fresh criterion');
    await wrapper.findAll('button').find(button => button.text() === 'Prepare internal task')!.trigger('click');
    const invalidBefore = wrapper.emitted('task-invalidated')?.length || 0;
    await wrapper.setProps({ repositoryId: 'acme/other' });
    expect((wrapper.emitted('task-invalidated')?.length || 0)).toBe(invalidBefore + 1);
    expect((wrapper.find('#criteria').element as HTMLTextAreaElement).value).toBe('');
  });

  it('a delayed ProjectView run response for a previous repository cannot overwrite the newly selected repository', async () => {
    let resolveARuns!: (response: Response) => void;
    const pendingARuns = new Promise<Response>(resolve => { resolveARuns = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/repositories') {
        return jsonResponse(200, { repositories: [repo('acme/permits'), repo('acme/other')] });
      }
      if (url.pathname === '/api/runs') {
        const repositoryId = url.searchParams.get('repositoryId');
        if (repositoryId === 'acme/permits') return pendingARuns;
        if (repositoryId === 'acme/other') {
          return jsonResponse(200, {
            repositoryId,
            runs: [{ ...permitDemo.attempts[1].run, id: 202, repositoryId, taskRef: 'other-task', taskContract: { ...permitDemo.attempts[1].run.taskContract, repositoryId, taskReference: 'other-task', issueSnapshot: { title: 'Other repository task' } } }],
            pagination: { limit: 50, offset: 0, total: 1, nextOffset: null }
          });
        }
      }
      return jsonResponse(404, { error: `Unhandled ${url.pathname}`, code: 'TEST_NOT_FOUND' });
    }));

    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/projects/acme%2Fpermits');
    await router.isReady();
    const wrapper = mount(ProjectView, { global: { plugins: [router] } });
    await flushPromises();

    await router.push('/projects/acme%2Fother');
    await flushPromises();
    expect(wrapper.text()).toContain('Other repository task');

    resolveARuns(jsonResponse(200, {
      repositoryId: 'acme/permits',
      runs: [{ ...permitDemo.attempts[0].run, id: 101, repositoryId: 'acme/permits', taskRef: 'stale-task', taskContract: { ...permitDemo.attempts[0].run.taskContract, repositoryId: 'acme/permits', taskReference: 'stale-task', issueSnapshot: { title: 'Stale repository task' } } }],
      pagination: { limit: 50, offset: 0, total: 1, nextOffset: null }
    }));
    await flushPromises();
    expect(wrapper.text()).toContain('Other repository task');
    expect(wrapper.text()).not.toContain('Stale repository task');
  });

  it('RunReviewView reloads on route identity change and creates a blocked correction with parent/attempt metadata', async () => {
    const blockedRun = {
      ...permitDemo.attempts[0].run,
      id: 41,
      status: 'blocked',
      attempt: 1,
      taskRef: 'blocked-task',
      taskContract: {
        ...permitDemo.attempts[0].run.taskContract,
        taskReference: 'blocked-task',
        instructions: 'Original instructions'
      }
    };
    const passingRun = {
      ...permitDemo.attempts[1].run,
      id: 42,
      status: 'review_ready',
      attempt: 2,
      parentRunId: 41,
      taskRef: 'blocked-task',
      taskContract: {
        ...permitDemo.attempts[1].run.taskContract,
        taskReference: 'blocked-task',
        instructions: 'Corrected instructions'
      }
    };
    const launchCalls: any[] = [];
    const followUpCalls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const path = url.pathname;
      if (path === '/api/runs/41' && (init?.method || 'GET') === 'GET') {
        return jsonResponse(200, { run: blockedRun, review: { gate: { passed: true, code: 'ready', reasons: [], requiredChecks: [], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: 'sha256:blocked' } }, approval: null, publication: null, canApprove: false, canPublish: false, disabledReason: { code: 'RUN_NOT_REVIEW_READY', message: 'blocked' } } });
      }
      if (path === '/api/runs/42' && (init?.method || 'GET') === 'GET') {
        return jsonResponse(200, { run: passingRun, review: { gate: { passed: true, code: 'ready', reasons: [], requiredChecks: ['tests', 'api-contract'], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: passingRun.patchDigest } }, approval: null, publication: null, canApprove: true, canPublish: false, disabledReason: { code: 'REVIEW_APPROVAL_REQUIRED', message: 'Approve this exact candidate before publishing' } } });
      }
      if (/^\/api\/runs\/(41|42)\/events$/.test(path)) {
        return jsonResponse(200, { runId: 41, events: [], pagination: { limit: 200, offset: 0, total: 0, nextOffset: null } });
      }
      if (/^\/api\/repositories\/[^/]+\/runner-settings$/.test(path)) {
        return jsonResponse(200, { settings: repo('acme/permits') });
      }
      if (/^\/api\/runs\/(41|42)\/publication$/.test(path)) {
        return jsonResponse(200, { publication: null });
      }
      if (path.match(/\/follow-up$/)) {
        followUpCalls.push(path);
        return jsonResponse(409, { error: 'follow-up is not allowed for blocked runs', code: 'FOLLOW_UP_NOT_ALLOWED' });
      }
      if (path === '/api/runs' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        launchCalls.push(body);
        return jsonResponse(201, { run: { ...passingRun, id: 43, attempt: body.attempt, parentRunId: body.parentRunId, status: 'queued' } });
      }
      return jsonResponse(404, { error: `Unhandled ${init?.method || 'GET'} ${path}`, code: 'TEST_NOT_FOUND' });
    }));

    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/projects/acme%2Fpermits/runs/41');
    await router.isReady();
    const wrapper = mount(RunReviewView, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.text()).toContain('Create corrected attempt');
    expect(wrapper.find('#human-response').exists()).toBe(false);

    await wrapper.findAll('button').find(button => button.text().includes('Create corrected attempt'))!.trigger('click');
    await wrapper.find('#corrected-instructions').setValue('Updated blocked instructions');
    await wrapper.findAll('button').find(button => button.text().includes('Start attempt 2'))!.trigger('click');
    await flushPromises();
    expect(followUpCalls).toEqual([]);
    expect(launchCalls).toHaveLength(1);
    expect(launchCalls[0]).toMatchObject({
      attempt: 2,
      parentRunId: 41,
      launchKey: 'corrected:41:2',
      runnerSelection: { runnerId: 'claude_code' }
    });
    expect(launchCalls[0].task.taskReference).toBe('blocked-task');
    expect(launchCalls[0].task.instructions).toBe('Updated blocked instructions');
    expect(wrapper.text()).toContain('Started corrected attempt 2');
    expect(wrapper.text()).toContain('Open attempt 2 (run #43)');

    // Same-component route change clears blocked-action/message state and loads run 42.
    await router.push('/projects/acme%2Fpermits/runs/42');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Started corrected attempt 2');
    expect(wrapper.text()).not.toContain('Create corrected attempt');
    expect(wrapper.text()).toContain('Review ready');
    expect(wrapper.text()).toContain('Approve candidate');
  });
});
