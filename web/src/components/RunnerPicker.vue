<script setup lang="ts">
import { computed } from 'vue';
import type { RunnerReadiness } from '../types';

const props = defineProps<{
  modelValue: string;
  runners: RunnerReadiness[];
  defaultRunner: string | null;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void;
}>();

const enabledRunners = computed(() => props.runners.filter(runner => runner.enabled));
const defaultLabel = computed(() => {
  const runner = props.runners.find(item => item.id === props.defaultRunner);
  return runner ? `${runner.displayName}@${runner.version || 'unversioned'}` : 'not configured';
});
</script>

<template>
  <fieldset class="runner-picker" :disabled="disabled">
    <legend>Runner for this run</legend>
    <label class="runner-option">
      <input
        type="radio"
        name="runner-selection"
        value=""
        :checked="modelValue === ''"
        :disabled="disabled || !defaultRunner"
        @change="emit('update:modelValue', '')"
      />
      <span>
        <strong>Use repo default</strong>
        <span class="subtle"> · {{ defaultLabel }}</span>
      </span>
    </label>
    <label v-for="runner in enabledRunners" :key="runner.id" class="runner-option">
      <input
        type="radio"
        name="runner-selection"
        :value="runner.id"
        :checked="modelValue === runner.id"
        :disabled="disabled || !runner.configured || !runner.ready"
        @change="emit('update:modelValue', runner.id)"
      />
      <span>
        <strong>{{ runner.displayName }}</strong>
        <span v-if="runner.version" class="subtle"> @{{ runner.version }}</span>
        <span v-if="runner.ready" class="readiness ready">Ready</span>
        <span v-else class="readiness not-ready">{{ runner.reason || 'Not ready' }}</span>
      </span>
    </label>
    <p v-if="enabledRunners.length === 0" class="empty-note">No runners are enabled for this repository. Configure runner settings first.</p>
    <p class="subtle">An explicit choice overrides the repo default for this run only. There is no silent fallback if the selected runner is unavailable.</p>
  </fieldset>
</template>
