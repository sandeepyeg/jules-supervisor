<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '../api';
import type {
  DiffFile,
  DiffManifest,
  RepositorySettings,
  ReviewState,
  RunEvent,
  RunSummary
} from '../types';
import StatusBadge from '../components/StatusBadge.vue';

const route = useRoute();
const router = useRouter();
const repositoryId = computed(() => String(route.params.repositoryId || ''));
const runId = computed(() => Number(route.params.runId));

const run = ref<RunSummary | null>(null);
const events = ref<RunEvent[]>([]);
const review = ref<ReviewState | null>(null);
const settings = ref<RepositorySettings | null>(null);
const diffManifest = ref<DiffManifest | null>(null);
const activeTab = ref<'overview' | 'changes' | 'checks' | 'activity'>('overview');
const selectedFileIndex = ref(0);
const loading = ref(false);
const loadError = ref('');
const diffError = ref('');
const error = ref('');
const message = ref('');
const busyAction = ref('');
const actor = ref('operator');
const approvalPanelOpen = ref(false);
const approvalError = ref('');
const publishPanelOpen = ref(false);
const publishError = ref('');
const headBranch = ref('');
const baseBranch = ref('');
const prTitle = ref('');
const prBody = ref('');
const correctionOpen = ref(false);
const correctedInstructions = ref('');
const correctedRunId = ref<number | null>(null);
const humanResponse = ref('');
const answerError = ref('');
const reconcileNote = ref('');
const fullPatchText = ref('');
const showFullPatch = ref(false);
const fullPatchLoading = ref(false);
const fullPatchError = ref('');

let loadSeq = 0;
let activeController: AbortController | null = null;

