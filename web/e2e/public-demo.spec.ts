import { expect, test } from '@playwright/test';

test.describe('Public homepage and recorded replay', () => {
  test('homepage provides Agent Supervisor actions without calling private APIs', async ({ page }) => {
    const apiRequests: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/')) apiRequests.push(request.url());
    });
    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Agent Supervisor', level: 1 })).toBeVisible();
    await expect(page.getByText('Formerly Jules Supervisor').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Try the demo' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Connect your repo' }).first()).toBeVisible();

    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    const outline = await skip.evaluate(el => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe('none');

    await page.getByRole('link', { name: 'Try the demo' }).first().click();
    await expect(page).toHaveURL(/\/app\/demo$/);
    expect(apiRequests).toEqual([]);
  });

  test('recorded replay switches from blocked attempt to passing attempt without API access', async ({ page }) => {
    const apiRequests: string[] = [];
    const externalRequests: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/')) apiRequests.push(request.url());
      if (/github\.com|openrouter|anthropic|openai|generativelanguage/i.test(request.url()) && !request.url().includes('github.com/example/permits')) {
        externalRequests.push(request.url());
      }
    });
    await page.goto('/app/demo');
    await expect(page.getByText('Recorded run · synthetic data').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Fictional permit-form walkthrough' })).toBeVisible();
    await expect(page.getByText('Publication blocked').first()).toBeVisible();
    await expect(page.getByText('additional property is not allowed').first()).toBeVisible();

    const attempt2 = page.getByRole('button', { name: /Attempt 2/ });
    await attempt2.focus();
    await page.keyboard.press('Enter');
    await expect(attempt2).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Review ready').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /PR #17 on GitHub/ })).toHaveAttribute(
      'href',
      'https://github.com/example/permits/pull/17'
    );
    await expect(page.getByText('Publication blocked')).toHaveCount(0);
    await expect(page.getByRole('status').first()).toContainText(/review ready/i);
    expect(apiRequests).toEqual([]);
    expect(externalRequests).toEqual([]);

    const viewportOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(viewportOverflow).toBe(false);

    const log = page.locator('pre.log-output').first();
    await expect(log).toBeVisible();
    const overflowX = await log.evaluate(el => getComputedStyle(el).overflowX);
    expect(['auto', 'scroll']).toContain(overflowX);
  });
});
