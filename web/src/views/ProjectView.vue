<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, getPortalKey, setPortalKey } from '../api';
import type {
  ExternalPullRequest,
  RepositorySettings,
  RunSummary,
  TaskContract
} from '../types';
import IssueImportPanel from '../components/IssueImportPanel.vue';
import RunnerPicker from '../components/RunnerPicker.vue';
import RunnerSettings from '../components/RunnerSettings.vue';
import StatusBadge from '../components/StatusBadge.vue';

const route = useRoute();
const router = useRouter();

const portalKey = ref(getPortalKey());
const repositories = ref<RepositorySettings[]>([]);
const selectedRepoId = ref(typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '');
const loading = ref(false);
const error = ref('');
const message = ref('');
const savingSettings = ref(false);
const preparedTask = ref<TaskContract | null>(null);
const runnerChoice = ref('');
const launching = ref(false);
const runs = ref<RunSummary[]>([]);
const loadingRuns = ref(false);
const verifiedRepository = ref<Record<string, unknown> | null>(null);
const allowedBaseText = ref('');
const savingPolicy = ref(false);
const prNumber = ref('');
const inspectedPr = ref<ExternalPullRequest | null>(null);
const inspectingPr = ref(false);

const selectedRepo = computed(() => repositories.value.find(repo => repo.repositoryId === selectedRepoId.value) || null);

