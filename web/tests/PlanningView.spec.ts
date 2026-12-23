import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { routes } from '../src/router';
import PlanningView from '../src/views/PlanningView.vue';
import { setPortalKey } from '../src/api';

const REPO = 'acme-permits';

function repoResponse() {
  return {
    repositoryId: REPO,
    configured: true,
    enabledRunners: ['codex'],
    defaultRunner: 'codex',
    updatedAt: null,
    githubConfigured: true,
    publicationPolicy: { repositoryId: REPO, configured: true, allowedBaseBranches: ['feature/phase-10'], updatedAt: null, protectedBaseBranches: ['main', 'master', 'develop'] },
    routingPolicy: { repositoryId: REPO, configured: false, mode: 'off', policy: null, version: null, updatedAt: null },
    runners: [
      { id: 'claude_code', displayName: 'Claude Code', enabled: false, isDefault: false, configured: false, ready: false, version: '2.1.295', reason: 'Not configured' },
      { id: 'codex', displayName: 'Codex', enabled: true, isDefault: true, configured: true, ready: true, version: '0.150.1', reason: null },
      { id: 'opencode', displayName: 'OpenCode', enabled: false, isDefault: false, configured: false, ready: false, version: '2.5.1', reason: 'Not configured' }
    ]
  };
}

