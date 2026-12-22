import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { permitDemo } from '../src/fixtures/permitDemo';

const screenshotDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/design/screenshots');
fs.mkdirSync(screenshotDir, { recursive: true });

const REPO = 'acme-permits';

const settings = {
  repositoryId: REPO,
  configured: true,
  enabledRunners: ['claude_code', 'codex'],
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
    { id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null },
    { id: 'codex', displayName: 'Codex', enabled: true, isDefault: false, configured: true, ready: true, version: '0.150.1', reason: null }
  ]
};

function run(id: number, status: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    ...permitDemo.attempts[1].run,
    id,
    repositoryId: REPO,
    status,
    title,
    taskRef: `task-${id}`,
    taskContract: {
      ...permitDemo.attempts[1].run.taskContract,
      repositoryId: REPO,
      taskReference: `task-${id}`,
      title,
      description: `Requested change for ${title}`
    },
    checks: [],
    ...extra
  };
}

function json(route: any, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test.describe('Private operator Work and compact New task composer', () => {
  test('Work prioritizes attention, resets context, and compact composer validates before sending', async ({ page }) => {
    await page.addInitScript(() => {
      window.sessionStorage.setItem('agent_supervisor_portal_key', 'test_portal_key');
    });
    const width = page.viewportSize()!.width;
    const launched: any[] = [];
    const runsByRepository: Record<string, any[]> = {
      [REPO]: [
        run(1, 'review_ready', 'Review ready permit task'),
        run(2, 'blocked', 'Blocked permit contract task'),
        run(3, 'running', 'Running permit task'),
        run(4, 'needs_input', 'Question about permit task')
      ],
      'acme-other': [
        run(9, 'blocked', 'Other repository task')
      ]
    };

    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.pathname === '/api/repositories' && method === 'GET') {
        return json(route, {
          repositories: [
            settings,
            {
              ...settings,
              repositoryId: 'acme-other',
              publicationPolicy: { ...settings.publicationPolicy, repositoryId: 'acme-other' }
            }
          ]
        });
      }
      if (url.pathname === '/api/runs' && method === 'GET') {
        const repositoryId = url.searchParams.get('repositoryId') || '';
        return json(route, {
          repositoryId,
          runs: runsByRepository[repositoryId] || [],
          pagination: { limit: 50, offset: 0, total: (runsByRepository[repositoryId] || []).length, nextOffset: null }
        });
      }
      if (url.pathname === `/api/repositories/${encodeURIComponent(REPO)}/defaults` && method === 'GET') {
        return json(route, {
          defaults: {
            repositoryId: REPO,
            ready: true,
            blockers: [],
            project: { repositoryId: REPO },
            defaultRunner: { runnerId: 'claude_code', displayName: 'Claude Code', version: '2.1.295', selectionSource: 'repo_default', configured: true, ready: true, reason: null },
            enabledRunners: ['claude_code', 'codex'],
            checkProfile: { id: 'node-api', version: 1, source: 'server_configuration', checks: [{ checkKey: 'tests', type: 'command', required: true }, { checkKey: 'api-contract', type: 'openapi', required: true }] },
            targetBranch: { allowedBaseBranches: ['feature/phase-10'], defaultBaseBranch: 'feature/phase-10' },
            baseCommit: { sha: '4f6a1c2d9e8b7a6f5e4d3c2b1a0f9e8d7c6b5a40', source: 'feature/phase-10 (local mirror)' },
            githubConfigured: true
          }
        });
      }
      if (url.pathname === '/api/runs' && method === 'POST') {
        launched.push(JSON.parse(request.postData() || '{}'));
        return json(route, { run: run(501, 'queued', 'New synthetic task') }, 201);
      }
      return json(route, { error: `Unhandled ${method} ${url.pathname}`, code: 'TEST_NOT_FOUND' }, 404);
    });

    await page.goto(`/app/projects/${encodeURIComponent(REPO)}`);
    await expect(page.getByRole('heading', { name: 'Work', level: 1 })).toBeVisible();
    await expectPrivateBrand(page);
    const rows = page.locator('.work-run-row');
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText('Blocked permit contract task');
    const controlFonts = await page.evaluate(() => ({
      search: getComputedStyle(document.querySelector('#work-search')!).fontFamily,
      button: getComputedStyle(document.querySelector('.button.primary')!).fontFamily,
      select: getComputedStyle(document.querySelector('#header-repo-select')!).fontFamily
    }));
    expect(controlFonts.search).toContain('Poppins');
    expect(controlFonts.button).toContain('Poppins');
    expect(controlFonts.select).toContain('Poppins');

    // Skip link focus is visible and moves to main content from the start of the document.
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    const outline = await skip.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(outline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    await expect(page.getByRole('button', { name: 'Needs attention' })).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Needs attention' }).click();
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#work-search')).toBeVisible();
    await expectNoOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `operator-work-${width}.png`), fullPage: true });

    // Compact composer: one defaults card, no premature success, inline validation with focus, then ready state.
    await page.getByRole('link', { name: 'New task' }).first().click();
    await expect(page.getByRole('heading', { name: 'New task', level: 1 })).toBeVisible();
    await expect(page.getByText('Project defaults')).toBeVisible();
    await expect(page.getByText('Complete required fields')).toBeVisible();
    await expect(page.getByText('0 of 4 required fields complete.')).toBeVisible();
    await expect(page.getByText('Ready to submit')).toHaveCount(0);
    await expect(page.locator('#new-task-title')).toBeVisible();
    await expectNoOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `operator-composer-${width}.png`), fullPage: true });

    await page.getByRole('button', { name: 'Start task' }).click();
    await expect(page.locator('.field-error')).toHaveCount(4);
    await expect(page.locator('#new-task-title')).toBeFocused();
    await expect(page.getByText('Complete the highlighted fields')).toBeVisible();
    expect(launched).toEqual([]);

    await page.locator('#new-task-title').fill('Add contact preference to permit response');
    await page.locator('#new-task-change').fill('Return contactPreference from the synthetic permit response.');
    await page.locator('#new-task-criteria').fill('Response includes contactPreference\nOrdinary tests pass');
    await page.locator('#new-task-files').fill('src/form.js, fixtures/api-responses.json');
    await expect(page.getByText('Ready to submit')).toBeVisible();
    await expect(page.getByText('Complete required fields')).toHaveCount(0);
    await page.getByRole('button', { name: 'Start task' }).click();
    await expect(page).toHaveURL(/\/app\/projects\/acme-permits\/runs\/501\?created=1$/);
    await expect.poll(() => launched.length).toBe(1);
    expect(launched[0].task).toMatchObject({
      repositoryId: REPO,
      title: 'Add contact preference to permit response',
      description: 'Return contactPreference from the synthetic permit response.',
      acceptanceCriteria: ['Response includes contactPreference', 'Ordinary tests pass'],
      approvedScope: { summary: 'Add contact preference to permit response', paths: ['src/form.js', 'fixtures/api-responses.json'] },
      checkProfile: { id: 'node-api', version: 1 },
      baseCommit: '4f6a1c2d9e8b7a6f5e4d3c2b1a0f9e8d7c6b5a40'
    });
  });

  test('private root and legacy public paths are gated behind operator sign-in', async ({ page }) => {
    const apiCalls: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/')) apiCalls.push(request.url());
    });
    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
    await expect(page).toHaveURL(/\/app\/projects$/);
    await expectPrivateBrand(page);
    await expect(page.locator('a[href*="/demo"]')).toHaveCount(0);
    await page.goto('/app/demo');
    await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
    await expect(page).toHaveURL(/\/app\/projects$/);
    await page.goto('/app/connect');
    await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
    await expect(page).toHaveURL(/\/app\/projects$/);
    expect(apiCalls).toEqual([]);
  });
});