function errorMessage(err: unknown) {
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

async function loadRepositories() {
  if (!getPortalKey()) return;
  loading.value = true;
  error.value = '';
  try {
    const result = await api.listRepositories();
    repositories.value = result.repositories;
    if (!selectedRepoId.value && repositories.value.length > 0) {
      selectedRepoId.value = repositories.value[0].repositoryId;
    }
    const repo = selectedRepo.value;
    if (repo) {
      allowedBaseText.value = repo.publicationPolicy.allowedBaseBranches.join(', ');
    }
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    loading.value = false;
  }
}

async function selectRepo(repositoryId: string) {
  selectedRepoId.value = repositoryId;
  router.replace({ name: 'project', params: { repositoryId } });
  const repo = selectedRepo.value;
  allowedBaseText.value = repo?.publicationPolicy.allowedBaseBranches.join(', ') || '';
  preparedTask.value = null;
  runnerChoice.value = '';
  verifiedRepository.value = null;
  inspectedPr.value = null;
  await loadRuns();
}

async function loadRuns() {
  if (!selectedRepoId.value || !getPortalKey()) return;
  loadingRuns.value = true;
  try {
    const result = await api.listRuns(selectedRepoId.value, { limit: 50 });
    runs.value = result.runs;
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    loadingRuns.value = false;
  }
}

function signIn() {
  setPortalKey(portalKey.value);
  loadRepositories().then(() => loadRuns());
}

function signOut() {
  setPortalKey('');
  portalKey.value = '';
  repositories.value = [];
  runs.value = [];
  preparedTask.value = null;
}

async function saveRunnerSettings(payload: { enabledRunners: string[]; defaultRunner: string }) {
  if (!selectedRepoId.value) return;
  savingSettings.value = true;
  error.value = '';
  message.value = '';
  try {
    const result = await api.updateRunnerSettings(selectedRepoId.value, payload);
    const index = repositories.value.findIndex(repo => repo.repositoryId === selectedRepoId.value);
    if (index >= 0) repositories.value[index] = result.settings;
    message.value = 'Runner settings saved. Changes affect future runs only.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingSettings.value = false;
  }
}

async function savePublicationPolicy() {
  if (!selectedRepoId.value) return;
  savingPolicy.value = true;
  error.value = '';
  message.value = '';
  try {
    const branches = allowedBaseText.value.split(',').map(item => item.trim()).filter(Boolean);
    const result = await api.updatePublicationSettings(selectedRepoId.value, { allowedBaseBranches: branches });
    const repo = selectedRepo.value;
    if (repo) repo.publicationPolicy = result.settings;
    message.value = 'Publishing settings saved.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingPolicy.value = false;
  }
}

async function verifyRepository() {
  if (!selectedRepoId.value) return;
  error.value = '';
  try {
    const result = await api.verifyRepository(selectedRepoId.value);
    verifiedRepository.value = result.repository;
    message.value = 'GitHub repository identity and permissions verified.';
  } catch (err) {
    error.value = errorMessage(err);
  }
}

async function launch() {
  if (!preparedTask.value || !selectedRepoId.value) return;
  launching.value = true;
  error.value = '';
  message.value = '';
  try {
    const body = {
      task: preparedTask.value,
      ...(runnerChoice.value ? { runnerSelection: { runnerId: runnerChoice.value } } : {})
    };
    const result = await api.launchRun(body);
    message.value = `Queued run #${result.run.id} with ${result.run.runner.id} (${result.run.runner.selectionSource === 'manual_override' ? 'manual selection' : 'repo default'}).`;
    await loadRuns();
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    launching.value = false;
  }
}

async function inspectPr() {
  if (!selectedRepoId.value || !prNumber.value) return;
  inspectingPr.value = true;
  error.value = '';
  inspectedPr.value = null;
  try {
    const result = await api.inspectPullRequest(selectedRepoId.value, Number(prNumber.value));
    inspectedPr.value = result.pullRequest;
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    inspectingPr.value = false;
  }
}

onMounted(async () => {
  if (portalKey.value) {
    await loadRepositories();
    await loadRuns();
  }
});

watch(selectedRepoId, () => {
  const repo = selectedRepo.value;
  if (repo) allowedBaseText.value = repo.publicationPolicy.allowedBaseBranches.join(', ');
});
</script>

<template>
  <div class="page project-page">
    <header class="page-header">
      <p class="eyebrow">Operator workspace</p>
      <h1>Connected project</h1>
      <p class="lead">Import or create a task, pick a runner, start a run, and inspect review evidence before publishing a draft PR.</p>
    </header>

    <section v-if="!getPortalKey()" class="card auth-card">
      <h2>Sign in with portal key</h2>
      <p class="subtle">The operator API requires the server-side <code>PORTAL_SECRET</code>. It is stored only in this browser tab's session storage.</p>
      <form class="field-row" @submit.prevent="signIn">
        <label for="portal-key">Portal key</label>
        <input id="portal-key" v-model="portalKey" type="password" autocomplete="off" />
        <button type="submit" class="button primary">Sign in</button>
      </form>
    </section>

    <template v-else>
      <div class="toolbar">
        <label for="repo-select">Repository</label>
        <select id="repo-select" :value="selectedRepoId" @change="selectRepo(($event.target as HTMLSelectElement).value)">
          <option v-for="repo in repositories" :key="repo.repositoryId" :value="repo.repositoryId">{{ repo.repositoryId }}</option>
        </select>
        <button type="button" class="button" @click="loadRepositories">Refresh</button>
        <button type="button" class="button" @click="signOut">Sign out</button>
      </div>

      <div v-if="loading" class="state-panel" role="status">Loading repositories…</div>
      <div v-if="error" class="notice blocked-notice" role="alert">{{ error }}</div>
      <div v-if="message" class="notice success-note" role="status">{{ message }}</div>

      <template v-if="selectedRepo">
        <section class="card">
          <div class="section-head">
            <div>
              <h2>{{ selectedRepo.repositoryId }}</h2>
              <p class="subtle">
                GitHub connection:
                <strong>{{ selectedRepo.githubConfigured ? 'configured for this repository' : 'not configured' }}</strong>
              </p>
            </div>
            <button type="button" class="button" @click="verifyRepository">Verify GitHub repository</button>
          </div>
          <div v-if="verifiedRepository" class="preview-box" role="status">
            <strong>{{ verifiedRepository.fullName }}</strong> · push: {{ (verifiedRepository.permissions as any)?.push ? 'yes' : 'no' }} · private: {{ verifiedRepository.private ? 'yes' : 'no' }}
          </div>
        </section>

        <div class="two-panel-grid">
          <RunnerSettings :settings="selectedRepo" :saving="savingSettings" @save="saveRunnerSettings" />

          <section class="card" aria-labelledby="publication-settings-heading">
            <h3 id="publication-settings-heading">Draft PR publishing settings</h3>
            <p class="subtle">Allowed base branches for draft PR publication. Protected branches (main, master, develop) are rejected; merging is always manual.</p>
            <div class="field-row">
              <label for="allowed-bases">Allowed base branches (comma separated)</label>
              <input id="allowed-bases" v-model="allowedBaseText" placeholder="feature/phase-10" />
            </div>
            <p v-if="selectedRepo.publicationPolicy.allowedBaseBranches.length === 0" class="empty-note">No allowed base branches configured yet. Publication is disabled until configured.</p>
            <button type="button" class="button primary" :disabled="savingPolicy" @click="savePublicationPolicy">
              {{ savingPolicy ? 'Saving…' : 'Save publishing settings' }}
            </button>
          </section>
        </div>

        <div class="two-panel-grid">
          <IssueImportPanel :repository-id="selectedRepo.repositoryId" :busy="launching" @task-ready="preparedTask = $event" />

          <section class="card" aria-labelledby="launch-heading">
            <h3 id="launch-heading">Launch run</h3>
            <p v-if="!preparedTask" class="empty-note">Prepare a task or import an issue first.</p>
            <template v-else>
              <div class="preview-box">
                <p><strong>{{ preparedTask.issueSnapshot?.title || preparedTask.taskReference }}</strong></p>
                <p class="subtle">{{ preparedTask.repositoryId }} · base <code>{{ preparedTask.baseCommit }}</code> · {{ preparedTask.acceptanceCriteria.length }} acceptance criteria</p>
                <p v-if="preparedTask.issueReference" class="subtle">Linked issue: {{ preparedTask.issueReference }}</p>
                <p v-else class="subtle">Internal task — no GitHub issue.</p>
              </div>
              <RunnerPicker
                v-model="runnerChoice"
                :runners="selectedRepo.runners"
                :default-runner="selectedRepo.defaultRunner"
                :disabled="launching"
              />
              <button type="button" class="button primary large" :disabled="launching || !selectedRepo.defaultRunner" @click="launch">
                {{ launching ? 'Queueing…' : 'Queue run' }}
              </button>
            </template>
          </section>
        </div>

        <section class="card" aria-labelledby="runs-heading">
          <div class="section-head">
            <h2 id="runs-heading">Runs</h2>
            <button type="button" class="button" @click="loadRuns">Reload runs</button>
          </div>
          <p v-if="loadingRuns" role="status">Loading runs…</p>
          <p v-else-if="runs.length === 0" class="empty-note">No runs recorded for this repository yet. Prepare a task and queue one above.</p>
          <ul v-else class="run-list">
            <li v-for="run in runs" :key="run.id" class="run-row">
              <div>
                <RouterLink :to="{ name: 'run-review', params: { repositoryId: selectedRepo.repositoryId, runId: run.id } }">
                  <strong>Run #{{ run.id }}</strong> · {{ run.taskContract.issueSnapshot?.title || run.taskRef }}
                </RouterLink>
                <p class="subtle">Attempt {{ run.attempt }} · {{ run.runner.id }}@{{ run.runner.version }} · {{ run.runner.selectionSource === 'manual_override' ? 'manual selection' : 'repo default' }}</p>
              </div>
              <StatusBadge :status="run.status" />
            </li>
          </ul>
        </section>

        <section class="card" aria-labelledby="external-pr-heading">
          <h3 id="external-pr-heading">Inspect an external pull request</h3>
          <p class="subtle">Inspect a PR created by a developer or another agent. Missing check evidence is labeled unknown.</p>
          <form class="inline-form" @submit.prevent="inspectPr">
            <label for="pr-number">PR number</label>
            <input id="pr-number" v-model="prNumber" inputmode="numeric" placeholder="500" />
            <button type="submit" class="button" :disabled="inspectingPr || !prNumber">Inspect PR</button>
          </form>
          <div v-if="inspectedPr" class="preview-box">
            <h4><a :href="inspectedPr.url" target="_blank" rel="noopener noreferrer">{{ inspectedPr.title }}</a> (#{{ inspectedPr.number }})</h4>
            <p>Head commit: <code>{{ inspectedPr.headSha }}</code> · {{ inspectedPr.headBranch }} → {{ inspectedPr.baseBranch }}</p>
            <p>Evidence: <strong>{{ inspectedPr.evidence }}</strong> ({{ inspectedPr.checks.hasEvidence ? 'existing checks' : 'no check evidence found — unknown' }})</p>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
