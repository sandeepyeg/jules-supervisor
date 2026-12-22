import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import App from '../src/App.vue';
import { routes } from '../src/router';

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

describe('Public homepage and static demo replay (AS-24, AS-25)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('homepage uses Agent Supervisor identity, both actions and Formerly Jules Supervisor without API calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper, router } = await mountAt('/');
    expect(wrapper.find('h1').text()).toBe('Agent Supervisor');
    expect(wrapper.text()).toContain('Formerly Jules Supervisor');
    const demoLink = wrapper.findAll('a').find(link => link.text().includes('Try the demo'));
    const connectLink = wrapper.findAll('a').find(link => link.text().includes('Connect your repo'));
    expect(demoLink?.exists()).toBe(true);
    expect(connectLink?.exists()).toBe(true);
    expect(demoLink?.attributes('href')).toBe('/demo');
    expect(connectLink?.attributes('href')).toBe('/connect');

    await demoLink!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/demo');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('connect page explains self-hosted setup without private API calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper } = await mountAt('/connect');
    expect(wrapper.text()).toContain('Connect your repository');
    expect(wrapper.text()).toContain('agent-isolation-check.js');
    expect(wrapper.text()).toContain('Open operator workspace');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('static demo replays blocked first attempt and passing second attempt without model/GitHub/API access', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('public demo must not call the API');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper } = await mountAt('/demo');

    expect(wrapper.text()).toContain('Recorded run · synthetic data');
    expect(wrapper.text()).toContain('Fictional permit-form walkthrough');
    expect(wrapper.text()).toContain('Publication blocked');
    expect(wrapper.text()).toContain('api-contract');
    expect(wrapper.findAll('button').find(button => button.text().includes('Attempt 1'))?.attributes('aria-pressed')).toBe('true');

    const secondButton = wrapper.findAll('button').find(button => button.text().includes('Attempt 2'));
    expect(secondButton).toBeTruthy();
    await secondButton!.trigger('click');
    expect(secondButton!.attributes('aria-pressed')).toBe('true');
    expect(wrapper.text()).toContain('Review ready');
    const prLink = wrapper.find('a[href="https://github.com/example/permits/pull/17"]');
    expect(prLink.exists()).toBe(true);
    expect(prLink.text()).toContain('PR #17');
    expect(wrapper.text()).toContain('Draft PR');
    expect(wrapper.text()).not.toContain('Publication blocked');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('has keyboard-accessible skip link and focusable controls', async () => {
    const { wrapper } = await mountAt('/');
    expect(wrapper.find('a.skip-link').attributes('href')).toBe('#main-content');
    expect(wrapper.find('main').attributes('id')).toBe('main-content');
    const buttonsAndLinks = wrapper.findAll('a, button');
    expect(buttonsAndLinks.length).toBeGreaterThan(3);
  });
});
