<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { api, ApiError } from '../api';
import type { IssueImportResult, IssueSummary, TaskContract } from '../types';

const props = defineProps<{
  repositoryId: string;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (event: 'task-ready', task: TaskContract): void;
  (event: 'task-invalidated'): void;
}>();

interface IssuePreview {
  title: string;
  body: string;
  labels: string[];
  acceptanceCriteria: string[];
  explicitPublishRequired: boolean;
  description: string;
}

const mode = ref<'internal' | 'link' | 'create'>('internal');
const error = ref('');
const message = ref('');
const preview = ref<IssuePreview | null>(null);
const linkedIssue = ref<IssueSummary | null>(null);
const hasPreparedTask = ref(false);

const form = reactive({
  taskReference: '',
  baseCommit: '',
  criteriaText: '',
  scopeSummary: 'Scoped change for this task',
  scopePaths: '',
  checkProfileId: 'node-api',
  checkProfileVersion: 1,
  instructions: '',
  issueNumber: '',
  createTitle: '',
  createDescription: ''
});

function parseCriteria(text: string) {
  return text.split(/\r?\n/).map(line => line.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
}

function parsePaths(text: string) {
  return text.split(',').map(item => item.trim()).filter(Boolean);
}

function buildTask(issue: IssueSummary | null, issueReference: string | null, criteria: string[]): TaskContract {
  const contract: TaskContract = {
    contractVersion: 1,
    repositoryId: props.repositoryId,
    taskReference: form.taskReference.trim() || (issue ? `${props.repositoryId}#issue-${issue.number}` : `internal-task-${Date.now()}`),
    issueReference,
    acceptanceCriteria: criteria,
    approvedScope: {
      summary: form.scopeSummary.trim(),
      paths: parsePaths(form.scopePaths)
    },
    checkProfile: {
      id: form.checkProfileId.trim(),
      version: Number(form.checkProfileVersion) || 1
    },
    baseCommit: form.baseCommit.trim()
  };
  if (issue) {
    contract.issueSnapshot = {
      url: issue.url,
      title: issue.title,
      body: issue.body,
      fetchedAt: new Date().toISOString()
    };
  }
  if (form.instructions.trim()) contract.instructions = form.instructions.trim();
  return contract;
}

function showError(err: unknown) {
  if (err instanceof ApiError) {
    error.value = err.message;
    if (err.code === 'ACCEPTANCE_CRITERIA_REQUIRED') {
      error.value = `${err.message}. Add one criterion per line and try importing again.`;
    }
  } else {
    error.value = err instanceof Error ? err.message : 'Request failed';
  }
}

function invalidatePrepared() {
  preview.value = null;
  error.value = '';
  if (hasPreparedTask.value) {
    hasPreparedTask.value = false;
    emit('task-invalidated');
  }
  message.value = '';
}

function markTaskReady(task: TaskContract, messageText: string) {
  hasPreparedTask.value = true;
  message.value = messageText;
  emit('task-ready', task);
}

function resetForRepository() {
  invalidatePrepared();
  linkedIssue.value = null;
  mode.value = 'internal';
  Object.assign(form, {
    taskReference: '',
    baseCommit: '',
    criteriaText: '',
    scopeSummary: 'Scoped change for this task',
    scopePaths: '',
    checkProfileId: 'node-api',
    checkProfileVersion: 1,
    instructions: '',
    issueNumber: '',
    createTitle: '',
    createDescription: ''
  });
}

watch(() => props.repositoryId, resetForRepository);

async function importExistingIssue() {
  error.value = '';
  message.value = '';
  linkedIssue.value = null;
  try {
    const body: Record<string, unknown> = {
      issueNumber: Number(form.issueNumber),
      taskReference: form.taskReference.trim() || undefined,
      baseCommit: form.baseCommit.trim(),
      approvedScope: {
        summary: form.scopeSummary.trim(),
        paths: parsePaths(form.scopePaths)
      },
      checkProfile: {
        id: form.checkProfileId.trim(),
        version: Number(form.checkProfileVersion) || 1
      },
      instructions: form.instructions.trim() || undefined
    };
    const manualCriteria = parseCriteria(form.criteriaText);
    if (manualCriteria.length > 0) body.acceptanceCriteria = manualCriteria;
    const result: IssueImportResult = await api.importIssue(props.repositoryId, body);
    linkedIssue.value = result.issue;
    form.criteriaText = result.task.acceptanceCriteria.join('\n');
    if (!form.taskReference.trim()) form.taskReference = result.task.taskReference;
    markTaskReady(result.task, `Imported issue #${result.issue.number}. Review the task and launch when ready.`);
  } catch (err) {
    showError(err);
  }
}

function prepareInternalTask() {
  error.value = '';
  message.value = '';
  const criteria = parseCriteria(form.criteriaText);
  if (criteria.length === 0) {
    error.value = 'Add at least one acceptance criterion.';
    return;
  }
  const task = buildTask(null, null, criteria);
  markTaskReady(task, 'Internal task prepared. No GitHub issue was created.');
}

async function previewNewIssue() {
  error.value = '';
  message.value = '';
  preview.value = null;
  try {
    const descriptionSnapshot = form.createDescription;
    const criteriaSnapshot = parseCriteria(form.criteriaText);
    const result = await api.previewIssue(props.repositoryId, {
      title: form.createTitle,
      description: descriptionSnapshot,
      acceptanceCriteria: criteriaSnapshot
    });
    preview.value = { ...result.preview, description: descriptionSnapshot };
    message.value = 'Preview ready. Nothing has been published to GitHub yet.';
  } catch (err) {
    showError(err);
  }
}

async function publishNewIssue() {
  if (!preview.value) return;
  const snapshot = preview.value;
  error.value = '';
  try {
    const result = await api.createIssue(props.repositoryId, {
      title: snapshot.title,
      description: snapshot.description,
      acceptanceCriteria: snapshot.acceptanceCriteria,
      confirm: true
    });
    linkedIssue.value = result.issue;
    form.taskReference = form.taskReference.trim() || `${props.repositoryId}#issue-${result.issue.number}`;
    preview.value = null;
    message.value = `Created GitHub issue #${result.issue.number} and linked it to this task.`;
  } catch (err) {
    showError(err);
  }
}

function prepareLinkedTask() {
  if (!linkedIssue.value) return;
  const criteria = parseCriteria(form.criteriaText);
  if (criteria.length === 0) {
    error.value = 'Add at least one acceptance criterion.';
    return;
  }
  const issue = linkedIssue.value;
  const task = buildTask(issue, `${props.repositoryId}#${issue.number}`, criteria);
  markTaskReady(task, `Linked task prepared for issue #${issue.number}.`);
}
</script>

<template>
  <section class="card" aria-labelledby="issue-panel-heading">
    <h3 id="issue-panel-heading">Prepare a task</h3>
    <p class="subtle">Internal tasks are the default. Creating or importing a GitHub issue is always explicit; planning or launching never fills GitHub automatically.</p>

    <div class="mode-tabs" role="radiogroup" aria-label="Task issue option">
      <label><input v-model="mode" type="radio" value="internal" @change="invalidatePrepared" /> Keep internal (default)</label>
      <label><input v-model="mode" type="radio" value="link" @change="invalidatePrepared" /> Link existing GitHub issue</label>
      <label><input v-model="mode" type="radio" value="create" @change="invalidatePrepared" /> Create GitHub issue</label>
    </div>

    <div v-if="mode === 'link'" class="field-row">
      <label for="issue-number">Issue number</label>
      <input id="issue-number" v-model="form.issueNumber" inputmode="numeric" placeholder="42" @input="invalidatePrepared" />
      <button type="button" class="button" :disabled="busy || !form.issueNumber" @click="importExistingIssue">Import issue</button>
    </div>

    <div v-if="mode === 'create'" class="sub-panel">
      <div class="field-row">
        <label for="issue-title">Issue title</label>
        <input id="issue-title" v-model="form.createTitle" placeholder="Add contact preference to permit form" @input="invalidatePrepared" />
      </div>
      <div class="field-row">
        <label for="issue-description">Description</label>
        <textarea id="issue-description" v-model="form.createDescription" rows="3" placeholder="Problem and context for the wider team." @input="invalidatePrepared"></textarea>
      </div>
      <button type="button" class="button" :disabled="busy || !form.createTitle" @click="previewNewIssue">Preview issue</button>
      <div v-if="preview" class="preview-box" aria-live="polite">
        <h4>Issue preview (not published)</h4>
        <p><strong>{{ preview.title }}</strong></p>
        <pre class="preview-body" tabindex="0">{{ preview.body }}</pre>
        <button type="button" class="button primary" :disabled="busy" @click="publishNewIssue">Publish issue to GitHub</button>
      </div>
    </div>

    <p v-if="linkedIssue" class="linked-issue">
      Linked issue #{{ linkedIssue.number }}: <strong>{{ linkedIssue.title }}</strong>
      <a :href="linkedIssue.url" target="_blank" rel="noopener noreferrer">open on GitHub</a>
    </p>

    <div class="task-fields">
      <div class="field-row">
        <label for="task-reference">Task reference</label>
        <input id="task-reference" v-model="form.taskReference" placeholder="permit-contact-preference" @input="invalidatePrepared" />
      </div>
      <div class="field-row">
        <label for="base-commit">Base commit (7–40 hex SHA)</label>
        <input id="base-commit" v-model="form.baseCommit" placeholder="45d04b4" @input="invalidatePrepared" />
      </div>
      <div class="field-row">
        <label for="criteria">Acceptance criteria (one per line)</label>
        <textarea id="criteria" v-model="form.criteriaText" rows="3" placeholder="Add contact preference field&#10;Keep response valid against OpenAPI" @input="invalidatePrepared"></textarea>
      </div>
      <div class="field-row">
        <label for="scope-summary">Approved scope summary</label>
        <input id="scope-summary" v-model="form.scopeSummary" @input="invalidatePrepared" />
      </div>
      <div class="field-row">
        <label for="scope-paths">Approved paths (comma separated)</label>
        <input id="scope-paths" v-model="form.scopePaths" placeholder="src/forms/, openapi.json" @input="invalidatePrepared" />
      </div>
      <div class="field-row two-col">
        <div>
          <label for="profile-id">Check profile ID</label>
          <input id="profile-id" v-model="form.checkProfileId" @input="invalidatePrepared" />
        </div>
        <div>
          <label for="profile-version">Version</label>
          <input id="profile-version" v-model.number="form.checkProfileVersion" type="number" min="1" @input="invalidatePrepared" />
        </div>
      </div>
      <div class="field-row">
        <label for="task-instructions">Additional instructions (optional)</label>
        <textarea id="task-instructions" v-model="form.instructions" rows="2" @input="invalidatePrepared"></textarea>
      </div>
    </div>

    <p v-if="error" class="field-error" role="alert">{{ error }}</p>
    <p v-if="message" class="success-note" role="status">{{ message }}</p>

    <div class="button-row">
      <button v-if="mode === 'internal'" type="button" class="button primary" :disabled="busy" @click="prepareInternalTask">
        Prepare internal task
      </button>
      <button v-if="mode === 'link' && linkedIssue" type="button" class="button primary" :disabled="busy" @click="prepareLinkedTask">
        Prepare task from linked issue
      </button>
      <button v-if="mode === 'create' && linkedIssue" type="button" class="button primary" :disabled="busy" @click="prepareLinkedTask">
        Prepare task from created issue
      </button>
    </div>
  </section>
</template>
