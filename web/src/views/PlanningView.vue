<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, getPortalKey, setPortalKey } from '../api';
import type { IssueSummary, PlanningEpic, PlanningItem, RepositorySettings, RepositorySourceOptions } from '../types';
import StatusBadge from '../components/StatusBadge.vue';
import PaginationBar from '../components/PaginationBar.vue';

const route = useRoute();
const router = useRouter();
const portalKey = ref(getPortalKey());
const repositories = ref<RepositorySettings[]>([]);
const selectedRepoId = ref(typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '');
const epics = ref<PlanningEpic[]>([]);
const sourceOptions = ref<RepositorySourceOptions | null>(null);
const loadingSourceOptions = ref(false);
const loading = ref(false);
const error = ref('');
const message = ref('');
const busy = ref('');
const openItemModalEpicId = ref<number | null>(null);
const EPIC_PAGE_SIZE_OPTIONS = [5, 10, 20];
const epicPageSize = ref(5);
const epicPageIndex = ref(0);
let previousBodyOverflow = '';
let previousHtmlOverflow = '';
let lastModalTrigger: HTMLElement | null = null;

const epicForm = reactive({ title: '', description: '' });
const itemForms = reactive<Record<number, any>>({});
const dependencySelection = reactive<Record<number, string>>({});
let activeController: AbortController | null = null;
let repositoriesSeq = 0;
let boardSeq = 0;

const selectedRepo = computed(() => repositories.value.find(repo => repo.repositoryId === selectedRepoId.value) || null);
const epicPageCount = computed(() => Math.max(1, Math.ceil(epics.value.length / epicPageSize.value)));
const activeEpicPageIndex = computed(() => Math.min(epicPageIndex.value, epicPageCount.value - 1));
const pagedEpics = computed(() => {
  const start = activeEpicPageIndex.value * epicPageSize.value;
  return epics.value.slice(start, start + epicPageSize.value);
});
const epicRangeLabel = computed(() => {
  if (epics.value.length === 0) return '0 epics';
  const start = activeEpicPageIndex.value * epicPageSize.value + 1;
  const end = Math.min(start + pagedEpics.value.length - 1, epics.value.length);
  return `Showing ${start}–${end} of ${epics.value.length} epic${epics.value.length === 1 ? '' : 's'}`;
});

function goToEpicPage(index: number) {
  const clamped = Math.max(0, Math.min(index, epicPageCount.value - 1));
  if (clamped === epicPageIndex.value) return;
  closeItemModal();
  epicPageIndex.value = clamped;
}

watch(epicPageSize, () => {
  epicPageIndex.value = 0;
});
watch(() => epics.value.length, length => {
  const lastPage = Math.max(0, Math.ceil(length / epicPageSize.value) - 1);
  if (epicPageIndex.value > lastPage) epicPageIndex.value = lastPage;
});

function isAbortError(err: unknown) {
  return err instanceof Error && err.name === 'AbortError';
}

function errorMessage(err: unknown) {
  if (isAbortError(err)) return '';
  if (err instanceof ApiError) {
    return err.code === 'DEPENDENCIES_INCOMPLETE' && err.details
      ? `${err.message}`
      : `${err.message} (${err.code})`;
  }
  return err instanceof Error ? err.message : 'Request failed';
}

function resetItemForm(epicId: number) {
  const defaultProfile = sourceOptions.value?.checkProfiles?.[0];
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
    issuePreview: null as { title: string; body: string; acceptanceCriteria: string[]; description: string; labels?: string[] } | null,
    acceptanceCriteriaText: '',
    taskReference: '',
    baseCommit: sourceOptions.value?.defaultBaseCommit || '',
    scopeSummary: 'Scoped change for this planning item',
    scopePaths: '',
    mustChangePaths: '',
    mayChangePaths: '',
    mustLeaveAlonePaths: '',
    changeCodeAndFixturesTogether: true,
    checkProfileId: defaultProfile?.id || 'node-api',
    checkProfileVersion: defaultProfile?.version || 1,
    instructions: '',
    dependsOnItemId: '',
    createdItemId: null as number | null,
    createdTitle: ''
  };
}

