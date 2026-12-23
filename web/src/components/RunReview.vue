<script setup lang="ts">
import { computed } from 'vue';
import type { Publication, RunEvent, RunSummary } from '../types';
import ChecksPanel from './ChecksPanel.vue';
import OutcomeMarkdown from './OutcomeMarkdown.vue';
import StatusBadge from './StatusBadge.vue';
import TimelinePanel from './TimelinePanel.vue';

const props = defineProps<{
  run?: RunSummary | null;
  events?: RunEvent[];
  publication?: Publication | null;
  loading?: boolean;
  error?: string | null;
  demo?: boolean;
}>();

const announcement = computed(() => {
  if (props.loading) return 'Loading run review';
  if (props.error) return `Failed to load run: ${props.error}`;
  if (!props.run) return 'No run selected';
  const status = props.run.status.replace('_', ' ');
  const reason = props.run.terminalReason ? `, reason ${props.run.terminalReason}` : '';
  const pub = props.publication ? `, pull request ${props.publication.status}` : '';
  return `Run ${props.run.id} attempt ${props.run.attempt} is ${status}${reason}${pub}`;
});

const issue = computed(() => props.run?.taskContract.issueSnapshot || null);
const issueReference = computed(() => props.run?.taskContract.issueReference || null);
const changedFiles = computed(() => props.run?.changedFiles || []);
const showProblem = computed(() =>
  props.run && ['blocked', 'failed', 'interrupted', 'needs_input', 'cancelled'].includes(props.run.status)
);

function formatTimestamp(value: string | null) {
  if (!value) return '—';
  return value.replace('T', ' ').replace(/\.\d+Z$/, 'Z');
}

function selectionSourceLabel(source: string) {
  const labels: Record<string, string> = {
    manual_override: 'Manual selection',
    repo_default: 'Repo default',
    routing_policy: 'Routing policy',
    fallback: 'Approved fallback'
  };
  return labels[source] || source;
}
</script>

