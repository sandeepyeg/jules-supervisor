import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { permitDemo } from '../src/fixtures/permitDemo';

const screenshotDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/design/screenshots');
fs.mkdirSync(screenshotDir, { recursive: true });

const REPO = 'acme-permits';
const passing = permitDemo.attempts[1];
const baseRun = { ...passing.run, repositoryId: REPO, title: 'Add contact preference to the permit form' };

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
    { id: 'codex', displayName: 'Codex', enabled: true, isDefault: false, configured: true, ready: true, version: '0.150.1', reason: null },
    { id: 'opencode', displayName: 'OpenCode', enabled: false, isDefault: false, configured: true, ready: false, version: '2.5.1', reason: 'Not configured' }
  ]
};

const fullPatch = `diff --git a/src/forms/permitForm.ts b/src/forms/permitForm.ts
--- a/src/forms/permitForm.ts
+++ b/src/forms/permitForm.ts
@@ -1,3 +1,4 @@
-export function buildPermitResponse(permitType = 'residential') {
-  return { permitType };
+export function buildPermitResponse(permitType = 'residential', contactPreference = 'email') {
+  return { permitType, contactPreference };
 }
diff --git a/fixtures/permit-response.json b/fixtures/permit-response.json
--- a/fixtures/permit-response.json
+++ b/fixtures/permit-response.json
@@ -1 +1 @@
-{"permitType":"residential"}
+{"permitType":"residential","contactPreference":"email"}
`;

const manifest = {
  runId: 102,
  attempt: 2,
  taskRef: baseRun.taskRef,
  candidateRevision: null,
  candidatePatchDigest: baseRun.patchDigest,
  changedFiles: ['src/forms/permitForm.ts', 'fixtures/permit-response.json', 'assets/synthetic-sample.bin'],
  files: [
    {
      path: 'src/forms/permitForm.ts',
      binary: false,
      previewText: fullPatch.split('diff --git a/fixtures')[0],
      previewTruncated: true,
      totalChars: 180,
      fullAvailable: true
    },
    {
      path: 'fixtures/permit-response.json',
      binary: false,
      previewText: `diff --git a/fixtures/permit-response.json b/fixtures/permit-response.json
--- a/fixtures/permit-response.json
+++ b/fixtures/permit-response.json
@@ -1 +1 @@
-{"permitType":"residential"}
+{"permitType":"residential","contactPreference":"email"}`,
      previewTruncated: false,
      totalChars: 100,
      fullAvailable: true
    },
    {
      path: 'assets/synthetic-sample.bin',
      binary: true,
      previewText: null,
      previewTruncated: false,
      totalChars: 16,
      fullAvailable: true
    }
  ],
  fullPatchChars: fullPatch.length,
  fullAvailable: true
};

