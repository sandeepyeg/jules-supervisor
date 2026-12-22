<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  DEMO_STAGES,
  DEMO_STAGE_LABELS,
  candidateChecks,
  candidateFiles,
  candidateHistoryLabel,
  candidateStatusLabel,
  canApprove,
  canCreateDraft,
  changedFilesForCandidate,
  currentCandidate,
  demoStageFromQuery,
  demoTimelineForCandidate,
  isApproved,
  publishBlockedReason,
  type DemoStage
} from '../demoMachine';
import { demoScenario, demoScenarioNotice } from '../scenario';
import { useDemoSession } from '../useDemoSession';
import DemoDiffPreview from './DemoDiffPreview.vue';
import DemoIcon from './DemoIcon.vue';
import DemoResponsePanel from './DemoResponsePanel.vue';
import arrowRightIcon from '../assets/arrow-right.svg';
import checkIcon from '../assets/circle-check.svg';
import checksIcon from '../assets/list-checks.svg';
import diffIcon from '../assets/file-diff.svg';
import playIcon from '../assets/play.svg';
import refreshIcon from '../assets/refresh-cw.svg';

const props = withDefaults(defineProps<{
  mode?: 'compact' | 'full';
  initialStage?: DemoStage;
  syncQuery?: boolean;
}>(), {
  mode: 'compact',
  initialStage: 'task',
  syncQuery: false
});

const route = useRoute();
const router = useRouter();
const session = useDemoSession({
  initialStage: props.initialStage
});
const {
  state,
  announcement,
  reducedMotion,
  motionEnabled,
  playing,
  playbackLabel,
  dispatchManual,
  cancelPlayback,
  togglePlayback,
  toggleMotion,
  resetSession
} = session;

const rootEl = ref<HTMLElement | null>(null);
const current = computed(() => currentCandidate(state.value));
const timeline = computed(() => demoTimelineForCandidate(current.value));
const files = computed(() => candidateFiles(current.value));
const checks = computed(() => candidateChecks(current.value));
const approvedNow = computed(() => isApproved(state.value));
const canApproveNow = computed(() => canApprove(state.value));
const canDraftNow = computed(() => canCreateDraft(state.value));
const blockedReason = computed(() => publishBlockedReason(state.value));
const statusLabel = computed(() => candidateStatusLabel(current.value));
const stageNumber = computed(() => String(DEMO_STAGES.indexOf(state.value.stage) + 1).padStart(2, '0'));
const stageLabel = computed(() => DEMO_STAGE_LABELS[state.value.stage]);

const stageHeading = computed(() => {
  if (state.value.stage === 'task') return 'Start with a clear boundary.';
  if (state.value.stage === 'changes') {
    return current.value.corrected ? 'One correction, two matching files.' : 'The proposed change is incomplete.';
  }
  if (state.value.stage === 'checks') {
    if (current.value.checkRun === 'not_run') return 'Check this sample candidate.';
    if (current.value.checkRun === 'failed') return 'A passing unit test was not enough.';
    return 'Checks passed. Approval is still yours.';
  }
  if (state.value.stage === 'review') {
    return approvedNow.value ? 'Approval belongs to this exact candidate.' : 'Make the human decision.';
  }
  return current.value.draftCreated ? 'A simulated draft, for human review.' : 'Create a draft deliberately.';
});