function ensureItemForm(epicId: number) {
  if (!itemForms[epicId]) resetItemForm(epicId);
  return itemForms[epicId];
}

function invalidateIssuePreview(form: any) {
  if (!form) return;
  if (form.issuePreview) form.issuePreview = null;
}

function invalidateFetchedIssue(form: any) {
  if (!form) return;
  form.fetchedIssue = null;
  form.issueReference = '';
  form.issueUrl = '';
  form.issueSnapshot = null;
}

function openItemModal(epicId: number) {
  if (openItemModalEpicId.value === epicId) return;
  if (openItemModalEpicId.value === null) {
    lastModalTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousBodyOverflow = document.body.style.overflow;
    previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  error.value = '';
  message.value = '';
  ensureItemForm(epicId);
  openItemModalEpicId.value = epicId;
  nextTick(() => {
    document.getElementById(`item-title-${epicId}`)?.focus();
  });
}

function closeItemModal() {
  if (openItemModalEpicId.value === null) return;
  const trigger = lastModalTrigger;
  openItemModalEpicId.value = null;
  document.body.style.overflow = previousBodyOverflow;
  document.documentElement.style.overflow = previousHtmlOverflow;
  lastModalTrigger = null;
  if (trigger && document.contains(trigger)) {
    nextTick(() => trigger.focus());
  }
}

function handleModalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && openItemModalEpicId.value !== null) {
    event.preventDefault();
    closeItemModal();
  }
}

function resetRepositoryScopedState() {
  closeItemModal();
  epics.value = [];
  epicPageIndex.value = 0;
  error.value = '';
  message.value = '';
  busy.value = '';
  for (const key of Object.keys(itemForms)) delete itemForms[Number(key)];
  for (const key of Object.keys(dependencySelection)) delete dependencySelection[Number(key)];
}

async function loadSourceOptions() {
  if (!selectedRepoId.value || !getPortalKey()) return;
  const requestedRepo = selectedRepoId.value;
  loadingSourceOptions.value = true;
  try {
    const result = await api.getRepositorySourceOptions(requestedRepo);
    if (selectedRepoId.value !== requestedRepo) return;
    sourceOptions.value = result.options;
    for (const epic of epics.value) {
      const form = ensureItemForm(epic.id);
      if (!form.baseCommit && result.options.defaultBaseCommit) form.baseCommit = result.options.defaultBaseCommit;
      if (result.options.checkProfiles?.length) {
        const profile = result.options.checkProfiles[0];
        if (!form.checkProfileId || form.checkProfileId === 'node-api') {
          form.checkProfileId = profile.id;
          form.checkProfileVersion = profile.version;
        }
      }
    }
  } catch {
    if (selectedRepoId.value === requestedRepo) sourceOptions.value = null;
  } finally {
    if (selectedRepoId.value === requestedRepo) loadingSourceOptions.value = false;
  }
}

function applyCheckProfileVersion(form: any) {
  const profile = sourceOptions.value?.checkProfiles?.find(item => item.id === form.checkProfileId);
  if (profile) form.checkProfileVersion = profile.version;
}

async function loadRepositories() {
  if (!getPortalKey()) return;
  const seq = ++repositoriesSeq;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  loading.value = true;
  error.value = '';
  try {
    const result = await api.listRepositories({ signal: controller.signal });
    if (seq !== repositoriesSeq) return;
    repositories.value = result.repositories;
    const routeId = typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '';
    if (routeId && routeId !== selectedRepoId.value) {
      selectedRepoId.value = routeId;
      resetRepositoryScopedState();
    } else if (!selectedRepoId.value && repositories.value.length > 0) {
      selectedRepoId.value = repositories.value[0].repositoryId;
      await router.replace({ name: 'planning', params: { repositoryId: selectedRepoId.value } });
    }
    if (seq === repositoriesSeq) {
      await loadBoard();
      await loadSourceOptions();
    }
  } catch (err) {
    if (seq === repositoriesSeq) error.value = errorMessage(err);
  } finally {
    if (controller === activeController) activeController = null;
    if (seq === repositoriesSeq) loading.value = false;
  }
}

