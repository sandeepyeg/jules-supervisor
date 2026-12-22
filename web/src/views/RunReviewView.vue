<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, getPortalKey, setPortalKey } from '../api';
import type {
  Publication,
  RepositorySettings,
  ReviewGate,
  ReviewState,
  RunEvent,
  RunSummary
} from '../types';
import RunReview from '../components/RunReview.vue';

const route = useRoute();
const router = useRouter();
const repositoryId = computed(() => String(route.params.repositoryId));
const runId = computed(() => Number(route.params.runId));

const portalKey = ref(getPortalKey());
const run = ref<RunSummary | null>(null);
const events = ref<RunEvent[]>([]);
const publication = ref<Publication | null>(null);
const settings = ref<RepositorySettings | null>(null);
const loading = ref(false);
const error = ref('');
const loadError = ref('');
const message = ref('');
const gate = ref<ReviewGate | null>(null);
const review = ref<ReviewState | null>(null);
const actor = ref('operator');
const headBranch = ref('');
const baseBranch = ref('');
const prTitle = ref('');
const prBody = ref('');
const humanResponse = ref('');
const reconcileNote = ref('');
const correctedInstructions = ref('');
const correctedRunId = ref<number | null>(null);
const busyAction = ref('');
const followedUpRunId = ref<number | null>(null);
let loadSeq = 0;
let activeController: AbortController | null = null;

const canVerify = computed(() => run.value?.status === 'verifying');
const canApprove = computed(() => review.value ? review.value.canApprove : run.value?.status === 'review_ready');
const canPublish = computed(() => {
  if (review.value) {
    return review.value.canPublish
      && !publication.value?.prNumber
      && (settings.value?.publicationPolicy.allowedBaseBranches.length || 0) > 0;
  }
  return run.value?.status === 'review_ready'
    && !publication.value?.prNumber
    && (settings.value?.publicationPolicy.allowedBaseBranches.length || 0) > 0;
});
const canCancel = computed(() =>
  run.value && !['failed', 'cancelled', 'review_ready'].includes(run.value.status)
);
const canReconcile = computed(() => run.value?.status === 'interrupted');
const canFollowUp = computed(() => run.value?.status === 'needs_input');
const canCorrectBlocked = computed(() => run.value?.status === 'blocked');
const isTerminal = computed(() => run.value && ['failed', 'cancelled'].includes(run.value.status));

function isAbortError(err: unknown) {
  return err instanceof Error && err.name === 'AbortError';
}

function isCurrentIdentity(repoId: string, id: number) {
  return repositoryId.value === repoId && runId.value === id;
}

function errorMessage(err: unknown) {
  if (isAbortError(err)) return '';
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

function resetForRouteChange() {
  loadSeq += 1;
  activeController?.abort();
  activeController = null;
  run.value = null;
  events.value = [];
  publication.value = null;
  settings.value = null;
  gate.value = null;
  review.value = null;
  error.value = '';
  loadError.value = '';
  message.value = '';
  actor.value = 'operator';
  headBranch.value = '';
  baseBranch.value = '';
  prTitle.value = '';
  prBody.value = '';
  humanResponse.value = '';
  reconcileNote.value = '';
  correctedInstructions.value = '';
  correctedRunId.value = null;
  busyAction.value = '';
  followedUpRunId.value = null;
  loading.value = false;
}

async function loadAll(refreshPublication = false) {
  if (!getPortalKey()) return;
  const repoId = repositoryId.value;
  const id = runId.value;
  const seq = ++loadSeq;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  loading.value = true;
  loadError.value = '';
  try {
    const [runResponse, eventsResponse, settingsResponse] = await Promise.all([
      api.getRun(id, repoId, { signal: controller.signal }),
      api.getRunEvents(id, repoId, { limit: 200, signal: controller.signal }),
      api.getRunnerSettings(repoId, { signal: controller.signal })
    ]);
    if (seq !== loadSeq || !isCurrentIdentity(repoId, id)) return;
    run.value = runResponse.run;
    review.value = runResponse.review || null;
    events.value = eventsResponse.events;
    settings.value = settingsResponse.settings;
    if (!headBranch.value) headBranch.value = `feature/agent-supervisor-run-${run.value.id}`;
    if (!baseBranch.value) baseBranch.value = settings.value.publicationPolicy.allowedBaseBranches[0] || '';
    if (!prTitle.value) {
      prTitle.value = run.value.taskContract.title || run.value.taskContract.issueSnapshot?.title || run.value.taskRef;
    }
    if (!correctedInstructions.value) {
      correctedInstructions.value = run.value.taskContract.instructions || '';
    }
    const pubResponse = await api.getPublication(id, repoId, refreshPublication, { signal: controller.signal });
    if (seq !== loadSeq || !isCurrentIdentity(repoId, id)) return;
    publication.value = pubResponse.publication;
  } catch (err) {
    if (seq === loadSeq && isCurrentIdentity(repoId, id)) loadError.value = errorMessage(err);
  } finally {
    if (controller === activeController) activeController = null;
    if (seq === loadSeq) loading.value = false;
  }
}

function signIn() {
  setPortalKey(portalKey.value);
  loadAll();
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
    if (isCurrentIdentity(repoId, id)) error.value = errorMessage(err);
  } finally {
    if (isCurrentIdentity(repoId, id)) busyAction.value = '';
  }
}

