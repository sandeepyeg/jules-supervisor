<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '../api';
import { session, setSessionRepositories, selectSessionRepository } from '../session';
import type { RunSummary } from '../types';
import StatusBadge from '../components/StatusBadge.vue';

const route = useRoute();
const router = useRouter();
const runs = ref<RunSummary[]>([]);
const loading = ref(false);
const error = ref('');
const filter = ref<'all' | 'attention' | 'running' | 'review'>('all');
const search = ref('');
const loadedRepositoryId = ref('');
const WORK_PAGE_SIZE_OPTIONS = [10, 20, 50];
const pageSize = ref(10);
const pageIndex = ref(0);
const runsTotal = ref(0);
let activeController: AbortController | null = null;
let runsSeq = 0;
let reposSeq = 0;

const repositoryId = computed(() => {
  const routeId = typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '';
  return routeId || session.selectedRepositoryId || '';
});

const statusOrder: Record<string, number> = {
  blocked: 0,
  needs_input: 1,
  interrupted: 2,
  verifying: 3,
  running: 4,
  queued: 5,
  review_ready: 6,
  failed: 7,
  cancelled: 8
};

const attentionStatuses = new Set(['blocked', 'needs_input', 'interrupted']);
const runningStatuses = new Set(['running', 'verifying', 'queued']);

function isAbortError(err: unknown) {
  return err instanceof Error && err.name === 'AbortError';
}