async function loadBoard() {
  if (!selectedRepoId.value || !getPortalKey()) return;
  const requestedRepo = selectedRepoId.value;
  const seq = ++boardSeq;
  try {
    const result = await api.getPlanningBoard(requestedRepo);
    if (seq !== boardSeq || selectedRepoId.value !== requestedRepo) return;
    epics.value = result.epics;
    for (const epic of epics.value) ensureItemForm(epic.id);
    for (const item of epics.value.flatMap(epic => epic.items)) {
      if (dependencySelection[item.id] === undefined) dependencySelection[item.id] = '';
    }
  } catch (err) {
    if (seq === boardSeq && selectedRepoId.value === requestedRepo) error.value = errorMessage(err);
  }
}

function signIn() {
  setPortalKey(portalKey.value);
  loadRepositories();
}

function signOut() {
  setPortalKey('');
  portalKey.value = '';
  repositoriesSeq += 1;
  boardSeq += 1;
  activeController?.abort();
  activeController = null;
  repositories.value = [];
  selectedRepoId.value = '';
  loading.value = false;
  resetRepositoryScopedState();
}

async function chooseRepo(repositoryId: string) {
  if (!repositoryId || repositoryId === selectedRepoId.value) return;
  selectedRepoId.value = repositoryId;
  resetRepositoryScopedState();
  sourceOptions.value = null;
  await router.replace({ name: 'planning', params: { repositoryId } });
  await loadBoard();
  await loadSourceOptions();
}

watch(() => route.params.repositoryId, value => {
  const routeId = typeof value === 'string' ? value : '';
  if (!routeId || routeId === selectedRepoId.value || !getPortalKey()) return;
  selectedRepoId.value = routeId;
  resetRepositoryScopedState();
  sourceOptions.value = null;
  loadBoard();
  loadSourceOptions();
});

onBeforeUnmount(() => {
  closeItemModal();
  window.removeEventListener('keydown', handleModalKeydown);
  repositoriesSeq += 1;
  boardSeq += 1;
  activeController?.abort();
  activeController = null;
});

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
    epicPageIndex.value = Math.max(0, Math.ceil(epics.value.length / epicPageSize.value) - 1);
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
    const descriptionSnapshot = form.description;
    const criteriaSnapshot = parseLines(form.acceptanceCriteriaText);
    const result = await api.previewIssue(selectedRepoId.value, {
      title: form.title,
      description: descriptionSnapshot,
      acceptanceCriteria: criteriaSnapshot
    });
    form.issuePreview = {
      ...result.preview,
      description: descriptionSnapshot,
      acceptanceCriteria: criteriaSnapshot
    };
    message.value = 'Issue preview ready. Nothing has been created on GitHub yet.';
  });
}