const statusLabelMap: Record<string, string> = {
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

const title = computed(() => run.value?.title || run.value?.taskContract.title || run.value?.taskContract.issueSnapshot?.title || run.value?.taskRef || 'Task');
const publication = computed(() => review.value?.publication || null);
const isApproved = computed(() => Boolean(review.value?.approval?.matchesCandidate && review.value?.canPublish));
const isPublished = computed(() => Boolean(publication.value?.prNumber));
const currentStatusLabel = computed(() => {
  if (isPublished.value) return 'Draft PR opened';
  if (isApproved.value) return 'Approved for draft publication';
  return statusLabelMap[run.value?.status || ''] || run.value?.status || '';
});
const statusKey = computed(() => isPublished.value ? 'review_ready' : run.value?.status || 'created');

const selectedFile = computed<DiffFile | null>(() => {
  const files = diffManifest.value?.files || [];
  return files[Math.min(selectedFileIndex.value, Math.max(files.length - 1, 0))] || null;
});

const displayedDiff = computed(() => {
  if (!selectedFile.value || selectedFile.value.binary) return '';
  if (showFullPatch.value && fullPatchText.value) {
    return patchForFile(fullPatchText.value, selectedFile.value.path) || fullPatchText.value;
  }
  return selectedFile.value.previewText || '';
});

const previewNotice = computed(() => {
  const file = selectedFile.value;
  if (!file || !file.previewTruncated) return '';
  const shown = displayedDiff.value.length;
  return showFullPatch.value
    ? `Showing the full patch for ${file.path} (${shown} characters).`
    : `Preview truncated for ${file.path}. Showing ${shown} of ${file.totalChars} characters. Inspect or download the full patch before approving.`;
});

function isAbortError(err: unknown) {
  return err instanceof Error && err.name === 'AbortError';
}

function errorMessage(err: unknown) {
  if (isAbortError(err)) return '';
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

function patchForFile(fullPatch: string, filePath: string) {
  const chunks = String(fullPatch || '').split(/(?=^diff --git )/m).filter(Boolean);
  return chunks.find(chunk => chunk.includes(`a/${filePath} `) || chunk.includes(`b/${filePath}`)) || '';
}

function resetState() {
  loadSeq += 1;
  activeController?.abort();
  activeController = null;
  run.value = null;
  events.value = [];
  review.value = null;
  settings.value = null;
  diffManifest.value = null;
  activeTab.value = 'overview';
  selectedFileIndex.value = 0;
  loading.value = false;
  loadError.value = '';
  diffError.value = '';
  error.value = '';
  message.value = '';
  busyAction.value = '';
  actor.value = 'operator';
  approvalPanelOpen.value = false;
  approvalError.value = '';
  publishPanelOpen.value = false;
  publishError.value = '';
  headBranch.value = '';
  baseBranch.value = '';
  prTitle.value = '';
  prBody.value = '';
  correctionOpen.value = false;
  correctedInstructions.value = '';
  correctedRunId.value = null;
  humanResponse.value = '';
  answerError.value = '';
  reconcileNote.value = '';
  fullPatchText.value = '';
  showFullPatch.value = false;
  fullPatchLoading.value = false;
  fullPatchError.value = '';
}

function isCurrent(repoId: string, id: number) {
  return repositoryId.value === repoId && runId.value === id;
}

function setupFormDefaults(runValue: RunSummary) {
  headBranch.value = `agent-supervisor/run-${runValue.id}`;
  baseBranch.value = settings.value?.publicationPolicy.allowedBaseBranches[0] || '';
  prTitle.value = runValue.title || runValue.taskRef;
  if (!correctedInstructions.value) correctedInstructions.value = runValue.taskContract.instructions || '';
}

async function loadAll() {
  if (!repositoryId.value || !runId.value) return;
  const repoId = repositoryId.value;
  const id = runId.value;
  const seq = ++loadSeq;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  loading.value = true;
  loadError.value = '';
  diffError.value = '';
  try {
    const [runResponse, eventsResponse, settingsResponse, diffResult] = await Promise.all([
      api.getRun(id, repoId, { signal: controller.signal }),
      api.getRunEvents(id, repoId, { limit: 200, signal: controller.signal }),
      api.getRunnerSettings(repoId, { signal: controller.signal }),
      api.getRunDiff(id, repoId, { signal: controller.signal })
        .then(manifest => ({ manifest, error: null as unknown }))
        .catch(diffErr => ({ manifest: null, error: diffErr }))
    ]);
    if (seq !== loadSeq || !isCurrent(repoId, id)) return;
    run.value = runResponse.run;
    review.value = runResponse.review || null;
    events.value = eventsResponse.events;
    settings.value = settingsResponse.settings;
    diffManifest.value = diffResult.manifest;
    selectedFileIndex.value = 0;
    showFullPatch.value = false;
    fullPatchText.value = '';
    if (diffResult.error) {
      if (diffResult.error instanceof ApiError && ['DIFF_ARTIFACT_UNAVAILABLE', 'DIFF_TOO_LARGE'].includes(diffResult.error.code)) {
        diffManifest.value = null;
      } else if (!isAbortError(diffResult.error)) {
        diffError.value = errorMessage(diffResult.error);
      }
    }
    setupFormDefaults(run.value);
  } catch (err) {
    if (seq === loadSeq && isCurrent(repoId, id)) loadError.value = errorMessage(err);
  } finally {
    if (controller === activeController) activeController = null;
    if (seq === loadSeq) loading.value = false;
  }
}

async function runAction(name: string, action: () => Promise<void>) {
  const repoId = repositoryId.value;
  const id = runId.value;
  busyAction.value = name;
  error.value = '';
  message.value = '';
  try {
    await action();
  } catch (err) {
    if (isCurrent(repoId, id)) error.value = errorMessage(err);
  } finally {
    if (isCurrent(repoId, id)) busyAction.value = '';
  }
}

function openTab(tab: 'overview' | 'changes' | 'checks' | 'activity') {
  activeTab.value = tab;
  requestAnimationFrame(() => {
    document.getElementById(`tab-${tab}`)?.focus();
  });
}

function onTabKeydown(event: KeyboardEvent) {
  const tabs: Array<'overview' | 'changes' | 'checks' | 'activity'> = ['overview', 'changes', 'checks', 'activity'];
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const current = tabs.indexOf(activeTab.value);
  let next = current;
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
  if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = tabs.length - 1;
  openTab(tabs[next]);
}

function selectFile(index: number) {
  selectedFileIndex.value = index;
  showFullPatch.value = false;
  fullPatchError.value = '';
}

async function toggleFullPatch() {
  if (showFullPatch.value) {
    showFullPatch.value = false;
    return;
  }
  const file = selectedFile.value;
  if (!file || file.binary) return;
  fullPatchError.value = '';
  if (!fullPatchText.value) {
    fullPatchLoading.value = true;
    try {
      fullPatchText.value = await api.getRunDiffFull(runId.value, repositoryId.value);
    } catch (err) {
      fullPatchError.value = errorMessage(err);
      fullPatchLoading.value = false;
      return;
    }
    fullPatchLoading.value = false;
  }
  showFullPatch.value = true;
}

async function downloadFullPatch() {
  fullPatchError.value = '';
  fullPatchLoading.value = true;
  try {
    const text = fullPatchText.value || await api.getRunDiffFull(runId.value, repositoryId.value);
    fullPatchText.value = text;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `run-${runId.value}-attempt-${run.value?.attempt || 1}-candidate.patch`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.value = 'Downloaded the full candidate patch.';
  } catch (err) {
    fullPatchError.value = errorMessage(err);
  } finally {
    fullPatchLoading.value = false;
  }
}

function approve() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('approve', async () => {
    if (!actor.value.trim()) {
      approvalError.value = 'Enter the reviewer name recorded in audit history.';
      return;
    }
    approvalError.value = '';
    const result = await api.approveRun(id, repoId, actor.value.trim());
    if (!isCurrent(repoId, id)) return;
    approvalPanelOpen.value = false;
    message.value = `Review approved by ${actor.value.trim()}.`;
    await loadAll();
  });
}

function publish() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('publish', async () => {
    if (!headBranch.value.trim() || !baseBranch.value.trim() || !prTitle.value.trim()) {
      publishError.value = 'Head branch, target branch and PR title are required.';
      return;
    }
    publishError.value = '';
    const result = await api.publishRun(id, repoId, {
      actor: actor.value.trim() || 'operator',
      headBranch: headBranch.value.trim(),
      baseBranch: baseBranch.value.trim(),
      title: prTitle.value.trim(),
      body: prBody.value.trim() || undefined
    });
    if (!isCurrent(repoId, id)) return;
    publishPanelOpen.value = false;
    message.value = `Draft PR #${result.publication.prNumber} published against ${result.publication.baseBranch}. Merging remains manual.`;
    await loadAll();
  });
}