<template>
  <article class="run-review" :aria-busy="loading ? 'true' : 'false'">
    <div class="sr-only" role="status" aria-live="polite">{{ announcement }}</div>

    <div v-if="loading" class="state-panel" aria-live="polite">
      <h2>Loading run review…</h2>
      <p>Fetching run summary, check evidence and event history.</p>
    </div>

    <div v-else-if="error" class="state-panel error-panel" role="alert">
      <h2>Could not load this run</h2>
      <p>{{ error }}</p>
    </div>

    <div v-else-if="!run" class="state-panel" role="status">
      <h2>No run selected</h2>
      <p>Choose a run from a connected project or import an issue to start one.</p>
    </div>

    <template v-else>
      <header class="review-header">
        <div>
          <p class="eyebrow">
            {{ demo ? 'Recorded run · synthetic data' : `Run #${run.id} · Attempt ${run.attempt}` }}
          </p>
          <h2>{{ issue?.title || run.taskContract.taskReference }}</h2>
          <p class="subtle">
            {{ run.repositoryId }} · task <code>{{ run.taskRef }}</code>
            <template v-if="issueReference"> · issue <code>{{ issueReference }}</code></template>
          </p>
        </div>
        <div class="review-status">
          <StatusBadge :status="run.status" />
          <div class="runner-chip">
            <span>Runner</span>
            <strong>{{ run.runner.id }}@{{ run.runner.version || 'unknown' }}</strong>
            <span class="subtle">{{ selectionSourceLabel(run.runner.selectionSource) }}</span>
          </div>
          <slot name="actions" />
        </div>
      </header>

      <div v-if="run.status === 'cancelled'" class="notice cancelled-notice" role="status">
        <strong>Run cancelled.</strong>
        <span>{{ run.terminalReason || 'Cancellation requested by an operator.' }}</span>
      </div>

      <div v-if="showProblem" class="notice blocked-notice" role="alert">
        <strong>
          {{ run.status === 'needs_input' ? 'Input needed' : run.status === 'blocked' ? 'Publication blocked' : `Run ${run.status}` }}
        </strong>
        <span v-if="run.terminalReason">Reason: <code>{{ run.terminalReason }}</code></span>
        <OutcomeMarkdown v-if="run.question" class="notice-markdown" :text="run.question" />
        <OutcomeMarkdown v-if="run.outcomeSummary" class="notice-markdown" :text="run.outcomeSummary" />
        <span v-if="run.reconciliation">Reconciled by {{ run.reconciliation.by }} at {{ formatTimestamp(run.reconciliation.at) }}: {{ run.reconciliation.note || 'no note' }}</span>
      </div>

      <div class="review-grid">
        <div class="review-main">
          <section class="review-section" aria-labelledby="issue-heading">
            <h3 id="issue-heading">Issue and acceptance criteria</h3>
            <p v-if="!issue" class="empty-note">Internal task — no GitHub issue is linked.</p>
            <template v-else>
              <p v-if="issue.body" class="issue-body">{{ issue.body }}</p>
              <a v-if="issue.url" :href="issue.url" target="_blank" rel="noopener noreferrer">View source issue</a>
            </template>
            <h4>Acceptance criteria</h4>
            <ul class="criteria-list">
              <li v-for="criterion in run.taskContract.acceptanceCriteria" :key="criterion">{{ criterion }}</li>
            </ul>
            <p class="subtle">Approved scope: {{ run.taskContract.approvedScope.summary }}</p>
            <ul v-if="run.taskContract.approvedScope.paths.length" class="path-list">
              <li v-for="item in run.taskContract.approvedScope.paths" :key="item"><code>{{ item }}</code></li>
            </ul>
          </section>

          <section class="review-section" aria-labelledby="changes-heading">
            <h3 id="changes-heading">Candidate change</h3>
            <dl class="meta-grid">
              <div><dt>Base commit</dt><dd><code>{{ run.baseCommit }}</code></dd></div>
              <div><dt>Candidate patch</dt><dd><code>{{ run.patchDigest || 'not available' }}</code></dd></div>
              <div><dt>Result commit</dt><dd><code>{{ run.resultCommit || 'not committed (patch artifact)' }}</code></dd></div>
              <div><dt>Cost</dt><dd>{{ run.costUsd !== null ? `$${run.costUsd.toFixed(4)}` : 'unknown' }}</dd></div>
            </dl>
            <h4>Changed files</h4>
            <p v-if="changedFiles.length === 0" class="empty-note">No changed files recorded.</p>
            <ul v-else class="file-list">
              <li v-for="file in changedFiles" :key="file"><code>{{ file }}</code></li>
            </ul>
            <OutcomeMarkdown v-if="run.outcomeSummary" class="outcome-summary" :text="run.outcomeSummary" />
          </section>

          <ChecksPanel :checks="run.checks" :current-patch-digest="run.patchDigest" />
        </div>

        <aside class="review-side">
          <section class="review-section" aria-labelledby="publication-heading">
            <h3 id="publication-heading">Draft PR review</h3>
            <template v-if="publication">
              <p>
                <StatusBadge :status="publication.status" />
                <a v-if="publication.prUrl" :href="publication.prUrl" target="_blank" rel="noopener noreferrer">
                  PR #{{ publication.prNumber }} on GitHub
                </a>
              </p>
              <dl class="meta-grid">
                <div><dt>Head branch</dt><dd><code>{{ publication.headBranch }}</code></dd></div>
                <div><dt>Allowed base</dt><dd><code>{{ publication.baseBranch }}</code></dd></div>
                <div><dt>Approved by</dt><dd>{{ publication.approvedBy || '—' }}</dd></div>
                <div><dt>Published by</dt><dd>{{ publication.publishedBy || '—' }}</dd></div>
              </dl>
              <p v-if="publication.status === 'merged'" class="notice merged-notice">Merged on GitHub. Agent Supervisor never merges automatically.</p>
              <p v-else class="subtle">Repository rules govern merging; a human developer must merge.</p>
            </template>
            <p v-else class="empty-note">
              {{ demo ? 'No draft PR in this recorded attempt.' : 'Not published yet. Verification and explicit approval are required first.' }}
            </p>
          </section>

          <section class="review-section" aria-labelledby="timestamps-heading">
            <h3 id="timestamps-heading">Run details</h3>
            <dl class="meta-grid">
              <div><dt>Created</dt><dd>{{ formatTimestamp(run.createdAt) }}</dd></div>
              <div><dt>Started</dt><dd>{{ formatTimestamp(run.startedAt) }}</dd></div>
              <div><dt>Verifying</dt><dd>{{ formatTimestamp(run.verifyingAt) }}</dd></div>
              <div><dt>Completed</dt><dd>{{ formatTimestamp(run.completedAt) }}</dd></div>
            </dl>
          </section>

          <TimelinePanel :events="events" />
        </aside>
      </div>
    </template>
  </article>
</template>
