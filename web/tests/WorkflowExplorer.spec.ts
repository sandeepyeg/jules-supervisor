import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import WorkflowExplorer from '../src/public/components/WorkflowExplorer.vue';
import DemoDiffPreview from '../src/public/components/DemoDiffPreview.vue';
import { DEMO_PLAYBACK_INTERVAL_MS } from '../src/public/useDemoSession';
import { edgeDiffFiles } from './fixtures/demoEdgeFixtures';

const mounted: Array<{ unmount: () => void }> = [];
const originalMatchMedia = window.matchMedia;

async function mountExplorer(props: Record<string, unknown> = {}, path = '/demo/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>Home</div>' } },
      { path: '/demo/', component: { template: '<div>Demo</div>' } }
    ]
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(WorkflowExplorer, {
    attachTo: document.body,
    props: { mode: 'full', ...props },
    global: { plugins: [router] }
  });
  mounted.push(wrapper);
  await flushPromises();
  return { wrapper, router };
}

function button(wrapper: ReturnType<typeof mount>, label: string | RegExp) {
  const found = wrapper.findAll('button').find(item => {
    const text = item.text().trim();
    if (typeof label === 'string') {
      if (text === label) return true;
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`^\\d+\\s+${escaped}$`).test(text);
    }
    return label.test(text);
  });
  if (!found) throw new Error(`Button not found: ${String(label)}`);
  return found;
}

function stubMatchMedia(initialMatches: boolean) {
  const listeners: Array<(event: { matches: boolean }) => void> = [];
  const media = {
    matches: initialMatches,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: (_event: string, listener: (event: { matches: boolean }) => void) => listeners.push(listener),
    removeEventListener: (_event: string, listener: (event: { matches: boolean }) => void) => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    addListener: (listener: (event: { matches: boolean }) => void) => listeners.push(listener),
    removeListener: (listener: (event: { matches: boolean }) => void) => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    dispatchEvent: () => true
  };
  const mock = vi.fn(() => media as unknown as MediaQueryList);
  vi.stubGlobal('matchMedia', mock);
  Object.defineProperty(window, 'matchMedia', { value: mock, configurable: true, writable: true });
  return {
    media,
    setMatches(next: boolean) {
      media.matches = next;
      for (const listener of [...listeners]) listener({ matches: next });
    },
    listenerCount: () => listeners.length
  };
}