function cancelRun() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('cancel', async () => {
    const result = await api.cancelRun(id, repoId);
    if (!isCurrent(repoId, id)) return;
    message.value = result.cancellationRequested ? 'Cancellation requested from worker.' : 'Run cancelled.';
    await loadAll();
  });
}

function reconcile(action: 'retry' | 'fail' | 'cancel') {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction(`reconcile-${action}`, async () => {
    await api.reconcileRun(id, repoId, { actor: actor.value.trim() || 'operator', action, note: reconcileNote.value });
    if (!isCurrent(repoId, id)) return;
    message.value = `Interrupted run reconciled (${action}).`;
    await loadAll();
  });
}

function answerQuestion() {
  const repoId = repositoryId.value;
  const id = runId.value;
  if (!humanResponse.value.trim()) {
    answerError.value = 'Enter an answer before sending.';
    return;
  }
  answerError.value = '';
  return runAction('follow-up', async () => {
    const result = await api.followUpRun(id, repoId, { humanResponse: humanResponse.value.trim(), actor: actor.value.trim() || 'operator' });
    if (!isCurrent(repoId, id)) return;
    message.value = `Recorded follow-up attempt ${result.run.attempt} (run #${result.run.id}).`;
    await loadAll();
  });
}

function createCorrectedAttempt() {
  const repoId = repositoryId.value;
  const id = runId.value;
  if (!run.value || run.value.status !== 'blocked') return;
  return runAction('corrected-attempt', async () => {
    const blocked = run.value!;
    const attempt = Number(blocked.attempt) + 1;
    const result = await api.launchRun({
      task: { ...blocked.taskContract, instructions: correctedInstructions.value.trim() || blocked.taskContract.instructions || '' },
      attempt,
      parentRunId: blocked.id,
      launchKey: `corrected:${blocked.id}:${attempt}`,
      runnerSelection: { runnerId: blocked.runner.id }
    });
    if (!isCurrent(repoId, id)) return;
    correctedRunId.value = result.run.id;
    message.value = `Started corrected attempt ${result.run.attempt} (run #${result.run.id}); blocked run #${blocked.id} remains in history.`;
  });
}

