import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const screenshotDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/design/screenshots');
fs.mkdirSync(screenshotDir, { recursive: true });

function trackNetwork(page: Page) {
  const apiRequests: string[] = [];
  const externalRequests: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) apiRequests.push(request.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && !url.protocol.startsWith('data')) {
      externalRequests.push(request.url());
    }
  });
  return { apiRequests, externalRequests };
}

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
}

async function expectBrandAndFavicon(page: Page, prefix: '/' | '/agent-supervisor/') {
  const brand = page.locator('.brand-link img.brand-mark');
  await expect(page.locator('.brand-link')).toContainText('Agent Supervisor');
  await expect(brand).toHaveAttribute('alt', '');
  await expect.poll(() => brand.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
  const brandSrc = await brand.evaluate(image => (image as HTMLImageElement).currentSrc || (image as HTMLImageElement).src);
  expect(new URL(brandSrc).pathname).toContain(`${prefix}assets/brand-mark-`);
  const faviconHref = await page.locator('link[rel="icon"]').getAttribute('href');
  expect(faviconHref).toBeTruthy();
  const faviconUrl = new URL(faviconHref!, page.url()).toString();
  expect(new URL(faviconUrl).pathname).toContain(`${prefix}assets/brand-mark-`);
  const response = await page.request.get(faviconUrl);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('image/svg+xml');
  const faviconSvg = await response.text();
  expect(faviconSvg).toContain('<svg');
  expect(faviconSvg).toContain('fill="#214237"');
  expect(faviconSvg).toContain('fill="#2F5D50"');
  expect(faviconSvg).not.toContain('#B8E195');
}

async function expectLocalFonts(page: Page, prefix: '/' | '/agent-supervisor/') {
  const fonts = await page.evaluate(async () => {
    const poppins400 = await document.fonts.load('400 16px Poppins');
    const poppins600 = await document.fonts.load('600 16px Poppins');
    const mono400 = await document.fonts.load('400 16px "IBM Plex Mono"');
    const code = document.createElement('code');
    code.textContent = 'font sample';
    document.body.appendChild(code);
    const codeFamily = getComputedStyle(code).fontFamily;
    code.remove();
    return {
      poppins400: poppins400.length,
      poppins600: poppins600.length,
      mono400: mono400.length,
      bodyFamily: getComputedStyle(document.body).fontFamily,
      codeFamily,
      resources: performance.getEntriesByType('resource').map(entry => entry.name).filter(name => /\.woff2(?:\?|$)/.test(name))
    };
  });
  expect(fonts.poppins400).toBeGreaterThan(0);
  expect(fonts.poppins600).toBeGreaterThan(0);
  expect(fonts.mono400).toBeGreaterThan(0);
  expect(fonts.bodyFamily).toContain('Poppins');
  expect(fonts.codeFamily).toContain('IBM Plex Mono');
  expect(fonts.resources.length).toBeGreaterThan(0);
  for (const resource of fonts.resources) {
    expect(new URL(resource).pathname).toContain(`${prefix}assets/`);
  }
  const fontResponse = await page.request.get(fonts.resources[0]);
  expect(fontResponse.status()).toBe(200);
  expect(fontResponse.headers()['content-type']).toContain('font/woff2');
}

function stageButton(page: Page, label: string) {
  return page.locator('.demo-stage-button').filter({ hasText: label });
}

async function pressFocusedAction(page: Page, label: string, nextFocus: string | RegExp) {
  const target = page.getByRole('button', { name: label, exact: true });
  await target.focus();
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator(':focus')).toContainText(nextFocus);
}