function errorMessage(err: unknown) {
  if (isAbortError(err)) return '';
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

function statusLabel(run: RunSummary) {
  const labels: Record<string, string> = {
    created: 'Created',
    queued: 'Queued',
    running: 'Agent working',
    verifying: 'Checking changes',
    review_ready: 'Ready for review',
    blocked: 'Needs a correction',
    needs_input: 'Needs your answer',
    failed: 'Attempt failed',
    cancelled: 'Cancelled',
    interrupted: 'Worker stopped — confirm before retry'
  };
  return labels[run.status] || run.status.replace(/_/g, ' ');
}

function nextAction(run: RunSummary) {
  if (run.status === 'blocked') return 'View failed check';
  if (run.status === 'needs_input') return 'Answer question';
  if (run.status === 'review_ready') return 'Review changes';
  if (run.status === 'interrupted') return 'Review recovery';
  if (run.status === 'running' || run.status === 'verifying' || run.status === 'queued') return 'View progress';
  return 'View details';
}

function runTitle(run: RunSummary) {
  return run.title || run.taskContract.title || run.taskContract.issueSnapshot?.title || run.taskRef;
}

const newTaskTarget = computed(() => repositoryId.value
  ? { name: 'new-task', params: { repositoryId: repositoryId.value } }
  : { name: 'project' });
const planningTarget = computed(() => repositoryId.value
  ? { name: 'planning', params: { repositoryId: repositoryId.value } }
  : { name: 'project' });
const settingsTarget = computed(() => repositoryId.value
  ? { name: 'settings', params: { repositoryId: repositoryId.value } }
  : { name: 'project' });

const latestRuns = computed(() => {
  const byTask = new Map<string, RunSummary>();
  for (const run of runs.value) {
    const key = `${run.repositoryId}::${run.taskRef}`;
    const existing = byTask.get(key);
    if (!existing || Number(run.attempt) > Number(existing.attempt)
      || (Number(run.attempt) === Number(existing.attempt) && run.id > existing.id)) {
      byTask.set(key, run);
    }
  }
  return [...byTask.values()];
});

const filteredRuns = computed(() => {
  const query = search.value.trim().toLowerCase();
  return latestRuns.value
    .filter(run => {
      if (filter.value === 'attention' && !attentionStatuses.has(run.status)) return false;
      if (filter.value === 'running' && !runningStatuses.has(run.status)) return false;
      if (filter.value === 'review' && run.status !== 'review_ready') return false;
      if (!query) return true;
      return [runTitle(run), run.taskRef, run.outcomeSummary || '', run.status]
        .some(value => String(value).toLowerCase().includes(query));
    })
    .slice()
    .sort((a, b) => (statusOrder[a.status] ?? 99) - (statusOrder[b.status] ?? 99) || b.id - a.id);
});

const hasFilters = computed(() => filter.value !== 'all' || search.value.trim() !== '');
const pageCount = computed(() => Math.max(1, Math.ceil(filteredRuns.value.length / pageSize.value)));
const pagedRuns = computed(() => {
  const start = pageIndex.value * pageSize.value;
  return filteredRuns.value.slice(start, start + pageSize.value);
});
const workRangeLabel = computed(() => {
  if (filteredRuns.value.length === 0) return hasFilters.value ? '0 matching tasks' : '0 tasks';
  const start = pageIndex.value * pageSize.value + 1;
  const end = Math.min(start + pagedRuns.value.length - 1, filteredRuns.value.length);
  return hasFilters.value
    ? `Showing ${start}–${end} of ${filteredRuns.value.length} matching tasks`
    : `Showing ${start}–${end} of ${filteredRuns.value.length} tasks`;
});

watch([filter, search], () => {
  pageIndex.value = 0;
});
watch(pageSize, () => {
  pageIndex.value = 0;
});
watch(() => filteredRuns.value.length, length => {
  const lastPage = Math.max(0, Math.ceil(length / pageSize.value) - 1);
  if (pageIndex.value > lastPage) pageIndex.value = lastPage;
});

async function loadRuns() {
  if (!repositoryId.value) return;
  const requestedRepo = repositoryId.value;
  const seq = ++runsSeq;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  loading.value = true;
  error.value = '';
  try {
    const limit = 200;
    const first = await api.listRuns(requestedRepo, { limit, offset: 0, signal: controller.signal });
    const collected = [...first.runs];
    const total = first.pagination?.total ?? collected.length;
    let nextOffset = first.pagination?.nextOffset ?? null;
    let pagesFetched = 1;
    // The Work table filters/searches and paginates in the browser so search
    // covers every task, not only the visible server page.
    while (nextOffset !== null && collected.length < total && pagesFetched < 25) {
      const next = await api.listRuns(requestedRepo, { limit, offset: nextOffset, signal: controller.signal });
      if (next.runs.length === 0) break;
      collected.push(...next.runs);
      nextOffset = next.pagination?.nextOffset ?? null;
      pagesFetched += 1;
      if (!next.pagination || next.runs.length < limit) break;
    }
    if (seq !== runsSeq || repositoryId.value !== requestedRepo) return;
    runs.value = collected;
    runsTotal.value = Math.max(total, collected.length);
    pageIndex.value = 0;
    loadedRepositoryId.value = requestedRepo;
  } catch (err) {
    if (seq === runsSeq && repositoryId.value === requestedRepo) error.value = errorMessage(err);
  } finally {
    if (controller === activeController) activeController = null;
    if (seq === runsSeq) loading.value = false;
  }
}

async function initialize() {
  const seq = ++reposSeq;
  error.value = '';
  try {
    const result = await api.listRepositories();
    if (seq !== reposSeq) return;
    setSessionRepositories(result.repositories);
    if (!repositoryId.value && result.repositories.length > 0) {
      const first = result.repositories[0].repositoryId;
      selectSessionRepository(first);
      loadedRepositoryId.value = first;
      await router.replace({ name: 'project', params: { repositoryId: first } });
    } else if (repositoryId.value) {
      selectSessionRepository(repositoryId.value);
      loadedRepositoryId.value = '';
    }
    await loadRuns();
  } catch (err) {
    if (seq === reposSeq) error.value = errorMessage(err);
  }
}

function clearFilters() {
  filter.value = 'all';
  search.value = '';
  pageIndex.value = 0;
}

onMounted(initialize);

watch(() => route.params.repositoryId, value => {
  const routeId = typeof value === 'string' ? value : '';
  if (!routeId || routeId === loadedRepositoryId.value) return;
  selectSessionRepository(routeId);
  runs.value = [];
  runsTotal.value = 0;
  pageIndex.value = 0;
  loadedRepositoryId.value = '';
  loadRuns();
});

onBeforeUnmount(() => {
  runsSeq += 1;
  reposSeq += 1;
  activeController?.abort();
  activeController = null;
});
</script>

<template>
  <div class="page work-page">
    <header class="page-header work-heading">
      <div>
        <p class="eyebrow">Project work</p>
        <h1>Work</h1>
        <p class="lead">Tasks needing attention and active work come first. Select a row to inspect its evidence or next action.</p>
      </div>
      <RouterLink class="button primary" :to="newTaskTarget">New task</RouterLink>
    </header>

    <div class="work-controls">
      <div class="filter-row" role="group" aria-label="Filter work">
        <button type="button" class="filter-button" :aria-pressed="filter === 'all'" @click="filter = 'all'">All</button>
        <button type="button" class="filter-button" :aria-pressed="filter === 'attention'" @click="filter = 'attention'">Needs attention</button>
        <button type="button" class="filter-button" :aria-pressed="filter === 'running'" @click="filter = 'running'">Running</button>
        <button type="button" class="filter-button" :aria-pressed="filter === 'review'" @click="filter = 'review'">Ready for review</button>
      </div>
      <div class="work-search-actions">
        <div class="search-field">
          <label for="work-search">Search work</label>
          <input id="work-search" v-model="search" type="search" placeholder="Search work…" />
        </div>
        <button type="button" class="button" :disabled="loading" title="Refresh work" @click="loadRuns">
          {{ loading ? 'Refreshing…' : 'Refresh' }}
        </button>
      </div>
    </div>

    <div v-if="error" class="notice error" role="alert">
      <strong>We couldn’t load your work.</strong>
      <span>Your tasks are unchanged. Check the connection and try again.</span>
      <span class="subtle">Details: {{ error }}</span>
      <button type="button" class="button" @click="loadRuns">Try again</button>
    </div>

    <div v-if="loading" class="card" role="status" aria-live="polite">
      <p>Loading work…</p>
      <div class="skeleton-lines" aria-hidden="true"><span></span><span></span><span></span></div>
    </div>

    <template v-else-if="!error">
      <section v-if="runs.length === 0" class="card empty-state" aria-live="polite">
        <h2>No tasks yet</h2>
        <p class="subtle">Describe a scoped change and start your first task.</p>
        <RouterLink class="button primary" :to="newTaskTarget">New task</RouterLink>
      </section>

      <section v-else-if="filteredRuns.length === 0" class="card empty-state" aria-live="polite">
        <h2>No tasks match these filters</h2>
        <p class="subtle">Try a different filter or clear your search.</p>
        <button type="button" class="button" @click="clearFilters">Clear filters</button>
      </section>

      <template v-else>
        <div class="work-list-labels" aria-hidden="true"><span>Task</span><span>State</span><span>Next action</span><span></span></div>
        <ul class="work-run-list">
          <li v-for="run in pagedRuns" :key="run.id" class="work-run-row">
            <div class="task-cell">
              <RouterLink class="task-title-link" :to="{ name: 'run-review', params: { repositoryId: run.repositoryId, runId: run.id } }">
                {{ runTitle(run) }}
              </RouterLink>
              <span class="subtle">Attempt {{ run.attempt }} · run #{{ run.id }} · {{ run.runner.id }}@{{ run.runner.version || 'unknown' }}</span>
            </div>
            <div class="state-cell">
              <StatusBadge :status="run.status" />
              <span class="state-label">{{ statusLabel(run) }}</span>
            </div>
            <div class="next-cell">{{ nextAction(run) }}</div>
            <RouterLink class="button small" :to="{ name: 'run-review', params: { repositoryId: run.repositoryId, runId: run.id } }">
              {{ nextAction(run) }}
            </RouterLink>
          </li>
        </ul>
      </template>

      <div class="work-footer">
        <div class="work-footer-summary">
          <span class="subtle">{{ workRangeLabel }}</span>
          <label class="activity-page-size" for="work-page-size">
            Rows per page
            <select id="work-page-size" v-model.number="pageSize" :disabled="loading">
              <option v-for="size in WORK_PAGE_SIZE_OPTIONS" :key="size" :value="size">{{ size }}</option>
            </select>
          </label>
        </div>
        <div v-if="filteredRuns.length > 0" class="pagination-controls">
          <button type="button" class="button" :disabled="pageIndex === 0" @click="pageIndex -= 1">← Previous</button>
          <span class="page-indicator" aria-live="polite">Page {{ pageIndex + 1 }} of {{ pageCount }}</span>
          <button type="button" class="button" :disabled="pageIndex >= pageCount - 1" @click="pageIndex += 1">Next →</button>
        </div>
      </div>
      <p v-if="runsTotal > runs.length" class="subtle work-load-note">
        Loaded the {{ runs.length }} most recent of {{ runsTotal }} tasks. Search and filters cover only the loaded tasks.
      </p>
      <div class="work-footer-links">
        <span class="work-secondary">
          <RouterLink :to="planningTarget">Planning</RouterLink>
          <span aria-hidden="true">·</span>
          <RouterLink :to="settingsTarget">Project settings</RouterLink>
        </span>
      </div>
    </template>
  </div>
</template>
