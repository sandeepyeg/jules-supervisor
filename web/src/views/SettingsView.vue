<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError } from '../api';
import { setSessionRepositories, selectSessionRepository } from '../session';
import type { RepositorySettings } from '../types';
import RunnerSettings from '../components/RunnerSettings.vue';

const route = useRoute();
const repositoryId = computed(() => String(route.params.repositoryId || ''));
const repository = ref<RepositorySettings | null>(null);
const allowedBaseText = ref('');
const loading = ref(false);
const error = ref('');
const message = ref('');
const savingRunner = ref(false);
const savingPolicy = ref(false);
const verifying = ref(false);
const verifiedRepository = ref<Record<string, unknown> | null>(null);
let loadSeq = 0;

function errorMessage(err: unknown) {
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

async function loadSettings() {
  if (!repositoryId.value) return;
  const seq = ++loadSeq;
  loading.value = true;
  error.value = '';
  try {
    const result = await api.listRepositories();
    if (seq !== loadSeq) return;
    setSessionRepositories(result.repositories);
    const found = result.repositories.find(repo => repo.repositoryId === repositoryId.value) || null;
    repository.value = found;
    selectSessionRepository(repositoryId.value);
    allowedBaseText.value = found?.publicationPolicy.allowedBaseBranches.join(', ') || '';
    if (!found) error.value = `Project ${repositoryId.value} is not configured on this server.`;
  } catch (err) {
    if (seq === loadSeq) error.value = errorMessage(err);
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

async function saveRunnerSettings(payload: { enabledRunners: string[]; defaultRunner: string }) {
  if (!repository.value) return;
  savingRunner.value = true;
  error.value = '';
  message.value = '';
  try {
    const result = await api.updateRunnerSettings(repository.value.repositoryId, payload);
    repository.value = result.settings;
    message.value = 'Runner settings saved. Changes affect future runs only.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingRunner.value = false;
  }
}

async function savePublicationPolicy() {
  if (!repository.value) return;
  savingPolicy.value = true;
  error.value = '';
  message.value = '';
  try {
    const branches = allowedBaseText.value.split(',').map(item => item.trim()).filter(Boolean);
    const result = await api.updatePublicationSettings(repository.value.repositoryId, { allowedBaseBranches: branches });
    repository.value = { ...repository.value, publicationPolicy: result.settings };
    allowedBaseText.value = result.settings.allowedBaseBranches.join(', ');
    message.value = 'Publishing target saved for future runs.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingPolicy.value = false;
  }
}

async function verifyRepository() {
  if (!repository.value) return;
  verifying.value = true;
  error.value = '';
  try {
    const result = await api.verifyRepository(repository.value.repositoryId);
    verifiedRepository.value = result.repository;
    message.value = 'Repository identity and permissions verified.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    verifying.value = false;
  }
}

onMounted(loadSettings);
watch(repositoryId, (next, previous) => {
  if (next && next !== previous) {
    verifiedRepository.value = null;
    message.value = '';
    loadSettings();
  }
});
</script>

<template>
  <div class="page settings-page">
    <div class="back-row">
      <RouterLink class="back-button" :to="{ name: 'project', params: { repositoryId } }"><span aria-hidden="true">←</span> Back to Work</RouterLink>
    </div>
    <header class="page-header">
      <p class="eyebrow">Project configuration</p>
      <h1>Project settings</h1>
      <p class="lead">Connection, default agent, checks and draft-publication target for {{ repositoryId }}.</p>
    </header>

    <div v-if="loading" role="status" class="card">Loading project settings…</div>
    <div v-if="error" class="notice error" role="alert">
      <strong>{{ error }}</strong>
      <button type="button" class="button" @click="loadSettings">Try again</button>
    </div>
    <div v-if="message" class="success-note" role="status">{{ message }}</div>

    <template v-if="repository">
      <div class="settings-grid">
        <section class="card" aria-labelledby="connection-heading">
          <h2 id="connection-heading">Repository connection</h2>
          <p class="subtle">{{ repository.githubConfigured ? 'Configured on the server; verify identity and permissions.' : 'Server-side GitHub configuration is missing or does not match this project.' }}</p>
          <button type="button" class="button" :disabled="verifying" @click="verifyRepository">
            {{ verifying ? 'Verifying…' : repository.githubConfigured ? 'Verify repository connection' : 'Retry server configuration' }}
          </button>
          <div v-if="verifiedRepository" class="preview-box" role="status">
            <strong>{{ verifiedRepository.fullName }}</strong>
            <span> · push: {{ (verifiedRepository.permissions as any)?.push ? 'yes' : 'no' }}</span>
          </div>
        </section>

        <RunnerSettings :settings="repository" :saving="savingRunner" @save="saveRunnerSettings" />

        <section class="card" aria-labelledby="publication-settings-heading">
          <h2 id="publication-settings-heading">Publishing target</h2>
          <p class="subtle">Only allowed non-protected branches can receive draft PRs. main, master and develop are rejected. Merging remains manual.</p>
          <div class="field-row">
            <label for="allowed-bases">Allowed target branch</label>
            <input id="allowed-bases" v-model="allowedBaseText" placeholder="feature/phase-10" />
            <p class="subtle">Example: feature/phase-10 (dedicated phase or feature branch).</p>
          </div>
          <button type="button" class="button primary" :disabled="savingPolicy" @click="savePublicationPolicy">
            {{ savingPolicy ? 'Saving…' : 'Save target branch' }}
          </button>
        </section>

        <section class="card" aria-labelledby="checks-info-heading">
          <h2 id="checks-info-heading">Checks</h2>
          <p class="subtle">Checks run independently after the agent finishes: ordinary tests and the API contract.</p>
          <details>
            <summary>Diagnostics (technical)</summary>
            <pre class="log-output">Project: {{ repository.repositoryId }}
GitHub configured: {{ repository.githubConfigured ? 'yes' : 'no' }}
Default runner: {{ repository.defaultRunner || 'not configured' }}</pre>
          </details>
        </section>
      </div>
    </template>
  </div>
</template>
