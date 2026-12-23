<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError } from '../api';
import { setSessionRepositories, selectSessionRepository } from '../session';
import type { RepositoryDefaults, RepositoryMemoryEntry, RepositorySettings, RoutingSettings } from '../types';
import RunnerSettings from '../components/RunnerSettings.vue';

const route = useRoute();
const repositoryId = computed(() => String(route.params.repositoryId || ''));
const repository = ref<RepositorySettings | null>(null);
const repositoryDefaults = ref<RepositoryDefaults | null>(null);
const allowedBaseText = ref('');
const loading = ref(false);
const error = ref('');
const message = ref('');
const savingRunner = ref(false);
const savingPolicy = ref(false);
const savingRouting = ref(false);
const verifying = ref(false);
const verifiedRepository = ref<Record<string, unknown> | null>(null);
const routingMode = ref<'off' | 'recommend' | 'automatic'>('off');
const routingFallbackEnabled = ref(false);
const routingRequireApproval = ref(true);
const routingMaxAttempts = ref(2);
const routingMaxCost = ref('');
const routingAllowedReasons = ref('timeout, process_error, provider_error, rate_limit, provider_auth, runner_unavailable');
const routingVersion = ref(1);
const routingPreferredOrder = ref<string[]>([]);
const routingRules = ref<Array<{ runnerId: string; when: Record<string, unknown> }>>([]);
const routingDeniedRunners = ref<string[]>([]);
const routingShareContext = ref<string[]>([]);
const memoryEntries = ref<RepositoryMemoryEntry[]>([]);
const memoryKind = ref<'convention' | 'pitfall'>('convention');
const memoryContent = ref('');
const savingMemory = ref(false);
const settingsTabs = [
  { id: 'general', label: 'General' },
  { id: 'runners', label: 'Runners' },
  { id: 'routing', label: 'Model routing' },
  { id: 'memory', label: 'Memory' }
] as const;
type SettingsTabId = (typeof settingsTabs)[number]['id'];
const activeTab = ref<SettingsTabId>('general');
let loadSeq = 0;

function cycleSettingsTab(current: SettingsTabId, direction: 1 | -1) {
  const index = settingsTabs.findIndex(tab => tab.id === current);
  const nextIndex = (index + direction + settingsTabs.length) % settingsTabs.length;
  activeTab.value = settingsTabs[nextIndex].id;
  const next = settingsTabs[nextIndex];
  requestAnimationFrame(() => {
    document.getElementById(`settings-tab-${next.id}`)?.focus();
  });
}

function applyRoutingSettings(settings: RoutingSettings | null | undefined) {
  routingMode.value = settings?.mode || 'off';
  routingVersion.value = settings?.version || settings?.policy?.version || 1;
  const fallback = settings?.policy?.fallback;
  routingPreferredOrder.value = [...(settings?.policy?.preferredOrder || [])];
  routingRules.value = (settings?.policy?.rules || []).map(rule => ({ ...rule }));
  routingFallbackEnabled.value = fallback?.enabled ?? false;
  routingRequireApproval.value = fallback?.requireApproval ?? true;
  routingMaxAttempts.value = fallback?.maxAttemptsPerTask ?? 2;
  routingMaxCost.value = fallback?.maxCostUsdPerTask === null || fallback?.maxCostUsdPerTask === undefined
    ? ''
    : String(fallback.maxCostUsdPerTask);
  routingAllowedReasons.value = (fallback?.allowedFailureReasons?.length
    ? fallback.allowedFailureReasons
    : ['timeout', 'process_error', 'provider_error', 'rate_limit', 'provider_auth', 'runner_unavailable']).join(', ');
  routingDeniedRunners.value = [...(fallback?.deniedRunners || [])];
  routingShareContext.value = [...(fallback?.shareContext || [])];
}