function refreshPublication() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('refresh-publication', async () => {
    await api.getPublication(id, repoId, true);
    if (!isCurrent(repoId, id)) return;
    message.value = 'Refreshed PR status from GitHub.';
    await loadAll();
  });
}

function eventLabel(event: RunEvent) {
  const type = event.type;
  const labels: Record<string, string> = {
    'run.created': 'Run created',
    'run.queued': 'Task queued',
    'run.running': 'Agent started working',
    'run.verifying': 'Independent checks started',
    'run.review_ready': 'Checks completed — ready for human review',
    'run.blocked': 'Attempt needs a correction',
    'run.interrupted': 'Worker stopped — reconciliation required',
    'run.cancelled': 'Run cancelled',
    'run.reconciled': 'Interrupted run reconciled',
    'run.candidate_changed': 'Candidate changed; approval invalidated',
    'runner.result': 'Agent finished',
    'check.result': 'Check result recorded',
    'review.approved': 'Human reviewer approved the candidate',
    'publication.draft_created': 'Draft PR opened'
  };
  return labels[type] || type.replace(/[._]/g, ' ');
}

function checkDetail(check: NonNullable<RunSummary['checks']>[number]) {
  return `${check.checkKey} · ${check.status}`;
}

watch([repositoryId, runId], () => {
  resetState();
  loadAll();
}, { immediate: true });

onBeforeUnmount(() => {
  loadSeq += 1;
  activeController?.abort();
  activeController = null;
});
</script>

