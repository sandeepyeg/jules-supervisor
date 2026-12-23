<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { RepositorySettings } from '../types';

const props = defineProps<{
  settings: RepositorySettings;
  saving?: boolean;
}>();

const emit = defineEmits<{
  (event: 'save', payload: { enabledRunners: string[]; defaultRunner: string }): void;
}>();

const form = reactive({
  enabledRunners: [] as string[],
  defaultRunner: ''
});

watch(
  () => props.settings,
  settings => {
    form.enabledRunners = [...settings.enabledRunners];
    form.defaultRunner = settings.defaultRunner || '';
  },
  { immediate: true, deep: true }
);

const validationError = computed(() => {
  if (form.enabledRunners.length === 0) return 'Enable at least one runner.';
  if (!form.defaultRunner) return 'Choose a required default runner.';
  if (!form.enabledRunners.includes(form.defaultRunner)) return 'The default runner must be enabled.';
  return '';
});

function toggleRunner(runnerId: string, checked: boolean) {
  if (checked) {
    if (!form.enabledRunners.includes(runnerId)) form.enabledRunners = [...form.enabledRunners, runnerId];
  } else {
    form.enabledRunners = form.enabledRunners.filter(id => id !== runnerId);
    if (form.defaultRunner === runnerId) form.defaultRunner = form.enabledRunners[0] || '';
  }
}

function save() {
  if (validationError.value) return;
  emit('save', {
    enabledRunners: [...form.enabledRunners],
    defaultRunner: form.defaultRunner
  });
}
</script>

<template>
  <section class="card settings-card" aria-labelledby="runner-settings-heading">
    <h3 id="runner-settings-heading">Repository runner settings</h3>
    <p class="subtle">Choose enabled runners and a required default for {{ settings.repositoryId }}. Secret fields are never accepted or returned.</p>
    <div class="settings-list">
      <div v-for="runner in settings.runners" :key="runner.id" class="settings-runner">
        <div class="runner-main">
          <label>
            <input
              type="checkbox"
              :checked="form.enabledRunners.includes(runner.id)"
              :disabled="saving"
              @change="toggleRunner(runner.id, ($event.target as HTMLInputElement).checked)"
            />
            <span><strong>{{ runner.displayName }}</strong> <code>{{ runner.id }}</code></span>
          </label>
          <span class="readiness" :class="runner.ready ? 'ready' : 'not-ready'">
            {{ runner.ready ? `Ready · ${runner.version}` : (runner.reason || 'Not ready') }}
          </span>
        </div>
        <label class="default-choice">
          <input
            type="radio"
            name="default-runner"
            :value="runner.id"
            :checked="form.defaultRunner === runner.id"
            :disabled="saving || !form.enabledRunners.includes(runner.id)"
            @change="form.defaultRunner = runner.id"
          />
          Default
        </label>
      </div>
    </div>
    <p v-if="validationError" class="field-error" role="alert">{{ validationError }}</p>
    <button type="button" class="button primary" :disabled="saving || Boolean(validationError)" @click="save">
      {{ saving ? 'Saving…' : 'Save runner settings' }}
    </button>
  </section>
</template>