function errorMessage(err: unknown) {
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

async function loadSettings() {
  if (!repositoryId.value) return;
  const seq = ++loadSeq;
  loading.value = true;
  error.value = '';
  try {
    const [result, routing, memory, defaults] = await Promise.all([
      api.listRepositories(),
      api.getRoutingSettings(repositoryId.value).catch(() => null),
      api.getRepositoryMemory(repositoryId.value).catch(() => null),
      api.getRepositoryDefaults(repositoryId.value).catch(() => null)
    ]);
    if (seq !== loadSeq) return;
    setSessionRepositories(result.repositories);
    const found = result.repositories.find(repo => repo.repositoryId === repositoryId.value) || null;
    repository.value = found;
    repositoryDefaults.value = defaults?.defaults || null;
    selectSessionRepository(repositoryId.value);
    allowedBaseText.value = found?.publicationPolicy.allowedBaseBranches.join(', ') || '';
    applyRoutingSettings(routing?.settings || null);
    memoryEntries.value = memory?.entries || [];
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

async function saveRoutingSettings() {
  if (!repository.value) return;
  savingRouting.value = true;
  error.value = '';
  message.value = '';
  try {
    const maxCostText = routingMaxCost.value.trim();
    const maxCost = maxCostText === '' ? null : Number(maxCostText);
    const allowedFailureReasons = routingAllowedReasons.value.split(',').map(item => item.trim()).filter(Boolean);
    const maxAttempts = Number(routingMaxAttempts.value);
    const result = await api.updateRoutingSettings(repository.value.repositoryId, {
      mode: routingMode.value,
      policy: {
        version: routingVersion.value || 1,
        preferredOrder: routingPreferredOrder.value,
        rules: routingRules.value,
        fallback: {
          enabled: routingFallbackEnabled.value,
          requireApproval: routingRequireApproval.value,
          maxAttemptsPerTask: Number.isInteger(maxAttempts) && maxAttempts >= 1 ? maxAttempts : 2,
          maxCostUsdPerTask: maxCost === null || !Number.isFinite(maxCost) || maxCost < 0 ? null : maxCost,
          allowedFailureReasons,
          deniedRunners: routingDeniedRunners.value,
          shareContext: routingShareContext.value
        }
      }
    });
    applyRoutingSettings(result.settings);
    message.value = 'Model routing settings saved for future runs. Manual runner selection remains authoritative.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingRouting.value = false;
  }
}

async function addMemoryEntry() {
  if (!repository.value) return;
  const content = memoryContent.value.trim();
  if (!content) {
    error.value = 'Enter a repository convention or pitfall note first.';
    return;
  }
  savingMemory.value = true;
  error.value = '';
  message.value = '';
  try {
    const result = await api.addRepositoryMemory(repository.value.repositoryId, {
      kind: memoryKind.value,
      content
    });
    memoryEntries.value = [result.entry, ...memoryEntries.value.filter(item => item.id !== result.entry.id)];
    memoryContent.value = '';
    message.value = 'Repository memory note added.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingMemory.value = false;
  }
}

async function removeMemoryEntry(entry: RepositoryMemoryEntry) {
  if (!repository.value) return;
  savingMemory.value = true;
  error.value = '';
  message.value = '';
  try {
    await api.deleteRepositoryMemory(repository.value.repositoryId, entry.id);
    memoryEntries.value = memoryEntries.value.filter(item => item.id !== entry.id);
    message.value = 'Repository memory note removed.';
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    savingMemory.value = false;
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
    <header class="page-header with-actions">
      <div>
        <p class="eyebrow">Project configuration</p>
        <h1>Project settings</h1>
        <p class="lead">Connection, default agent, checks and draft-publication target for {{ repositoryId }}.</p>
      </div>
      <div class="page-header-actions">
        <RouterLink class="back-button" :to="{ name: 'project', params: { repositoryId } }"><span aria-hidden="true">←</span> Back to Work</RouterLink>
      </div>
    </header>

    <div v-if="loading" role="status" class="card">Loading project settings…</div>
    <div v-if="error" class="notice error" role="alert">
      <strong>{{ error }}</strong>
      <button type="button" class="button" @click="loadSettings">Try again</button>
    </div>
    <div v-if="message" class="success-note" role="status">{{ message }}</div>

    <template v-if="repository">
      <div class="settings-summary-strip" aria-label="Project configuration summary">
        <div class="settings-summary-item"><span>Repository</span><strong>{{ repository.repositoryId }}</strong></div>
        <div class="settings-summary-item"><span>GitHub</span><strong>{{ repository.githubConfigured ? 'Configured' : 'Missing' }}</strong></div>
        <div class="settings-summary-item"><span>Default runner</span><strong>{{ repository.defaultRunner || 'Not set' }}</strong></div>
        <div class="settings-summary-item"><span>Publish target</span><strong>{{ repository.publicationPolicy.allowedBaseBranches.join(', ') || 'Not set' }}</strong></div>
        <div class="settings-summary-item"><span>Model routing</span><strong>{{ routingMode }}</strong></div>
      </div>
      <div class="settings-tabbar" role="tablist" aria-label="Project settings sections">
        <button
          v-for="tab in settingsTabs"
          :id="`settings-tab-${tab.id}`"
          :key="tab.id"
          type="button"
          role="tab"
          class="settings-tab"
          :aria-selected="activeTab === tab.id"
          :tabindex="activeTab === tab.id ? 0 : -1"
          :aria-controls="`settings-panel-${tab.id}`"
          @click="activeTab = tab.id"
          @keydown.right.prevent="cycleSettingsTab(tab.id, 1)"
          @keydown.left.prevent="cycleSettingsTab(tab.id, -1)"
        >
          {{ tab.label }}
        </button>
      </div>

      <div
        id="settings-panel-general"
        class="settings-panel"
        role="tabpanel"
        aria-labelledby="settings-tab-general"
        :tabindex="activeTab === 'general' ? 0 : -1"
        v-show="activeTab === 'general'"
      >
        <div class="settings-grid">
          <section class="card settings-card" aria-labelledby="connection-heading">
            <div class="settings-card-head">
              <div>
                <h2 id="connection-heading">Repository connection</h2>
                <p class="subtle">{{ repository.githubConfigured ? 'Configured on the server; verify identity and permissions.' : 'Server-side GitHub configuration is missing or does not match this project.' }}</p>
              </div>
              <span class="settings-status-pill" :class="repository.githubConfigured ? 'is-ok' : 'is-warn'">
                {{ repository.githubConfigured ? 'Configured' : 'Missing' }}
              </span>
            </div>
            <div class="settings-status-row">
              <span class="tag">{{ repository.repositoryId }}</span>
              <span class="subtle">Credentials stay on the server</span>
            </div>
            <ul class="settings-fact-list">
              <li><span>Verification</span><strong>Identity, push permission and base refs</strong></li>
              <li><span>Secrets</span><strong>Server-side only, never returned</strong></li>
              <li><span>Merge safety</span><strong>Draft PRs only; humans merge</strong></li>
            </ul>
            <button type="button" class="button" :disabled="verifying" @click="verifyRepository">
              {{ verifying ? 'Verifying…' : repository.githubConfigured ? 'Verify repository connection' : 'Retry server configuration' }}
            </button>
            <div v-if="verifiedRepository" class="preview-box" role="status">
              <strong>{{ verifiedRepository.fullName }}</strong>
              <span> · push: {{ (verifiedRepository.permissions as any)?.push ? 'yes' : 'no' }}</span>
            </div>
          </section>

          <section class="card settings-card" aria-labelledby="publication-settings-heading">
            <div class="settings-card-head">
              <div>
                <h2 id="publication-settings-heading">Publishing target</h2>
                <p class="subtle">Only allowed non-protected branches can receive draft PRs. main, master and develop are rejected. Merging remains manual.</p>
              </div>
            </div>
            <div class="field-row">
              <label for="allowed-bases">Allowed target branch</label>
              <input id="allowed-bases" v-model="allowedBaseText" placeholder="feature/phase-10" />
              <p class="subtle">Example: feature/phase-10 (dedicated phase or feature branch).</p>
            </div>
            <button type="button" class="button primary" :disabled="savingPolicy" @click="savePublicationPolicy">
              {{ savingPolicy ? 'Saving…' : 'Save target branch' }}
            </button>
          </section>
        </div>

        <section class="card settings-card" aria-labelledby="checks-info-heading">
          <div class="settings-card-head">
            <div>
              <h2 id="checks-info-heading">Checks</h2>
              <p class="subtle">Checks run independently after the agent finishes: ordinary tests and the API contract.</p>
            </div>
            <span v-if="repositoryDefaults?.checkProfile" class="tag">
              {{ repositoryDefaults.checkProfile.id }}@{{ repositoryDefaults.checkProfile.version }}
            </span>
          </div>
          <ul v-if="repositoryDefaults?.checkProfile?.checks?.length" class="settings-check-list">
            <li v-for="check in repositoryDefaults.checkProfile.checks" :key="check.checkKey">
              <span><strong>{{ check.checkKey }}</strong> <code>{{ check.type }}</code></span>
              <span class="tag">{{ check.required ? 'Required' : 'Optional' }}</span>
            </li>
          </ul>
          <details>
            <summary>Diagnostics (technical)</summary>
            <pre class="log-output">Project: {{ repository.repositoryId }}
GitHub configured: {{ repository.githubConfigured ? 'yes' : 'no' }}
Default runner: {{ repository.defaultRunner || 'not configured' }}</pre>
          </details>
        </section>
      </div>

      <div
        id="settings-panel-runners"
        class="settings-panel"
        role="tabpanel"
        aria-labelledby="settings-tab-runners"
        :tabindex="activeTab === 'runners' ? 0 : -1"
        v-show="activeTab === 'runners'"
      >
        <RunnerSettings :settings="repository" :saving="savingRunner" @save="saveRunnerSettings" />
      </div>

      <div
        id="settings-panel-routing"
        class="settings-panel"
        role="tabpanel"
        aria-labelledby="settings-tab-routing"
        :tabindex="activeTab === 'routing' ? 0 : -1"
        v-show="activeTab === 'routing'"
      >
        <section class="card settings-card" aria-labelledby="routing-settings-heading">
          <h2 id="routing-settings-heading">Model routing and fallback</h2>
          <p class="subtle">Optional policy for choosing among ready runners. Manual selection stays authoritative; fallback never auto-approves or publishes.</p>
          <div class="field-row">
            <label for="routing-mode">Routing mode</label>
            <select id="routing-mode" v-model="routingMode">
              <option value="off">Off — repository default</option>
              <option value="recommend">Recommend only</option>
              <option value="automatic">Automatic by policy</option>
            </select>
          </div>
          <div class="settings-checks">
            <label class="checkbox-row">
              <input v-model="routingFallbackEnabled" type="checkbox" />
              <span>Allow controlled fallback after approved failure categories</span>
            </label>
            <label class="checkbox-row">
              <input v-model="routingRequireApproval" type="checkbox" :disabled="!routingFallbackEnabled" />
              <span>Require explicit approval for each fallback</span>
            </label>
          </div>
          <div class="field-row two-col">
            <div>
              <label for="routing-max-attempts">Max attempts per task</label>
              <input id="routing-max-attempts" v-model.number="routingMaxAttempts" type="number" min="1" max="20" />
            </div>
            <div>
              <label for="routing-max-cost">Max cost per task (USD, optional)</label>
              <input id="routing-max-cost" v-model="routingMaxCost" type="number" min="0" step="0.01" placeholder="No limit" />
            </div>
          </div>
          <div class="field-row">
            <label for="routing-allowed-reasons">Allowed fallback failure reasons/categories</label>
            <input id="routing-allowed-reasons" v-model="routingAllowedReasons" placeholder="timeout, rate_limit, provider_error" />
            <p class="subtle">Comma-separated. Code-quality failures such as <code>checks_failed</code> should be corrected, not silently sent to another model.</p>
          </div>
          <div class="settings-card-actions">
            <button type="button" class="button primary" :disabled="savingRouting" @click="saveRoutingSettings">
              {{ savingRouting ? 'Saving…' : 'Save routing settings' }}
            </button>
          </div>
        </section>
      </div>

      <div
        id="settings-panel-memory"
        class="settings-panel"
        role="tabpanel"
        aria-labelledby="settings-tab-memory"
        :tabindex="activeTab === 'memory' ? 0 : -1"
        v-show="activeTab === 'memory'"
      >
        <section class="card settings-card" aria-labelledby="memory-heading">
          <h2 id="memory-heading">Repository memory</h2>
          <p class="subtle">Bounded advisory notes from failed checks and verified changes are added to future prompts as untrusted context. Add or remove notes here.</p>
          <div v-if="memoryEntries.length" class="memory-list">
            <article v-for="entry in memoryEntries" :key="entry.id" class="memory-entry">
              <div class="memory-entry-head">
                <span class="tag">{{ entry.kind }}</span>
                <span v-if="entry.sourceRunId" class="subtle">run #{{ entry.sourceRunId }}</span>
                <button type="button" class="link-button memory-remove" :disabled="savingMemory" @click="removeMemoryEntry(entry)">remove</button>
              </div>
              <p>{{ entry.content }}</p>
            </article>
          </div>
          <p v-else class="empty-note">No repository memory recorded yet.</p>
          <div class="memory-add-row">
            <div class="field-row">
              <label for="memory-kind">Note type</label>
              <select id="memory-kind" v-model="memoryKind">
                <option value="convention">Convention</option>
                <option value="pitfall">Pitfall</option>
              </select>
            </div>
            <div class="field-row memory-content-field">
              <label for="memory-content">Add note</label>
              <input id="memory-content" v-model="memoryContent" placeholder="Example: API fixtures must match the actual form output." />
            </div>
            <button type="button" class="button" :disabled="savingMemory || !memoryContent.trim()" @click="addMemoryEntry">{{ savingMemory ? 'Saving…' : 'Add note' }}</button>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
