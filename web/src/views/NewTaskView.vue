<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '../api';
import { selectSessionRepository } from '../session';
import type { RepositoryDefaults } from '../types';

const route = useRoute();
const router = useRouter();
const repositoryId = computed(() => String(route.params.repositoryId || ''));
const defaults = ref<RepositoryDefaults | null>(null);
const loading = ref(false);
const loadError = ref('');
const submitting = ref(false);
const submitError = ref<{ message: string; code: string } | null>(null);
const submitted = ref(false);
const loadSeq = ref(0);

const form = reactive({
  title: '',
  change: '',
  criteria: '',
  files: '',
  optionalFiles: ''
});

const errors = computed(() => {
  const result: Record<string, string> = {};
  if (!form.title.trim()) result.title = 'Enter a task title.';
  if (!form.change.trim()) result.change = 'Describe what should change.';
  if (!form.criteria.trim() || form.criteria.trim().split(/\n+/).filter(line => line.trim()).length === 0) {
    result.criteria = 'Add at least one acceptance criterion.';
  }
  if (!form.files.trim()) result.files = 'List at least one approved file or folder.';
  return result;
});

const missingCount = computed(() => Object.keys(errors.value).length);
const hasFieldErrors = computed(() => submitted.value && missingCount.value > 0);
const defaultsReady = computed(() => Boolean(defaults.value?.ready));
const blockers = computed(() => defaults.value?.blockers || []);

const statusHeading = computed(() => {
  if (submitting.value) return 'Starting task…';
  if (hasFieldErrors.value) return 'Complete the highlighted fields';
  if (!defaultsReady.value && defaults.value) return 'Configuration needs attention';
  if (missingCount.value === 0 && defaultsReady.value) return 'Ready to submit';
  return 'Complete required fields';
});

const statusDetail = computed(() => {
  if (submitting.value) return 'Creating attempt 1.';
  if (hasFieldErrors.value) return 'Fix the fields marked above, then start the task.';
  if (!defaultsReady.value && defaults.value) return 'Resolve the project blockers before starting work.';
  if (missingCount.value === 0 && defaultsReady.value) {
    return 'Starting creates one queued attempt. Independent checks and human approval happen after the agent finishes.';
  }
  return `${4 - missingCount.value} of 4 required fields complete.`;
});

function errorMessage(err: unknown) {
  if (err instanceof ApiError) return `${err.message} (${err.code})`;
  return err instanceof Error ? err.message : 'Request failed';
}

async function loadDefaults() {
  if (!repositoryId.value) return;
  const seq = ++loadSeq.value;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await api.getRepositoryDefaults(repositoryId.value);
    if (seq !== loadSeq.value) return;
    defaults.value = result.defaults;
    selectSessionRepository(repositoryId.value);
  } catch (err) {
    if (seq === loadSeq.value) loadError.value = errorMessage(err);
  } finally {
    if (seq === loadSeq.value) loading.value = false;
  }
}

