import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import App from '../src/App.vue';
import { routes } from '../src/router';
import { setPortalKey } from '../src/api';
import { session } from '../src/session';

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('Private operator shell separation and sign-in gate', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
    session.repositories = [];
    session.selectedRepositoryId = '';
    session.authMessage = '';
  });

  it('private deep links show only sign-in before auth, preserve the destination and make no API calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper, router } = await mountAt('/projects/acme%2Fpermits/runs/42');

    expect(wrapper.find('h1').text()).toBe('Sign in to continue');
    expect(wrapper.find('#portal-key').attributes('type')).toBe('password');
    expect(wrapper.text()).not.toContain('Formerly Jules Supervisor');
    expect(wrapper.find('nav[aria-label="Public navigation"]').exists()).toBe(false);
    expect(wrapper.findAll('a').some(link => /Try interactive demo|Self-host on GitHub/.test(link.text()))).toBe(false);
    const brandImage = wrapper.find('.brand-link img.brand-mark');
    expect(brandImage.attributes('alt')).toBe('');
    expect(brandImage.attributes('src')).toMatch(/^(?:data:image\/svg\+xml|.*brand-mark.*)/);
    expect(wrapper.find('.brand-link').text()).toContain('Agent Supervisor');
    expect(wrapper.find('#main-content').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Run #');
    expect(router.currentRoute.value.fullPath).toBe('/projects/acme%2Fpermits/runs/42');
    expect(fetchSpy).not.toHaveBeenCalled();

    await wrapper.find('#portal-key').setValue('test_portal_secret');
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/runs/42') {
        return json(200, { run: null, review: null });
      }
      return json(200, { run: null });
    });
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(session.portalKey).toBe('test_portal_secret');
    expect(router.currentRoute.value.fullPath).toBe('/projects/acme%2Fpermits/runs/42');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('private legacy public paths redirect to Work instead of rendering a public marketing page', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const home = await mountAt('/');
    expect(home.router.currentRoute.value.name).toBe('project');
    expect(home.wrapper.find('h1').text()).toBe('Sign in to continue');

    const demo = await mountAt('/demo');
    expect(demo.router.currentRoute.value.name).toBe('project');
    expect(demo.wrapper.find('h1').text()).toBe('Sign in to continue');

    const connect = await mountAt('/connect');
    expect(connect.router.currentRoute.value.name).toBe('project');
    expect(connect.wrapper.find('h1').text()).toBe('Sign in to continue');
  });

  it('sign-out clears the portal key and repository session then returns to recoverable sign-in', async () => {
    setPortalKey('test_portal_secret');
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/repositories') {
        return json(200, {
          repositories: [{
            repositoryId: 'acme/permits',
            configured: true,
            enabledRunners: ['claude_code'],
            defaultRunner: 'claude_code',
            updatedAt: null,
            githubConfigured: true,
            publicationPolicy: { repositoryId: 'acme/permits', configured: true, allowedBaseBranches: ['feature/phase-10'], updatedAt: null, protectedBaseBranches: ['main', 'master', 'develop'] },
            runners: [{ id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null }]
          }]
        });
      }
      if (url.pathname === '/api/runs') {
        return json(200, { repositoryId: 'acme/permits', runs: [], pagination: { limit: 50, offset: 0, total: 0, nextOffset: null } });
      }
      return json(404, { error: 'unhandled', code: 'TEST_NOT_FOUND' });
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { wrapper, router } = await mountAt('/projects/acme%2Fpermits');
    expect(wrapper.find('h1').text()).toBe('Work');
    expect(session.repositories).toHaveLength(1);

    await wrapper.findAll('button').find(button => button.text().includes('Account'))!.trigger('click');
    expect(wrapper.find('#account-menu').exists()).toBe(true);
    expect(wrapper.find('#account-menu').text()).toContain('Operator session');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('#account-menu').exists()).toBe(false);
    await wrapper.findAll('button').find(button => button.text().includes('Account'))!.trigger('click');
    await wrapper.findAll('button').find(button => button.text() === 'Sign out')!.trigger('click');
    await flushPromises();
    expect(session.portalKey).toBe('');
    expect(session.repositories).toEqual([]);
    expect(wrapper.find('h1').text()).toBe('Sign in to continue');
    expect(router.currentRoute.value.name).toBe('project');
  });
});