const stageBlurb = computed(() => {
  if (state.value.stage === 'task') {
    return 'Add a contact preference to the response. The agent may change the form and its response fixture; everything else stays outside this task.';
  }
  if (state.value.stage === 'changes') {
    return current.value.corrected
      ? 'The predefined correction updates both the application response and its fixture. Inspect the changed field and diff, then go to the sample checks.'
      : 'The function accepts contactPreference but the returned response omits it. A passing ordinary test would miss this requirement.';
  }
  if (state.value.stage === 'checks') {
    if (current.value.checkRun === 'not_run') return 'Scripted sample checks replay the fictional evidence for this candidate. They are not a live test runner.';
    if (current.value.checkRun === 'failed') return 'The ordinary unit test passed, but the required API-contract check caught the missing contactPreference. Publication remains blocked.';
    return 'The corrected sample meets both required checks. A person must still inspect and approve this exact candidate before creating a draft.';
  }
  if (state.value.stage === 'review') {
    if (approvedNow.value) return 'The current sample candidate is approved. Creating a draft is separate, and merging remains a human repository action.';
    if (canApproveNow.value) return 'Inspect the response and check evidence, then decide whether to approve this exact sample candidate.';
    return 'There is no current passing evidence. Complete the correction and sample checks before approval.';
  }
  if (current.value.draftCreated) return 'This local simulated draft summary is complete. No external URL exists and nothing was merged.';
  return 'Review the configured target before choosing simulated publication. Creating a draft is a separate local action.';
});

const stageNotice = computed<{ tone: 'error' | 'warning' | 'success' | 'info'; title: string; body: string } | null>(() => {
  if (state.value.stage === 'task') {
    return {
      tone: 'info',
      title: 'Only two fictional files are in scope.',
      body: 'src/form.js and fixtures/api-responses.json are the approved scope. A fixture-only edit never proves the application behaviour was corrected.'
    };
  }
  if (state.value.stage === 'changes') {
    if (!current.value.corrected) {
      return {
        tone: 'warning',
        title: 'Incomplete application response.',
        body: 'Apply the predefined correction to update both src/form.js and fixtures/api-responses.json. Changing only the fixture would not fix the application output.'
      };
    }
    if (current.value.checkRun === 'not_run') {
      return {
        tone: 'info',
        title: 'Correction applied to both files.',
        body: `Both the application response and fixture now record contactPreference: "${current.value.preference}". Run fresh scripted sample checks next.`
      };
    }
    if (current.value.checkRun === 'passed' && !approvedNow.value) {
      return {
        tone: 'success',
        title: 'Fresh checks passed for this candidate.',
        body: 'Approval is still required and must be given as a separate deliberate action.'
      };
    }
  }
  if (state.value.stage === 'checks') {
    if (current.value.checkRun === 'not_run') {
      return {
        tone: 'info',
        title: 'Checks not run for this candidate.',
        body: 'Run the scripted sample checks to inspect the fictional evidence. Nothing is live or executed.'
      };
    }
    if (current.value.checkRun === 'failed') {
      return {
        tone: 'error',
        title: 'Publication blocked.',
        body: 'The required API-contract check failed for this incomplete candidate. Apply the predefined application-and-fixture correction, then run fresh checks.'
      };
    }
    if (!approvedNow.value) {
      return {
        tone: 'success',
        title: 'Checks passed for this candidate.',
        body: 'Checks passing is not human approval. Review and explicitly approve this exact candidate before creating a draft.'
      };
    }
  }
  if (state.value.stage === 'review') {
    if (approvedNow.value) {
      return {
        tone: 'success',
        title: 'Simulated approval recorded for this candidate.',
        body: 'Approval is bound to this exact sample candidate. Creating a draft is a separate action and never merges.'
      };
    }
    if (!canApproveNow.value) {
      return {
        tone: 'error',
        title: 'Approval unavailable.',
        body: blockedReason.value || 'Passing checks are required for this exact candidate before approval.'
      };
    }
    return {
      tone: 'info',
      title: 'Human decision required.',
      body: 'Approve this exact fictional candidate only after inspecting its changes and check evidence. Playback never performs this action for you.'
    };
  }
  if (state.value.stage === 'draft') {
    if (current.value.draftCreated) {
      return {
        tone: 'success',
        title: 'Simulated draft created for this candidate.',
        body: 'Local fictional draft only. No GitHub request was sent, no external link exists, and merging remains manual.'
      };
    }
    if (blockedReason.value) {
      return {
        tone: 'error',
        title: 'Draft creation blocked.',
        body: blockedReason.value
      };
    }
    return {
      tone: 'info',
      title: 'Ready for a separate simulated draft.',
      body: 'This creates one local simulated draft for the approved candidate; it does not call GitHub or merge.'
    };
  }
  return null;
});

