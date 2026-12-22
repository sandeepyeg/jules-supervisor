import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { routes } from '../src/router';
import RunReviewView from '../src/views/RunReviewView.vue';
import { setPortalKey } from '../src/api';
import { permitDemo } from '../src/fixtures/permitDemo';
import type { RepositorySettings } from '../src/types';

const REPO = 'acme/permits';

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

const settings: RepositorySettings = {
  repositoryId: REPO,
  configured: true,
  enabledRunners: ['claude_code'],
  defaultRunner: 'claude_code',
  updatedAt: null,
  githubConfigured: true,
  publicationPolicy: { repositoryId: REPO, configured: true, allowedBaseBranches: ['feature/phase-10'], updatedAt: null, protectedBaseBranches: ['main', 'master', 'develop'] },
  runners: [{ id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null }]
};

describe('Task detail: per-file diff, full patch and authoritative review actions', () => {
  beforeEach(() => setPortalKey('test_portal_secret'));
  afterEach(() => {
    vi.restoreAllMocks();
    setPortalKey('');
  });

  it('changes selected diff content, toggles/downloads full patch, and gates approval/publication by server state', async () => {
    const run = { ...permitDemo.attempts[1].run, id: 102, repositoryId: REPO, status: 'review_ready' as const, title: 'Updated task title' };
    const fullPatch = `diff --git a/src/form.js b/src/form.js\n--- a/src/form.js\n+++ b/src/form.js\n@@ -1 +1 @@\n-old\n+new\n+<script>alert(1)</script>\ndiff --git a/fixtures/api-responses.json b/fixtures/api-responses.json\n--- a/fixtures/api-responses.json\n+++ b/fixtures/api-responses.json\n@@ -1 +1 @@\n-old fixture\n+new fixture\n`;
    const manifest = {
      runId: 102,
      attempt: 2,
      taskRef: run.taskRef,
      candidateRevision: null,
      candidatePatchDigest: run.patchDigest,
      changedFiles: ['src/form.js', 'fixtures/api-responses.json', 'assets/logo.png'],
      files: [
        { path: 'src/form.js', binary: false, previewText: fullPatch.split('diff --git a/fixtures')[0], previewTruncated: true, totalChars: 180, fullAvailable: true },
        { path: 'fixtures/api-responses.json', binary: false, previewText: 'diff --git a/fixtures/api-responses.json b/fixtures/api-responses.json\n@@ -1 +1 @@\n-old fixture\n+new fixture', previewTruncated: false, totalChars: 100, fullAvailable: true },
        { path: 'assets/logo.png', binary: true, previewText: null, previewTruncated: false, totalChars: 20, fullAvailable: true }
      ],
      fullPatchChars: fullPatch.length,
      fullAvailable: true
    };
    let approved = false;
    let published = false;
    const actions: string[] = [];
    const approveBodies: any[] = [];
    const publishBodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const method = init?.method || 'GET';
      if (url.pathname === '/api/runs/102' && method === 'GET') {
        return json(200, {
          run: { ...run, checks: run.checks },
          review: {
            gate: { passed: true, code: 'ready', reasons: [], requiredChecks: ['tests', 'api-contract'], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: run.patchDigest } },
            approval: approved ? { id: 1, actor: 'operator', candidateRevision: null, candidatePatchDigest: run.patchDigest, approvedAt: null, matchesCandidate: true } : null,
            publication: published ? { id: 2, status: 'draft', prNumber: 17, prUrl: 'https://github.com/example/permits/pull/17', headBranch: 'agent-supervisor/run-102', baseBranch: 'feature/phase-10', candidatePatchDigest: run.patchDigest, updatedAt: null } : null,
            canApprove: !approved && !published,
            canPublish: approved && !published,
            disabledReason: published ? null : approved ? null : { code: 'REVIEW_APPROVAL_REQUIRED', message: 'Approve this exact candidate before publishing' }
          }
        });
      }
      if (url.pathname === '/api/runs/102/events') {
        return json(200, { runId: 102, events: [], pagination: { limit: 200, offset: 0, total: 0, nextOffset: null } });
      }
      if (url.pathname === `/api/repositories/${encodeURIComponent(REPO)}/runner-settings`) {
        return json(200, { settings });
      }
      if (url.pathname === '/api/runs/102/diff') {
        return json(200, manifest);
      }
      if (url.pathname === '/api/runs/102/diff/full') {
        actions.push('full');
        return new Response(fullPatch, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      if (url.pathname === '/api/runs/102/approve' && method === 'POST') {
        approved = true;
        approveBodies.push(JSON.parse(String(init?.body)));
        actions.push('approve');
        return json(200, { run, gate: { passed: true, code: 'ready', reasons: [], requiredChecks: [], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: run.patchDigest } }, approval: { id: 1, actor: bodyActor(init || undefined), candidatePatchDigest: run.patchDigest } });
      }
      if (url.pathname === '/api/runs/102/publish' && method === 'POST') {
        published = true;
        publishBodies.push(JSON.parse(String(init?.body)));
        actions.push('publish');
        return json(201, { publication: { id: 2, status: 'draft', prNumber: 17, prUrl: 'https://github.com/example/permits/pull/17', headBranch: 'agent-supervisor/run-102', baseBranch: 'feature/phase-10', candidatePatchDigest: run.patchDigest }, reconciled: false, gate: { passed: true, code: 'ready', reasons: [], requiredChecks: [], missing: [], stale: [], failed: [], candidate: { revision: null, patchDigest: run.patchDigest } } });
      }
      return json(404, { error: `Unhandled ${method} ${url.pathname}`, code: 'TEST_NOT_FOUND' });
    }));

    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(`/projects/${encodeURIComponent(REPO)}/runs/102`);
    await router.isReady();
    const wrapper = mount(RunReviewView, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find('h1').text()).toContain('Updated task title');
    expect(wrapper.text()).toContain('Checks passed; human approval is still required');

    // File navigation changes actual diff content and binary state.
    await wrapper.findAll('button').find(button => button.text() === 'Changes')!.trigger('click');
    expect(wrapper.find('.diff-output').text()).toContain('diff --git a/src/form.js');
    await wrapper.findAll('.file-button')[1].trigger('click');
    expect(wrapper.find('.diff-output').text()).toContain('new fixture');
    expect(wrapper.find('.diff-output').text()).not.toContain('diff --git a/src/form.js');
    await wrapper.findAll('.file-button')[2].trigger('click');
    expect(wrapper.text()).toContain('Binary file — preview not available');

    // Truncated file offers working full-patch access and safe escaped text.
    await wrapper.findAll('.file-button')[0].trigger('click');
    expect(wrapper.text()).toContain('Preview truncated for src/form.js');
    await wrapper.findAll('button').find(button => button.text() === 'Show full patch')!.trigger('click');
    await flushPromises();
    expect(actions).toContain('full');
    expect(wrapper.find('.diff-output').text()).toContain('<script>alert(1)</script>');
    expect(wrapper.text()).toContain('Showing the full patch for src/form.js');
    expect(wrapper.findAll('button').some(button => button.text() === 'Show truncated preview')).toBe(true);

    // Approval and publication remain separate explicit actions.
    await wrapper.findAll('button').find(button => button.text() === 'Approve candidate')!.trigger('click');
    await wrapper.find('#approval-actor').setValue('reviewer-alice');
    await wrapper.findAll('button').find(button => button.text() === 'Confirm approval')!.trigger('click');
    await flushPromises();
    expect(approveBodies).toEqual([{ actor: 'reviewer-alice' }]);
    expect(wrapper.findAll('button').some(button => button.text() === 'Publish draft PR')).toBe(true);

    await wrapper.findAll('button').find(button => button.text() === 'Publish draft PR')!.trigger('click');
    expect(wrapper.text()).toContain('Creates one draft PR. Does not merge.');
    await wrapper.findAll('button').find(button => button.text() === 'Publish draft PR')!.trigger('click');
    await flushPromises();
    expect(publishBodies).toHaveLength(1);
    expect(publishBodies[0]).toMatchObject({ actor: 'reviewer-alice', headBranch: 'agent-supervisor/run-102', baseBranch: 'feature/phase-10', title: 'Updated task title' });
    expect(wrapper.text()).toContain('Draft PR #17 opened');
    expect(wrapper.text()).toContain('Open draft PR');
    expect(actions).not.toContain('merge');

    // Keyboard tab navigation keeps focus on the selected tab.
    await wrapper.find('#tab-checks').trigger('click');
    const checksTab = wrapper.find('#tab-checks');
    (checksTab.element as HTMLElement).focus();
    await checksTab.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.find('#tab-activity').attributes('aria-selected')).toBe('true');
  });
});

function bodyActor(init?: RequestInit) {
  try { return JSON.parse(String(init?.body || '{}')).actor || 'operator'; } catch { return 'operator'; }
}
