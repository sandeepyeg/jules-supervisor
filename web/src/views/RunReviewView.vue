<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, getPortalKey, setPortalKey } from '../api';
import type {
  Publication,
  RepositorySettings,
  ReviewGate,
  RunEvent,
  RunSummary,
  TaskContract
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
const actor = ref('operator');
const headBranch = ref('');
const baseBranch = ref('');
const prTitle = ref('');
const prBody = ref('');
const humanResponse = ref('');
const reconcileNote = ref('');
const busyAction = ref('');
const followedUpRunId = ref<number | null>(null);

const canVerify = computed(() => run.value?.status === 'verifying');
const canApprove = computed(() => run.value?.status === 'review_ready');
const canPublish = computed(() =>
  run.value?.status === 'review_ready'
  && !publication.value?.prNumber
  && (settings.value?.publicationPolicy.allowedBaseBranches.length || 0) > 0
);
const canCancel = computed(() =>
  run.value && !['failed', 'cancelled', 'review_ready'].includes(run.value.status)
);
const canReconcile = computed(() => run.value?.status === 'interrupted');
const canFollowUp = computed(() => run.value?.status === 'needs_input');
const isTerminal = computed(() => run.value && ['failed', 'cancelled'].includes(run.value.status));

function errorMessage(err: unknown) {
  return err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : 'Request failed';
}

async function loadAll(refreshPublication = false) {
  if (!getPortalKey()) return;
  loading.value = true;
  loadError.value = '';
  try {
    const [runResponse, eventsResponse, settingsResponse] = await Promise.all([
      api.getRun(runId.value, repositoryId.value),
      api.getRunEvents(runId.value, repositoryId.value, { limit: 200 }),
      api.getRunnerSettings(repositoryId.value)
    ]);
    run.value = runResponse.run;
    events.value = eventsResponse.events;
    settings.value = settingsResponse.settings;
    if (!headBranch.value) headBranch.value = `feature/agent-supervisor-run-${run.value.id}`;
    if (!baseBranch.value) baseBranch.value = settings.value.publicationPolicy.allowedBaseBranches[0] || '';
    if (!prTitle.value) {
      prTitle.value = run.value.taskContract.issueSnapshot?.title || run.value.taskRef;
    }
    const pubResponse = await api.getPublication(runId.value, repositoryId.value, refreshPublication);
    publication.value = pubResponse.publication;
  } catch (err) {
    loadError.value = errorMessage(err);
  } finally {
    loading.value = false;
  }
}

function signIn() {
  setPortalKey(portalKey.value);
  loadAll();
}

async function runAction(name: string, action: () => Promise<void>) {
  busyAction.value = name;
  error.value = '';
  message.value = '';
  try {
    await action();
  } catch (err) {
    error.value = errorMessage(err);
  } finally {
    busyAction.value = '';
  }
}

function verify() {
  return runAction('verify', async () => {
    const result = await api.verifyRun(runId.value, repositoryId.value);
    gate.value = result.gate;
    message.value = `Verification finished: ${result.run.status}.`;
    await loadAll();
  });
}

function approve() {
  return runAction('approve', async () => {
    const result = await api.approveRun(runId.value, repositoryId.value, actor.value);
    gate.value = result.gate;
    message.value = `Review approved by ${actor.value}.`;
    await loadAll();
  });
}

function publish() {
  return runAction('publish', async () => {
    const result = await api.publishRun(runId.value, repositoryId.value, {
      actor: actor.value,
      headBranch: headBranch.value,
      baseBranch: baseBranch.value,
      title: prTitle.value,
      body: prBody.value || undefined
    });
    gate.value = result.gate;
    publication.value = result.publication;
    message.value = `Draft PR #${result.publication.prNumber} published against ${result.publication.baseBranch}. Merging remains manual.`;
    await loadAll();
  });
}

function cancel() {
  return runAction('cancel', async () => {
    const result = await api.cancelRun(runId.value, repositoryId.value);
    run.value = result.run;
    message.value = result.cancellationRequested ? 'Cancellation requested from worker.' : 'Run cancelled.';
    await loadAll();
  });
}

function reconcile(action: 'retry' | 'fail' | 'cancel') {
  return runAction(`reconcile-${action}`, async () => {
    await api.reconcileRun(runId.value, repositoryId.value, {
      actor: actor.value,
      action,
      note: reconcileNote.value
    });
    message.value = `Interrupted run reconciled (${action}).`;
    await loadAll();
  });
}

function followUp() {
  return runAction('follow-up', async () => {
    const result = await api.followUpRun(runId.value, repositoryId.value, {
      humanResponse: humanResponse.value,
      actor: actor.value
    });
    followedUpRunId.value = result.run.id;
    message.value = `Recorded human response as follow-up attempt ${result.run.attempt} (run #${result.run.id}).`;
    await loadAll();
  });
}

function refreshPublication() {
  return runAction('publication-refresh', async () => {
    await loadAll(true);
    message.value = 'Refreshed PR status from GitHub.';
  });
}

function goToFollowUp() {
  if (!followedUpRunId.value) return;
  router.push({ name: 'run-review', params: { repositoryId: repositoryId.value, runId: followedUpRunId.value } });
}

onMounted(loadAll);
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

            <p v-if="isTerminal" class="empty-note">This run is {{ run?.status }}. Start a new attempt from the connected project to continue.</p>
          </div>
        </template>
      </RunReview>
    </template>
  </div>
</template>