function json(route: any, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function reviewState(approved: boolean, published: boolean, publication: unknown) {
  return {
    gate: {
      passed: true,
      code: 'ready',
      reasons: [],
      requiredChecks: ['tests', 'api-contract'],
      missing: [],
      stale: [],
      failed: [],
      candidate: { revision: null, patchDigest: baseRun.patchDigest }
    },
    approval: approved
      ? { id: 1, actor: 'reviewer-alice', candidateRevision: null, candidatePatchDigest: baseRun.patchDigest, approvedAt: '2026-12-22T11:00:00.000Z', matchesCandidate: true }
      : null,
    publication: published ? publication : null,
    canApprove: !approved && !published,
    canPublish: approved && !published,
    disabledReason: published
      ? null
      : approved
        ? null
        : { code: 'REVIEW_APPROVAL_REQUIRED', message: 'Approve this exact candidate before publishing' }
  };
}

test.describe('Authenticated task detail review flow', () => {
  test('inspects per-file/full diffs, approves the exact candidate and publishes a draft PR without merge', async ({ page }) => {
    await page.addInitScript(() => {
      window.sessionStorage.setItem('agent_supervisor_portal_key', 'test_portal_key');
    });
    const calls: Array<{ method: string; path: string; body?: any }> = [];
    let approved = false;
    let published = false;
    const publication = {
      ...passing.publication!,
      repositoryId: REPO,
      baseBranch: 'feature/phase-10',
      headBranch: 'agent-supervisor/run-102',
      prUrl: 'https://github.com/example/permits/pull/17'
    };

    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const body = request.postData() ? JSON.parse(request.postData()!) : undefined;
      calls.push({ method, path: url.pathname, body });

      if (url.pathname === '/api/runs/102' && method === 'GET') {
        return json(route, { run: { ...baseRun, status: 'review_ready', checks: baseRun.checks }, review: reviewState(approved, published, publication) });
      }
      if (url.pathname === '/api/runs/102/events' && method === 'GET') {
        return json(route, { runId: 102, events: passing.events, pagination: { limit: 200, offset: 0, total: passing.events.length, nextOffset: null } });
      }
      if (url.pathname === `/api/repositories/${REPO}/runner-settings` && method === 'GET') {
        return json(route, { settings });
      }
      if (url.pathname === '/api/runs/102/diff' && method === 'GET') {
        return json(route, manifest);
      }
      if (url.pathname === '/api/runs/102/diff/full' && method === 'GET') {
        return route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', body: fullPatch });
      }
      if (url.pathname === '/api/runs/102/approve' && method === 'POST') {
        approved = true;
        return json(route, {
          run: { ...baseRun, status: 'review_ready' },
          gate: reviewState(true, false, null).gate,
          approval: { id: 1, actor: body?.actor || 'operator', candidatePatchDigest: baseRun.patchDigest }
        });
      }
      if (url.pathname === '/api/runs/102/publish' && method === 'POST') {
        if (!approved) {
          return json(route, { error: 'Publication requires explicit human review approval', code: 'REVIEW_APPROVAL_REQUIRED' }, 409);
        }
        published = true;
        return json(route, { publication, reconciled: false, gate: reviewState(true, true, publication).gate }, 201);
      }
      if (url.pathname === '/api/runs/102/publication' && method === 'GET') {
        return json(route, { publication: published ? publication : null });
      }
      return json(route, { error: `Unhandled ${method} ${url.pathname}`, code: 'TEST_NOT_FOUND' }, 404);
    });

    await page.goto(`/app/projects/${REPO}/runs/102`);
    await expect(page.getByRole('heading', { name: 'Add contact preference to the permit form', level: 1 })).toBeVisible();
    expect(await page.locator('.task-header h1').evaluate(element => getComputedStyle(element).overflowWrap)).toBe('anywhere');
    await expect(page.getByText('Review ready').first()).toBeVisible();
    await expect(page.getByText('Ready for review', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve candidate' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Publish draft PR$/ })).toHaveCount(0);
    await expect(page.getByText('Approve this exact candidate before publishing')).toBeVisible();
    const width = page.viewportSize()!.width;
    await expectNoOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `operator-task-detail-${width}.png`), fullPage: true });

    // Changes tab: per-file selection, binary handling and complete-patch access.
    await page.getByRole('tab', { name: 'Changes' }).click();
    await expect(page.locator('.diff-output')).toContainText('diff --git a/src/forms/permitForm.ts');
    expect(await page.locator('.diff-output').evaluate(element => getComputedStyle(element).overflowX)).toMatch(/^(auto|scroll)$/);
    await expect(page.getByText('Preview truncated for src/forms/permitForm.ts')).toBeVisible();
    await page.locator('.file-button').nth(1).click();
    await expect(page.locator('.diff-output')).toContainText('diff --git a/fixtures/permit-response.json');
    await expect(page.locator('.diff-output')).not.toContainText('src/forms/permitForm.ts');
    await page.locator('.file-button').nth(2).click();
    await expect(page.getByText('Binary file — preview not available')).toBeVisible();
    await page.locator('.file-button').first().click();
    await page.getByRole('button', { name: 'Show full patch' }).click();
    await expect(page.locator('.diff-output')).toContainText('diff --git a/src/forms/permitForm.ts');
    await expect(page.locator('.diff-output')).toContainText('contactPreference');
    await expect(page.locator('.notice.warning')).toContainText('Showing the full patch for src/forms/permitForm.ts');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download full patch' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('run-102-attempt-2-candidate.patch');
    await expectNoOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `operator-task-diff-${width}.png`), fullPage: true });

    // Approval is explicit, keyboard-operable and bound to the current candidate.
    await page.getByRole('button', { name: 'Approve candidate' }).click();
    await expect(page.getByRole('heading', { name: 'Approve this exact candidate?' })).toBeVisible();
    await page.locator('#approval-actor').fill('reviewer-alice');
    const confirmApproval = page.getByRole('button', { name: 'Confirm approval' });
    await confirmApproval.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Review approved by reviewer-alice.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish draft PR', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Publish draft PR', exact: true }).click();
    await expect(page.getByText('Creates one draft PR. Does not merge.')).toBeVisible();
    await expect(page.locator('#publish-head')).toHaveValue('agent-supervisor/run-102');
    await expect(page.locator('#publish-base')).toHaveValue('feature/phase-10');
    await expect(page.locator('#publish-title')).toHaveValue('Add contact preference to the permit form');
    await page.locator('section[aria-labelledby="publish-heading"] button.primary').click();
    await expect(page.getByText('Draft PR #17 published against feature/phase-10. Merging remains manual.')).toBeVisible();
    const prLink = page.getByRole('link', { name: 'Open draft PR ↗' });
    await expect(prLink).toHaveAttribute('href', 'https://github.com/example/permits/pull/17');
    await expect(page.getByRole('button', { name: /merge/i })).toHaveCount(0);

    const approveCall = calls.find(call => call.path === '/api/runs/102/approve');
    expect(approveCall?.method).toBe('POST');
    expect(approveCall?.body).toEqual({ actor: 'reviewer-alice' });
    const publishCall = calls.find(call => call.path === '/api/runs/102/publish');
    expect(publishCall?.method).toBe('POST');
    expect(publishCall?.body).toMatchObject({
      actor: 'reviewer-alice',
      headBranch: 'agent-supervisor/run-102',
      baseBranch: 'feature/phase-10',
      title: 'Add contact preference to the permit form'
    });
    await expectNoOverflow(page);
  });

  test('private deep link without a portal key shows sign-in and makes no API calls', async ({ page }) => {
    const apiCalls: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/')) apiCalls.push(request.url());
    });
    await page.goto(`/app/projects/${REPO}/runs/102`);
    await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toHaveCount(0);
    await expect(page.locator('a[href*="/demo"]')).toHaveCount(0);
    await expect(page.locator('#portal-key')).toBeVisible();
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    const outline = await skip.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(outline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    expect(apiCalls).toEqual([]);
  });
});

async function expectNoOverflow(page: any) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
}
