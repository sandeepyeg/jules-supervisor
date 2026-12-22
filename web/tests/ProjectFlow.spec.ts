import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { routes } from '../src/router';
import ProjectView from '../src/views/ProjectView.vue';
import { setPortalKey } from '../src/api';
import type { RepositorySettings, RunSummary } from '../src/types';

function makeSettings(repositoryId: string, defaultRunner: string, enabled: string[]): RepositorySettings {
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
      { id: 'opencode', displayName: 'OpenCode', enabled: enabled.includes('opencode'), isDefault: defaultRunner === 'opencode', configured: true, ready: false, version: '2.5.1', reason: 'Not configured' }
    ]
  };
}

function runFor(repositoryId: string, id: number, runnerId: string, selectionSource: 'repo_default' | 'manual_override'): RunSummary {
  return {
    id,
    taskRef: 'permit-contact-preference',
    repositoryId,
    attempt: 1,
    parentRunId: null,
    status: 'queued',
    runner: { id: runnerId, version: '2.1.295', selectionSource },
    taskContract: {
      contractVersion: 1,
      repositoryId,
      taskReference: 'permit-contact-preference',
      issueReference: null,
      acceptanceCriteria: ['Add field'],
      approvedScope: { summary: 'Scoped change', paths: ['src/'] },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: '45d04b4'
    },
    baseCommit: '45d04b4',
    resultCommit: null,
    patchDigest: null,
    changedFiles: [],
    costUsd: null,
    followUp: null,
    terminalReason: null,
    outcomeSummary: null,
    question: null,
    createdAt: null,
    queuedAt: null,
    startedAt: null,
    verifyingAt: null,
    completedAt: null,
    updatedAt: null,
    heartbeatAt: null,
    leaseExpiresAt: null,
    cancelRequestedAt: null,
    reconciliation: null,
    checks: []
  };
}

