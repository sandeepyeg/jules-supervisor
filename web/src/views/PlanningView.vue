<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, getPortalKey, setPortalKey } from '../api';
import type { IssueSummary, PlanningEpic, PlanningItem, RepositorySettings } from '../types';
import StatusBadge from '../components/StatusBadge.vue';

const route = useRoute();
const router = useRouter();
const portalKey = ref(getPortalKey());
const repositories = ref<RepositorySettings[]>([]);
const selectedRepoId = ref(typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '');
const epics = ref<PlanningEpic[]>([]);
const loading = ref(false);
const error = ref('');
const message = ref('');
const busy = ref('');

const epicForm = reactive({ title: '', description: '' });
const itemForms = reactive<Record<number, any>>({});

const selectedRepo = computed(() => repositories.value.find(repo => repo.repositoryId === selectedRepoId.value) || null);

function errorMessage(err: unknown) {
  if (err instanceof ApiError) {
    return err.code === 'DEPENDENCIES_INCOMPLETE' && err.details
      ? `${err.message}`
      : `${err.message} (${err.code})`;
  }
  return err instanceof Error ? err.message : 'Request failed';
}

function resetItemForm(epicId: number) {
  itemForms[epicId] = {
    type: 'task',
    title: '',
    description: '',
    issueMode: 'internal',
    issueNumber: '',
    issueReference: '',
    issueUrl: '',
    issueSnapshot: null as Record<string, unknown> | null,
    fetchedIssue: null as IssueSummary | null,
    issuePreview: null as { title: string; body: string; acceptanceCriteria: string[] } | null,
    acceptanceCriteriaText: '',
    taskReference: '',
    baseCommit: '',
    scopeSummary: 'Scoped change for this planning item',
    scopePaths: '',
    checkProfileId: 'node-api',
    checkProfileVersion: 1,
    instructions: '',
    dependsOnItemId: ''
  };
}

function ensureItemForm(epicId: number) {
  if (!itemForms[epicId]) resetItemForm(epicId);
  return itemForms[epicId];
}

async function loadRepositories() {
  if (!getPortalKey()) return;
  loading.value = true;
  error.value = '';
  try {
    const result = await api.listRepositories();
    repositories.value = result.repositories;
    if (!selectedRepoId.value && repositories.value.length > 0) selectedRepoId.value = repositories.value[0].repositoryId;
    await loadBoard();
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    loading.value = false;
  }
}

async function loadBoard() {
  if (!selectedRepoId.value || !getPortalKey()) return;
  try {
    const result = await api.getPlanningBoard(selectedRepoId.value);
    epics.value = result.epics;
    for (const epic of epics.value) ensureItemForm(epic.id);
  } catch (err) {
    error.value = errorMessage(err);
  }
}

function signIn() {
  setPortalKey(portalKey.value);
  loadRepositories();
}

function signOut() {
  setPortalKey('');
  portalKey.value = '';
  repositories.value = [];
  epics.value = [];
}

async function chooseRepo(repositoryId: string) {
  selectedRepoId.value = repositoryId;
  router.replace({ name: 'planning', params: { repositoryId } });
  await loadBoard();
}