describe('WorkflowExplorer interactive public sample', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    stubMatchMedia(false);
  });

  afterEach(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    while (mounted.length) mounted.pop()!.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'matchMedia', { value: originalMatchMedia, configurable: true, writable: true });
    document.documentElement.removeAttribute('style');
  });

  it('inspects stages without side effects and requires explicit correction, checks, approval and draft actions', async () => {
    const { wrapper } = await mountExplorer({ initialStage: 'task' });
    expect(wrapper.find('.demo-label').text()).toContain('Interactive demo · fictional data · no live execution');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Start with a clear boundary.');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 1 · Attempt 1 · no current approval');
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(1);

    for (const label of ['Changes', 'Checks', 'Review', 'Draft', 'Task']) {
      await button(wrapper, label).trigger('click');
      expect(button(wrapper, label).attributes('aria-current')).toBe('step');
      expect(wrapper.find('.demo-identity').text()).toContain('Candidate 1 · Attempt 1 · no current approval');
      expect(wrapper.findAll('.demo-history-item')).toHaveLength(1);
      expect(wrapper.find('.demo-live-region, [role="status"]').text()).toContain('Inspecting a stage does not run checks, approve or publish');
      expect(wrapper.text()).not.toContain('Simulated approval recorded');
    }

    await button(wrapper, 'Changes').trigger('click');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('The proposed change is incomplete.');
    expect(wrapper.find('.sample-response').text()).toContain('permitType');
    expect(wrapper.find('.sample-response').text()).not.toContain('contactPreference');
    expect(wrapper.find('.demo-missing').text()).toContain('Missing required contactPreference');
    expect(wrapper.findAll('.demo-diff-files .file-button')).toHaveLength(1);
    expect(wrapper.find('.demo-diff-files .file-button').text()).toContain('src/form.js');
    expect(wrapper.text()).toContain('Updating only the fixture would not prove');

    await button(wrapper, 'See the failed check path').trigger('click');
    await button(wrapper, 'Run sample checks').trigger('click');
    expect(wrapper.text()).toContain('Publication blocked.');
    expect(wrapper.findAll('.demo-check-row')[0].text()).toContain('passed');
    expect(wrapper.findAll('.demo-check-row')[1].text()).toContain('failed');
    expect(wrapper.findAll('.demo-check-row')[1].text()).toContain('required property is missing');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 1');
    expect(button(wrapper, 'Apply predefined correction').exists()).toBe(true);
    expect(wrapper.findAll('button').some(item => item.text().includes('Approve this sample candidate'))).toBe(false);
    expect(wrapper.findAll('button').some(item => item.text().includes('Create sample draft'))).toBe(false);

    await button(wrapper, 'Apply predefined correction').trigger('click');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('One correction, two matching files.');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 2 · Attempt 2 · no current approval');
    expect(wrapper.find('.sample-response').text()).toContain('"contactPreference": "email"');
    expect(wrapper.find('.field-added').text()).toContain('"contactPreference": "email"');
    expect(wrapper.findAll('.demo-diff-files .file-button').map(item => item.text())).toEqual([
      expect.stringContaining('src/form.js'),
      expect.stringContaining('fixtures/api-responses.json')
    ]);
    expect(wrapper.find('.demo-diff-files .file-button').text()).toContain('src/form.js');
    expect(wrapper.text()).toContain('Updating only the fixture would not prove the application behaviour was corrected');
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(2);
    expect(wrapper.findAll('.demo-history-item')[0].text()).toContain('Attempt 1');
    expect(wrapper.findAll('.demo-history-item')[0].text()).toContain('Blocked');
    expect(wrapper.findAll('.demo-history-item')[1].text()).toContain('Attempt 2');
    expect(wrapper.findAll('.demo-history-item')[1].text()).toContain('parent attempt 1');
    expect(wrapper.findAll('.demo-history-item')[1].text()).toContain('approval: none');
    expect(wrapper.findAll('.demo-history-item')[1].text()).toContain('draft: none');
    expect(wrapper.find('.demo-live-region, [role="status"]').text()).toContain('Changing only the fixture would not prove');

    await button(wrapper, 'Go to sample checks').trigger('click');
    expect(wrapper.findAll('.demo-check-row').every(row => row.text().includes('not_run') || row.text().includes('Not run'))).toBe(true);
    await button(wrapper, 'Run sample checks').trigger('click');
    expect(wrapper.findAll('.demo-check-row')[0].text()).toContain('passed');
    expect(wrapper.findAll('.demo-check-row')[1].text()).toContain('passed');
    expect(wrapper.text()).toContain('Checks passing is not human approval.');
    expect(wrapper.find('.demo-identity').text()).toContain('no current approval');

    await button(wrapper, 'Review these changes').trigger('click');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Make the human decision.');
    await button(wrapper, 'Approve this sample candidate').trigger('click');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 2 · Attempt 2 · approval matches');
    expect(wrapper.text()).toContain('Simulated approval recorded for this candidate.');
    expect(wrapper.find('.demo-history-item.is-current').text()).toContain('draft: none');
    expect(wrapper.findAll('button').some(item => item.text().includes('Create sample draft'))).toBe(false);

    await button(wrapper, 'Review sample draft').trigger('click');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Create a draft deliberately.');
    await button(wrapper, 'Create sample draft').trigger('click');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('A simulated draft, for human review.');
    expect(wrapper.text()).toContain('Simulated draft created for this candidate.');
    expect(wrapper.text()).toContain('No external PR URL exists');
    expect(wrapper.findAll('a').some(link => /\/pull\//.test(link.attributes('href') || ''))).toBe(false);
    expect(wrapper.find('.demo-history-item.is-current').text()).toContain('draft: simulated draft created');

    await button(wrapper, 'Try a changed candidate').trigger('click');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 3 · Attempt 3 · no current approval');
    expect(wrapper.find('.sample-response').text()).toContain('"contactPreference": "phone"');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('One correction, two matching files.');
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(3);
    expect(wrapper.findAll('.demo-history-item')[1].text()).toContain('Approved and simulated draft created');
    expect(wrapper.find('.demo-history-item.is-current').text()).toContain('fresh checks not run');
    expect(button(wrapper, 'Go to sample checks').exists()).toBe(true);
    await button(wrapper, 'Go to sample checks').trigger('click');
    expect(button(wrapper, 'Run sample checks').exists()).toBe(true);
    await button(wrapper, 'Run sample checks').trigger('click');
    await button(wrapper, 'Review these changes').trigger('click');
    expect(button(wrapper, 'Approve this sample candidate').exists()).toBe(true);
    await button(wrapper, 'Approve this sample candidate').trigger('click');
    await button(wrapper, 'Review sample draft').trigger('click');
    await button(wrapper, 'Create sample draft').trigger('click');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 3');
    expect(wrapper.find('.demo-history-item.is-current').text()).toContain('Approved and simulated draft created');

    await button(wrapper, 'Reset sample').trigger('click');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Start with a clear boundary.');
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 1 · Attempt 1 · no current approval');
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(1);
  });

  it('handles rapid duplicate UI clicks without duplicate attempts, approvals or drafts', async () => {
    const { wrapper } = await mountExplorer({ initialStage: 'changes' });
    button(wrapper, 'Apply predefined correction').element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button(wrapper, 'Apply predefined correction').element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(2);
    await button(wrapper, 'Go to sample checks').trigger('click');
    const run = button(wrapper, 'Run sample checks');
    run.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    run.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(2);
    await button(wrapper, 'Review these changes').trigger('click');
    const approve = button(wrapper, 'Approve this sample candidate');
    approve.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    approve.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('.demo-identity').text()).toContain('approval matches');
    await button(wrapper, 'Review sample draft').trigger('click');
    const create = button(wrapper, 'Create sample draft');
    create.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    create.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(wrapper.findAll('.demo-history-item')).toHaveLength(2);
    expect(wrapper.find('.demo-history-item.is-current').text()).toContain('draft: simulated draft created');
  });

  it('runs opt-in playback with Pause/Resume/Replay, stops before approval, and cleans up timers on manual input, hidden page and unmount', async () => {
    vi.useFakeTimers();
    const { wrapper } = await mountExplorer({ initialStage: 'task' });
    expect(button(wrapper, 'Play walkthrough').exists()).toBe(true);
    await button(wrapper, 'Play walkthrough').trigger('click');
    expect(button(wrapper, 'Pause walkthrough').exists()).toBe(true);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(DEMO_PLAYBACK_INTERVAL_MS);
    await nextTick();
    expect(wrapper.find('.demo-stage-panel h3').text()).not.toBe('Start with a clear boundary.');
    await button(wrapper, 'Pause walkthrough').trigger('click');
    expect(button(wrapper, 'Resume walkthrough').exists()).toBe(true);
    const pausedHtml = wrapper.find('.demo-stage-panel').html();
    await vi.advanceTimersByTimeAsync(DEMO_PLAYBACK_INTERVAL_MS * 4);
    expect(wrapper.find('.demo-stage-panel').html()).toBe(pausedHtml);
    expect(vi.getTimerCount()).toBe(0);

    await button(wrapper, 'Resume walkthrough').trigger('click');
    await vi.advanceTimersByTimeAsync(DEMO_PLAYBACK_INTERVAL_MS * 8);
    await nextTick();
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Make the human decision.');
    expect(button(wrapper, 'Replay walkthrough').exists()).toBe(true);
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 2 · Attempt 2 · no current approval');
    expect(wrapper.text()).not.toContain('Simulated approval recorded');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(DEMO_PLAYBACK_INTERVAL_MS * 3);
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Make the human decision.');

    await button(wrapper, 'Replay walkthrough').trigger('click');
    expect(button(wrapper, 'Pause walkthrough').exists()).toBe(true);
    expect(wrapper.find('.demo-identity').text()).toContain('Candidate 1');
    await button(wrapper, 'Changes').trigger('click');
    expect(button(wrapper, 'Play walkthrough').exists()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(DEMO_PLAYBACK_INTERVAL_MS * 3);
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('The proposed change is incomplete.');

    await button(wrapper, 'Play walkthrough').trigger('click');
    await button(wrapper, 'Motion on').trigger('click');
    expect(button(wrapper, 'Motion off').exists()).toBe(true);
    expect(button(wrapper, 'Play walkthrough').attributes('disabled')).toBeDefined();
    expect(vi.getTimerCount()).toBe(0);

    await button(wrapper, 'Motion off').trigger('click');
    await button(wrapper, 'Play walkthrough').trigger('click');
    await nextTick();
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await nextTick();
    expect(button(wrapper, 'Play walkthrough').exists()).toBe(true);
    expect(wrapper.find('[role="status"]').text()).toContain('paused because the page is hidden');
    await vi.advanceTimersByTimeAsync(DEMO_PLAYBACK_INTERVAL_MS * 2);
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('Start with a clear boundary.');
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    expect(vi.getTimerCount()).toBe(0);

    await button(wrapper, 'Play walkthrough').trigger('click');
    wrapper.unmount();
    mounted.length = 0;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honours reduced-motion preference and media changes while keeping manual operations available', async () => {
    const matchMedia = stubMatchMedia(true);
    const { wrapper } = await mountExplorer({ initialStage: 'task' });
    expect(wrapper.find('.demo-explorer').attributes('data-motion')).toBe('off');
    expect(button(wrapper, 'Motion off').attributes('aria-pressed')).toBe('false');
    expect(button(wrapper, 'Motion off').attributes('disabled')).toBeDefined();
    expect(button(wrapper, 'Play walkthrough').attributes('disabled')).toBeDefined();

    await button(wrapper, 'Changes').trigger('click');
    await button(wrapper, 'Apply predefined correction').trigger('click');
    await button(wrapper, 'Go to sample checks').trigger('click');
    await button(wrapper, 'Run sample checks').trigger('click');
    await button(wrapper, 'Review these changes').trigger('click');
    await button(wrapper, 'Approve this sample candidate').trigger('click');
    expect(wrapper.find('.demo-identity').text()).toContain('approval matches');
    expect(wrapper.find('.demo-explorer').attributes('data-motion')).toBe('off');

    matchMedia.setMatches(false);
    await nextTick();
    expect(button(wrapper, 'Motion off').attributes('disabled')).toBeUndefined();
    await button(wrapper, 'Motion off').trigger('click');
    expect(button(wrapper, 'Motion on').exists()).toBe(true);
    await button(wrapper, 'Play walkthrough').trigger('click');
    expect(button(wrapper, 'Pause walkthrough').exists()).toBe(true);
    matchMedia.setMatches(true);
    await nextTick();
    expect(button(wrapper, 'Play walkthrough').exists()).toBe(true);
    expect(wrapper.find('.demo-explorer').attributes('data-motion')).toBe('off');
    expect(wrapper.find('[role="status"]').text()).toContain('Reduced motion enabled');
    expect(matchMedia.listenerCount()).toBe(1);
  });

  it('reuses the compact presentation on the homepage, links to the full stage, and keeps direct route stages side-effect free', async () => {
    const { wrapper, router } = await mountExplorer({ mode: 'compact' }, '/');
    expect(wrapper.find('.demo-toolbar').exists()).toBe(false);
    expect(wrapper.find('.demo-history').exists()).toBe(false);
    expect(wrapper.find('.demo-stage-nav').findAll('button').map(item => item.text())).toEqual(['1 Task', '2 Changes', '3 Checks', '4 Review', '5 Draft']);
    await button(wrapper, 'Changes').trigger('click');
    expect(button(wrapper, 'Changes').attributes('aria-current')).toBe('step');
    const fullLink = wrapper.findAll('a').find(link => link.text().includes('Open full demo'));
    expect(fullLink?.attributes('href')).toBe('/demo/?stage=changes');
    await button(wrapper, 'Apply predefined correction').trigger('click');
    expect(wrapper.find('.sample-response').text()).toContain('"contactPreference": "email"');
    expect(wrapper.findAll('.demo-diff-files .file-button')).toHaveLength(2);
    expect(router.currentRoute.value.fullPath).toBe('/');

    await wrapper.unmount();
    mounted.length = 0;
    const direct = await mountExplorer({ mode: 'full', initialStage: 'changes', syncQuery: true }, '/demo/?stage=changes');
    expect(button(direct.wrapper, 'Changes').attributes('aria-current')).toBe('step');
    expect(direct.wrapper.findAll('.demo-history-item')).toHaveLength(1);
    await button(direct.wrapper, 'Checks').trigger('click');
    await flushPromises();
    expect(direct.router.currentRoute.value.query.stage).toBe('checks');
    expect(button(direct.wrapper, 'Checks').attributes('aria-current')).toBe('step');
    expect(direct.wrapper.findAll('.demo-history-item')).toHaveLength(1);
  });

  it('restores focus to the next primary action after correction, checks, approval and draft creation', async () => {
    const { wrapper } = await mountExplorer({ initialStage: 'changes' });
    const activate = async (label: string, nextFocus: string) => {
      const target = button(wrapper, label);
      target.element.focus();
      expect(document.activeElement).toBe(target.element);
      await target.trigger('click');
      await flushPromises();
      await nextTick();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.tagName).toBe('BUTTON');
      expect(document.activeElement?.textContent).toContain(nextFocus);
    };
    await activate('Apply predefined correction', 'Go to sample checks');
    await activate('Go to sample checks', 'Run sample checks');
    await activate('Run sample checks', 'Review these changes');
    await activate('Review these changes', 'Approve this sample candidate');
    await activate('Approve this sample candidate', 'Review sample draft');
    await activate('Review sample draft', 'Create sample draft');
    await activate('Create sample draft', 'Replay sample');
    const changed = button(wrapper, 'Try a changed candidate');
    changed.element.focus();
    await changed.trigger('click');
    await flushPromises();
    await nextTick();
    expect(document.activeElement?.textContent).toContain('Go to sample checks');
  });

  it('keeps key navigation operable by keyboard with visible focus', async () => {
    const { wrapper } = await mountExplorer({ initialStage: 'task' });
    const taskButton = button(wrapper, 'Task');
    taskButton.element.focus();
    expect(document.activeElement).toBe(taskButton.element);
    await taskButton.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    await nextTick();
    expect(button(wrapper, 'Changes').attributes('aria-current')).toBe('step');
    expect(document.activeElement?.id).toBe('demo-stage-changes');
    expect(wrapper.find('.demo-stage-panel h3').text()).toBe('The proposed change is incomplete.');
  });

  it('keeps binary, empty-diff, hostile-markup and long-line cases in the dedicated preview fixture component', async () => {
    const wrapper = mount(DemoDiffPreview, { props: { files: edgeDiffFiles } });
    mounted.push(wrapper);
    expect(wrapper.findAll('.file-button')).toHaveLength(4);
    expect(wrapper.find('.diff-output').text()).toContain('this deliberately long line');
    expect(wrapper.find('.diff-row-add').text()).toContain('contactPreference');
    expect(wrapper.findAll('.diff-row-del').map(row => row.text()).join('\n')).toContain('return { permitType }');
    await wrapper.findAll('.file-button')[1].trigger('click');
    expect(wrapper.text()).toContain('Binary file — preview not available');
    await wrapper.findAll('.file-button')[2].trigger('click');
    expect(wrapper.text()).toContain('No text diff to preview');
    await wrapper.findAll('.file-button')[3].trigger('click');
    expect(wrapper.find('.diff-output').text()).toContain(`<script>alert('demo')</script>`);
    expect(wrapper.find('.diff-output').text()).toContain('<b>literal markup stays text</b>');
    expect(wrapper.find('.diff-output script').exists()).toBe(false);
    expect(wrapper.find('.diff-output b').exists()).toBe(false);

    const css = fs.readFileSync(path.resolve(__dirname, '../src/public/public.css'), 'utf8');
    expect(css).toContain('overflow: auto');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain("[data-motion='off']");
  });
});
