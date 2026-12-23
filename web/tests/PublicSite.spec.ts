import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import PublicApp from '../src/public/PublicApp.vue';
import { createPublicRouter, publicRoutes } from '../src/public/router';
import { demoScenario } from '../src/public/scenario';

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

  it('home has honest product copy, public navigation, logo semantics and a compact interactive example without private controls or API calls', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('public site must not call fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper, router } = await mountPublic('/');

    expect(wrapper.find('h1').text()).toBe('From coding task to reviewed changes.');
    expect(wrapper.text()).toContain('See why a passing test is not enough.');
    expect(wrapper.text()).toContain('Self-hosted and honest about limits');
    expect(wrapper.text()).not.toContain('Formerly Jules Supervisor');
    expect(wrapper.text()).not.toContain('Connect your repo');
    expect(wrapper.text()).not.toContain('Operator workspace');
    expect(wrapper.find('input[type="password"]').exists()).toBe(false);
    expect(wrapper.find('a[href*="/app"]').exists()).toBe(false);

    const brandLink = wrapper.find('.brand-link');
    expect(brandLink.text()).toContain('Agent Supervisor');
    const brandImage = brandLink.find('img.brand-mark');
    expect(brandImage.attributes('alt')).toBe('');
    expect(brandImage.attributes('width')).toBe('40');
    expect(brandImage.attributes('height')).toBe('40');
    expect(brandImage.attributes('src')).toMatch(/^(?:data:image\/svg\+xml|.*brand-mark.*)/);
    const featureIcons = wrapper.findAll('.feature-icon');
    expect(featureIcons).toHaveLength(4);
    for (const icon of featureIcons) {
      expect(icon.attributes('alt')).toBe('');
      expect(icon.attributes('aria-hidden')).toBe('true');
      expect(icon.attributes('src')).toBeTruthy();
    }
    expect(wrapper.find('.workflow-illustration').exists()).toBe(false);
    const explorer = wrapper.find('.demo-explorer');
    expect(explorer.exists()).toBe(true);
    expect(explorer.classes()).toContain('demo-explorer--compact');
    expect(explorer.text()).toContain('Interactive demo · fictional data · no live execution');
    expect(explorer.findAll('.demo-stage-button').map(item => item.text())).toEqual(['1 Task', '2 Changes', '3 Checks', '4 Review', '5 Draft']);
    expect(explorer.find('.demo-stage-button[aria-current="step"]').text()).toBe('1 Task');
    expect(explorer.find('.demo-identity').text()).toContain('Candidate 1 · Attempt 1 · no current approval');
    const showcaseImages = wrapper.findAll('.public-showcase-grid img');
    expect(showcaseImages).toHaveLength(8);
    for (const image of showcaseImages) {
      expect(image.attributes('alt')).toBeTruthy();
      expect(image.attributes('width')).toBe('1440');
      expect(image.attributes('height')).toBe('900');
      expect(image.attributes('src')).toBeTruthy();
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
    expect(wrapper.find('h1').text()).toBe(demoScenario.title);
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(wrapper.find('a.skip-link').attributes('href')).toBe('#public-main');
    await wrapper.find('a.skip-link').trigger('click');
    expect(document.activeElement?.id).toBe('public-main');
  });

  it('showcase images open in a lightbox with next/previous, keyboard and close controls', async () => {
    const { wrapper } = await mountPublic('/');
    const openButtons = wrapper.findAll('.public-showcase-open');
    expect(openButtons).toHaveLength(8);
    await openButtons[0].trigger('click');
    await flushPromises();
    expect(wrapper.find('.public-lightbox').exists()).toBe(true);
    expect(wrapper.find('.public-lightbox-head strong').text()).toBe('Prioritized work dashboard');
    expect(wrapper.find('.public-lightbox-media img').attributes('src')).toBeTruthy();
    expect(wrapper.find('.public-lightbox-media img').attributes('alt')).toContain('Work dashboard');
    expect(wrapper.find('.public-lightbox-foot').text()).toContain('1 / 8');

    await wrapper.findAll('.public-lightbox-foot button')[1].trigger('click');
    expect(wrapper.find('.public-lightbox-head strong').text()).toBe('Epic and dependency planning');
    expect(wrapper.find('.public-lightbox-foot').text()).toContain('2 / 8');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await flushPromises();
    expect(wrapper.find('.public-lightbox-head strong').text()).toBe('Focused task creation');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('.public-lightbox').exists()).toBe(false);

    await wrapper.findAll('.public-showcase-open')[0].trigger('click');
    await flushPromises();
    await wrapper.find('.public-lightbox-close').trigger('click');
    expect(wrapper.find('.public-lightbox').exists()).toBe(false);
  });

  it('compact home example uses stage inspection and links to the full demo at the current stage', async () => {
    const { wrapper } = await mountPublic('/');
    const explorer = wrapper.find('.demo-explorer');
    await explorer.findAll('.demo-stage-button').find(item => item.text() === '2 Changes')!.trigger('click');
    expect(explorer.find('.demo-stage-panel h3').text()).toBe('The proposed change is incomplete.');
    expect(explorer.find('.sample-response').text()).not.toContain('contactPreference');
    const fullLink = explorer.findAll('a').find(link => link.text().includes('Open full demo'));
    expect(fullLink?.attributes('href')).toBe('/demo/?stage=changes');
    await explorer.findAll('button').find(item => item.text() === 'Apply predefined correction')!.trigger('click');
    expect(explorer.find('.sample-response').text()).toContain('"contactPreference": "email"');
    expect(explorer.findAll('.demo-diff-files .file-button')).toHaveLength(2);
    expect(explorer.find('.demo-identity').text()).toContain('Candidate 2 · Attempt 2 · no current approval');
    expect(explorer.find('.demo-identity').text()).not.toContain('approval matches');
  });

  it('does not scroll to top for query-only demo stage updates', () => {
    const router = createPublicRouter();
    const behavior = router.options.scrollBehavior as any;
    expect(behavior({ path: '/demo/', query: { stage: 'changes' } }, { path: '/demo/', query: {} }, null)).toBe(false);
    expect(behavior({ path: '/docs/', query: {} }, { path: '/', query: {} }, null)).toEqual({ top: 0 });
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
    expect(hrefs).toContain('https://github.com/sandeepyeg/jules-supervisor/blob/main/docs/agent-supervisor/synthetic-trial.md');
    expect(wrapper.findAll('.public-docs .card').length).toBeGreaterThanOrEqual(4);
  });

  it('not-found view provides useful public destinations', async () => {
    const { wrapper } = await mountPublic('/missing-page/');
    expect(wrapper.find('h1').text()).toBe('That page isn’t here');
    expect(wrapper.findAll('a').some(link => link.text() === 'Home')).toBe(true);
    expect(wrapper.findAll('a').some(link => link.text() === 'Demo')).toBe(true);
    expect(wrapper.findAll('a').some(link => link.text() === 'Docs')).toBe(true);
  });

  it('full demo defaults unknown stages to Task and restores a requested stage as inspection only', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('demo must not call fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const defaultMount = await mountPublic('/demo/');
    expect(defaultMount.wrapper.text()).toContain('Interactive demo · fictional data · no live execution');
    expect(defaultMount.wrapper.find('.demo-explorer').classes()).toContain('demo-explorer--full');
    expect(defaultMount.wrapper.find('.demo-stage-button[aria-current="step"]').text()).toBe('1 Task');
    expect(defaultMount.wrapper.findAll('.demo-history-item')).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    const unknown = await mountPublic('/demo/?stage=not-a-real-stage');
    expect(unknown.wrapper.find('.demo-stage-button[aria-current="step"]').text()).toBe('1 Task');
    expect(unknown.wrapper.find('.demo-identity').text()).toContain('Candidate 1 · Attempt 1 · no current approval');

    const direct = await mountPublic('/demo/?stage=checks');
    expect(direct.wrapper.find('.demo-stage-button[aria-current="step"]').text()).toBe('3 Checks');
    expect(direct.wrapper.find('.demo-identity').text()).toContain('Candidate 1 · Attempt 1 · no current approval');
    expect(direct.wrapper.findAll('.demo-history-item')).toHaveLength(1);
    expect(direct.wrapper.find('.demo-check-row').text()).toContain('Not run');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