describe('Expanded epic/dependency planning UI (PlanningView)', () => {
  let epics: any[];
  let items: any[];
  let dependencies: Array<{ itemId: number; dependsOnItemId: number }>;
  let issueRequests: string[];
  let createdItemTitles: string[];
  let failNextDependency: boolean;

  beforeEach(() => {
    setPortalKey('test_portal_secret');
    epics = [];
    items = [];
    dependencies = [];
    issueRequests = [];
    createdItemTitles = [];
    failNextDependency = false;

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' }
      });
      const decoratedItem = (item: any) => ({
        ...item,
        issueMode: item.issue_mode || item.issueMode || 'internal',
        issueReference: item.issue_reference ?? item.issueReference ?? null,
        issueUrl: item.issue_url ?? item.issueUrl ?? null,
        issueSnapshot: item.issue_snapshot ?? item.issueSnapshot ?? null,
        taskReference: item.task_reference ?? item.taskReference ?? null,
        acceptanceCriteria: item.acceptance_criteria ?? item.acceptanceCriteria ?? [],
        approvedScope: item.approved_scope ?? item.approvedScope ?? null,
        checkProfile: item.check_profile ?? item.checkProfile ?? null,
        baseCommit: item.base_commit ?? item.baseCommit ?? null,
        instructions: item.instructions ?? null,
        currentRunId: item.current_run_id ?? item.currentRunId ?? null,
        currentRunStatus: item.current_run_id ? 'queued' : null,
        dependencies: dependencies.filter(dep => dep.itemId === item.id).map(dep => dep.dependsOnItemId)
      });

      if (url === '/api/repositories' && method === 'GET') {
        return json(200, { repositories: [repoResponse()] });
      }
      if (url.startsWith('/api/planning/board') && method === 'GET') {
        return json(200, {
          repositoryId: REPO,
          epics: epics.map(epic => ({
            ...epic,
            items: items.filter(item => item.epicId === epic.id).map(decoratedItem)
          }))
        });
      }
      if (url === '/api/planning/epics' && method === 'POST') {
        const epic = { id: epics.length + 1, repositoryId: body.repositoryId, title: body.title, description: body.description, status: 'open', items: [] };
        epics.push(epic);
        return json(201, { epic });
      }
      const itemsMatch = url.match(/^\/api\/planning\/epics\/(\d+)\/items$/);
      if (itemsMatch && method === 'POST') {
        const epicId = Number(itemsMatch[1]);
        const item = {
          id: items.length + 1,
          epicId,
          repositoryId: REPO,
          type: body.type || 'task',
          title: body.title,
          description: body.description || null,
          status: 'planned',
          ...body
        };
        items.push(item);
        createdItemTitles.push(String(body.title));
        return json(201, { item: decoratedItem(item) });
      }
      const itemMatch = url.match(/^\/api\/planning\/items\/(\d+)$/);
      if (itemMatch && method === 'PATCH') {
        const item = items.find(candidate => candidate.id === Number(itemMatch[1]));
        Object.assign(item, body);
        return json(200, { item: decoratedItem(item) });
      }
      const depMatch = url.match(/^\/api\/planning\/items\/(\d+)\/dependencies$/);
      if (depMatch && method === 'POST') {
        const itemId = Number(depMatch[1]);
        const dependsOnItemId = Number(body.dependsOnItemId);
        if (failNextDependency) {
          failNextDependency = false;
          return json(500, { error: 'Dependency service temporarily unavailable', code: 'DEPENDENCY_SAVE_FAILED' });
        }
        if (dependencies.some(dep => dep.itemId === itemId && dep.dependsOnItemId === dependsOnItemId)) {
          return json(409, { error: 'Dependency already exists', code: 'DEPENDENCY_EXISTS' });
        }
        dependencies.push({ itemId, dependsOnItemId });
        return json(201, { item: decoratedItem(items.find(candidate => candidate.id === itemId)) });
      }
      const rmDepMatch = url.match(/^\/api\/planning\/items\/(\d+)\/dependencies\/(\d+)$/);
      if (rmDepMatch && method === 'DELETE') {
        const itemId = Number(rmDepMatch[1]);
        const depId = Number(rmDepMatch[2]);
        dependencies = dependencies.filter(dep => !(dep.itemId === itemId && dep.dependsOnItemId === depId));
        return json(200, { item: decoratedItem(items.find(candidate => candidate.id === itemId)) });
      }
      const startMatch = url.match(/^\/api\/planning\/items\/(\d+)\/start-run$/);
      if (startMatch && method === 'POST') {
        const item = items.find(candidate => candidate.id === Number(startMatch[1]));
        const blocked = dependencies
          .filter(dep => dep.itemId === item.id)
          .map(dep => items.find(candidate => candidate.id === dep.dependsOnItemId))
          .filter(depItem => depItem && depItem.status !== 'done');
        if (blocked.length > 0) {
          return json(409, {
            error: 'Dependencies must be merged/done before starting this item',
            code: 'DEPENDENCIES_INCOMPLETE',
            details: { blocking: blocked.map(depItem => ({ itemId: depItem.id, title: depItem.title, status: depItem.status })) }
          });
        }
        item.status = 'in_progress';
        item.current_run_id = 77;
        return json(201, {
          item: decoratedItem(item),
          run: {
            id: 77, taskRef: item.taskReference, repositoryId: REPO, attempt: 1, parentRunId: null,
            status: 'queued', runner: { id: 'codex', version: '0.150.1', selectionSource: 'repo_default' },
            taskContract: { contractVersion: 1, repositoryId: REPO, taskReference: item.taskReference, issueReference: null, acceptanceCriteria: item.acceptanceCriteria, approvedScope: item.approvedScope, checkProfile: item.checkProfile, baseCommit: item.baseCommit },
            baseCommit: item.baseCommit, resultCommit: null, patchDigest: null, changedFiles: [], costUsd: null, followUp: null,
            terminalReason: null, outcomeSummary: null, question: null, createdAt: null, queuedAt: null, startedAt: null,
            verifyingAt: null, completedAt: null, updatedAt: null, heartbeatAt: null, leaseExpiresAt: null,
            cancelRequestedAt: null, reconciliation: null, checks: []
          }
        });
      }
      if (/\/api\/repositories\/[^/]+\/issues\/snapshot$/.test(url) && method === 'POST') {
        const issue = {
          number: body.issueNumber,
          title: 'Linked issue from GitHub',
          body: 'Issue body snapshot',
          state: 'open',
          url: `https://github.com/${REPO}/issues/${body.issueNumber}`,
          labels: []
        };
        return json(200, { issue, acceptanceCriteria: ['Criterion from linked issue'] });
      }
      if (/\/api\/repositories\/[^/]+\/issues\/preview$/.test(url) && method === 'POST') {
        issueRequests.push(`${method} preview`);
        return json(200, {
          preview: {
            title: body.title,
            body: `${body.description}\n\n## Acceptance criteria\n${(body.acceptanceCriteria || []).map((c: string) => `- [ ] ${c}`).join('\n')}`,
            labels: [],
            acceptanceCriteria: body.acceptanceCriteria || [],
            explicitPublishRequired: true
          }
        });
      }
      if (/\/api\/repositories\/[^/]+\/issues$/.test(url) && method === 'POST') {
        issueRequests.push(`${method} create confirm=${body.confirm}`);
        return json(201, {
          issue: {
            number: 88,
            title: body.title,
            body: body.acceptanceCriteria?.length ? `## Acceptance criteria\n- [ ] ${body.acceptanceCriteria[0]}` : '',
            state: 'open',
            url: `https://github.com/${REPO}/issues/88`,
            labels: []
          },
          issueReference: `${REPO}#88`,
          snapshot: {}
        });
      }
      return json(404, { error: `Unhandled ${method} ${url}`, code: 'TEST_NOT_FOUND' });
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
  });

  async function mountPlanning() {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(`/planning/${REPO}`);
    await router.isReady();
    const wrapper = mount(PlanningView, { global: { plugins: [router] } });
    await flushPromises();
    return { wrapper, router };
  }

  it('creates epic/items, defaults issue mode to internal, blocks run until dependency done, then starts run', async () => {
    const { wrapper } = await mountPlanning();
    expect(wrapper.find('h1').text()).toBe('Planning');

    await wrapper.find('#epic-title').setValue('Permit form uplift');
    await wrapper.find('#epic-description').setValue('Epic description');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('Permit form uplift');
    expect(wrapper.find('details.add-item-panel').exists()).toBe(true);

    const epicCard = wrapper.find('.epic-card');
    const internalRadio = epicCard.findAll('input[type="radio"][value="internal"]')[0];
    expect((internalRadio.element as HTMLInputElement).checked).toBe(true);

    // Add first internal task.
    await epicCard.find('input[id^="task-ref-"]').setValue('api-task');
    await epicCard.find('input[id^="item-title-"]').setValue('API: add contactPreference');
    await epicCard.find('textarea[id^="criteria-"]').setValue('Add field\nKeep contract valid');
    await epicCard.find('input[id^="base-commit-"]').setValue('45d04b4');
    await epicCard.find('input[id^="scope-"]').setValue('src/form.js');
    await epicCard.find('form.planning-form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('API: add contactPreference');
    expect(wrapper.text()).toContain('Internal');

    // Add second internal task.
    const epicCard2 = wrapper.find('.epic-card');
    await epicCard2.find('input[id^="task-ref-"]').setValue('ui-task');
    await epicCard2.find('input[id^="item-title-"]').setValue('UI: show contact preference');
    await epicCard2.find('textarea[id^="criteria-"]').setValue('Show field');
    await epicCard2.find('input[id^="base-commit-"]').setValue('45d04b4');
    await epicCard2.find('input[id^="scope-"]').setValue('src/ui.js');
    await epicCard2.find('form.planning-form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('UI: show contact preference');

    const itemCards = wrapper.findAll('.planning-item');
    expect(itemCards.length).toBe(2);
    const uiCard = itemCards[1];
    const depSelect = uiCard.find('select[id^="dep-"]');
    await depSelect.setValue('1');
    await uiCard.findAll('button').find(button => button.text() === 'Add dependency')!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Depends on:');
    expect(wrapper.text()).toContain('#1 API: add contactPreference');

    // Start run is disabled with an explanation until the known dependency is done.
    const uiCardBlocked = wrapper.findAll('.planning-item')[1];
    const blockedStart = uiCardBlocked.findAll('button').find(button => button.text() === 'Start run')!;
    expect(blockedStart.attributes('disabled')).toBeDefined();
    expect(uiCardBlocked.text()).toContain('Finish dependencies before starting');
    expect(uiCardBlocked.text()).toContain('#1 API: add contactPreference (planned)');

    // Mark dependency done then start the dependent task.
    const apiCardAfter = wrapper.findAll('.planning-item')[0];
    await apiCardAfter.findAll('button').find(button => button.text() === 'Mark done')!.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('.planning-item')[0].text()).toContain('Done');
    const uiCardReady = wrapper.findAll('.planning-item')[1];
    await uiCardReady.findAll('button').find(button => button.text() === 'Start run')!.trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="status"]').text()).toContain('Started run #77');
    expect(wrapper.findAll('[role="status"]').filter(node => node.text().includes('Started run #77'))).toHaveLength(1);
    expect(wrapper.text()).toContain('Current run:');
    const runLink = wrapper.find('a[href="/projects/acme-permits/runs/77"]');
    expect(runLink.exists()).toBe(true);
  });

  it('paginates the epic list with range, page size and previous/next controls', async () => {
    epics = Array.from({ length: 12 }, (_, index) => ({
      id: index + 1,
      repositoryId: REPO,
      title: `Epic ${index + 1}`,
      description: null,
      status: 'open'
    }));
    const { wrapper } = await mountPlanning();
    expect(wrapper.findAll('.epic-card').length).toBe(5);
    expect(wrapper.text()).toContain('Showing 1–5 of 12 epics');
    expect(wrapper.find('.planning-epic-pagination').text()).toContain('Page 1 of 3');

    await wrapper.findAll('button').find(button => button.text().includes('Next'))!.trigger('click');
    expect(wrapper.findAll('.epic-card').length).toBe(5);
    expect(wrapper.findAll('.epic-card')[0].text()).toContain('Epic 6');
    expect(wrapper.text()).toContain('Showing 6–10 of 12 epics');
    expect(wrapper.find('.planning-epic-pagination').text()).toContain('Page 2 of 3');

    await wrapper.find('#epic-page-size').setValue('10');
    expect(wrapper.findAll('.epic-card').length).toBe(10);
    expect(wrapper.text()).toContain('Showing 1–10 of 12 epics');
    expect(wrapper.find('.planning-epic-pagination').text()).toContain('Page 1 of 2');

    await wrapper.findAll('button').find(button => button.text().includes('Next'))!.trigger('click');
    expect(wrapper.findAll('.epic-card').length).toBe(2);
    expect(wrapper.findAll('.epic-card')[0].text()).toContain('Epic 11');
    expect(wrapper.text()).toContain('Showing 11–12 of 12 epics');
  });

  it('supports linked issue snapshot and explicit create-issue preview/publish without automatic creation', async () => {
    const { wrapper } = await mountPlanning();
    await wrapper.find('#epic-title').setValue('Issue-linked epic');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    let card = wrapper.find('.epic-card');

    // Linked existing issue: fetch snapshot and fill criteria.
    await card.find('input[type="radio"][value="linked"]').setValue(true);
    await card.find('input[id^="issue-num-"]').setValue('42');
    await card.findAll('button').find(button => button.text() === 'Fetch issue snapshot')!.trigger('click');
    await flushPromises();
    expect(card.text()).toContain('Linked acme-permits#42');
    expect((card.find('textarea[id^="criteria-"]').element as HTMLTextAreaElement).value).toContain('Criterion from linked issue');
    await card.find('input[id^="item-title-"]').setValue('Linked item');
    await card.find('form.planning-form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('GitHub issue acme-permits#42');
    expect(issueRequests.length).toBe(0);

    // Create new issue: preview first, explicit publish only after click.
    card = wrapper.find('.epic-card');
    await card.find('input[type="radio"][value="created"]').setValue(true);
    await card.find('input[id^="item-title-"]').setValue('Created issue item');
    await card.find('textarea[id^="criteria-"]').setValue('Created criterion');
    await card.findAll('button').find(button => button.text() === 'Preview new issue')!.trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="status"]').text()).toContain('Issue preview ready');
    expect(card.text()).toContain('Preview (not published)');
    expect(issueRequests).toEqual(['POST preview']);

    await card.findAll('button').find(button => button.text() === 'Publish issue to GitHub')!.trigger('click');
    await flushPromises();
    expect(issueRequests).toEqual(['POST preview', 'POST create confirm=true']);
    card = wrapper.find('.epic-card');
    expect(card.text()).toContain('Created and linked acme-permits#88');
    await card.find('form.planning-form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('GitHub issue acme-permits#88');
  });

  it('keeps dependency selectors per item and retries a failed dependency without duplicating the item', async () => {
    const { wrapper } = await mountPlanning();
    await wrapper.find('#epic-title').setValue('Retry epic');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    const epicCard = wrapper.find('.epic-card');

    await epicCard.find('input[id^="task-ref-"]').setValue('first');
    await epicCard.find('input[id^="item-title-"]').setValue('First item');
    await epicCard.find('textarea[id^="criteria-"]').setValue('Criterion');
    await epicCard.find('input[id^="base-commit-"]').setValue('45d04b4');
    await epicCard.find('input[id^="scope-"]').setValue('src/a.js');
    await epicCard.find('form.planning-form').trigger('submit');
    await flushPromises();

    await epicCard.find('input[id^="task-ref-"]').setValue('second');
    await epicCard.find('input[id^="item-title-"]').setValue('Second item');
    await epicCard.find('textarea[id^="criteria-"]').setValue('Criterion');
    await epicCard.find('input[id^="base-commit-"]').setValue('45d04b4');
    await epicCard.find('input[id^="scope-"]').setValue('src/b.js');
    await epicCard.find('form.planning-form').trigger('submit');
    await flushPromises();

    let cards = wrapper.findAll('.planning-item');
    expect(cards.length).toBe(2);
    const firstSelect = cards[0].find('select[id^="dep-"]');
    const secondSelect = cards[1].find('select[id^="dep-"]');
    await firstSelect.setValue('2');
    expect((firstSelect.element as HTMLSelectElement).value).toBe('2');
    expect((secondSelect.element as HTMLSelectElement).value).toBe('');

    // Partial save: the item is created, then the dependency fails.
    failNextDependency = true;
    cards = wrapper.findAll('.planning-item');
    await cards[1].find('select[id^="dep-"]').setValue('1');
    await epicCard.find('input[id^="task-ref-"]').setValue('partial');
    await epicCard.find('input[id^="item-title-"]').setValue('Partial dependency item');
    await epicCard.find('textarea[id^="criteria-"]').setValue('Criterion');
    await epicCard.find('input[id^="base-commit-"]').setValue('45d04b4');
    await epicCard.find('input[id^="scope-"]').setValue('src/c.js');
    const depSelects = epicCard.findAll('select[id^="dep-"]');
    await depSelects[depSelects.length - 1].setValue('1');
    await epicCard.find('form.planning-form').trigger('submit');
    await flushPromises();

    expect(wrapper.find('[role="alert"]').text()).toContain('Dependency service temporarily unavailable');
    expect(wrapper.find('[role="alert"]').text()).toContain('without creating another item');
    expect(createdItemTitles.filter(title => title === 'Partial dependency item').length).toBe(1);
    expect(wrapper.text()).toContain('Partial dependency item');

    // Retry saves only the dependency against the already-created item.
    const retryForm = wrapper.find('.add-item-panel form.planning-form');
    await retryForm.trigger('submit');
    await flushPromises();
    expect(createdItemTitles.filter(title => title === 'Partial dependency item').length).toBe(1);
    const partialItem = wrapper.findAll('.planning-item').find(card => card.find('.planning-item-head strong').text() === 'Partial dependency item')!;
    expect(partialItem.text()).toContain('Depends on:');
    expect(partialItem.text()).toContain('#1 First item');
  });
});