function parseLines(text: string) {
  return String(text || '').split(/\r?\n/).map(line => line.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
}

function parseCsv(text: string) {
  return String(text || '').split(',').map(item => item.trim()).filter(Boolean);
}

async function runAction(name: string, action: () => Promise<void>) {
  busy.value = name;
  error.value = '';
  message.value = '';
  try {
    await action();
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    busy.value = '';
  }
}

function createEpic() {
  if (!selectedRepoId.value) return;
  return runAction('create-epic', async () => {
    const result = await api.createPlanningEpic(selectedRepoId.value, {
      title: epicForm.title,
      description: epicForm.description
    });
    epicForm.title = '';
    epicForm.description = '';
    message.value = `Created epic #${result.epic.id}.`;
    await loadBoard();
  });
}

function saveEpicStatus(epic: PlanningEpic, status: string) {
  return runAction(`epic-${epic.id}-status`, async () => {
    await api.updatePlanningEpic(epic.id, { status });
    message.value = `Epic "${epic.title}" marked ${status}.`;
    await loadBoard();
  });
}

async function fetchIssueForForm(epicId: number) {
  const form = ensureItemForm(epicId);
  return runAction(`fetch-issue-${epicId}`, async () => {
    const result = await api.fetchIssueSnapshot(selectedRepoId.value, Number(form.issueNumber));
    form.fetchedIssue = result.issue;
    form.issueReference = `${selectedRepoId.value}#${result.issue.number}`;
    form.issueUrl = result.issue.url;
    form.issueSnapshot = { url: result.issue.url, title: result.issue.title, body: result.issue.body, fetchedAt: new Date().toISOString() };
    if (!form.title.trim()) form.title = result.issue.title;
    if (!form.description.trim()) form.description = result.issue.body;
    if (!form.acceptanceCriteriaText.trim() && result.acceptanceCriteria.length > 0) {
      form.acceptanceCriteriaText = result.acceptanceCriteria.join('\n');
    }
    message.value = `Fetched issue #${result.issue.number} snapshot. No run was queued.`;
  });
}

async function previewCreateIssue(epicId: number) {
  const form = ensureItemForm(epicId);
  return runAction(`preview-issue-${epicId}`, async () => {
    const result = await api.previewIssue(selectedRepoId.value, {
      title: form.title,
      description: form.description,
      acceptanceCriteria: parseLines(form.acceptanceCriteriaText)
    });
    form.issuePreview = result.preview;
    message.value = 'Issue preview ready. Nothing has been created on GitHub yet.';
  });
}

async function publishCreateIssue(epicId: number) {
  const form = ensureItemForm(epicId);
  return runAction(`publish-issue-${epicId}`, async () => {
    const result = await api.createIssue(selectedRepoId.value, {
      title: form.issuePreview.title,
      description: form.description,
      acceptanceCriteria: form.issuePreview.acceptanceCriteria,
      confirm: true
    });
    form.fetchedIssue = result.issue;
    form.issueReference = `${selectedRepoId.value}#${result.issue.number}`;
    form.issueUrl = result.issue.url;
    form.issueSnapshot = { url: result.issue.url, title: result.issue.title, body: result.issue.body, fetchedAt: new Date().toISOString() };
    form.issuePreview = null;
    message.value = `Created issue #${result.issue.number} and linked it to the planned item.`;
  });
}

function createItem(epicId: number) {
  const form = ensureItemForm(epicId);
  return runAction(`create-item-${epicId}`, async () => {
    if (form.issueMode === 'linked' && !form.issueReference) throw new Error('Fetch or enter a GitHub issue reference first.');
    if (form.issueMode === 'created' && !form.issueReference) {
      throw new Error('Preview and publish the GitHub issue first, or choose internal.');
    }
    const body: Record<string, unknown> = {
      type: form.type,
      title: form.title,
      description: form.description,
      issueMode: form.issueMode,
      issueReference: form.issueMode === 'internal' ? null : form.issueReference || null,
      issueUrl: form.issueMode === 'internal' ? null : form.issueUrl || null,
      issueSnapshot: form.issueMode === 'internal' ? null : form.issueSnapshot,
      taskReference: form.taskReference || null,
      acceptanceCriteria: parseLines(form.acceptanceCriteriaText),
      approvedScope: { summary: form.scopeSummary, paths: parseCsv(form.scopePaths) },
      checkProfile: { id: form.checkProfileId, version: Number(form.checkProfileVersion) || 1 },
      baseCommit: form.baseCommit || null,
      instructions: form.instructions || null
    };
    const result = await api.createPlanningItem(epicId, body);
    if (form.dependsOnItemId) {
      await api.addPlanningDependency(result.item.id, Number(form.dependsOnItemId));
    }
    resetItemForm(epicId);
    message.value = `Added ${result.item.type} "${result.item.title}".`;
    await loadBoard();
  });
}

function updateItem(item: PlanningItem, body: Record<string, unknown>, label: string) {
  return runAction(`item-${item.id}-${label}`, async () => {
    await api.updatePlanningItem(item.id, body);
    message.value = `Updated "${item.title}".`;
    await loadBoard();
  });
}

function addDependency(item: PlanningItem) {
  const epic = epics.value.find(ep => ep.items.some(candidate => candidate.id === item.id));
  const form = epic ? ensureItemForm(epic.id) : null;
  const dependsOnItemId = Number(form?.dependsOnItemId || 0);
  if (!dependsOnItemId) {
    error.value = 'Choose an item to depend on.';
    return;
  }
  return runAction(`item-${item.id}-dep`, async () => {
    await api.addPlanningDependency(item.id, dependsOnItemId);
    if (form) form.dependsOnItemId = '';
    message.value = `Added dependency to "${item.title}".`;
    await loadBoard();
  });
}

function removeDependency(item: PlanningItem, dependencyId: number) {
  return runAction(`item-${item.id}-rmdep`, async () => {
    await api.removePlanningDependency(item.id, dependencyId);
    message.value = `Removed dependency from "${item.title}".`;
    await loadBoard();
  });
}

function startRun(item: PlanningItem) {
  return runAction(`item-${item.id}-run`, async () => {
    const result = await api.startPlanningItemRun(item.id, { actor: 'planner-ui' });
    message.value = `Started run #${result.run.id} for "${item.title}".`;
    await loadBoard();
  });
}

function itemTitle(itemId: number) {
  for (const epic of epics.value) {
    const item = epic.items.find(candidate => candidate.id === itemId);
    if (item) return item.title;
  }
  return `Item #${itemId}`;
}

onMounted(loadRepositories);
</script>

<template>
  <div class="page planning-page">
    <header class="page-header">
      <p class="eyebrow">Epic and dependency planning</p>
      <h1>Planning</h1>
      <p class="lead">Plan an epic, organize stories and tasks, set dependencies, and choose an issue option per item. Internal is the default; creating a GitHub issue is always explicit. Runs wait for dependencies to be merged/done.</p>
    </header>

    <section v-if="!getPortalKey()" class="card auth-card">
      <h2>Sign in to plan work</h2>
      <p class="subtle">Planning is an operator workspace behind <code>PORTAL_SECRET</code>.</p>
      <form class="field-row" @submit.prevent="signIn">
        <label for="planning-portal-key">Portal key</label>
        <input id="planning-portal-key" v-model="portalKey" type="password" autocomplete="off" />
        <button type="submit" class="button primary">Sign in</button>
      </form>
    </section>

    <template v-else>
      <div class="toolbar">
        <label for="planning-repo">Repository</label>
        <select id="planning-repo" :value="selectedRepoId" @change="chooseRepo(($event.target as HTMLSelectElement).value)">
          <option v-for="repo in repositories" :key="repo.repositoryId" :value="repo.repositoryId">{{ repo.repositoryId }}</option>
        </select>
        <button type="button" class="button" :disabled="loading" @click="loadBoard">Refresh board</button>
        <button type="button" class="button" @click="signOut">Sign out</button>
      </div>
      <div v-if="loading" class="state-panel" role="status">Loading planning board…</div>
      <div v-if="error" class="notice blocked-notice" role="alert">{{ error }}</div>
      <div v-if="message" class="notice success-note" role="status">{{ message }}</div>

      <template v-if="selectedRepo">
        <section class="card" aria-labelledby="new-epic-heading">
          <h2 id="new-epic-heading">Create epic</h2>
          <form class="field-row" @submit.prevent="createEpic">
            <label for="epic-title">Epic title</label>
            <input id="epic-title" v-model="epicForm.title" placeholder="Permit form uplift" />
            <label for="epic-description">Description</label>
            <textarea id="epic-description" v-model="epicForm.description" rows="2"></textarea>
            <button type="submit" class="button primary" :disabled="busy === 'create-epic' || !epicForm.title.trim()">Create epic</button>
          </form>
        </section>

        <p v-if="epics.length === 0" class="empty-note">No epics yet. Create an epic to start organizing stories, tasks, and dependencies.</p>

        <section v-for="epic in epics" :key="epic.id" class="card epic-card" :aria-labelledby="`epic-${epic.id}-heading`">
          <div class="section-head">
            <div>
              <p class="eyebrow">Epic #{{ epic.id }}</p>
              <h2 :id="`epic-${epic.id}-heading`">{{ epic.title }}</h2>
              <p v-if="epic.description" class="subtle">{{ epic.description }}</p>
            </div>
            <div class="toolbar compact">
              <StatusBadge :status="epic.status" />
              <button v-if="epic.status === 'open'" type="button" class="button" @click="saveEpicStatus(epic, 'active')">Mark active</button>
              <button v-if="epic.status !== 'done'" type="button" class="button" @click="saveEpicStatus(epic, 'done')">Mark done</button>
            </div>
          </div>

          <div class="planning-items">
            <article v-for="item in epic.items" :key="item.id" class="planning-item">
              <div class="planning-item-head">
                <div>
                  <span class="tag">{{ item.type }}</span>
                  <strong>{{ item.title }}</strong>
                  <StatusBadge :status="item.status" />
                  <span v-if="item.issueMode === 'internal'" class="tag">Internal</span>
                  <span v-else class="tag">GitHub issue {{ item.issueReference }}</span>
                </div>
                <div class="button-row">
                  <button v-if="item.status !== 'done'" type="button" class="button" :disabled="Boolean(busy)" @click="updateItem(item, { status: 'done' }, 'done')">Mark done</button>
                  <button type="button" class="button primary" :disabled="Boolean(busy)" @click="startRun(item)">Start run</button>
                </div>
              </div>
              <p v-if="item.description" class="subtle">{{ item.description }}</p>
              <p v-if="item.acceptanceCriteria.length" class="subtle">Criteria: {{ item.acceptanceCriteria.join(' · ') }}</p>
              <p v-if="item.currentRunId" class="subtle">
                Current run:
                <RouterLink :to="{ name: 'run-review', params: { repositoryId: item.repositoryId, runId: item.currentRunId } }">
                  #{{ item.currentRunId }} ({{ item.currentRunStatus || item.status }})
                </RouterLink>
              </p>
              <div class="dependency-row">
                <span class="subtle">Depends on:</span>
                <span v-if="item.dependencies.length === 0" class="subtle">none</span>
                <span v-for="depId in item.dependencies" :key="depId" class="dependency-chip">
                  #{{ depId }} {{ itemTitle(depId) }}
                  <button type="button" class="link-button" :aria-label="`Remove dependency on ${itemTitle(depId)}`" @click="removeDependency(item, depId)">remove</button>
                </span>
              </div>
              <div class="inline-form">
                <label :for="`dep-${item.id}`">Add dependency</label>
                <select :id="`dep-${item.id}`" v-model="ensureItemForm(epic.id).dependsOnItemId">
                  <option value="">Choose item…</option>
                  <option v-for="candidate in epic.items.filter(other => other.id !== item.id)" :key="candidate.id" :value="candidate.id">
                    #{{ candidate.id }} {{ candidate.title }} ({{ candidate.status }})
                  </option>
                </select>
                <button type="button" class="button" :disabled="Boolean(busy) || !ensureItemForm(epic.id).dependsOnItemId" @click="addDependency(item)">Add dependency</button>
              </div>
            </article>
          </div>

          <details class="add-item-panel">
            <summary>Add story or task</summary>
            <form class="planning-form" @submit.prevent="createItem(epic.id)">
              <div class="field-row two-col">
                <div>
                  <label :for="`type-${epic.id}`">Type</label>
                  <select :id="`type-${epic.id}`" v-model="ensureItemForm(epic.id).type">
                    <option value="task">Task</option>
                    <option value="story">Story</option>
                  </select>
                </div>
                <div>
                  <label :for="`task-ref-${epic.id}`">Task reference</label>
                  <input :id="`task-ref-${epic.id}`" v-model="ensureItemForm(epic.id).taskReference" placeholder="permit-contact-preference" />
                </div>
              </div>
              <div class="field-row">
                <label :for="`item-title-${epic.id}`">Title</label>
                <input :id="`item-title-${epic.id}`" v-model="ensureItemForm(epic.id).title" />
              </div>
              <div class="field-row">
                <label :for="`item-description-${epic.id}`">Description</label>
                <textarea :id="`item-description-${epic.id}`" v-model="ensureItemForm(epic.id).description" rows="2"></textarea>
              </div>

              <fieldset class="issue-mode-fieldset">
                <legend>GitHub issue option</legend>
                <div class="mode-tabs">
                  <label><input v-model="ensureItemForm(epic.id).issueMode" type="radio" value="internal" /> Keep internal (default)</label>
                  <label><input v-model="ensureItemForm(epic.id).issueMode" type="radio" value="linked" /> Link existing issue</label>
                  <label><input v-model="ensureItemForm(epic.id).issueMode" type="radio" value="created" /> Create new issue</label>
                </div>
                <div v-if="ensureItemForm(epic.id).issueMode === 'linked'" class="inline-form">
                  <label :for="`issue-num-${epic.id}`">Issue number</label>
                  <input :id="`issue-num-${epic.id}`" v-model="ensureItemForm(epic.id).issueNumber" inputmode="numeric" placeholder="42" />
                  <button type="button" class="button" :disabled="Boolean(busy) || !ensureItemForm(epic.id).issueNumber" @click="fetchIssueForForm(epic.id)">Fetch issue snapshot</button>
                  <span v-if="ensureItemForm(epic.id).issueReference" class="subtle">Linked {{ ensureItemForm(epic.id).issueReference }}</span>
                </div>
                <div v-if="ensureItemForm(epic.id).issueMode === 'created'" class="sub-panel">
                  <button type="button" class="button" :disabled="Boolean(busy) || !ensureItemForm(epic.id).title" @click="previewCreateIssue(epic.id)">Preview new issue</button>
                  <div v-if="ensureItemForm(epic.id).issuePreview" class="preview-box" aria-live="polite">
                    <h4>Preview (not published)</h4>
                    <p><strong>{{ ensureItemForm(epic.id).issuePreview.title }}</strong></p>
                    <pre class="preview-body" tabindex="0">{{ ensureItemForm(epic.id).issuePreview.body }}</pre>
                    <button type="button" class="button primary" :disabled="Boolean(busy)" @click="publishCreateIssue(epic.id)">Publish issue to GitHub</button>
                  </div>
                  <span v-if="ensureItemForm(epic.id).issueReference" class="subtle">Created and linked {{ ensureItemForm(epic.id).issueReference }}</span>
                </div>
              </fieldset>

              <div class="field-row">
                <label :for="`criteria-${epic.id}`">Acceptance criteria (one per line)</label>
                <textarea :id="`criteria-${epic.id}`" v-model="ensureItemForm(epic.id).acceptanceCriteriaText" rows="2"></textarea>
              </div>
              <div class="field-row two-col">
                <div>
                  <label :for="`base-commit-${epic.id}`">Base commit</label>
                  <input :id="`base-commit-${epic.id}`" v-model="ensureItemForm(epic.id).baseCommit" placeholder="45d04b4" />
                </div>
                <div>
                  <label :for="`profile-${epic.id}`">Check profile</label>
                  <input :id="`profile-${epic.id}`" v-model="ensureItemForm(epic.id).checkProfileId" />
                </div>
              </div>
              <div class="field-row">
                <label :for="`scope-${epic.id}`">Approved paths (comma separated)</label>
                <input :id="`scope-${epic.id}`" v-model="ensureItemForm(epic.id).scopePaths" placeholder="src/form.js, fixtures/" />
              </div>
              <button type="submit" class="button primary" :disabled="Boolean(busy) || !ensureItemForm(epic.id).title">Add item</button>
            </form>
          </details>
        </section>
      </template>
    </template>
  </div>
</template>