function verify() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('verify', async () => {
    const result = await api.verifyRun(id, repoId);
    if (!isCurrentIdentity(repoId, id)) return;
    gate.value = result.gate;
    message.value = `Verification finished: ${result.run.status}.`;
    await loadAll();
  });
}

function approve() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('approve', async () => {
    const result = await api.approveRun(id, repoId, actor.value);
    if (!isCurrentIdentity(repoId, id)) return;
    gate.value = result.gate;
    message.value = `Review approved by ${actor.value}.`;
    await loadAll();
  });
}

function publish() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('publish', async () => {
    const result = await api.publishRun(id, repoId, {
      actor: actor.value,
      headBranch: headBranch.value,
      baseBranch: baseBranch.value,
      title: prTitle.value,
      body: prBody.value || undefined
    });
    if (!isCurrentIdentity(repoId, id)) return;
    gate.value = result.gate;
    publication.value = result.publication;
    message.value = `Draft PR #${result.publication.prNumber} published against ${result.publication.baseBranch}. Merging remains manual.`;
    await loadAll();
  });
}

function cancel() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('cancel', async () => {
    const result = await api.cancelRun(id, repoId);
    if (!isCurrentIdentity(repoId, id)) return;
    run.value = result.run;
    message.value = result.cancellationRequested ? 'Cancellation requested from worker.' : 'Run cancelled.';
    await loadAll();
  });
}

function reconcile(action: 'retry' | 'fail' | 'cancel') {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction(`reconcile-${action}`, async () => {
    await api.reconcileRun(id, repoId, {
      actor: actor.value,
      action,
      note: reconcileNote.value
    });
    if (!isCurrentIdentity(repoId, id)) return;
    message.value = `Interrupted run reconciled (${action}).`;
    await loadAll();
  });
}

function followUp() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('follow-up', async () => {
    const result = await api.followUpRun(id, repoId, {
      humanResponse: humanResponse.value,
      actor: actor.value
    });
    if (!isCurrentIdentity(repoId, id)) return;
    followedUpRunId.value = result.run.id;
    message.value = `Recorded human response as follow-up attempt ${result.run.attempt} (run #${result.run.id}).`;
    await loadAll();
  });
}

function createCorrectedAttempt() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('corrected-attempt', async () => {
    if (!run.value || run.value.status !== 'blocked') return;
    const blocked = run.value;
    const attempt = Number(blocked.attempt) + 1;
    const instructions = correctedInstructions.value.trim() || blocked.taskContract.instructions || '';
    const result = await api.launchRun({
      task: { ...blocked.taskContract, instructions },
      attempt,
      parentRunId: blocked.id,
      launchKey: `corrected:${blocked.id}:${attempt}`,
      runnerSelection: { runnerId: blocked.runner.id }
    });
    if (!isCurrentIdentity(repoId, id)) return;
    correctedRunId.value = result.run.id;
    message.value = `Started corrected attempt ${result.run.attempt} (run #${result.run.id}); blocked run #${blocked.id} remains in history.`;
  });
}

function refreshPublication() {
  const repoId = repositoryId.value;
  const id = runId.value;
  return runAction('publication-refresh', async () => {
    await loadAll(true);
    if (!isCurrentIdentity(repoId, id)) return;
    message.value = 'Refreshed PR status from GitHub.';
  });
}

function goToFollowUp() {
  if (!followedUpRunId.value) return;
  router.push({ name: 'run-review', params: { repositoryId: repositoryId.value, runId: followedUpRunId.value } });
}

function goToCorrectedRun() {
  if (!correctedRunId.value) return;
  router.push({ name: 'run-review', params: { repositoryId: repositoryId.value, runId: correctedRunId.value } });
}

watch([repositoryId, runId], () => {
  resetForRouteChange();
  if (getPortalKey()) loadAll();
}, { immediate: true });

onBeforeUnmount(() => {
  loadSeq += 1;
  activeController?.abort();
  activeController = null;
});
</script>

