import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import PublicApp from '../src/public/PublicApp.vue';
import { publicRoutes } from '../src/public/router';
import { demoScenario, demoScenarioNotice, demoTimestamps } from '../src/public/scenario';

const mounted: Array<{ unmount: () => void }> = [];

async function mountPublic(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: publicRoutes });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(PublicApp, { attachTo: document.body, global: { plugins: [router] } });
  mounted.push(wrapper);
  await flushPromises();
  return { wrapper, router };
}

describe('Standalone public website and fictional interactive demo', () => {
  afterEach(() => {
    while (mounted.length) mounted.pop()!.unmount();
    vi.restoreAllMocks();
  });

  it('home has honest product copy, public navigation and real self-host links without private controls or API calls', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('public site must not call fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper, router } = await mountPublic('/');

    expect(wrapper.find('h1').text()).toBe('From coding task to reviewed changes.');
    expect(wrapper.text()).toContain('Self-hosted and honest about limits');
    expect(wrapper.text()).not.toContain('Formerly Jules Supervisor');
    expect(wrapper.text()).not.toContain('Connect your repo');
    expect(wrapper.text()).not.toContain('Operator workspace');
    expect(wrapper.find('input[type="password"]').exists()).toBe(false);
    expect(wrapper.find('a[href*="/app"]').exists()).toBe(false);

    // Header logo is decorative inside the named text link; feature/workflow imagery carries labels.
    const brandLink = wrapper.find('.brand-link');
    expect(brandLink.text()).toContain('Agent Supervisor');
    const brandImage = brandLink.find('img.brand-mark');
    expect(brandImage.attributes('alt')).toBe('');
    expect(brandImage.attributes('width')).toBe('40');
    expect(brandImage.attributes('height')).toBe('40');
    expect(brandImage.attributes('src')).toMatch(/^(?:data:image\/svg\+xml|.*brand-mark.*)/);
    const workflowImage = wrapper.find('.workflow-illustration img');
    expect(workflowImage.attributes('alt')).toContain('Define a scoped task');
    expect(workflowImage.attributes('width')).toBe('960');
    expect(workflowImage.attributes('height')).toBe('280');
    expect(wrapper.find('.workflow-illustration figcaption').text()).toContain('Illustrated workflow');
    const featureIcons = wrapper.findAll('.feature-icon');
    expect(featureIcons).toHaveLength(4);
    for (const icon of featureIcons) {
      expect(icon.attributes('alt')).toBe('');
      expect(icon.attributes('aria-hidden')).toBe('true');
      expect(icon.attributes('src')).toBeTruthy();
    }
    const licenseLink = wrapper.findAll('a').find(link => link.text() === 'Icon license');
    expect(licenseLink?.exists()).toBe(true);
    expect(licenseLink?.attributes('href')).toContain('lucide-LICENSE');
    const fontLicenseLink = wrapper.findAll('a').find(link => link.text() === 'Font licenses');
    expect(fontLicenseLink?.exists()).toBe(true);
    expect(fontLicenseLink?.attributes('href')).toContain('licenses');

    const nav = wrapper.find('nav[aria-label="Public navigation"]');
    expect(nav.text()).toContain('How it works');
    expect(nav.text()).toContain('Demo');
    expect(nav.text()).toContain('Docs');
    const selfHostLinks = wrapper.findAll('a').filter(link => link.text().includes('Self-host on GitHub'));
    expect(selfHostLinks.length).toBeGreaterThan(0);
    expect(selfHostLinks.every(link => link.attributes('href') === 'https://github.com/sandeepyeg/jules-supervisor#self-hosting')).toBe(true);

    const demoLink = wrapper.findAll('a').find(link => link.text() === 'Try interactive demo');
    expect(demoLink?.exists()).toBe(true);
    expect(demoLink?.attributes('href')).toBe('/demo/');
    await demoLink!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('public-demo');
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(wrapper.find('a.skip-link').attributes('href')).toBe('#public-main');
    await wrapper.find('a.skip-link').trigger('click');
    expect(document.activeElement?.id).toBe('public-main');
  });

  it('docs page indexes self-hosting milestones and tracked documentation without private navigation', async () => {
    const { wrapper } = await mountPublic('/docs/');
    expect(wrapper.find('h1').text()).toBe('Run Agent Supervisor on your own infrastructure');
    expect(wrapper.text()).toContain('Web/API available');
    expect(wrapper.text()).toContain('Worker ready');
    expect(wrapper.text()).toContain('Synthetic task completed');
    expect(wrapper.text()).toContain('Self-hosting does not mean offline');
    expect(wrapper.text()).toContain('shared portal secret');
    expect(wrapper.text()).not.toContain('Operator workspace');
    expect(wrapper.find('a[href*="/app/"]').exists()).toBe(false);
    const hrefs = wrapper.findAll('a').map(link => link.attributes('href') || '');
    expect(hrefs).toContain('https://github.com/sandeepyeg/jules-supervisor#self-hosting');
    expect(hrefs).toContain('https://github.com/sandeepyeg/jules-supervisor/blob/main/docs/agent-supervisor/runner-setup.md');
    expect(hrefs).toContain('https://github.com/sandeepyeg/jules-supervisor/blob/main/docs/agent-supervisor/deployment.md');
    expect(hrefs).toContain('https://github.com/sandeepyeg/jules-supervisor/blob/main/docs/agent-supervisor/m5-live-runbook.md');
    expect(wrapper.findAll('.public-docs .card').length).toBeGreaterThanOrEqual(4);
  });

  it('not-found view provides useful public destinations', async () => {
    const { wrapper } = await mountPublic('/missing-page/');
    expect(wrapper.find('h1').text()).toBe('That page isn’t here');
    expect(wrapper.findAll('a').some(link => link.text() === 'Home')).toBe(true);
    expect(wrapper.findAll('a').some(link => link.text() === 'Demo')).toBe(true);
    expect(wrapper.findAll('a').some(link => link.text() === 'Docs')).toBe(true);
  });

  it('demo keeps fictional data labelled and enforces review, approval, publication, candidate-change and reset states without external calls', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('demo must not call fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper, router } = await mountPublic('/demo/');

    expect(wrapper.text()).toContain(demoScenarioNotice);
    expect(wrapper.find('.demo-label').text()).toContain('no live execution');
    expect(wrapper.text()).toContain('Interactive demo · fictional task');

    // Failed first attempt: publication is blocked and the correction is explicit.
    expect(wrapper.find('h1').text()).toBe(demoScenario.title);
    expect(wrapper.text()).toContain('Publication blocked.');
    expect(wrapper.text()).toContain('The ordinary test passed, but the API response contract check failed');
    expect(wrapper.find('.status-badge').text()).toBe('Needs a correction');
    const initialButtons = wrapper.findAll('button');
    await initialButtons.find(button => button.text() === 'Simulate publish draft PR')!.trigger('click');
    expect(wrapper.find('[role="alert"]').text()).toContain('Publication blocked');
    expect(wrapper.text()).not.toContain('Simulated draft PR opened');
    expect(wrapper.findAll('a').some(link => link.text() === 'Open draft PR')).toBe(false);

    await wrapper.findAll('button').find(button => button.text() === 'Create corrected attempt')!.trigger('click');
    expect(wrapper.find('.status-badge').text()).toBe('Checks passed; approval not yet given');
    expect(wrapper.text()).toContain('Pre-scripted correction');
    expect(wrapper.text()).toContain('Attempt 2 linked from attempt 1');
    expect(wrapper.text()).toContain(`fresh checks passed at ${demoTimestamps.correctedCompletedAt}`);
    expect(wrapper.findAll('.file-button').length).toBe(4);

    // Selecting a file changes only that file's diff; binary, empty and HTML-like text are handled safely.
    expect(wrapper.find('.diff-output').text()).toContain('diff --git a/fixtures/api-responses.json');
    expect(wrapper.find('.diff-output').text()).toContain('<b>markup</b> stays plain text');
    expect(wrapper.find('.diff-output b').exists()).toBe(false);
    expect(wrapper.find('.diff-output script').exists()).toBe(false);
    await wrapper.findAll('.file-button')[1].trigger('click');
    expect(wrapper.find('.diff-output').text()).toContain('diff --git a/src/form.js');
    expect(wrapper.find('.diff-output').text()).not.toContain('fixtures/api-responses.json');
    await wrapper.findAll('.file-button')[2].trigger('click');
    expect(wrapper.text()).toContain('Binary file — preview not available');
    await wrapper.findAll('.file-button')[3].trigger('click');
    expect(wrapper.text()).toContain('No text diff to preview');

    // Checks tab keeps the escape-sensitive log as text, with details collapsed.
    await wrapper.find('#demo-tab-checks').trigger('click');
    expect(wrapper.text()).toContain('api-contract');
    expect(wrapper.find('.log-output script').exists()).toBe(false);
    expect(wrapper.findAll('details').every(details => !(details.element as HTMLDetailsElement).open)).toBe(true);
    await wrapper.find('#demo-tab-activity').trigger('click');
    expect(wrapper.text()).toContain('Checks completed — ready for human review');

    // Approval and publication remain separate deliberate steps.
    const tab = wrapper.find('#demo-tab-changes');
    await tab.trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.find('#demo-tab-checks').attributes('aria-selected')).toBe('true');
    await wrapper.findAll('button').find(button => button.text() === 'Simulate publish draft PR')!.trigger('click');
    expect(wrapper.text()).toContain('Publication blocked: approve this exact candidate');
    await wrapper.findAll('button').find(button => button.text() === 'Approve these changes (simulated)')!.trigger('click');
    expect(wrapper.find('.status-badge').text()).toBe('Simulated approval recorded for this candidate');
    expect(wrapper.text()).toContain(`Simulated approval at ${demoTimestamps.simulatedApprovedAt}`);
    expect(wrapper.text()).not.toContain('Simulated draft PR opened');
    await wrapper.findAll('button').find(button => button.text() === 'Publish draft PR (simulated)')!.trigger('click');
    expect(wrapper.find('.status-badge').text()).toBe('Simulated draft PR opened');
    expect(wrapper.text()).toContain('No GitHub request was made');
    expect(wrapper.text()).toContain('fictional only · no external link');
    expect(wrapper.findAll('a').some(link => link.text() === 'Open draft PR')).toBe(false);
    expect(wrapper.findAll('a').some(link => /github\.com\/[^/]+\/[^/]+\/pull\//.test(link.attributes('href') || ''))).toBe(false);

    // Candidate changed invalidates approval, and reset returns to the original failed state.
    await wrapper.findAll('button').find(button => button.text() === 'Try candidate changed')!.trigger('click');
    expect(wrapper.find('.status-badge').text()).toBe('Approval invalidated');
    expect(wrapper.text()).toContain('previous approval no longer applies');
    expect(wrapper.text()).toContain(`Candidate changed at ${demoTimestamps.candidateChangedAt}`);
    await wrapper.findAll('button').find(button => button.text() === 'Simulate publish draft PR')!.trigger('click');
    expect(wrapper.find('[role="alert"]').text()).toContain('candidate changed after approval');
    await wrapper.findAll('button').find(button => button.text() === 'Reset demo')!.trigger('click');
    expect(wrapper.find('.status-badge').text()).toBe('Needs a correction');
    expect(wrapper.text()).toContain('Attempt 1 blocked at');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Exit demo returns to public home with no auth/private shell.
    const exit = wrapper.findAll('a').find(link => link.text() === 'Exit demo');
    expect(exit?.attributes('href')).toBe('/');
    await exit!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('public-home');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