async function publishCreateIssue(epicId: number) {
  const form = ensureItemForm(epicId);
  const snapshot = form.issuePreview;
  if (!snapshot) {
    error.value = 'Preview the issue again before publishing; the task fields changed.';
    return;
  }
  return runAction(`publish-issue-${epicId}`, async () => {
    const result = await api.createIssue(selectedRepoId.value, {
      title: snapshot.title,
      description: snapshot.description,
      acceptanceCriteria: snapshot.acceptanceCriteria,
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
    let itemId = form.createdItemId as number | null;
    let itemTitle = String(form.createdTitle || form.title || '').trim();
    if (!itemId) {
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
        approvedScope: {
          summary: form.scopeSummary,
          paths: parseCsv(form.scopePaths),
          mustChange: parseCsv(form.mustChangePaths),
          mayChange: parseCsv(form.mayChangePaths),
          mustLeaveAlone: parseCsv(form.mustLeaveAlonePaths),
          changeCodeAndFixturesTogether: Boolean(form.changeCodeAndFixturesTogether)
        },
        checkProfile: { id: form.checkProfileId, version: Number(form.checkProfileVersion) || 1 },
        baseCommit: form.baseCommit || null,
        instructions: form.instructions || null
      };
      const result = await api.createPlanningItem(epicId, body);
      itemId = result.item.id;
      itemTitle = result.item.title;
      form.createdItemId = itemId;
      form.createdTitle = itemTitle;
      // Refresh immediately so a created item is visible even if its
      // dependency save fails next.
      await loadBoard();
    }
    const dependsOnItemId = Number(form.dependsOnItemId || 0);
    if (dependsOnItemId) {
      try {
        await api.addPlanningDependency(itemId, dependsOnItemId);
      } catch (err) {
        message.value = `Added ${form.type} "${itemTitle}" (#${itemId}); dependency not saved yet.`;
        error.value = `${errorMessage(err)} Retry Add item to save the dependency without creating another item.`;
        await loadBoard();
        return;
      }
    }
    message.value = `Added ${form.type} "${itemTitle}".`;
    resetItemForm(epicId);
    closeItemModal();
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
  const dependsOnItemId = Number(dependencySelection[item.id] || 0);
  if (!dependsOnItemId) {
    error.value = 'Choose an item to depend on.';
    return;
  }
  return runAction(`item-${item.id}-dep`, async () => {
    await api.addPlanningDependency(item.id, dependsOnItemId);
    dependencySelection[item.id] = '';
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

function unmetDependencies(item: PlanningItem, epic: PlanningEpic) {
  return (item.dependencies || [])
    .map(depId => epic.items.find(candidate => candidate.id === depId))
    .filter(dep => dep && dep.status !== 'done');
}

function hasUnmetDependencies(item: PlanningItem, epic: PlanningEpic) {
  return unmetDependencies(item, epic).length > 0;
}

function epicDoneCount(epic: PlanningEpic) {
  return epic.items.filter(item => item.status === 'done').length;
}

onMounted(() => {
  window.addEventListener('keydown', handleModalKeydown);
  loadRepositories();
});
</script>

<template>
  <div class="page planning-page">
    <header class="page-header with-actions">
      <div>
        <p class="eyebrow">Epic and dependency planning</p>
        <h1>Planning</h1>
        <p class="lead">Organize work into epics, define task contracts and dependencies, and start runs when prerequisites are ready.</p>
      </div>
      <div v-if="selectedRepoId" class="page-header-actions">
        <RouterLink class="back-button" :to="{ name: 'project', params: { repositoryId: selectedRepoId } }"><span aria-hidden="true">←</span> Back to Work</RouterLink>
      </div>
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
      <div class="toolbar planning-toolbar">
        <div class="toolbar-field">
          <label for="planning-repo">Repository</label>
          <select id="planning-repo" :value="selectedRepoId" @change="chooseRepo(($event.target as HTMLSelectElement).value)">
            <option v-for="repo in repositories" :key="repo.repositoryId" :value="repo.repositoryId">{{ repo.repositoryId }}</option>
          </select>
        </div>
        <div class="toolbar-actions">
          <button type="button" class="button" :disabled="loading" @click="loadBoard">{{ loading ? 'Refreshing…' : 'Refresh board' }}</button>
          <button type="button" class="button" @click="signOut">Sign out</button>
        </div>
      </div>
      <div v-if="loading" class="state-panel" role="status">Loading planning board…</div>
      <div v-if="error && openItemModalEpicId === null" class="notice blocked-notice" role="alert">{{ error }}</div>
      <div v-if="message && openItemModalEpicId === null" class="notice success-note" role="status">{{ message }}</div>

      <template v-if="selectedRepo">
        <datalist id="planning-base-commit-options">
          <option v-if="sourceOptions?.defaultBaseCommit" :value="sourceOptions.defaultBaseCommit" :label="`Default base${sourceOptions.defaultBaseBranch ? ` (${sourceOptions.defaultBaseBranch})` : ''}`"></option>
          <option v-for="commit in sourceOptions?.commits || []" :key="commit.sha" :value="commit.sha" :label="commit.subject"></option>
        </datalist>
        <datalist id="planning-file-options">
          <option v-for="file in sourceOptions?.files || []" :key="file" :value="file"></option>
        </datalist>

        <section class="card planning-create-card" aria-labelledby="new-epic-heading">
          <div class="section-head">
            <div>
              <h2 id="new-epic-heading">Create epic</h2>
              <p class="subtle">An epic groups related stories and tasks for this repository.</p>
            </div>
          </div>
          <form class="planning-create-form" @submit.prevent="createEpic">
            <div class="field-row">
              <label for="epic-title">Epic title</label>
              <input id="epic-title" v-model="epicForm.title" placeholder="Permit form uplift" />
            </div>
            <div class="field-row">
              <label for="epic-description">Description <span class="optional-label">optional</span></label>
              <textarea id="epic-description" v-model="epicForm.description" rows="1" placeholder="What is this epic trying to achieve?"></textarea>
            </div>
            <div class="form-actions">
              <button type="submit" class="button primary" :disabled="busy === 'create-epic' || !epicForm.title.trim()">Create epic</button>
            </div>
          </form>
        </section>

        <section v-if="epics.length === 0" class="card empty-state planning-empty">
          <h2>No epics yet</h2>
          <p class="subtle">Create an epic above to start organizing stories, tasks, and dependencies.</p>
        </section>

        <section v-for="epic in pagedEpics" :key="epic.id" class="card epic-card" :aria-labelledby="`epic-${epic.id}-heading`">
          <div class="section-head epic-head">
            <div>
              <p class="eyebrow">Epic #{{ epic.id }}</p>
              <h2 :id="`epic-${epic.id}-heading`">{{ epic.title }}</h2>
              <p v-if="epic.description" class="subtle">{{ epic.description }}</p>
              <div class="epic-meta">
                <span class="tag">{{ epic.items.length }} item{{ epic.items.length === 1 ? '' : 's' }}</span>
                <span class="tag">{{ epicDoneCount(epic) }} done</span>
              </div>
            </div>
            <div class="toolbar compact epic-actions">
              <StatusBadge :status="epic.status" />
              <button v-if="epic.status === 'open'" type="button" class="button" :disabled="Boolean(busy)" @click="saveEpicStatus(epic, 'active')">Mark active</button>
              <button v-if="epic.status === 'done'" type="button" class="button" :disabled="Boolean(busy)" @click="saveEpicStatus(epic, 'active')">Reopen epic</button>
              <button v-if="epic.status !== 'done'" type="button" class="button" :disabled="Boolean(busy)" @click="saveEpicStatus(epic, 'done')">Mark done</button>
            </div>
          </div>

          <div class="planning-items">
            <article v-for="item in epic.items" :key="item.id" class="planning-item">
              <div class="planning-item-head">
                <div class="planning-item-title">
                  <div class="planning-item-tags">
                    <span class="tag">{{ item.type }}</span>
                    <StatusBadge :status="item.status" />
                    <span v-if="item.issueMode === 'internal'" class="tag">Internal</span>
                    <span v-else class="tag">GitHub issue {{ item.issueReference }}</span>
                  </div>
                  <strong>{{ item.title }}</strong>
                </div>
                <div class="button-row planning-item-actions">
                  <button v-if="item.status !== 'done' && epic.status !== 'done'" type="button" class="button" :disabled="Boolean(busy)" @click="updateItem(item, { status: 'done' }, 'done')">Mark done</button>
                  <button type="button" class="button primary" :disabled="Boolean(busy) || epic.status === 'done' || hasUnmetDependencies(item, epic)" :title="epic.status === 'done' ? 'Reopen the epic before starting new runs' : hasUnmetDependencies(item, epic) ? 'Finish dependencies before starting' : undefined" @click="startRun(item)">Start run</button>
                </div>
              </div>
              <p v-if="hasUnmetDependencies(item, epic)" class="field-hint planning-warning" role="status">
                Finish dependencies before starting: {{ unmetDependencies(item, epic).map(dep => `#${dep!.id} ${dep!.title} (${dep!.status})`).join(', ') }}
              </p>
              <p v-if="item.description" class="subtle planning-item-description">{{ item.description }}</p>
              <p v-if="item.acceptanceCriteria.length" class="planning-item-criteria">
                <span class="meta-label">Criteria</span> {{ item.acceptanceCriteria.join(' · ') }}
              </p>
              <p v-if="item.currentRunId" class="subtle planning-item-run">
                Current run:
                <RouterLink :to="{ name: 'run-review', params: { repositoryId: item.repositoryId, runId: item.currentRunId } }">
                  #{{ item.currentRunId }} ({{ item.currentRunStatus || item.status }})
                </RouterLink>
              </p>
              <div class="dependency-section">
                <div class="dependency-row">
                  <span class="meta-label">Depends on:</span>
                  <span v-if="item.dependencies.length === 0" class="subtle">none</span>
                  <span v-for="depId in item.dependencies" :key="depId" class="dependency-chip">
                    #{{ depId }} {{ itemTitle(depId) }}
                    <button type="button" class="link-button" :aria-label="`Remove dependency on ${itemTitle(depId)}`" @click="removeDependency(item, depId)">remove</button>
                  </span>
                </div>
                <div class="inline-form dependency-form">
                  <label :for="`dep-${item.id}`">Add dependency</label>
                  <select :id="`dep-${item.id}`" v-model="dependencySelection[item.id]">
                    <option value="">Choose item…</option>
                    <option v-for="candidate in epic.items.filter(other => other.id !== item.id)" :key="candidate.id" :value="candidate.id">
                      #{{ candidate.id }} {{ candidate.title }} ({{ candidate.status }})
                    </option>
                  </select>
                  <button type="button" class="button" :disabled="Boolean(busy) || !dependencySelection[item.id]" @click="addDependency(item)">Add dependency</button>
                </div>
              </div>
            </article>
          </div>

          <p v-if="epic.status === 'done'" class="epic-done-note">This epic is marked done. Reopen it to add more items or start runs.</p>
          <div v-else class="epic-add-bar">
            <div>
              <strong>Plan the next step</strong>
              <p class="subtle">Turn a requirement into a scoped task with clear checks and dependencies.</p>
            </div>
            <button type="button" class="button primary" @click="openItemModal(epic.id)">+ Add story or task</button>
          </div>

          <div
            v-if="epic.status !== 'done'"
            v-show="openItemModalEpicId === epic.id"
            class="modal-backdrop"
            @click.self="closeItemModal"
          >
            <div class="modal-card planning-modal" role="dialog" aria-modal="true" :aria-labelledby="`add-item-title-${epic.id}`">
              <header class="modal-header">
                <div>
                  <p class="eyebrow">Epic #{{ epic.id }} · {{ epic.title }}</p>
                  <h2 :id="`add-item-title-${epic.id}`">Add story or task</h2>
                  <p class="subtle">Defaults for base commit, check profile and dependency are ready to use.</p>
                </div>
                <button type="button" class="icon-button modal-close" aria-label="Close add story or task" @click="closeItemModal">×</button>
              </header>
              <div class="modal-body">
                <div v-if="openItemModalEpicId === epic.id && error" class="notice blocked-notice modal-notice" role="alert">{{ error }}</div>
                <div v-if="openItemModalEpicId === epic.id && message" class="notice success-note modal-notice" role="status">{{ message }}</div>
                <details class="add-item-panel modal-form-panel" open>
                  <summary class="sr-only">Add story or task</summary>
                  <form :id="`planning-form-${epic.id}`" class="planning-form" @submit.prevent="createItem(epic.id)">
                    <fieldset class="form-section">
                      <legend>Task basics</legend>
                      <div class="field-row two-col">
                        <div>
                          <label :for="`type-${epic.id}`">Type</label>
                          <select :id="`type-${epic.id}`" v-model="ensureItemForm(epic.id).type">
                            <option value="task">Task</option>
                            <option value="story">Story</option>
                          </select>
                        </div>
                        <div>
                          <label :for="`task-ref-${epic.id}`">Task reference <span class="optional-label">optional</span></label>
                          <input :id="`task-ref-${epic.id}`" v-model="ensureItemForm(epic.id).taskReference" placeholder="permit-contact-preference" />
                        </div>
                      </div>
                      <div class="field-row">
                        <label :for="`item-title-${epic.id}`">Title</label>
                        <input :id="`item-title-${epic.id}`" v-model="ensureItemForm(epic.id).title" placeholder="Add contact preference to permit response" @input="invalidateIssuePreview(ensureItemForm(epic.id))" />
                      </div>
                      <div class="field-row">
                        <label :for="`item-description-${epic.id}`">Description</label>
                        <textarea :id="`item-description-${epic.id}`" v-model="ensureItemForm(epic.id).description" rows="2" placeholder="Describe the scoped change." @input="invalidateIssuePreview(ensureItemForm(epic.id))"></textarea>
                      </div>
                    </fieldset>

                    <fieldset class="form-section issue-mode-fieldset">
                      <legend>GitHub issue option</legend>
                      <div class="mode-tabs">
                        <label><input v-model="ensureItemForm(epic.id).issueMode" type="radio" value="internal" @change="invalidateIssuePreview(ensureItemForm(epic.id)); invalidateFetchedIssue(ensureItemForm(epic.id))" /> Keep internal (default)</label>
                        <label><input v-model="ensureItemForm(epic.id).issueMode" type="radio" value="linked" @change="invalidateIssuePreview(ensureItemForm(epic.id)); invalidateFetchedIssue(ensureItemForm(epic.id))" /> Link existing issue</label>
                        <label><input v-model="ensureItemForm(epic.id).issueMode" type="radio" value="created" @change="invalidateIssuePreview(ensureItemForm(epic.id)); invalidateFetchedIssue(ensureItemForm(epic.id))" /> Create new issue</label>
                      </div>
                      <div v-if="ensureItemForm(epic.id).issueMode === 'linked'" class="inline-form">
                        <label :for="`issue-num-${epic.id}`">Issue number</label>
                        <input :id="`issue-num-${epic.id}`" v-model="ensureItemForm(epic.id).issueNumber" inputmode="numeric" placeholder="42" @input="invalidateFetchedIssue(ensureItemForm(epic.id))" />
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

                    <fieldset class="form-section">
                      <legend>Task contract</legend>
                      <div class="field-row">
                        <label :for="`criteria-${epic.id}`">Acceptance criteria (one per line)</label>
                        <textarea :id="`criteria-${epic.id}`" v-model="ensureItemForm(epic.id).acceptanceCriteriaText" rows="3" placeholder="Return contactPreference in buildPermitResponse&#10;Keep the OpenAPI response valid" @input="invalidateIssuePreview(ensureItemForm(epic.id))"></textarea>
                      </div>
                      <div class="field-row two-col">
                        <div>
                          <label :for="`base-commit-${epic.id}`">Base commit</label>
                          <input :id="`base-commit-${epic.id}`" v-model="ensureItemForm(epic.id).baseCommit" list="planning-base-commit-options" placeholder="Choose from Git history or enter a SHA" />
                        </div>
                        <div>
                          <label :for="`profile-${epic.id}`">Check profile</label>
                          <select :id="`profile-${epic.id}`" v-model="ensureItemForm(epic.id).checkProfileId" @change="applyCheckProfileVersion(ensureItemForm(epic.id))">
                            <option v-for="profile in sourceOptions?.checkProfiles || [{ id: 'node-api', version: 1, label: 'node-api@1' }]" :key="`${profile.id}@${profile.version}`" :value="profile.id">{{ profile.label }}</option>
                          </select>
                        </div>
                      </div>
                      <div class="field-row">
                        <label :for="`scope-${epic.id}`">Approved paths (comma separated)</label>
                        <input :id="`scope-${epic.id}`" v-model="ensureItemForm(epic.id).scopePaths" list="planning-file-options" placeholder="Choose files from the mirror or type paths" />
                        <p class="subtle">Suggestions come from the configured local Git mirror{{ sourceOptions?.mirrorAvailable ? '' : ' (mirror unavailable)' }}. Separate multiple paths with commas.</p>
                      </div>
                      <div class="field-row two-col">
                        <div>
                          <label :for="`must-change-${epic.id}`">Must change <span class="optional-label">optional</span></label>
                          <input :id="`must-change-${epic.id}`" v-model="ensureItemForm(epic.id).mustChangePaths" list="planning-file-options" placeholder="src/form.js" />
                        </div>
                        <div>
                          <label :for="`may-change-${epic.id}`">May change <span class="optional-label">optional</span></label>
                          <input :id="`may-change-${epic.id}`" v-model="ensureItemForm(epic.id).mayChangePaths" list="planning-file-options" placeholder="fixtures/api-responses.json" />
                        </div>
                      </div>
                      <div class="field-row">
                        <label :for="`leave-alone-${epic.id}`">Must leave alone <span class="optional-label">optional</span></label>
                        <input :id="`leave-alone-${epic.id}`" v-model="ensureItemForm(epic.id).mustLeaveAlonePaths" list="planning-file-options" placeholder="test.js, package.json" />
                      </div>
                      <label class="checkbox-row">
                        <input :id="`fixtures-together-${epic.id}`" v-model="ensureItemForm(epic.id).changeCodeAndFixturesTogether" type="checkbox" />
                        <span>Code and matching fixtures must change together for this task</span>
                      </label>
                      <div class="field-row">
                        <label :for="`instructions-${epic.id}`">Additional instructions <span class="optional-label">optional</span></label>
                        <textarea :id="`instructions-${epic.id}`" v-model="ensureItemForm(epic.id).instructions" rows="2" placeholder="Any extra guidance for the runner."></textarea>
                      </div>
                      <div class="field-row">
                        <label :for="`dep-new-${epic.id}`">Dependency <span class="optional-label">optional</span></label>
                        <select :id="`dep-new-${epic.id}`" v-model="ensureItemForm(epic.id).dependsOnItemId">
                          <option value="">None</option>
                          <option v-for="candidate in epic.items" :key="candidate.id" :value="candidate.id">
                            #{{ candidate.id }} {{ candidate.title }} ({{ candidate.status }})
                          </option>
                        </select>
                      </div>
                    </fieldset>
                  </form>
                </details>
              </div>
              <footer class="modal-footer">
                <span class="subtle modal-footer-hint">
                  {{ ensureItemForm(epic.id).title.trim()
                    ? (ensureItemForm(epic.id).createdItemId ? 'Item created — retry saving the dependency.' : 'Ready to add to this epic.')
                    : 'Add a title to continue.' }}
                </span>
                <div class="button-row modal-footer-actions">
                  <button type="button" class="button" :disabled="Boolean(busy)" @click="closeItemModal">Cancel</button>
                  <button type="submit" :form="`planning-form-${epic.id}`" class="button primary" :disabled="Boolean(busy) || !ensureItemForm(epic.id).title">
                    {{ busy === `create-item-${epic.id}` ? 'Adding…' : ensureItemForm(epic.id).createdItemId ? 'Retry dependency' : 'Add item' }}
                  </button>
                </div>
              </footer>
            </div>
          </div>
        </section>

        <PaginationBar
          v-if="epics.length > 0"
          class="planning-epic-pagination"
          id="epic-page-size"
          :page-index="activeEpicPageIndex"
          :page-count="epicPageCount"
          :page-size="epicPageSize"
          :page-size-options="EPIC_PAGE_SIZE_OPTIONS"
          :range-label="epicRangeLabel"
          size-label="Epics per page"
          label="Epic pagination"
          @update:page-index="goToEpicPage"
          @update:page-size="epicPageSize = $event"
        />
      </template>
    </template>
  </div>
</template>