test.describe('Public static website and interactive demo', () => {
  test('home, docs and not-found render with public navigation, compact example, honest links and no network calls', async ({ page }) => {
    const network = trackNetwork(page);
    const width = page.viewportSize()!.width;

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'See why a passing test is not enough.' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toContainText('How it works');
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toContainText('Demo');
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toContainText('Docs');
    await expect(page.locator('a[href*="/app"]')).toHaveCount(0);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.getByText('Formerly Jules Supervisor')).toHaveCount(0);
    await expectBrandAndFavicon(page, '/');

    const featureIcons = page.locator('.feature-icon');
    await expect(featureIcons).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      const icon = featureIcons.nth(index);
      await expect(icon).toHaveAttribute('alt', '');
      await expect(icon).toHaveAttribute('aria-hidden', 'true');
      await expect.poll(() => icon.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
    }
    const imageAudit = await page.evaluate(() => Array.from(document.querySelectorAll('img')).map(image => ({
      hasAlt: image.hasAttribute('alt'),
      alt: image.getAttribute('alt'),
      src: image.getAttribute('src')
    })));
    expect(imageAudit.every(image => image.hasAlt && image.src)).toBe(true);
    expect(imageAudit.filter(image => image.alt === '').length).toBeGreaterThanOrEqual(5);
    await expectLocalFonts(page, '/');

    const explorer = page.locator('.demo-explorer');
    await expect(explorer).toHaveClass(/demo-explorer--compact/);
    await expect(explorer.getByText('Interactive demo · fictional data · no live execution')).toBeVisible();
    await expect(explorer.locator('.demo-stage-button')).toHaveCount(5);
    await expect(explorer.locator('.demo-stage-button[aria-current="step"]')).toContainText('Task');
    await expect(explorer.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await expect(explorer.locator('.workflow-illustration')).toHaveCount(0);

    const selfHostLinks = page.getByRole('link', { name: 'Self-host on GitHub' });
    expect(await selfHostLinks.count()).toBeGreaterThan(0);
    for (let index = 0; index < await selfHostLinks.count(); index += 1) {
      await expect(selfHostLinks.nth(index)).toHaveAttribute('href', 'https://github.com/sandeepyeg/jules-supervisor#self-hosting');
    }
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-home-${width}.png`), fullPage: true, animations: 'disabled' });

    // Compact homepage example reuses stage inspection/correction and links to the full stage.
    await stageButton(page, 'Changes').click();
    await expect(explorer.locator('.demo-stage-panel h3')).toHaveText('The proposed change is incomplete.');
    await expect(explorer.locator('.sample-response')).not.toContainText('contactPreference');
    const fullStageLink = explorer.getByRole('link', { name: /Open full demo/ });
    await expect(fullStageLink).toHaveAttribute('href', /#\/demo\/\?stage=changes$/);
    await explorer.getByRole('button', { name: 'Apply predefined correction' }).click();
    await expect(explorer.locator('.sample-response')).toContainText('"contactPreference": "email"');
    await expect(explorer.locator('.demo-diff-files .file-button')).toHaveCount(2);
    await expect(explorer.locator('.demo-identity')).toContainText('Candidate 2 · Attempt 2 · no current approval');
    await expect(explorer.locator('.demo-identity')).not.toContainText('approval matches');
    await expectNoPageOverflow(page);

    // Keyboard skip link and visible focus.
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    const skipOutline = await skip.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(skipOutline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page.locator('#public-main')).toBeFocused();

    await page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'How it works' }).click();
    await expect(page).toHaveURL(/section=how-it-works/);
    await expect(page.locator('#how-it-works')).toBeInViewport();

    await page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Docs' }).click();
    await expect(page.getByRole('heading', { name: 'Run Agent Supervisor on your own infrastructure', level: 1 })).toBeVisible();
    await expect(page.getByText('Self-hosting does not mean offline')).toBeVisible();
    await expect(page.getByRole('link', { name: /Open the self-hosting guide on GitHub/ })).toHaveAttribute(
      'href',
      'https://github.com/sandeepyeg/jules-supervisor#self-hosting'
    );
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-docs-${width}.png`), fullPage: true, animations: 'disabled' });

    await page.goto('/#/not-a-real-page');
    await expect(page.getByRole('heading', { name: 'That page isn’t here' })).toBeVisible();
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();

    // Keyboard-accessible footer license links serve the complete bundled notices.
    const licenseLink = page.getByRole('link', { name: 'Icon license' });
    await expect(licenseLink).toBeVisible();
    const licenseHref = await licenseLink.getAttribute('href');
    expect(licenseHref).toContain('/assets/lucide-LICENSE-');
    const fontLicenseLink = page.getByRole('link', { name: 'Font licenses' });
    await expect(fontLicenseLink).toBeVisible();
    const fontLicenseHref = await fontLicenseLink.getAttribute('href');
    expect(fontLicenseHref).toContain('/assets/licenses-');
    await page.getByRole('link', { name: 'Quickstart', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(licenseLink).toBeFocused();
    const licenseOutline = await licenseLink.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(licenseOutline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/assets\/lucide-LICENSE-[^/]+\.txt$/);
    await expect(page.locator('body')).toContainText('ISC License');
    await expect(page.locator('body')).toContainText('The MIT License (MIT)');
    await expect(page.locator('body')).toContainText('Feather project');

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Quickstart', exact: true }).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Font licenses' })).toBeFocused();
    const fontLicenseOutline = await page.getByRole('link', { name: 'Font licenses' }).evaluate(element => getComputedStyle(element).outlineStyle);
    expect(fontLicenseOutline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/assets\/licenses-[^/]+\.txt$/);
    await expect(page.locator('body')).toContainText('SIL OPEN FONT LICENSE Version 1.1');
    await expect(page.locator('body')).toContainText('POPPINS');
    await expect(page.locator('body')).toContainText('IBM PLEX MONO');

    expect(network.apiRequests).toEqual([]);
    expect(network.externalRequests).toEqual([]);
  });

  test('full demo keeps scope consistent, separates actions, restores focus, preserves history and uses a coherent timeline', async ({ page }) => {
    const network = trackNetwork(page);
    const width = page.viewportSize()!.width;

    await page.goto('/#/demo/');
    await expect(page.getByRole('heading', { name: 'Add contact preference to a synthetic permit response', level: 1 })).toBeVisible();
    await expect(page.getByText('Interactive demo · fictional data · no live execution').first()).toBeVisible();
    await expect(stageButton(page, 'Task')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('Start with a clear boundary.');
    await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await expect(page.locator('.demo-history-item')).toHaveCount(1);

    // Inspecting stages changes no candidate/check/approval/draft state.
    for (const stage of ['Changes', 'Checks', 'Review', 'Draft', 'Task']) {
      await stageButton(page, stage).click();
      await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
      await expect(page.locator('.demo-history-item')).toHaveCount(1);
    }

    await stageButton(page, 'Changes').click();
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('The proposed change is incomplete.');
    await expect(page.locator('.sample-response')).not.toContainText('contactPreference');
    await expect(page.locator('.demo-missing')).toContainText('Missing required contactPreference');
    await expect(page.locator('.demo-diff-files .file-button')).toHaveCount(1);
    await expect(page.locator('.demo-diff-files .file-button')).toContainText('src/form.js');
    await expect(page.getByText('Updating only the fixture would not prove the application behaviour was corrected.')).toBeVisible();

    await stageButton(page, 'Checks').click();
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('Check this sample candidate.');
    await page.getByRole('button', { name: 'Run sample checks' }).click();
    await expect(page.locator('.demo-check-row').nth(0)).toContainText('passed');
    await expect(page.locator('.demo-check-row').nth(1)).toContainText('failed');
    await expect(page.getByText('Publication blocked.', { exact: true }).first()).toBeVisible();
    await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await expect(page.locator('.demo-history-item').first()).toContainText('Blocked');
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-failed-${width}.png`), fullPage: true, animations: 'disabled' });

    // A failed candidate cannot be approved or published; the draft stage explains the block.
    await expect(page.getByRole('button', { name: /Approve this sample candidate/ })).toHaveCount(0);
    await stageButton(page, 'Draft').click();
    await expect(page.getByText('Draft creation blocked.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Create sample draft/ })).toHaveCount(0);
    await stageButton(page, 'Checks').click();

    // Keyboard Enter on correction restores focus to the next primary action.
    await pressFocusedAction(page, 'Apply predefined correction', /Go to sample checks/);
    await expect(page.locator('.demo-identity')).toContainText('Candidate 2 · Attempt 2 · no current approval');
    await expect(page.locator('.sample-response')).toContainText('"contactPreference": "email"');
    await expect(page.locator('.field-added')).toContainText('"contactPreference": "email"');
    await expect(page.locator('.demo-diff-files .file-button')).toHaveCount(2);
    await expect(page.locator('.demo-diff-files .file-button').nth(0)).toContainText('src/form.js');
    await expect(page.locator('.demo-diff-files .file-button').nth(1)).toContainText('fixtures/api-responses.json');
    await expect(page.locator('.demo-history-item')).toHaveCount(2);
    await expect(page.locator('.demo-history-item').nth(0)).toContainText('Attempt 1');
    await expect(page.locator('.demo-history-item').nth(0)).toContainText('Blocked');
    await expect(page.locator('.demo-history-item').nth(1)).toContainText('Attempt 2');
    await expect(page.locator('.demo-history-item').nth(1)).toContainText('parent attempt 1');
    await expect(page.locator('.demo-history-item').nth(1)).toContainText('approval: none');
    await expect(page.getByText('Application and fixture now agree.')).toBeVisible();
    await expect(page.locator('.demo-label')).toContainText('Attempt 2 linked from attempt 1');
    await expect(page.locator('.demo-label')).toContainText('2026-12-22T10:10:00.000Z');

    await pressFocusedAction(page, 'Go to sample checks', /Run sample checks/);
    await expect(page.locator('.demo-check-row').nth(0)).toContainText('Not run');
    await pressFocusedAction(page, 'Run sample checks', /Review these changes/);
    await expect(page.locator('.demo-check-row').nth(0)).toContainText('passed');
    await expect(page.locator('.demo-check-row').nth(1)).toContainText('passed');
    await expect(page.getByText('Checks passing is not human approval.').first()).toBeVisible();
    await expect(page.locator('.demo-identity')).toContainText('no current approval');
    await expect(page.locator('.demo-label')).toContainText('checks passed at 2026-12-22T10:16:45.000Z');
    await pressFocusedAction(page, 'Review these changes', /Approve this sample candidate/);
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('Make the human decision.');
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-review-${width}.png`), fullPage: true, animations: 'disabled' });

    await pressFocusedAction(page, 'Approve this sample candidate', /Review sample draft/);
    await expect(page.locator('.demo-identity')).toContainText('Candidate 2 · Attempt 2 · approval matches');
    await expect(page.getByText('Simulated approval recorded for this candidate.')).toBeVisible();
    await expect(page.locator('.demo-label')).toContainText('Simulated approval at 2026-12-22T10:22:00.000Z');
    await expect(page.locator('.demo-history-item').last()).toContainText('draft: none');
    await pressFocusedAction(page, 'Review sample draft', /Create sample draft/);
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('Create a draft deliberately.');
    await pressFocusedAction(page, 'Create sample draft', /Replay sample/);
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('A simulated draft, for human review.');
    await expect(page.getByText('Simulated draft created for this candidate.')).toBeVisible();
    await expect(page.locator('.demo-label')).toContainText('Simulated draft at 2026-12-22T10:24:00.000Z');
    await expect(page.locator('.demo-history-item').last()).toContainText('draft: simulated draft created');
    await expect(page.locator('a[href*="/pull/"]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Open draft PR/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /merge/i })).toHaveCount(0);
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-published-${width}.png`), fullPage: true, animations: 'disabled' });

    // A changed candidate visibly changes the sample, invalidates approval and needs fresh checks.
    await pressFocusedAction(page, 'Try a changed candidate', /Go to sample checks/);
    await expect(page.locator('.demo-identity')).toContainText('Candidate 3 · Attempt 3 · no current approval');
    await expect(page.locator('.sample-response')).toContainText('"contactPreference": "phone"');
    await expect(page.locator('.field-added')).toContainText('"contactPreference": "phone"');
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('One correction, two matching files.');
    await expect(page.locator('.demo-label')).toContainText('Candidate 3 changed at 2026-12-22T10:27:00.000Z');
    await expect(page.locator('.demo-history-item')).toHaveCount(3);
    await expect(page.locator('.demo-history-item').nth(1)).toContainText('Approved and simulated draft created');
    await expect(page.locator('.demo-history-item').nth(2)).toContainText('fresh checks not run');
    await expect(page.getByRole('button', { name: /Approve this sample candidate/ })).toHaveCount(0);
    await pressFocusedAction(page, 'Go to sample checks', /Run sample checks/);
    await pressFocusedAction(page, 'Run sample checks', /Review these changes/);
    await expect(page.locator('.demo-label')).toContainText('checks passed at 2026-12-22T10:33:45.000Z');
    await expect(page.locator('.demo-label')).not.toContainText('checks passed at 2026-12-22T10:16:45.000Z');
    await pressFocusedAction(page, 'Review these changes', /Approve this sample candidate/);
    await pressFocusedAction(page, 'Approve this sample candidate', /Review sample draft/);
    await expect(page.locator('.demo-label')).toContainText('Simulated approval at 2026-12-22T10:39:00.000Z');
    await pressFocusedAction(page, 'Review sample draft', /Create sample draft/);
    await pressFocusedAction(page, 'Create sample draft', /Replay sample/);
    await expect(page.locator('.demo-label')).toContainText('Simulated draft at 2026-12-22T10:41:00.000Z');
    await expect(page.locator('.demo-identity')).toContainText('Candidate 3 · Attempt 3 · approval matches');

    // Repeated candidate changes continue advancing the timeline and retain every earlier attempt.
    await pressFocusedAction(page, 'Try a changed candidate', /Go to sample checks/);
    await expect(page.locator('.demo-identity')).toContainText('Candidate 4 · Attempt 4 · no current approval');
    await expect(page.locator('.sample-response')).toContainText('"contactPreference": "email"');
    await expect(page.locator('.demo-label')).toContainText('Candidate 4 changed at 2026-12-22T10:44:00.000Z');
    await expect(page.locator('.demo-history-item')).toHaveCount(4);
    await expect(page.locator('.demo-history-item').nth(2)).toContainText('Approved and simulated draft created');
    await expect(page.locator('.demo-history-item').last()).toContainText('fresh checks not run');

    await page.getByRole('button', { name: 'Reset sample' }).click();
    await expect(stageButton(page, 'Task')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await expect(page.locator('.demo-history-item')).toHaveCount(1);

    // Keyboard stage navigation stays operable with visible focus.
    await page.getByRole('button', { name: 'Reset sample' }).focus();
    await page.keyboard.press('Tab');
    const taskStage = stageButton(page, 'Task');
    await expect(taskStage).toBeFocused();
    const focusOutline = await taskStage.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(focusOutline).not.toBe('none');
    await page.keyboard.press('ArrowRight');
    await expect(stageButton(page, 'Changes')).toHaveAttribute('aria-current', 'step');
    await expect(stageButton(page, 'Changes')).toBeFocused();

    expect(network.apiRequests).toEqual([]);
    expect(network.externalRequests).toEqual([]);
  });

  test('reduced motion disables playback and animation while manual sample actions still work', async ({ page }) => {
    const network = trackNetwork(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#/demo/');
    await expect(page.locator('.demo-explorer')).toHaveAttribute('data-motion', 'off');
    const motionButton = page.getByRole('button', { name: 'Motion off' });
    const playButton = page.getByRole('button', { name: 'Play walkthrough' });
    await expect(motionButton).toHaveAttribute('aria-pressed', 'false');
    await expect(motionButton).toBeDisabled();
    await expect(playButton).toBeDisabled();

    await stageButton(page, 'Changes').click();
    const animationName = await page.locator('.demo-stage-panel').evaluate(element => getComputedStyle(element).animationName);
    expect(animationName).toBe('none');
    await page.getByRole('button', { name: 'Apply predefined correction' }).click();
    await page.getByRole('button', { name: 'Go to sample checks' }).click();
    await page.getByRole('button', { name: 'Run sample checks' }).click();
    await expect(page.locator('.demo-check-row').nth(0)).toContainText('passed');
    await expect(page.locator('.demo-check-row').nth(1)).toContainText('passed');
    await expect(page.locator('.demo-explorer')).toHaveAttribute('data-motion', 'off');
    expect(network.apiRequests).toEqual([]);
    expect(network.externalRequests).toEqual([]);
  });

  test('direct links, reload, back/forward, subpath mount and built bundle respect the public boundary', async ({ page }) => {
    const network = trackNetwork(page);
    const scriptBodies: string[] = [];
    page.on('response', async response => {
      if (response.url().endsWith('.js')) {
        try {
          scriptBodies.push(await response.text());
        } catch {
          // Navigation can cancel an in-flight response; other script responses still cover the bundle check.
        }
      }
    });
    let trackSubpath = false;
    const subpathRequests: string[] = [];
    page.on('request', request => {
      if (!trackSubpath) return;
      const url = new URL(request.url());
      if (['127.0.0.1', 'localhost'].includes(url.hostname)) subpathRequests.push(url.pathname + url.search);
    });

    await page.goto('/#/docs/');
    await expect(page.getByRole('heading', { name: 'Run Agent Supervisor on your own infrastructure', level: 1 })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Run Agent Supervisor on your own infrastructure', level: 1 })).toBeVisible();

    await page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Demo' }).click();
    await expect(page).toHaveURL(/#\/demo\/$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/docs\/$/);
    await page.goForward();
    await expect(page).toHaveURL(/#\/demo\/$/);
    await expect(page.locator('.demo-stage-panel h3')).toHaveText('Start with a clear boundary.');

    // Unknown stage query defaults to Task; a valid query restores only inspection state.
    await page.goto('/#/demo/?stage=not-a-real-stage');
    await expect(stageButton(page, 'Task')).toHaveAttribute('aria-current', 'step');
    await page.goto('/#/demo/?stage=checks');
    await expect(stageButton(page, 'Checks')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await page.reload();
    await expect(stageButton(page, 'Checks')).toHaveAttribute('aria-current', 'step');

    // The same relative-base artifact also works when mounted under a repository subpath.
    const subpathUrl = new URL('/agent-supervisor/', page.url()).toString();
    trackSubpath = true;
    await page.goto(subpathUrl);
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();
    await expectBrandAndFavicon(page, '/agent-supervisor/');
    await expectLocalFonts(page, '/agent-supervisor/');
    const width = page.viewportSize()!.width;
    const subpathFeatureIcons = page.locator('.feature-icon');
    await expect(subpathFeatureIcons).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      const icon = subpathFeatureIcons.nth(index);
      await expect.poll(() => icon.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
    }
    const licenseLink = page.getByRole('link', { name: 'Icon license' });
    const licenseHref = await licenseLink.getAttribute('href');
    expect(licenseHref).toContain('/agent-supervisor/assets/lucide-LICENSE-');
    const licenseResponse = await page.request.get(licenseHref!);
    expect(licenseResponse.status()).toBe(200);
    expect(await licenseResponse.text()).toContain('ISC License');
    const fontLicenseHref = await page.getByRole('link', { name: 'Font licenses' }).getAttribute('href');
    expect(fontLicenseHref).toContain('/agent-supervisor/assets/licenses-');
    const fontLicenseResponse = await page.request.get(fontLicenseHref!);
    expect(fontLicenseResponse.status()).toBe(200);
    expect(await fontLicenseResponse.text()).toContain('SIL OPEN FONT LICENSE Version 1.1');
    const assetPaths = await page.evaluate(() => [
      ...Array.from(document.querySelectorAll('script[src]')).map(element => (element as HTMLScriptElement).getAttribute('src') || ''),
      ...Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(element => (element as HTMLLinkElement).getAttribute('href') || ''),
      ...Array.from(document.querySelectorAll('link[rel="icon"]')).map(element => (element as HTMLLinkElement).getAttribute('href') || '')
    ]);
    expect(assetPaths.length).toBeGreaterThanOrEqual(3);
    expect(assetPaths.every(path => path.startsWith('./assets/'))).toBe(true);
    const loadedResources = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name));
    expect(loadedResources.length).toBeGreaterThanOrEqual(2);
    expect(loadedResources.every(url => url.includes('/agent-supervisor/assets/'))).toBe(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();

    await stageButton(page, 'Changes').click();
    const fullStageLink = page.getByRole('link', { name: /Open full demo/ });
    await expect(fullStageLink).toHaveAttribute('href', /#\/demo\/\?stage=changes$/);
    await fullStageLink.click();
    await expect(page).toHaveURL(/\/agent-supervisor\/#\/demo\/\?stage=changes$/);
    await expect(stageButton(page, 'Changes')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await page.getByRole('button', { name: 'Apply predefined correction' }).click();
    await expect(page.locator('.sample-response')).toContainText('"contactPreference": "email"');
    await page.reload();
    await expect(stageButton(page, 'Changes')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.demo-identity')).toContainText('Candidate 1 · Attempt 1 · no current approval');
    await expectNoPageOverflow(page);
    expect(subpathRequests.length).toBeGreaterThan(0);
    expect(subpathRequests.every(path => path.startsWith('/agent-supervisor/'))).toBe(true);

    expect(network.apiRequests).toEqual([]);
    expect(network.externalRequests).toEqual([]);
    expect(scriptBodies.length).toBeGreaterThan(0);
    const bundle = scriptBodies.join('\n');
    for (const forbidden of ['agent_supervisor_portal_key', 'x-portal-key', '/api/runs', '/api/repositories', 'Sign in to continue', 'portal-key']) {
      expect(bundle).not.toContain(forbidden);
    }
    expect(bundle).toContain('Interactive demo · fictional data · no live execution');
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-subpath-${width}.png`), fullPage: true, animations: 'disabled' });
  });
});
