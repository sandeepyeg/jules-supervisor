<script setup lang="ts">
import { computed } from 'vue';
import type { CheckResult } from '../types';
import StatusBadge from './StatusBadge.vue';

const props = defineProps<{
  checks?: CheckResult[];
  currentPatchDigest?: string | null;
}>();

const latestChecks = computed(() => {
  const byKey = new Map<string, CheckResult>();
  for (const check of props.checks || []) {
    const existing = byKey.get(check.checkKey);
    if (!existing || check.id > existing.id) byKey.set(check.checkKey, check);
  }
  return [...byKey.values()].sort((a, b) => a.id - b.id);
});

function formatDuration(ms: number | null) {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function boundToCurrent(check: CheckResult) {
  if (!props.currentPatchDigest) return true;
  return check.candidatePatchDigest === props.currentPatchDigest || check.candidateRevision === props.currentPatchDigest;
}
</script>

<template>
  <section aria-labelledby="checks-heading" class="review-section">
    <h3 id="checks-heading">Independent checks</h3>
    <p v-if="latestChecks.length === 0" class="empty-note">No check evidence recorded yet. Publication stays blocked until required checks pass for this candidate.</p>
    <ul v-else class="check-list">
      <li v-for="check in latestChecks" :key="check.checkKey" class="check-card">
        <div class="check-head">
          <strong>{{ check.checkKey }}</strong>
          <span v-if="check.required" class="tag">Required</span>
          <StatusBadge :status="check.status" />
        </div>
        <dl class="check-meta">
          <div v-if="check.exitCode !== null"><dt>Exit code</dt><dd>{{ check.exitCode }}</dd></div>
          <div v-if="check.durationMs !== null"><dt>Duration</dt><dd>{{ formatDuration(check.durationMs) }}</dd></div>
          <div v-if="check.candidatePatchDigest"><dt>Candidate</dt><dd><code>{{ check.candidatePatchDigest }}</code></dd></div>
        </dl>
        <p v-if="!boundToCurrent(check)" class="stale-warning" role="note">Stale evidence: this check was run for a different candidate.</p>
        <pre v-if="check.logExcerpt" class="log-output" tabindex="0" :aria-label="`${check.checkKey} check log`">{{ check.logExcerpt }}</pre>
      </li>
    </ul>
  </section>
</template>