describe('Authenticated connected-project flow (AS-23, AS-35)', () => {
  let repoA: RepositorySettings;
  let repoB: RepositorySettings;
  let runsByRepo: Record<string, RunSummary[]>;
  let launchBodies: any[];

  beforeEach(() => {
    setPortalKey('test_portal_secret');
    repoA = makeSettings('acme/permits', 'claude_code', ['claude_code', 'codex']);
    repoB = makeSettings('acme/other', 'codex', ['codex']);
    runsByRepo = { 'acme/permits': [], 'acme/other': [] };
    launchBodies = [];

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' }
      });

      if (url === '/api/repositories' && method === 'GET') {
        return json(200, { repositories: [repoA, repoB] });
      }
      const runnerMatch = url.match(/^\/api\/repositories\/([^/]+)\/runner-settings$/);
      if (runnerMatch && method === 'PUT') {
        const repositoryId = decodeURIComponent(runnerMatch[1]);
        const current = repositoryId === 'acme/permits' ? repoA : repoB;
        const updated: RepositorySettings = {
          ...current,
          enabledRunners: body.enabledRunners,
          defaultRunner: body.defaultRunner,
          runners: current.runners.map(runner => ({
            ...runner,
            enabled: body.enabledRunners.includes(runner.id),
            isDefault: body.defaultRunner === runner.id
          }))
        };
        if (repositoryId === 'acme/permits') repoA = updated;
        else repoB = updated;
        return json(200, { settings: updated });
      }
      const runsMatch = url.match(/^\/api\/runs\?repositoryId=([^&]+)/);
      if (runsMatch && method === 'GET') {
        const repositoryId = decodeURIComponent(runsMatch[1]);
        return json(200, {
          repositoryId,
          runs: runsByRepo[repositoryId] || [],
          pagination: { limit: 50, offset: 0, total: runsByRepo[repositoryId]?.length || 0, nextOffset: null }
        });
      }
      if (url === '/api/runs' && method === 'POST') {
        launchBodies.push(body);
        const repositoryId = body.task.repositoryId;
        const runnerId = body.runnerSelection?.runnerId || (repositoryId === 'acme/permits' ? 'claude_code' : 'codex');
        const run = runFor(
          repositoryId,
          (runsByRepo[repositoryId]?.length || 0) + 1,
          runnerId,
          body.runnerSelection?.runnerId ? 'manual_override' : 'repo_default'
        );
        runsByRepo[repositoryId].push(run);
        return json(201, { run });
      }
      return json(404, { error: `Unhandled ${method} ${url}`, code: 'TEST_NOT_FOUND' });
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
  });

  async function mountProject(path = '/projects/acme%2Fpermits') {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(path);
    await router.isReady();
    const wrapper = mount(ProjectView, { global: { plugins: [router] } });
    await flushPromises();
    return { wrapper, router };
  }

  it('internal task is default and launches with manual runner override from the picker', async () => {
    const { wrapper } = await mountProject();
    expect(wrapper.text()).toContain('Keep internal (default)');
    expect((wrapper.find('input[value="internal"]').element as HTMLInputElement).checked).toBe(true);

    await wrapper.find('#task-reference').setValue('permit-contact-preference');
    await wrapper.find('#base-commit').setValue('45d04b4');
    await wrapper.find('#criteria').setValue('Add contact preference\nKeep API contract valid');
    await wrapper.find('#scope-paths').setValue('src/forms/, fixtures/');
    await wrapper.findAll('button').find(button => button.text().includes('Prepare internal task'))!.trigger('click');

    expect(wrapper.text()).toContain('Internal task — no GitHub issue');
    expect(wrapper.text()).toContain('Use repo default');
    expect(wrapper.text()).toContain('Codex');

    const codexRadio = wrapper.findAll('input[type="radio"]').find(radio =>
      (radio.element as HTMLInputElement).value === 'codex' && radio.attributes('name') === 'runner-selection'
    );
    expect(codexRadio).toBeTruthy();
    await codexRadio!.setValue();
    await wrapper.findAll('button').find(button => button.text().includes('Queue run'))!.trigger('click');
    await flushPromises();

    expect(launchBodies).toHaveLength(1);
    expect(launchBodies[0].task.issueReference).toBeNull();
    expect(launchBodies[0].task.taskReference).toBe('permit-contact-preference');
    expect(launchBodies[0].runnerSelection).toEqual({ runnerId: 'codex' });
    expect(wrapper.text()).toContain('manual selection');
    expect(wrapper.text()).toContain('Run #1');
  });

  it('uses repo default without override, updates settings, and keeps two repo defaults separate', async () => {
    const { wrapper, router } = await mountProject('/projects/acme%2Fother');
    expect(wrapper.text()).toContain('acme/other');
    expect(wrapper.text()).toContain('Ready · 0.150.1');

    // Prepare an internal task first so the launch picker renders the repo default.
    await wrapper.find('#task-reference').setValue('other-internal-before-save');
    await wrapper.find('#base-commit').setValue('45d04b4');
    await wrapper.find('#criteria').setValue('Do the thing');
    await wrapper.findAll('button').find(button => button.text().includes('Prepare internal task'))!.trigger('click');
    expect(wrapper.text()).toContain('Codex@0.150.1');

    // Save runner settings for repo B (add claude_code and change default).
    const claudeCheckbox = wrapper.findAll('input[type="checkbox"]').find(checkbox => {
      const text = checkbox.element.parentElement?.textContent || '';
      return text.includes('Claude Code');
    });
    await claudeCheckbox!.setValue(true);
    const defaults = wrapper.findAll('input[name="default-runner"]');
    const claudeDefault = defaults.find(radio => (radio.attributes('value')) === 'claude_code');
    await claudeDefault!.setValue();
    await wrapper.findAll('button').find(button => button.text().includes('Save runner settings'))!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Runner settings saved');
    expect(repoB.enabledRunners).toContain('claude_code');
    expect(repoB.defaultRunner).toBe('claude_code');

    // Prepare internal task and launch using default (no runnerSelection sent).
    await wrapper.find('#task-reference').setValue('other-internal');
    await wrapper.find('#base-commit').setValue('45d04b4');
    await wrapper.find('#criteria').setValue('Do the thing');
    await wrapper.findAll('button').find(button => button.text().includes('Prepare internal task'))!.trigger('click');
    await wrapper.findAll('button').find(button => button.text().includes('Queue run'))!.trigger('click');
    await flushPromises();
    expect(launchBodies).toHaveLength(1);
    expect(launchBodies[0].task.repositoryId).toBe('acme/other');
    expect(launchBodies[0].runnerSelection).toBeUndefined();
    expect(wrapper.text()).toContain('repo default');

    // Switch to repo A and confirm its own default is still separate.
    await router.push('/projects/acme%2Fpermits');
    await wrapper.find('#repo-select').setValue('acme/permits');
    await flushPromises();
    expect(wrapper.text()).toContain('acme/permits');
    expect(wrapper.text()).toContain('Ready · 2.1.295');
    const permitsDefault = wrapper.findAll('input[name="default-runner"]').find(radio => radio.attributes('value') === 'claude_code');
    expect((permitsDefault!.element as HTMLInputElement).checked).toBe(true);
  });

  it('public routes never invoke authenticated project APIs or fetch', async () => {
    const fetchSpy = vi.mocked(globalThis.fetch as any);
    fetchSpy.mockClear();
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/demo');
    await router.isReady();
    const App = (await import('../src/App.vue')).default;
    const wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.text()).toContain('Recorded run · synthetic data');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