const stepNotice = computed(() => {
  if (current.value.candidate === 1) {
    if (current.value.checkRun === 'failed') {
      return `Attempt 1 blocked at ${timeline.value.checksCompletedAt} · checks_failed · nothing published`;
    }
    return 'Attempt 1 proposed · checks not run yet · nothing approved or published';
  }
  if (current.value.candidate > 2 && current.value.checkRun === 'not_run') {
    return `Candidate ${current.value.candidate} changed at ${timeline.value.changedAt} · prior approval invalidated · fresh checks required`;
  }
  if (current.value.draftCreated) {
    return `Simulated draft at ${timeline.value.draftedAt} · candidate ${current.value.candidate} · fictional only · no external link`;
  }
  if (current.value.approved) {
    return `Simulated approval at ${timeline.value.approvedAt} · candidate ${current.value.candidate} only`;
  }
  if (current.value.checkRun === 'passed') {
    return `Attempt ${current.value.attempt} linked from attempt ${current.value.parentAttempt} · checks passed at ${timeline.value.checksCompletedAt} · approval still required`;
  }
  return `Attempt ${current.value.attempt}${current.value.parentAttempt ? ` linked from attempt ${current.value.parentAttempt}` : ''}${timeline.value.changedAt ? ` · changed at ${timeline.value.changedAt}` : ''} · predefined correction applied`;
});

const currentIdentity = computed(() => `Candidate ${current.value.candidate} · Attempt ${current.value.attempt} · ${approvedNow.value ? 'approval matches' : 'no current approval'}`);
const demoLink = computed(() => ({
  path: '/demo/',
  query: state.value.stage === 'task' ? {} : { stage: state.value.stage }
}));

const stageNoticeClass = computed(() => {
  if (!stageNotice.value) return '';
  if (stageNotice.value.tone === 'error') return 'notice error';
  if (stageNotice.value.tone === 'warning') return 'notice warning';
  if (stageNotice.value.tone === 'success') return 'success-note';
  return 'notice demo-info';
});

async function focusStageTarget() {
  await nextTick();
  const target = rootEl.value?.querySelector<HTMLElement>('.demo-stage-panel .demo-actions .button.primary')
    || rootEl.value?.querySelector<HTMLElement>(`#demo-stage-heading-${state.value.stage}`);
  target?.focus({ preventScroll: true });
}

async function perform(action: Parameters<typeof dispatchManual>[0]) {
  dispatchManual(action);
  await focusStageTarget();
}

async function goToStage(stage: DemoStage) {
  if (stage === state.value.stage) {
    if (playing.value) cancelPlayback();
    return;
  }
  dispatchManual({ type: 'inspectStage', stage });
  await focusStageTarget();
}

function inspectStage(stage: DemoStage) {
  if (stage === state.value.stage && playing.value) {
    cancelPlayback();
    return;
  }
  dispatchManual({ type: 'inspectStage', stage });
}

function resetDemo() {
  resetSession();
}

async function changeCandidate() {
  if (!approvedNow.value) return;
  await perform({ type: 'changeCandidate' });
}

function onTabKeydown(event: KeyboardEvent, currentStage: DemoStage) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const index = DEMO_STAGES.indexOf(currentStage);
  let next = index;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % DEMO_STAGES.length;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + DEMO_STAGES.length) % DEMO_STAGES.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = DEMO_STAGES.length - 1;
  inspectStage(DEMO_STAGES[next]);
  void nextTick(() => document.getElementById(`demo-stage-${DEMO_STAGES[next]}`)?.focus());
}