function parseLines(text: string) {
  return text.split(/\r?\n/).map(line => line.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
}

function parsePaths(text: string) {
  return text.split(',').map(item => item.trim()).filter(Boolean);
}

async function startTask() {
  submitted.value = true;
  submitError.value = null;
  if (!defaultsReady.value || !defaults.value?.baseCommit || !defaults.value.checkProfile) return;
  if (missingCount.value > 0) {
    const firstKey = ['title', 'change', 'criteria', 'files'].find(key => errors.value[key]);
    document.getElementById(`new-task-${firstKey}`)?.focus();
    return;
  }
  if (submitting.value) return;
  submitting.value = true;
  const taskReference = `ui-${Date.now().toString(36)}`;
  try {
    const requiredFiles = parsePaths(form.files);
    const optionalFiles = parsePaths(form.optionalFiles);
    const allowedPaths = [...new Set([...requiredFiles, ...optionalFiles])];
    const task = {
      contractVersion: 1,
      repositoryId: repositoryId.value,
      taskReference,
      title: form.title.trim(),
      description: form.change.trim(),
      issueReference: null,
      acceptanceCriteria: parseLines(form.criteria),
      approvedScope: {
        summary: form.title.trim(),
        paths: allowedPaths,
        mustChange: requiredFiles,
        mayChange: optionalFiles,
        changeCodeAndFixturesTogether: requiredFiles.some(path => /fixture/i.test(path))
      },
      checkProfile: {
        id: defaults.value.checkProfile.id,
        version: defaults.value.checkProfile.version
      },
      baseCommit: defaults.value.baseCommit.sha
    };
    const result = await api.launchRun({
      task,
      launchKey: `new-task:${repositoryId.value}:${taskReference}`
    });
    await router.push({ name: 'run-review', params: { repositoryId: repositoryId.value, runId: result.run.id }, query: { created: '1' } });
  } catch (err) {
    submitError.value = {
      message: errorMessage(err),
      code: err instanceof ApiError ? err.code : 'REQUEST_FAILED'
    };
  } finally {
    submitting.value = false;
  }
}

onMounted(loadDefaults);
watch(repositoryId, (next, previous) => {
  if (next && next !== previous) {
    defaults.value = null;
    submitted.value = false;
    submitError.value = null;
    loadDefaults();
  }
});
</script>

<template>
  <div class="page composer-page">
    <header class="page-header with-actions">
      <div>
        <p class="eyebrow">Project work</p>
        <h1>New task</h1>
        <p class="lead">Describe one scoped change. Review the defaults and approved files before starting.</p>
      </div>
      <div class="page-header-actions">
        <RouterLink class="back-button" :to="{ name: 'project', params: { repositoryId } }"><span aria-hidden="true">←</span> Back to Work</RouterLink>
      </div>
    </header>

    <div v-if="loading" class="card" role="status">Loading project defaults…</div>
    <div v-else-if="loadError" class="notice error" role="alert">
      <strong>We couldn’t load the project defaults.</strong>
      <span>{{ loadError }}</span>
      <button type="button" class="button" @click="loadDefaults">Try again</button>
    </div>

    <template v-else-if="defaults">
      <div v-if="!defaults.ready" class="notice error" role="alert">
        <strong>This project isn’t ready to start a task.</strong>
        <ul>
          <li v-for="blocker in blockers" :key="blocker.code"><strong>{{ blocker.message }}</strong> {{ blocker.nextAction }}</li>
        </ul>
        <RouterLink class="button" :to="{ name: 'settings', params: { repositoryId } }">Open Project settings</RouterLink>
      </div>

      <div v-if="submitError" class="notice error" role="alert">
        <strong>{{ submitError.message }}</strong>
        <span>Your inputs are preserved. Fix the issue and try again.</span>
        <details><summary>Details</summary><code>{{ submitError.code }}</code></details>
      </div>

      <div class="composer-layout">
        <section class="card composer-form" aria-labelledby="composer-fields-heading">
          <h2 id="composer-fields-heading" class="sr-only">Task details</h2>
          <div class="field-row">
            <label for="new-task-title">Title</label>
            <input
              id="new-task-title"
              v-model="form.title"
              :aria-invalid="hasFieldErrors && Boolean(errors.title)"
              :aria-describedby="hasFieldErrors && errors.title ? 'title-hint error-title' : 'title-hint'"
              placeholder="Example: Add contact preference to permit response"
              :disabled="submitting"
            />
            <p id="title-hint" class="subtle">A short, readable name for this task.</p>
            <p v-if="hasFieldErrors && errors.title" id="error-title" class="field-error" role="alert">{{ errors.title }}</p>
          </div>
          <div class="field-row">
            <label for="new-task-change">What should change?</label>
            <textarea
              id="new-task-change"
              v-model="form.change"
              rows="4"
              :aria-invalid="hasFieldErrors && Boolean(errors.change)"
              :aria-describedby="hasFieldErrors && errors.change ? 'change-hint error-change' : 'change-hint'"
              placeholder="Describe the outcome you want and any constraints."
              :disabled="submitting"
            ></textarea>
            <p id="change-hint" class="subtle">Plain description of the desired change.</p>
            <p v-if="hasFieldErrors && errors.change" id="error-change" class="field-error" role="alert">{{ errors.change }}</p>
          </div>
          <div class="field-row">
            <label for="new-task-criteria">Acceptance criteria</label>
            <textarea
              id="new-task-criteria"
              v-model="form.criteria"
              rows="3"
              :aria-invalid="hasFieldErrors && Boolean(errors.criteria)"
              :aria-describedby="hasFieldErrors && errors.criteria ? 'criteria-hint error-criteria' : 'criteria-hint'"
              placeholder="One clear testable requirement per line."
              :disabled="submitting"
            ></textarea>
            <p id="criteria-hint" class="subtle">One clear, testable requirement per line.</p>
            <p v-if="hasFieldErrors && errors.criteria" id="error-criteria" class="field-error" role="alert">{{ errors.criteria }}</p>
          </div>
          <div class="field-row">
            <label for="new-task-files">Approved files or folders</label>
            <input
              id="new-task-files"
              v-model="form.files"
              :aria-invalid="hasFieldErrors && Boolean(errors.files)"
              :aria-describedby="hasFieldErrors && errors.files ? 'files-hint error-files' : 'files-hint'"
              placeholder="src/form.js, fixtures/api-responses.json"
              :disabled="submitting"
            />
            <p id="files-hint" class="subtle">Required deliverables (comma-separated files or folders). These paths must change, and changes outside the combined approved scope are blocked.</p>
            <p v-if="hasFieldErrors && errors.files" id="error-files" class="field-error" role="alert">{{ errors.files }}</p>
          </div>
          <div class="field-row">
            <label for="new-task-optional-files">Optional files or folders <span class="optional-label">optional</span></label>
            <input
              id="new-task-optional-files"
              v-model="form.optionalFiles"
              placeholder="openapi.json"
              :disabled="submitting"
            />
            <p class="subtle">Allowed to change when needed, but not required deliverables. Kept distinct from must-change paths.</p>
          </div>
        </section>

        <aside class="composer-side">
          <section class="card defaults-card" aria-labelledby="defaults-heading">
            <h2 id="defaults-heading">Project defaults</h2>
            <dl class="defaults-list">
              <div><dt>Project</dt><dd>{{ defaults.repositoryId }}</dd></div>
              <div v-if="defaults.defaultRunner">
                <dt>Agent</dt>
                <dd>{{ defaults.defaultRunner.displayName }} <template v-if="defaults.defaultRunner.version">{{ defaults.defaultRunner.version }}</template> <span class="subtle">(project default)</span></dd>
              </div>
              <div v-if="defaults.baseCommit"><dt>Base</dt><dd><code>{{ defaults.baseCommit.sha.slice(0, 7) }}</code> · {{ defaults.baseCommit.source }}</dd></div>
              <div v-if="defaults.checkProfile"><dt>Checks</dt><dd>{{ defaults.checkProfile.id }}@{{ defaults.checkProfile.version }}</dd></div>
              <div v-if="defaults.targetBranch.defaultBaseBranch"><dt>Target branch</dt><dd>{{ defaults.targetBranch.defaultBaseBranch }}</dd></div>
            </dl>
            <p class="subtle">These values come from the project configuration. Change defaults in Project settings.</p>
          </section>

          <section class="card composer-status" aria-labelledby="composer-status-heading">
            <h2 id="composer-status-heading">{{ statusHeading }}</h2>
            <p class="subtle">{{ statusDetail }}</p>
            <button type="button" class="button primary" :disabled="submitting || !defaultsReady" @click="startTask">
              {{ submitting ? 'Starting task…' : 'Start task' }}
            </button>
          </section>
        </aside>
      </div>
    </template>
  </div>
</template>
