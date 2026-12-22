<script setup lang="ts">
import type { RunEvent } from '../types';

defineProps<{ events?: RunEvent[] }>();

function payloadOf(event: RunEvent): Record<string, any> {
  return (event.payload || {}) as Record<string, any>;
}

function selectionLabel(source: string) {
  const labels: Record<string, string> = {
    manual_override: 'manual override',
    repo_default: 'repo default',
    routing_policy: 'routing policy',
    fallback: 'approved fallback'
  };
  return labels[source] || source;
}

function describeEvent(event: RunEvent): string {
  const p = payloadOf(event);
  const runnerSelection = p.selectionSource
    ? `resolved runner ${p.runnerId}@${p.runnerVersion} (${selectionLabel(String(p.selectionSource))})`
    : null;
  switch (event.type) {
    case 'run.created':
      return runnerSelection ? `Run created · ${runnerSelection}` : 'Run created';
    case 'run.queued':
      return 'Run queued for a worker';
    case 'run.running':
      return p.workerId ? `Claimed by ${p.workerId}` : 'Worker claimed the run';
    case 'runner.started':
      return p.message || 'Runner started';
    case 'runner.message':
      return p.message || p.text || 'Runner message';
    case 'runner.tool':
      return p.message || p.tool || 'Runner used a tool';
    case 'runner.file_change':
      return p.message || (p.path ? `Changed ${p.path}` : 'Runner changed a file');
    case 'runner.completed':
      return p.message || 'Runner completed';
    case 'runner.result':
      return `Runner result: ${p.outcome || 'unknown'}${p.summary ? ` — ${p.summary}` : ''}`;
    case 'check.result':
      return `Check ${p.checkKey || 'check'}: ${p.status || 'unknown'}`;
    case 'run.blocked':
      return `Blocked: ${p.gateCode || p.reason || 'failed checks'}`;
    case 'run.review_ready':
      return `Review ready · gate ${p.gateCode || 'ready'}`;
    case 'run.reconciled':
      return `Reconciled by ${p.actor || 'operator'} (${p.action || 'retry'})`;
    case 'human.response':
      return `Human response recorded by ${p.actor || 'operator'}`;
    case 'review.approved':
    case 'publication.draft_created':
      return describePublicationEvent(event.type, p);
    case 'publication.status':
      return `PR #${p.prNumber ?? ''} status ${p.from || ''} → ${p.to || ''}`;
    case 'fallback.created':
      return `Fallback attempt #${p.nextAttempt ?? ''} queued on ${p.nextRunnerId || 'runner'} after ${p.previousFailureReason || 'failure'}`;
    default:
      return p.message || event.type;
  }
}

function describePublicationEvent(type: string, p: Record<string, any>) {
  if (type === 'review.approved') return `Review approved by ${p.actor || 'reviewer'}`;
  return `Draft PR${p.prNumber ? ` #${p.prNumber}` : ''} published${p.baseBranch ? ` against ${p.baseBranch}` : ''}`;
}

function formatTime(value: string | null) {
  if (!value) return '';
  return value.replace('T', ' ').replace(/\.\d+Z$/, 'Z');
}
</script>

<template>
  <section aria-labelledby="timeline-heading" class="review-section">
    <h3 id="timeline-heading">Event timeline</h3>
    <p v-if="!events || events.length === 0" class="empty-note">No events recorded for this run yet.</p>
    <ol v-else class="timeline">
      <li v-for="event in events" :key="event.id" class="timeline-item">
        <span class="timeline-seq">#{{ event.seq }}</span>
        <div>
          <div class="timeline-type"><code>{{ event.type }}</code></div>
          <div class="timeline-description">{{ describeEvent(event) }}</div>
          <time v-if="event.createdAt" class="timeline-time" :datetime="event.createdAt">{{ formatTime(event.createdAt) }}</time>
        </div>
      </li>
    </ol>
  </section>
</template>