watch(
  () => state.value.stage,
  stage => {
    if (!props.syncQuery) return;
    const currentQueryStage = demoStageFromQuery(route.query.stage);
    if (currentQueryStage === stage && route.query.stage === (stage === 'task' ? undefined : stage)) return;
    if (stage === 'task' && !route.query.stage) return;
    const query = { ...route.query };
    if (stage === 'task') delete query.stage;
    else query.stage = stage;
    router.replace({ query });
  }
);

if (props.syncQuery) {
  watch(
    () => route.query.stage,
    value => {
      const next = demoStageFromQuery(value);
      if (next !== state.value.stage) {
        cancelPlayback();
        dispatchManual({ type: 'inspectStage', stage: next });
      }
    }
  );
  onMounted(() => {
    const initial = demoStageFromQuery(route.query.stage);
    if (route.query.stage && initial !== route.query.stage) {
      const query = { ...route.query };
      delete query.stage;
      router.replace({ query });
    }
  });
}
</script>

<template>
  <div ref="rootEl" class="demo-explorer" :class="`demo-explorer--${mode}`" :data-motion="motionEnabled ? 'on' : 'off'">
    <div class="demo-label" role="note">
      <strong>{{ demoScenarioNotice }}</strong>
      <span>{{ stepNotice }}</span>
    </div>

    <div v-if="mode === 'full'" class="demo-toolbar card">
      <div class="demo-toolbar-actions">
        <button type="button" class="button" :disabled="!motionEnabled" :aria-pressed="playing" @click="togglePlayback">
          <DemoIcon v-if="!playing" :src="playIcon" />
          {{ playbackLabel }}
        </button>
        <button type="button" class="button" :aria-pressed="motionEnabled" :disabled="reducedMotion" @click="toggleMotion">
          Motion {{ motionEnabled ? 'on' : 'off' }}
        </button>
        <button type="button" class="button" @click="resetDemo">
          <DemoIcon :src="refreshIcon" />
          Reset sample
        </button>
      </div>
      <p class="subtle">
        Optional playback is opt-in and stops before approval or draft creation. Manual actions never wait for animation.
        <span v-if="reducedMotion"> Reduced motion is enabled by your device; playback is unavailable.</span>
      </p>
    </div>

    <section class="demo-workbench card" aria-labelledby="demo-workbench-heading">
      <header class="demo-candidate-head">
        <div>
          <p class="eyebrow">Attempt {{ current.attempt }}<template v-if="current.parentAttempt"> · parent attempt {{ current.parentAttempt }}</template> · Fictional candidate</p>
          <p id="demo-workbench-heading" class="demo-candidate-title">{{ demoScenario.title }}</p>
          <p class="subtle">{{ demoScenario.repositoryLabel }} · two approved files · browser-only simulation</p>
        </div>
        <span class="status-badge" :class="approvedNow || current.checkRun === 'passed' ? 'review_ready' : current.checkRun === 'failed' ? 'blocked' : ''">{{ statusLabel }}</span>
      </header>

      <div class="demo-workbench-layout">
        <nav class="demo-stage-nav" aria-label="Inspect sample stage">
          <button
            v-for="(stageId, index) in DEMO_STAGES"
            :id="`demo-stage-${stageId}`"
            :key="stageId"
            type="button"
            class="demo-stage-button"
            :aria-current="state.stage === stageId ? 'step' : undefined"
            :tabindex="state.stage === stageId ? 0 : -1"
            @click="inspectStage(stageId)"
            @keydown="onTabKeydown($event, stageId)"
          >
            <span class="demo-stage-number" aria-hidden="true">{{ index + 1 }}</span>
            {{ DEMO_STAGE_LABELS[stageId] }}
          </button>
        </nav>

        <section
          :key="`${state.stage}:${current.candidate}:${current.checkRun}:${current.approved}:${current.draftCreated}`"
          class="demo-stage-panel motion-reveal"
          :aria-labelledby="`demo-stage-heading-${state.stage}`"
        >
          <p class="eyebrow">{{ stageNumber }} / {{ stageLabel }}</p>
          <h3 :id="`demo-stage-heading-${state.stage}`">{{ stageHeading }}</h3>
          <p class="demo-blurb">{{ stageBlurb }}</p>

          <div v-if="state.stage === 'task'" class="demo-stage-grid">
            <div class="demo-panel">
              <h4>Acceptance criteria</h4>
              <ul class="criteria-list">
                <li v-for="criterion in demoScenario.acceptanceCriteria" :key="criterion">{{ criterion }}</li>
              </ul>
              <p class="subtle">The ordinary unit test passing is not enough on its own; the independent API-contract check must also pass.</p>
            </div>
            <div class="demo-panel">
              <h4>Approved files</h4>
              <ul class="path-list">
                <li v-for="path in demoScenario.approvedPaths" :key="path"><code>{{ path }}</code></li>
              </ul>
              <p class="subtle">Only these two files are in the fictional scope. A fixture-only change never proves the application behaviour was corrected.</p>
            </div>
          </div>

          <div v-else-if="state.stage === 'changes'" class="demo-stage-grid demo-stage-grid--changes">
            <div class="demo-panel">
              <h4>Candidate response</h4>
              <DemoResponsePanel :candidate="current" />
            </div>
            <div class="demo-panel demo-diff-wrap">
              <h4>Changed files and diff</h4>
              <DemoDiffPreview :files="files" :compact="mode === 'compact'" />
            </div>
          </div>

          <div v-else-if="state.stage === 'checks'" class="demo-stage-grid">
            <div class="demo-panel">
              <h4>Candidate response</h4>
              <DemoResponsePanel :candidate="current" />
            </div>
            <div class="demo-panel">
              <h4>Sample checks</h4>
              <ul class="demo-check-list">
                <li v-for="check in checks" :key="check.checkKey" class="demo-check-row" :class="`status-${check.status}`">
                  <span class="demo-check-icon" :class="check.status">
                    <DemoIcon v-if="check.status === 'passed'" :src="checkIcon" />
                    <span v-else aria-hidden="true">{{ check.status === 'failed' ? '!' : '·' }}</span>
                  </span>
                  <div class="demo-check-body">
                    <div class="demo-check-head">
                      <strong>{{ check.checkKey }}</strong>
                      <span class="tag">{{ check.required ? 'Required' : 'Optional' }}</span>
                    </div>
                    <p>{{ check.detail }}</p>
                    <details>
                      <summary>View sample log</summary>
                      <pre class="log-output" tabindex="0" :aria-label="`${check.checkKey} sample log`">{{ check.log }}</pre>
                    </details>
                  </div>
                  <span class="status-badge" :class="check.status">{{ check.status === 'not_run' ? 'Not run' : check.status }}</span>
                </li>
              </ul>
              <p class="subtle">Scripted fixture playback only; no test runner or model executes.</p>
            </div>
          </div>

          <div v-else-if="state.stage === 'review'" class="demo-stage-grid">
            <div class="demo-panel">
              <h4>Response under review</h4>
              <DemoResponsePanel :candidate="current" />
            </div>
            <div class="demo-panel">
              <h4>Review requirements</h4>
              <dl class="demo-review-list">
                <div><dt>Approved scope</dt><dd>{{ current.corrected ? '2 of 2 files in scope' : '1 of 2 files proposed' }}</dd></div>
                <div><dt>Checks for candidate {{ current.candidate }}</dt><dd>{{ current.checkRun === 'passed' ? 'Passed' : current.checkRun === 'failed' ? 'Failed' : 'Not run' }}</dd></div>
                <div><dt>Human approval</dt><dd>{{ current.approved ? `Recorded for candidate ${current.candidate}` : 'Required' }}</dd></div>
                <div><dt>Simulated draft</dt><dd>{{ current.draftCreated ? 'Created for this candidate' : 'Not created' }}</dd></div>
              </dl>
              <p class="subtle">Approval applies to this exact fictional candidate only. Playback stops before this decision.</p>
            </div>
          </div>

          <div v-else class="demo-stage-grid">
            <div class="demo-panel">
              <h4>Draft summary</h4>
              <dl class="demo-review-list">
                <div><dt>Title</dt><dd>{{ demoScenario.title }}</dd></div>
                <div><dt>Target branch</dt><dd><code>{{ demoScenario.targetBranch }}</code></dd></div>
                <div><dt>Candidate</dt><dd>Candidate {{ current.candidate }} · attempt {{ current.attempt }}</dd></div>
                <div><dt>GitHub writes</dt><dd>None · local simulated draft only</dd></div>
                <div><dt>Status</dt><dd>{{ current.draftCreated ? 'Simulated draft created' : 'Not created' }}</dd></div>
              </dl>
              <p v-if="current.draftCreated" class="subtle">No external PR URL exists. Nothing was merged; merging remains a manual human repository action.</p>
            </div>
            <div class="demo-panel">
              <h4>Publication requirements</h4>
              <dl class="demo-review-list">
                <div><dt>Approved scope</dt><dd>{{ current.corrected ? '2 of 2 files in scope' : 'Incomplete scope' }}</dd></div>
                <div><dt>Fresh checks</dt><dd>{{ current.checkRun === 'passed' ? 'Passed' : current.checkRun === 'failed' ? 'Failed' : 'Not run' }}</dd></div>
                <div><dt>Matching approval</dt><dd>{{ approvedNow ? 'Present' : 'Required' }}</dd></div>
                <div><dt>Draft state</dt><dd>{{ current.draftCreated ? 'Created already' : 'Not created' }}</dd></div>
              </dl>
              <p class="subtle">Creating a sample draft is separate from approval and never calls GitHub.</p>
            </div>
          </div>

          <div v-if="stageNotice" :class="stageNoticeClass" role="note">
            <strong>{{ stageNotice.title }}</strong>
            <span>{{ stageNotice.body }}</span>
          </div>

          <div class="demo-actions">
            <template v-if="state.stage === 'task'">
              <button type="button" class="button primary" @click="goToStage('changes')">
                Inspect proposed change
                <DemoIcon :src="arrowRightIcon" />
              </button>
            </template>

            <template v-else-if="state.stage === 'changes'">
              <button v-if="!current.corrected" type="button" class="button primary" @click="perform({ type: 'applyCorrection' })">
                Apply predefined correction
                <DemoIcon :src="arrowRightIcon" />
              </button>
              <button v-else-if="current.checkRun !== 'passed'" type="button" class="button primary" @click="goToStage('checks')">
                Go to sample checks
                <DemoIcon :src="checksIcon" />
              </button>
              <button v-else-if="!approvedNow" type="button" class="button primary" @click="goToStage('review')">
                Review these changes
                <DemoIcon :src="diffIcon" />
              </button>
              <button v-else type="button" class="button primary" @click="goToStage('draft')">
                Review sample draft
                <DemoIcon :src="arrowRightIcon" />
              </button>
              <button v-if="!current.corrected" type="button" class="button" @click="goToStage('checks')">See the failed check path</button>
            </template>

            <template v-else-if="state.stage === 'checks'">
              <button v-if="current.checkRun === 'not_run'" type="button" class="button primary" @click="perform({ type: 'runChecks' })">
                Run sample checks
                <DemoIcon :src="checksIcon" />
              </button>
              <button v-else-if="current.checkRun === 'failed'" type="button" class="button primary" @click="perform({ type: 'applyCorrection' })">
                Apply predefined correction
                <DemoIcon :src="diffIcon" />
              </button>
              <button v-else-if="!approvedNow" type="button" class="button primary" @click="goToStage('review')">
                Review these changes
                <DemoIcon :src="diffIcon" />
              </button>
              <button v-else type="button" class="button primary" @click="goToStage('draft')">
                Review sample draft
                <DemoIcon :src="arrowRightIcon" />
              </button>
            </template>

            <template v-else-if="state.stage === 'review'">
              <button v-if="canApproveNow" type="button" class="button primary" @click="perform({ type: 'approve' })">
                Approve this sample candidate
                <DemoIcon :src="checkIcon" />
              </button>
              <button v-else-if="approvedNow" type="button" class="button primary" @click="goToStage('draft')">
                Review sample draft
                <DemoIcon :src="arrowRightIcon" />
              </button>
              <button v-else type="button" class="button primary" @click="goToStage(current.corrected || current.checkRun === 'failed' ? 'checks' : 'changes')">
                {{ current.corrected ? 'Go to sample checks' : 'Inspect predefined correction' }}
                <DemoIcon :src="arrowRightIcon" />
              </button>
            </template>

            <template v-else>
              <button v-if="canDraftNow" type="button" class="button primary" @click="perform({ type: 'createDraft' })">
                Create sample draft
                <DemoIcon :src="arrowRightIcon" />
              </button>
              <button v-else-if="current.draftCreated" type="button" class="button primary" @click="resetDemo">
                <DemoIcon :src="refreshIcon" />
                Replay sample
              </button>
              <button v-else type="button" class="button primary" @click="goToStage(approvedNow ? 'review' : 'checks')">
                {{ approvedNow ? 'Review sample approval' : 'Return to sample checks' }}
                <DemoIcon :src="arrowRightIcon" />
              </button>
            </template>
          </div>
        </section>
      </div>

      <footer class="demo-explorer-footer">
        <span class="demo-identity">{{ currentIdentity }}</span>
        <div class="button-row">
          <button v-if="approvedNow" type="button" class="button small" @click="changeCandidate">
            Try a changed candidate
          </button>
          <span v-else class="subtle demo-change-hint">Approve the current sample to try a change after approval.</span>
          <button v-if="mode === 'compact'" type="button" class="button small" @click="resetDemo">
            <DemoIcon :src="refreshIcon" />
            Reset sample
          </button>
          <RouterLink v-if="mode === 'compact'" class="button small" :to="demoLink">
            Open full demo
            <DemoIcon :src="arrowRightIcon" />
          </RouterLink>
        </div>
        <span class="subtle demo-browser-note">Browser-only simulation</span>
      </footer>
    </section>

    <section v-if="mode === 'full'" class="demo-history card" aria-labelledby="demo-history-heading">
      <div class="section-head">
        <div>
          <h2 id="demo-history-heading">Attempt history</h2>
          <p class="subtle">Prior attempts and prior candidate evidence remain visible as history and never authorize the current candidate.</p>
        </div>
      </div>
      <ol class="demo-history-list">
        <li
          v-for="item in state.candidates"
          :key="item.candidate"
          class="demo-history-item"
          :class="{ 'is-current': item.candidate === current.candidate }"
          :aria-current="item.candidate === current.candidate ? 'true' : undefined"
        >
          <div class="demo-history-head">
            <strong>Attempt {{ item.attempt }} · candidate {{ item.candidate }}</strong>
            <span v-if="item.candidate === current.candidate" class="tag">Current candidate</span>
            <span v-if="item.parentAttempt" class="subtle">parent attempt {{ item.parentAttempt }}</span>
          </div>
          <p>{{ candidateHistoryLabel(item) }}</p>
          <p class="subtle">
            contactPreference: {{ item.corrected ? item.preference : 'not returned' }} ·
            files: {{ changedFilesForCandidate(item).join(', ') }} ·
            approval: {{ item.approved ? 'recorded' : 'none' }} ·
            draft: {{ item.draftCreated ? 'simulated draft created' : 'none' }}
          </p>
        </li>
      </ol>
    </section>

    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</div>
  </div>
</template>
