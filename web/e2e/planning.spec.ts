import { expect, test } from '@playwright/test';

const REPO = 'acme-permits';

const epic = {
  id: 1,
  repositoryId: REPO,
  title: 'Permit form uplift',
  description: 'Synthetic planning epic',
  status: 'open',
  items: [
    {
      id: 1,
      epicId: 1,
      repositoryId: REPO,
      type: 'task',
      title: 'API: expose contactPreference',
      description: 'Internal API task',
      status: 'done',
      issueMode: 'internal',
      issueReference: null,
      issueUrl: null,
      issueSnapshot: null,
      taskReference: 'api-task',
      acceptanceCriteria: ['Add field'],
      approvedScope: { summary: 'API', paths: ['src/form.js'] },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: '45d04b4',
      instructions: null,
      currentRunId: 5,
      currentRunStatus: 'review_ready',
      dependencies: [],
      createdAt: null,
      updatedAt: null
    },
    {
      id: 2,
      epicId: 1,
      repositoryId: REPO,
      type: 'task',
      title: 'UI: show contact preference',
      description: 'Depends on API item',
      status: 'planned',
      issueMode: 'linked',
      issueReference: `${REPO}#42`,
      issueUrl: `https://github.com/${REPO}/issues/42`,
      issueSnapshot: { title: 'Linked issue' },
      taskReference: 'ui-task',
      acceptanceCriteria: ['Show field'],
      approvedScope: { summary: 'UI', paths: ['src/ui.js'] },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: '45d04b4',
      instructions: null,
      currentRunId: null,
      currentRunStatus: null,
      dependencies: [1],
      createdAt: null,
      updatedAt: null
    }
  ]
};

test.describe('Expanded planning screen', () => {
  test('shows epic, internal/linked issue items and dependencies; starts a run after dependency done', async ({ page }) => {
    await page.addInitScript(() => {
      window.sessionStorage.setItem('agent_supervisor_portal_key', 'test_portal_key');
    });
    let started = false;
    const uiItem = { ...epic.items[1] };
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const json = (body: unknown, status = 200) => route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body)
      });
      if (url.pathname === '/api/repositories' && method === 'GET') {
        return json({
          repositories: [{
            repositoryId: REPO,
            configured: true,
            enabledRunners: ['codex'],
            defaultRunner: 'codex',
            updatedAt: null,
            githubConfigured: true,
            publicationPolicy: { repositoryId: REPO, configured: true, allowedBaseBranches: ['feature/phase-10'], updatedAt: null, protectedBaseBranches: ['main', 'master', 'develop'] },
            routingPolicy: { repositoryId: REPO, configured: false, mode: 'off', policy: null, version: null, updatedAt: null },
            runners: [{ id: 'codex', displayName: 'Codex', enabled: true, isDefault: true, configured: true, ready: true, version: '0.150.1', reason: null }]
          }]
        });
      }
      if (url.pathname === '/api/planning/board' && method === 'GET') {
        return json({ repositoryId: REPO, epics: [{ ...epic, items: [epic.items[0], uiItem] }] });
      }
      if (url.pathname === '/api/planning/items/2/start-run' && method === 'POST') {
        started = true;
        Object.assign(uiItem, { status: 'in_progress', currentRunId: 77, currentRunStatus: 'queued' });
        return json({ item: uiItem, run: { id: 77 } }, 201);
      }
      return json({ error: `Unhandled ${method} ${url.pathname}`, code: 'TEST_NOT_FOUND' }, 404);
    });

    await page.goto('/app/planning/acme-permits');
    await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Permit form uplift' })).toBeVisible();
    await expect(page.getByText('API: expose contactPreference', { exact: true })).toBeVisible();
    await expect(page.getByText('UI: show contact preference', { exact: true })).toBeVisible();
    await expect(page.getByText('Internal').first()).toBeVisible();
    await expect(page.getByText('GitHub issue acme-permits#42')).toBeVisible();
    await expect(page.getByText('#1 API: expose contactPreference').first()).toBeVisible();

    await page.getByRole('button', { name: 'Start run' }).last().click();
    await expect(page.getByText('Started run #77')).toBeVisible();
    await expect(page.getByRole('link', { name: /#77/ })).toHaveAttribute('href', '/app/projects/acme-permits/runs/77');
    expect(started).toBe(true);
  });
});
