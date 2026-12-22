import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import fs from 'node:fs';
import path from 'node:path';
import RunReview from '../src/components/RunReview.vue';
import { permitDemo } from '../src/fixtures/permitDemo';
import type { RunSummary } from '../src/types';

const blockedAttempt = permitDemo.attempts[0];
const passingAttempt = permitDemo.attempts[1];

describe('RunReview shared review screen (AS-22)', () => {
  it('renders blocked run with issue, criteria, changed files, failed check, timeline and resolved runner', () => {
    const wrapper = mount(RunReview, {
      props: {
        run: blockedAttempt.run,
        events: blockedAttempt.events,
        publication: blockedAttempt.publication
      }
    });
    expect(wrapper.text()).toContain('Add contact preference to the permit form');
    expect(wrapper.text()).toContain('Add a contact preference field to the permit form');
    expect(wrapper.text()).toContain('src/forms/permitForm.ts');
    expect(wrapper.text()).toContain('api-contract');
    expect(wrapper.text()).toContain('additional property is not allowed');
    expect(wrapper.text()).toContain('Publication blocked');
    expect(wrapper.text()).toContain('checks_failed');
    expect(wrapper.text()).toContain('claude_code@2.1.295');
    expect(wrapper.text()).toContain('resolved runner claude_code@2.1.295 (repo default)');
    expect(wrapper.text()).toContain('Blocked: checks_failed');

    const logs = wrapper.findAll('pre.log-output');
    expect(logs.length).toBe(2);
    const failedLog = logs.find(log => log.attributes('aria-label')?.includes('api-contract'));
    expect(failedLog).toBeTruthy();
    expect(failedLog!.attributes('tabindex')).toBe('0');

    const status = wrapper.find('[role="status"]');
    expect(status.text()).toContain('blocked');
    expect(status.attributes('aria-live')).toBe('polite');
  });

  it('renders passing review ready attempt with draft PR link and recorded demo label', () => {
    const wrapper = mount(RunReview, {
      props: {
        run: passingAttempt.run,
        events: passingAttempt.events,
        publication: passingAttempt.publication,
        demo: true
      }
    });
    expect(wrapper.text()).toContain('Recorded run · synthetic data');
    expect(wrapper.text()).toContain('Review ready');
    const prLink = wrapper.find('a[href="https://github.com/example/permits/pull/17"]');
    expect(prLink.exists()).toBe(true);
    expect(prLink.attributes('rel')).toContain('noopener');
    expect(wrapper.text()).toContain('feature/phase-2');
    expect(wrapper.text()).toMatch(/merging/i);
    expect(wrapper.text()).toContain('Passed');
    expect(wrapper.text()).not.toContain('Stale evidence');
  });

  it('shows stale check evidence when check candidate digest differs from current candidate', () => {
    const staleRun: RunSummary = {
      ...passingAttempt.run,
      checks: [
        {
          ...passingAttempt.run.checks![0],
          candidatePatchDigest: 'sha256:older-candidate'
        }
      ]
    };
    const wrapper = mount(RunReview, { props: { run: staleRun, events: passingAttempt.events } });
    expect(wrapper.text()).toContain('Stale evidence');
  });

  it('renders loading, error, empty, missing publication and cancelled states', () => {
    const loading = mount(RunReview, { props: { loading: true } });
    expect(loading.text()).toContain('Loading run review');
    expect(loading.attributes('aria-busy')).toBe('true');

    const errored = mount(RunReview, { props: { error: 'Network down' } });
    expect(errored.find('[role="alert"]').text()).toContain('Network down');

    const empty = mount(RunReview, { props: { run: null } });
    expect(empty.text()).toContain('No run selected');

    const cancelled = mount(RunReview, {
      props: {
        run: { ...blockedAttempt.run, status: 'cancelled', terminalReason: 'cancelled_by_operator', checks: [] },
        events: []
      }
    });
    expect(cancelled.text()).toContain('Run cancelled');
    expect(cancelled.text()).toContain('No check evidence recorded yet');
    expect(cancelled.text()).toContain('Not published yet');
    expect(cancelled.find('[role="status"]').text()).toContain('cancelled');
  });

  it('keeps log output scrollable and readable in stylesheet', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../src/styles.css'), 'utf8');
    expect(css).toMatch(/\.log-output[\s\S]*overflow:\s*auto/);
    expect(css).toMatch(/\.log-output[\s\S]*max-height:/);
    expect(css).toMatch(/@media \(max-width: 860px\)/);
    expect(css).toMatch(/:focus-visible/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});