<template>
  <div class="page run-review-page">
    <div v-if="!getPortalKey()" class="card auth-card">
      <h2>Sign in to review this run</h2>
      <p class="subtle">Authenticated run review uses the server-side portal key; public demo routes never query private runs.</p>
      <form class="field-row" @submit.prevent="signIn">
        <label for="review-portal-key">Portal key</label>
        <input id="review-portal-key" v-model="portalKey" type="password" autocomplete="off" />
        <button type="submit" class="button primary">Sign in</button>
      </form>
    </div>

    <template v-else>
      <p><RouterLink :to="{ name: 'project', params: { repositoryId } }">← Back to connected project</RouterLink></p>

      <div v-if="error" class="notice blocked-notice" role="alert">{{ error }}</div>
      <div v-if="message" class="notice success-note" role="status">{{ message }}</div>
      <div v-if="gate" class="card gate-card">
        <strong>Review gate:</strong> {{ gate.passed ? 'ready' : gate.code }}
        <span v-if="gate.reasons.length" class="subtle"> · {{ gate.reasons.join(', ') }}</span>
      </div>

      <RunReview
        :run="run"
        :events="events"
        :publication="publication"
        :loading="loading"
        :error="loading ? null : loadError"
      >
        <template #actions>
          <div class="action-panel">
            <label for="review-actor">Operator / reviewer</label>
            <input id="review-actor" v-model="actor" />

            <div class="button-row">
              <button v-if="canVerify" type="button" class="button primary" :disabled="Boolean(busyAction)" @click="verify">
                {{ busyAction === 'verify' ? 'Verifying…' : 'Run independent checks' }}
              </button>
              <button v-if="canApprove" type="button" class="button primary" :disabled="Boolean(busyAction)" @click="approve">
                {{ busyAction === 'approve' ? 'Approving…' : 'Approve reviewed candidate' }}
              </button>
              <button v-if="canCancel" type="button" class="button danger" :disabled="Boolean(busyAction)" @click="cancel">
                Cancel run
              </button>
              <button v-if="publication?.prNumber" type="button" class="button" :disabled="Boolean(busyAction)" @click="refreshPublication">
                Refresh PR status
              </button>
            </div>

            <fieldset v-if="canPublish" class="publish-box">
              <legend>Publish draft PR (human action)</legend>
              <p class="subtle">Creates a draft PR only. Agent Supervisor never merges; repository rules and a human reviewer govern merging.</p>
              <label for="head-branch">Dedicated head branch</label>
              <input id="head-branch" v-model="headBranch" />
              <label for="base-branch">Allowed base branch</label>
              <select id="base-branch" v-model="baseBranch">
                <option v-for="branch in settings?.publicationPolicy.allowedBaseBranches || []" :key="branch" :value="branch">{{ branch }}</option>
              </select>
              <label for="pr-title">PR title</label>
              <input id="pr-title" v-model="prTitle" />
              <label for="pr-body">PR body (optional)</label>
              <textarea id="pr-body" v-model="prBody" rows="2"></textarea>
              <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="publish">
                {{ busyAction === 'publish' ? 'Publishing…' : 'Publish verified draft PR' }}
              </button>
            </fieldset>

            <fieldset v-if="canReconcile" class="publish-box">
              <legend>Reconcile interrupted run</legend>
              <p class="subtle">The worker exit was uncertain. Confirm the old worker stopped before retrying.</p>
              <label for="reconcile-note">Reconciliation note</label>
              <input id="reconcile-note" v-model="reconcileNote" />
              <div class="button-row">
                <button type="button" class="button primary" :disabled="Boolean(busyAction)" @click="reconcile('retry')">Requeue after reconciliation</button>
                <button type="button" class="button" :disabled="Boolean(busyAction)" @click="reconcile('fail')">Close as failed</button>
                <button type="button" class="button danger" :disabled="Boolean(busyAction)" @click="reconcile('cancel')">Close as cancelled</button>
              </div>
            </fieldset>

            <fieldset v-if="canFollowUp" class="publish-box">
              <legend>Answer the runner question</legend>
              <label for="human-response">Human response (recorded as a follow-up attempt with retained context)</label>
              <textarea id="human-response" v-model="humanResponse" rows="3"></textarea>
              <button type="button" class="button primary" :disabled="Boolean(busyAction) || !humanResponse.trim()" @click="followUp">
                Record answer and queue follow-up
              </button>
              <button v-if="followedUpRunId" type="button" class="button" @click="goToFollowUp">Open follow-up run #{{ followedUpRunId }}</button>
            </fieldset>

            <fieldset v-if="canCorrectBlocked" class="publish-box">
              <legend>Create corrected attempt</legend>
              <p class="subtle">
                Starts attempt {{ Number(run?.attempt || 0) + 1 }} from the same task and base revision and records this blocked run as its parent.
                Blocked runs cannot use the needs-input follow-up path.
              </p>
              <label for="corrected-instructions">Corrected instructions</label>
              <textarea id="corrected-instructions" v-model="correctedInstructions" rows="3"></textarea>
              <div class="button-row">
                <button type="button" class="button primary" :disabled="Boolean(busyAction) || !run" @click="createCorrectedAttempt">
                  {{ busyAction === 'corrected-attempt' ? 'Starting corrected attempt…' : 'Create corrected attempt' }}
                </button>
                <button v-if="correctedRunId" type="button" class="button" @click="goToCorrectedRun">
                  Open corrected attempt #{{ correctedRunId }}
                </button>
              </div>
            </fieldset>

            <p v-if="run?.status === 'review_ready' && !canPublish && review?.disabledReason" class="subtle" role="status">
              {{ review.disabledReason.message }}
            </p>

            <p v-if="isTerminal" class="empty-note">This run is {{ run?.status }}. Start a new attempt from the connected project to continue.</p>
          </div>
        </template>
      </RunReview>
    </template>
  </div>
</template>