async function expectPrivateBrand(page: Page) {
  const brand = page.locator('.brand-link img.brand-mark');
  await expect(page.locator('.brand-link')).toContainText('Agent Supervisor');
  await expect(brand).toHaveAttribute('alt', '');
  await expect.poll(() => brand.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
  const brandSrc = await brand.evaluate(image => (image as HTMLImageElement).currentSrc || (image as HTMLImageElement).src);
  expect(new URL(brandSrc).pathname).toMatch(/^\/app\/assets\/brand-mark-[^/]+\.svg$/);
  const faviconHref = await page.locator('link[rel="icon"]').getAttribute('href');
  expect(faviconHref).toMatch(/^\/app\/assets\/brand-mark-[^/]+\.svg$/);
  const response = await page.request.get(new URL(faviconHref!, page.url()).toString());
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('image/svg+xml');
  const faviconSvg = await response.text();
  expect(faviconSvg).toContain('<svg');
  expect(faviconSvg).toContain('fill="#214237"');
  expect(faviconSvg).toContain('fill="#2F5D50"');
  expect(faviconSvg).not.toContain('#B8E195');
  const fontAudit = await page.evaluate(async () => {
    const poppins = await document.fonts.load('400 16px Poppins');
    const mono = await document.fonts.load('400 16px "IBM Plex Mono"');
    const code = document.createElement('code');
    code.textContent = 'font sample';
    document.body.appendChild(code);
    const codeFamily = getComputedStyle(code).fontFamily;
    code.remove();
    return {
      poppins: poppins.length,
      mono: mono.length,
      bodyFamily: getComputedStyle(document.body).fontFamily,
      codeFamily,
      resources: performance.getEntriesByType('resource').map(entry => entry.name).filter(name => /\.woff2(?:\?|$)/.test(name))
    };
  });
  expect(fontAudit.poppins).toBeGreaterThan(0);
  expect(fontAudit.mono).toBeGreaterThan(0);
  expect(fontAudit.bodyFamily).toContain('Poppins');
  expect(fontAudit.codeFamily).toContain('IBM Plex Mono');
  expect(fontAudit.resources.length).toBeGreaterThan(0);
  for (const resource of fontAudit.resources) {
    expect(new URL(resource).pathname).toMatch(/^\/app\/assets\/.*\.woff2$/);
  }
  const fontResponse = await page.request.get(fontAudit.resources[0]);
  expect(fontResponse.status()).toBe(200);
  expect(fontResponse.headers()['content-type']).toContain('font/woff2');
  const licenseHref = await page.locator('link[rel="license"]').getAttribute('href');
  expect(licenseHref).toMatch(/^\/app\/assets\/licenses-[^/]+\.txt$/);
  const licenseResponse = await page.request.get(new URL(licenseHref!, page.url()).toString());
  expect(licenseResponse.status()).toBe(200);
  const licenseText = await licenseResponse.text();
  expect(licenseText).toContain('SIL OPEN FONT LICENSE Version 1.1');
  expect(licenseText).toContain('POPPINS');
  expect(licenseText).toContain('IBM PLEX MONO');
}

async function expectNoOverflow(page: any) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
}
