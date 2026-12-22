import { expect, test } from '@playwright/test';
import { permitDemo } from '../src/fixtures/permitDemo';

const passing = permitDemo.attempts[1];

const settings = {
  repositoryId: 'acme-permits',
  configured: true,
  enabledRunners: ['claude_code', 'codex'],
  defaultRunner: 'claude_code',
  updatedAt: null,
  githubConfigured: true,
  publicationPolicy: {
    repositoryId: 'acme-permits',
    configured: true,
    allowedBaseBranches: ['feature/phase-10'],
    updatedAt: null,
    protectedBaseBranches: ['main', 'master', 'develop']
  },
  runners: [
    { id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null },
    { id: 'codex', displayName: 'Codex', enabled: true, isDefault: false, configured: true, ready: true, version: '0.150.1', reason: null },
    { id: 'opencode', displayName: 'OpenCode', enabled: false, isDefault: false, configured: true, ready: false, version: '2.5.1', reason: 'Not configured' }
  ]
};

const run = {
  ...passing.run,
  repositoryId: 'acme-permits'
};

const publication = {
  ...passing.publication!,
  repositoryId: 'acme-permits',
  baseBranch: 'feature/phase-10',
  headBranch: 'feature/agent-supervisor-run-102'
};

test.describe('Authenticated run review path', () => {
  test('loads review evidence, supports approve action and disables invalid publication until approval', async ({ page }) => {
    await page.addInitScript(() => {
      window.sessionStorage.setItem('agent_supervisor_portal_key', 'test_portal_key');
    });
    const calls: Array<{ method: string; url: string }> = [];
    let approved = false;
    let published = false;

    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      calls.push({ method, url: url.pathname + url.search });
      const json = (body: unknown, status = 200) => route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body)
      });

      if (url.pathname === '/api/runs/102' && method === 'GET') {
        return json({ run: { ...run, status: 'review_ready', checks: run.checks } });
      }
      if (url.pathname === '/api/runs/102/events' && method === 'GET') {
        return json({
          runId: 102,
          events: passing.events,
          pagination: { limit: 200, offset: 0, total: passing.events.length, nextOffset: null }
        });
      }
      if (url.pathname === '/api/repositories/acme-permits/runner-settings' && method === 'GET') {
        return json({ settings });
      }
      if (url.pathname === '/api/runs/102/publication' && method === 'GET') {
        return json({ publication: published ? publication : null });
      }
      if (url.pathname === '/api/runs/102/approve' && method === 'POST') {
        approved = true;
        return json({
          run: { ...run, status: 'review_ready' },
          gate: { passed: true, code: 'ready', reasons: [], requiredChecks: ['tests', 'api-contract'], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: run.patchDigest } },
          approval: { id: 1, actor: 'operator', candidatePatchDigest: run.patchDigest }
        });
      }
      if (url.pathname === '/api/runs/102/publish' && method === 'POST') {
        if (!approved) {
          return json({ error: 'Publication requires explicit human review approval', code: 'REVIEW_APPROVAL_REQUIRED' }, 409);
        }
        published = true;
        return json({
          publication,
          reconciled: false,
          gate: { passed: true, code: 'ready', reasons: [], requiredChecks: [], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: run.patchDigest } }
        }, 201);
      }
      return json({ error: `Unhandled ${method} ${url.pathname}`, code: 'TEST_NOT_FOUND' }, 404);
    });

    await page.goto('/app/projects/acme-permits/runs/102');
    await expect(page.getByRole('heading', { name: /Add contact preference to the permit form/ })).toBeVisible();
    await expect(page.getByText('Review ready').first()).toBeVisible();
    await expect(page.getByText('claude_code@2.1.295').first()).toBeVisible();
    await expect(page.getByText('Validated 1 response fixture against openapi.json')).toBeVisible();

    const approve = page.getByRole('button', { name: 'Approve reviewed candidate' });
    await expect(approve).toBeVisible();
    const publish = page.getByRole('button', { name: 'Publish verified draft PR' });
    await expect(publish).toBeVisible();
    await expect(page.getByLabel('Allowed base branch')).toHaveValue('feature/phase-10');

    // Publication before explicit approval is rejected by the server and surfaced clearly.
    await publish.click();
    await expect(page.getByRole('alert')).toContainText('approval');
    expect(published).toBe(false);

    await approve.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Review approved by operator.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish verified draft PR' })).toBeVisible();

    const publishAfterApproval = page.getByRole('button', { name: 'Publish verified draft PR' });
    await publishAfterApproval.click();
    await expect(page.getByText(/Draft PR #17 published against feature\/phase-10/)).toBeVisible();
    await expect(page.getByRole('link', { name: /PR #17 on GitHub/ })).toHaveAttribute('href', 'https://github.com/example/permits/pull/17');

    const approveCall = calls.find(call => call.url.startsWith('/api/runs/102/approve'));
    expect(approveCall?.method).toBe('POST');
    const publishCall = calls.find(call => call.url.startsWith('/api/runs/102/publish'));
    expect(publishCall?.method).toBe('POST');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  });

  test('public review route does not query private APIs without portal key', async ({ page }) => {
    const apiCalls: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/')) apiCalls.push(request.url());
    });
    await page.goto('/app/projects/acme-permits/runs/102');
    await expect(page.getByText('Sign in to review this run')).toBeVisible();
    expect(apiCalls).toEqual([]);
  });
});
