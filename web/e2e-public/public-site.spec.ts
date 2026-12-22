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

test.describe('Public static website and interactive demo', () => {
  test('home, docs and not-found render with public navigation, honest links and no network calls', async ({ page }) => {
    const network = trackNetwork(page);
    const width = page.viewportSize()!.width;

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toContainText('How it works');
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toContainText('Demo');
    await expect(page.getByRole('navigation', { name: 'Public navigation' })).toContainText('Docs');
    await expect(page.locator('a[href*="/app"]')).toHaveCount(0);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.getByText('Formerly Jules Supervisor')).toHaveCount(0);
    await expectBrandAndFavicon(page, '/');

    // Brand imagery: labelled workflow illustration on desktop, decorative icons, all images have alt attributes.
    const workflow = page.locator('.workflow-illustration img');
    await expect(workflow).toHaveAttribute('alt', /Define a scoped task.*review checks.*draft pull request/);
    if (width > 600) {
      await workflow.scrollIntoViewIfNeeded();
      await expect(workflow).toBeVisible();
      await expect.poll(() => workflow.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
      await page.evaluate(() => window.scrollTo(0, 0));
    } else {
      await expect(workflow).toBeHidden();
    }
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

    const selfHostLinks = page.getByRole('link', { name: 'Self-host on GitHub' });
    expect(await selfHostLinks.count()).toBeGreaterThan(0);
    for (let index = 0; index < await selfHostLinks.count(); index += 1) {
      await expect(selfHostLinks.nth(index)).toHaveAttribute('href', 'https://github.com/sandeepyeg/jules-supervisor#self-hosting');
    }
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-home-${width}.png`), fullPage: true });

    // Keyboard skip link and visible focus.
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    const skipOutline = await skip.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(skipOutline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page.locator('#public-main')).toBeFocused();

    // Section navigation returns to the home workflow explanation.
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
    await page.screenshot({ path: path.join(screenshotDir, `public-docs-${width}.png`), fullPage: true });

    await page.goto('/#/not-a-real-page');
    await expect(page.getByRole('heading', { name: 'That page isn’t here' })).toBeVisible();
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();

    // The footer license links are reachable by keyboard, visibly focused and serve complete bundled notices.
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

  test('demo enforces explicit simulation states, keyboard tabs, escaping and reset with zero external calls', async ({ page }) => {
    const network = trackNetwork(page);
    const width = page.viewportSize()!.width;

    await page.goto('/#/demo/');
    await expect(page.getByText('Interactive demo · fictional data · no live execution').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Add contact preference to a synthetic permit response', level: 1 })).toBeVisible();
    await expect(page.getByText('Publication blocked.', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Needs a correction', { exact: true })).toBeVisible();
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-failed-${width}.png`), fullPage: true });

    // Direct publication before approval is rejected locally and sends no requests.
    await page.getByRole('button', { name: 'Simulate publish draft PR' }).click();
    await expect(page.getByRole('alert')).toContainText('Publication blocked');
    await expect(page.getByText('Simulated draft PR opened')).toHaveCount(0);

    await page.getByRole('button', { name: 'Create corrected attempt' }).click();
    await expect(page.getByText('Pre-scripted correction')).toBeVisible();
    await expect(page.getByText('Attempt 2 linked from attempt 1')).toBeVisible();
    await expect(page.getByText('Checks passed; approval not yet given')).toBeVisible();

    // Per-file diff changes content, preserves escaped text and scrolls long lines within the code panel.
    const diff = page.locator('.diff-output');
    await expect(diff).toContainText('diff --git a/fixtures/api-responses.json');
    await expect(diff).toContainText('<b>markup</b> stays plain text');
    await expect(diff.locator('b')).toHaveCount(0);
    const overflowX = await diff.evaluate(element => getComputedStyle(element).overflowX);
    expect(['auto', 'scroll']).toContain(overflowX);
    await page.getByRole('button', { name: /src\/form\.js/ }).click();
    await expect(diff).toContainText('diff --git a/src/form.js');
    await expect(diff).not.toContainText('fixtures/api-responses.json');
    await page.getByRole('button', { name: /assets\/synthetic-sample\.bin .*Binary/ }).click();
    await expect(page.getByText('Binary file — preview not available')).toBeVisible();
    await page.getByRole('button', { name: /docs\/demo-placeholder\.md .*No text diff/ }).click();
    await expect(page.getByText('No text diff to preview')).toBeVisible();
    await page.getByRole('button', { name: 'fixtures/api-responses.json' }).click();
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-review-${width}.png`), fullPage: true });

    // Checks display escaped log text and collapsed details.
    const checksTab = page.getByRole('tab', { name: 'Checks' });
    await checksTab.click();
    const logs = page.locator('.log-output');
    await expect(logs).toHaveCount(2);
    await expect(logs.nth(1)).toContainText('<script>alert("demo")</script>');
    await expect(logs.locator('script')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Activity' }).click();
    await expect(page.getByText('Checks completed — ready for human review')).toBeVisible();
    await page.getByRole('tab', { name: 'Activity' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Checks' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Checks' })).toBeFocused();

    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('button', { name: 'Simulate publish draft PR' }).click();
    await expect(page.getByRole('alert')).toContainText('approve this exact candidate');
    await page.getByRole('button', { name: 'Approve these changes (simulated)' }).click();
    await expect(page.getByText('Simulated approval recorded for this candidate')).toBeVisible();
    await expect(page.getByText('Simulated draft PR opened')).toHaveCount(0);
    await page.getByRole('button', { name: 'Publish draft PR (simulated)' }).click();
    await expect(page.getByText('Simulated draft PR opened', { exact: true })).toBeVisible();
    await expect(page.getByText('No GitHub request was made').first()).toBeVisible();
    await expect(page.locator('a[href*="/pull/"]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open draft PR' })).toHaveCount(0);
    await expectNoPageOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, `public-demo-published-${width}.png`), fullPage: true });

    // Candidate change invalidates prior approval; reset restores the initial blocked state.
    await page.getByRole('button', { name: 'Try candidate changed' }).click();
    await expect(page.getByText('Approval invalidated', { exact: true })).toBeVisible();
    await expect(page.getByText('previous approval no longer applies').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Checks' }).click();
    await expect(page.getByText('Stale evidence.')).toBeVisible();
    await page.getByRole('tab', { name: 'Activity' }).click();
    await expect(page.getByText('Candidate changed — previous approval invalidated')).toBeVisible();
    await page.getByRole('button', { name: 'Simulate publish draft PR' }).click();
    await expect(page.getByRole('alert')).toContainText('candidate changed after approval');
    await page.getByRole('button', { name: 'Reset demo' }).first().click();
    await expect(page.getByText('Needs a correction', { exact: true })).toBeVisible();
    await expect(page.getByText(/Attempt 1 blocked at/)).toBeVisible();

    // Keyboard exit returns to public home without private state.
    const exit = page.getByRole('link', { name: 'Exit demo' });
    await exit.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();
    await expect(page.locator('a[href*="/app"]')).toHaveCount(0);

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
    await expect(page.getByRole('heading', { name: 'Add contact preference to a synthetic permit response', level: 1 })).toBeVisible();

    await page.goto('/#/docs/');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Run Agent Supervisor on your own infrastructure', level: 1 })).toBeVisible();

    // The same relative-base artifact also works when mounted under a repository subpath.
    const subpathUrl = new URL('/agent-supervisor/', page.url()).toString();
    trackSubpath = true;
    await page.goto(subpathUrl);
    await expect(page.getByRole('heading', { name: 'From coding task to reviewed changes.', level: 1 })).toBeVisible();
    await expectBrandAndFavicon(page, '/agent-supervisor/');
    await expectLocalFonts(page, '/agent-supervisor/');
    const width = page.viewportSize()!.width;
    if (width > 600) {
      const workflow = page.locator('.workflow-illustration img');
      await workflow.scrollIntoViewIfNeeded();
      await expect.poll(() => workflow.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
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

    await page.getByRole('link', { name: 'Try interactive demo' }).click();
    await expect(page).toHaveURL(/\/agent-supervisor\/#\/demo\/$/);
    await expect(page.getByText('Interactive demo · fictional data · no live execution').first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Add contact preference to a synthetic permit response', level: 1 })).toBeVisible();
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
  });
});