<template>
  <div class="page task-detail-page">
    <div class="back-row">
      <RouterLink class="back-button" :to="{ name: 'project', params: { repositoryId } }"><span aria-hidden="true">←</span> Back to Work</RouterLink>
    </div>

    <div v-if="loading" class="card" role="status" aria-live="polite">
      <h1>Loading task…</h1>
      <p class="subtle">Fetching run summary, checks and candidate diff.</p>
    </div>

    <div v-else-if="loadError" class="notice error" role="alert">
      <strong>We couldn’t load this task.</strong>
      <span>Your work is unchanged. Check the connection and try again.</span>
      <span class="subtle">Details: {{ loadError }}</span>
      <button type="button" class="button" @click="loadAll">Try again</button>
    </div>

    <template v-else-if="run">
      <header class="task-header">
        <div>
          <p class="eyebrow">Attempt {{ run.attempt }} · Task <code>{{ run.taskRef }}</code></p>
          <h1>{{ title }}</h1>
          <p class="subtle">{{ run.repositoryId }} · {{ run.runner.id }}@{{ run.runner.version || 'unknown' }} · {{ run.runner.selectionSource === 'manual_override' ? 'manual selection' : 'project default' }}</p>
        </div>
        <StatusBadge :status="statusKey" />
      </header>

      <div v-if="message" class="success-note" role="status">{{ message }}</div>
      <div v-if="error" class="notice error" role="alert">{{ error }}</div>

      <section class="card task-action-strip" aria-label="Next action">
        <div>
          <p class="eyebrow">Next action</p>
          <strong v-if="run.status === 'blocked'">Needs a correction · {{ run.outcomeSummary || 'Checks failed for the current candidate.' }}</strong>
          <strong v-else-if="run.status === 'needs_input'">Needs your answer · {{ run.question || 'The agent asked a question.' }}</strong>
          <strong v-else-if="run.status === 'interrupted'">Worker stopped — confirm before retry.</strong>
          <strong v-else-if="run.status === 'failed'">Attempt failed · {{ run.terminalReason || run.outcomeSummary || 'See details.' }}</strong>
          <strong v-else-if="run.status === 'cancelled'">Run cancelled.</strong>
          <strong v-else-if="isPublished">Draft PR #{{ publication?.prNumber }} opened against {{ publication?.baseBranch }}. Merging remains manual.</strong>
          <strong v-else-if="isApproved">Approved for draft publication · publishing creates one draft PR and does not merge.</strong>
          <strong v-else-if="run.status === 'review_ready'">Ready for review · Checks passed; human approval is still required.</strong>
          <strong v-else-if="run.status === 'verifying'">Checking changes · verification is owned by a worker; no conflicting manual re-run is offered.</strong>
          <strong v-else>Agent working on the approved scope.</strong>
        </div>
        <div class="button-row">
          <template v-if="run.status === 'blocked'">
            <button type="button" class="button primary" @click="correctionOpen = !correctionOpen">{{ correctionOpen ? 'Hide correction form' : 'Create corrected attempt' }}</button>
            <button type="button" class="button" @click="openTab('checks')">View failed check</button>
          </template>
          <template v-else-if="run.status === 'needs_input'">
            <button type="button" class="button primary" @click="openTab('overview')">Answer question</button>
          </template>
          <template v-else-if="run.status === 'interrupted'">
            <button type="button" class="button primary" @click="openTab('overview')">Review recovery</button>
          </template>
          <template v-else-if="isPublished">
            <a v-if="publication?.prUrl" class="button primary" :href="publication.prUrl" target="_blank" rel="noopener noreferrer">Open draft PR ↗</a>
            <button type="button" class="button" :disabled="Boolean(busyAction)" @click="refreshPublication">Refresh PR status</button>
          </template>
          <template v-else-if="run.status === 'review_ready'">
            <button v-if="isApproved" type="button" class="button primary" @click="publishPanelOpen = !publishPanelOpen" :aria-expanded="publishPanelOpen">{{ publishPanelOpen ? 'Hide publication form' : 'Publish draft PR' }}</button>
            <button v-else-if="review?.canApprove" type="button" class="button primary" @click="approvalPanelOpen = !approvalPanelOpen">Approve candidate</button>
            <span v-if="review?.disabledReason && !isApproved" class="subtle">{{ review.disabledReason.message }}</span>
          </template>
          <template v-else-if="['queued', 'running', 'verifying'].includes(run.status)">
            <button type="button" class="button danger" :disabled="Boolean(busyAction)" @click="cancelRun">Cancel run</button>
          </template>
        </div>
      </section>

      <section v-if="correctionOpen && run.status === 'blocked'" class="card action-panel-wide" aria-labelledby="correction-heading">
        <h2 id="correction-heading">Create corrected attempt (attempt {{ run.attempt + 1 }})</h2>
        <p class="subtle">Uses the same task and base revision. This blocked attempt stays in history as the parent run.</p>
        <div class="field-row">
          <label for="corrected-instructions">Corrected instructions</label>
          <textarea id="corrected-instructions" v-model="correctedInstructions" rows="4"></textarea>
        </div>
        <div class="button-row">
          <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="createCorrectedAttempt">{{ busyAction === 'corrected-attempt' ? 'Starting…' : 'Start corrected attempt' }}</button>
          <button type="button" class="button" @click="correctionOpen = false">Cancel</button>
          <RouterLink v-if="correctedRunId" class="button" :to="{ name: 'run-review', params: { repositoryId, runId: correctedRunId } }">Open corrected attempt #{{ correctedRunId }}</RouterLink>
        </div>
      </section>

      <section v-if="approvalPanelOpen && review?.canApprove" class="card action-panel-wide" aria-labelledby="approval-heading">
        <h2 id="approval-heading">Approve this exact candidate?</h2>
        <p class="subtle">Approval is recorded with candidate digest <code>{{ run.patchDigest }}</code>. Passing checks alone does not authorize publication.</p>
        <div class="field-row">
          <label for="approval-actor">Reviewer name</label>
          <input id="approval-actor" v-model="actor" aria-describedby="approval-actor-hint" />
          <p id="approval-actor-hint" class="subtle">This operator-entered label is recorded in audit history. It is not a verified user account.</p>
          <p v-if="approvalError" class="field-error" role="alert">{{ approvalError }}</p>
        </div>
        <div class="button-row">
          <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="approve">{{ busyAction === 'approve' ? 'Approving…' : 'Confirm approval' }}</button>
          <button type="button" class="button" @click="approvalPanelOpen = false">Cancel</button>
        </div>
      </section>

      <section v-if="publishPanelOpen && isApproved" class="card action-panel-wide" aria-labelledby="publish-heading">
        <h2 id="publish-heading">Publish draft PR</h2>
        <p class="subtle"><strong>Creates one draft PR. Does not merge.</strong> Merging remains a manual repository action.</p>
        <div class="composer-layout publish-panel">
          <div class="field-row">
            <label for="publish-head">Head branch</label>
            <input id="publish-head" v-model="headBranch" aria-describedby="publish-head-hint" />
            <p id="publish-head-hint" class="subtle">A dedicated non-protected branch distinct from the target branch.</p>
          </div>
          <div class="field-row">
            <label for="publish-base">Target branch</label>
            <select id="publish-base" v-model="baseBranch">
              <option v-for="branch in settings?.publicationPolicy.allowedBaseBranches || []" :key="branch" :value="branch">{{ branch }}</option>
            </select>
          </div>
          <div class="field-row">
            <label for="publish-title">PR title</label>
            <input id="publish-title" v-model="prTitle" />
          </div>
          <div class="field-row">
            <label for="publish-body">PR body (optional)</label>
            <textarea id="publish-body" v-model="prBody" rows="3"></textarea>
          </div>
        </div>
        <p v-if="publishError" class="field-error" role="alert">{{ publishError }}</p>
        <div class="button-row">
          <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="publish">{{ busyAction === 'publish' ? 'Publishing…' : 'Publish draft PR' }}</button>
          <button type="button" class="button" @click="publishPanelOpen = false">Cancel</button>
        </div>
      </section>

      <div class="tabs" role="tablist" aria-label="Task details">
        <button id="tab-overview" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'overview'" :tabindex="activeTab === 'overview' ? 0 : -1" aria-controls="task-panel" @click="openTab('overview')" @keydown="onTabKeydown">Overview</button>
        <button id="tab-changes" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'changes'" :tabindex="activeTab === 'changes' ? 0 : -1" aria-controls="task-panel" @click="openTab('changes')" @keydown="onTabKeydown">Changes</button>
        <button id="tab-checks" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'checks'" :tabindex="activeTab === 'checks' ? 0 : -1" aria-controls="task-panel" @click="openTab('checks')" @keydown="onTabKeydown">Checks</button>
        <button id="tab-activity" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'activity'" :tabindex="activeTab === 'activity' ? 0 : -1" aria-controls="task-panel" @click="openTab('activity')" @keydown="onTabKeydown">Activity</button>
      </div>

      <section id="task-panel" role="tabpanel" :aria-labelledby="`tab-${activeTab}`" tabindex="0" class="task-tab-panel">
        <template v-if="activeTab === 'overview'">
          <div class="task-overview-grid">
            <div class="card">
              <h2>Outcome</h2>
              <p>{{ run.outcomeSummary || (run.status === 'review_ready' ? 'Checks passed against the current candidate. A human reviewer must approve this exact change before publication.' : statusLabelMap[run.status] || run.status) }}</p>
              <p v-if="review?.gate" class="subtle">Review gate: {{ review.gate.passed ? 'ready' : review.gate.code }}<template v-if="review.gate.reasons.length"> — {{ review.gate.reasons.join(', ') }}</template></p>
              <p v-if="review?.approval" class="subtle">Human approval: {{ review.approval.actor }} · {{ review.approval.matchesCandidate ? 'matches current candidate' : 'stale for current candidate' }}</p>
              <p v-else-if="run.status === 'review_ready'" class="subtle">Human approval: not yet approved.</p>
              <div class="scope-box">
                <h3>Approved scope</h3>
                <p>{{ run.taskContract.approvedScope.summary }}</p>
                <ul v-if="run.taskContract.approvedScope.paths.length" class="path-list">
                  <li v-for="path in run.taskContract.approvedScope.paths" :key="path"><code>{{ path }}</code></li>
                </ul>
              </div>
              <div class="scope-box">
                <h3>Acceptance criteria</h3>
                <ul class="criteria-list">
                  <li v-for="criterion in run.taskContract.acceptanceCriteria" :key="criterion">{{ criterion }}</li>
                </ul>
              </div>
            </div>
            <aside class="card">
              <h2>Candidate</h2>
              <dl class="meta-grid">
                <div><dt>Attempt</dt><dd>{{ run.attempt }}<template v-if="run.parentRunId"> · parent run #{{ run.parentRunId }}</template></dd></div>
                <div><dt>Base revision</dt><dd><code>{{ run.baseCommit }}</code></dd></div>
                <div><dt>Candidate patch digest</dt><dd><code>{{ run.patchDigest || 'not available' }}</code></dd></div>
                <div><dt>Result artifact</dt><dd><code>{{ run.resultCommit || 'patch artifact stored' }}</code></dd></div>
                <div><dt>Agent / version</dt><dd>{{ run.runner.id }}@{{ run.runner.version || 'unknown' }}</dd></div>
              </dl>
            </aside>
          </div>

          <section v-if="run.status === 'needs_input'" class="card action-panel-wide" aria-labelledby="answer-heading">
            <h2 id="answer-heading">Answer the agent’s question</h2>
            <p><strong>{{ run.question || 'The agent requested more information.' }}</strong></p>
            <div class="field-row">
              <label for="human-response">Your answer</label>
              <textarea id="human-response" v-model="humanResponse" rows="3"></textarea>
              <p v-if="answerError" class="field-error" role="alert">{{ answerError }}</p>
            </div>
            <p class="subtle">This records a new follow-up attempt for a needs-input run with the question context.</p>
            <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="answerQuestion">{{ busyAction === 'follow-up' ? 'Sending…' : 'Send answer' }}</button>
          </section>

          <section v-if="run.status === 'interrupted'" class="card action-panel-wide" aria-labelledby="reconcile-heading">
            <h2 id="reconcile-heading">Reconcile interrupted run</h2>
            <p class="subtle">The worker exit was uncertain. Confirm the old worker stopped before retrying. Actions are explicit and require a note.</p>
            <div class="field-row">
              <label for="reconcile-note">Reconciliation note</label>
              <input id="reconcile-note" v-model="reconcileNote" placeholder="What did you check before retrying?" />
            </div>
            <div class="button-row">
              <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="reconcile('retry')">Requeue after reconciliation</button>
              <button type="button" class="button" :disabled="Boolean(busyAction)" @click="reconcile('fail')">Close as failed</button>
              <button type="button" class="button danger" :disabled="Boolean(busyAction)" @click="reconcile('cancel')">Close as cancelled</button>
            </div>
          </section>
        </template>

        <template v-else-if="activeTab === 'changes'">
          <div v-if="diffError" class="notice error" role="alert">{{ diffError }}</div>
          <div v-else-if="!diffManifest || diffManifest.files.length === 0" class="card empty-state">
            <h2>No candidate changes to inspect yet</h2>
            <p class="subtle">There is no completed patch artifact for this attempt. Changes appear after the agent finishes and verification prepares the candidate.</p>
          </div>
          <template v-else>
            <div v-if="selectedFile?.previewTruncated" class="notice warning" role="note">
              <strong>{{ previewNotice }}</strong>
            </div>
            <div class="changes-layout">
              <aside class="card">
                <h2>Changed files</h2>
                <ul class="diff-file-list">
                  <li v-for="(file, index) in diffManifest.files" :key="file.path">
                    <button type="button" class="file-button" :aria-current="index === selectedFileIndex" @click="selectFile(index)">
                      {{ file.path }} <span v-if="file.binary" class="tag">Binary</span>
                    </button>
                  </li>
                </ul>
                <p class="subtle">Select one file to inspect its diff.</p>
              </aside>
              <section class="card diff-panel" aria-live="polite">
                <div class="diff-toolbar">
                  <h2>{{ selectedFile?.path }}</h2>
                  <span class="subtle">Candidate <code>{{ run.patchDigest }}</code></span>
                </div>
                <template v-if="selectedFile?.binary">
                  <div class="empty-state">
                    <h3>Binary file — preview not available</h3>
                    <p class="subtle">The stored patch records this binary file, but its contents cannot be displayed as text.</p>
                  </div>
                </template>
                <template v-else>
                  <div class="button-row">
                    <button v-if="selectedFile?.previewTruncated" type="button" class="button" :disabled="fullPatchLoading" @click="toggleFullPatch">
                      {{ fullPatchLoading ? 'Loading full patch…' : (showFullPatch ? 'Show truncated preview' : 'Show full patch') }}
                    </button>
                    <button type="button" class="button" :disabled="fullPatchLoading" @click="downloadFullPatch">Download full patch</button>
                  </div>
                  <p v-if="fullPatchError" class="field-error" role="alert">{{ fullPatchError }}</p>
                  <p v-if="showFullPatch" class="subtle">{{ previewNotice }}</p>
                  <pre class="diff-output" tabindex="0" :aria-label="`Diff for ${selectedFile?.path}`">{{ displayedDiff }}</pre>
                </template>
                <details class="details-box">
                  <summary>Technical details</summary>
                  <pre>Attempt {{ run.attempt }} · base {{ run.baseCommit }} · patch {{ run.patchDigest }} · {{ run.resultCommit || 'patch artifact stored' }}</pre>
                </details>
              </section>
            </div>
          </template>
        </template>

        <template v-else-if="activeTab === 'checks'">
          <div v-if="!run.checks || run.checks.length === 0" class="card empty-state">
            <h2>Checks haven’t run yet</h2>
            <p class="subtle">No check evidence exists for this attempt. Checks run independently after the agent finishes its change.</p>
          </div>
          <div v-else class="check-list">
            <article v-for="check in run.checks" :key="check.id" class="check-card">
              <div class="check-head">
                <div class="check-title">
                  <span aria-hidden="true">{{ check.status === 'passed' ? '✓' : check.status === 'failed' ? '!' : '•' }}</span>
                  {{ check.checkKey }} <span class="tag">{{ check.required ? 'Required' : 'Optional' }}</span>
                </div>
                <span class="status-badge" :class="check.status">{{ check.status }}</span>
              </div>
              <p class="check-meta"><span>Candidate: <code>{{ check.candidatePatchDigest || check.candidateRevision || 'unbound' }}</code></span></p>
              <p v-if="(check.candidatePatchDigest !== run.patchDigest) && check.candidatePatchDigest" class="stale-warning">Stale evidence: this check was run for a different candidate.</p>
              <details>
                <summary>View log</summary>
                <pre class="log-output" tabindex="0" :aria-label="`${check.checkKey} check log`">{{ check.logExcerpt || 'No log excerpt recorded.' }}</pre>
              </details>
            </article>
          </div>
        </template>

        <template v-else>
          <div v-if="events.length === 0" class="card empty-state">
            <h2>No activity yet</h2>
            <p class="subtle">Ordered run events will appear here.</p>
          </div>
          <ol v-else class="timeline">
            <li v-for="event in events" :key="event.id" class="timeline-item">
              <span class="timeline-seq">#{{ event.seq }}</span>
              <div>
                <span class="timeline-description">{{ eventLabel(event) }}</span>
                <time class="timeline-time" :datetime="event.createdAt || undefined">{{ event.createdAt || 'Time not recorded' }}</time>
                <details>
                  <summary>Technical details</summary>
                  <code>{{ event.type }}</code>
                  <pre v-if="event.payload" class="log-output" tabindex="0">{{ JSON.stringify(event.payload, null, 2) }}</pre>
                </details>
              </div>
            </li>
          </ol>
        </template>
      </section>
    </template>
  </div>
</template>
