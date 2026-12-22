<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ status: string; label?: string }>();

const display = computed(() => {
  const labels: Record<string, string> = {
    created: 'Created',
    planned: 'Planned',
    in_progress: 'In progress',
    open: 'Open',
    active: 'Active',
    done: 'Done',
    queued: 'Queued',
    running: 'Running',
    verifying: 'Verifying',
    review_ready: 'Review ready',
    blocked: 'Blocked',
    needs_input: 'Needs input',
    failed: 'Failed',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted',
    passed: 'Passed',
    error: 'Error',
    skipped: 'Skipped',
    pending: 'Pending',
    draft: 'Draft PR',
    merged: 'Merged',
    closed: 'Closed'
  };
  return props.label || labels[props.status] || props.status;
});
</script>

<template>
  <span class="status-badge" :class="`status-${status}`" :data-status="status">{{ display }}</span>
</template>
