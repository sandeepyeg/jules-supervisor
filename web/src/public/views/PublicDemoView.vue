<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { demoScenario, demoScenarioNotice, demoTimestamps, type DemoAttempt } from '../scenario';
import { SELF_HOST_URL } from '../links';

type DemoStep = 'failed' | 'review' | 'approved' | 'published' | 'changed';
type DemoTab = 'overview' | 'changes' | 'checks' | 'activity';

const step = ref<DemoStep>('failed');
const activeTab = ref<DemoTab>('overview');
const selectedFileIndex = ref(0);
const notice = ref('');
const failureNotice = ref('');

const currentAttempt = computed<DemoAttempt>(() => step.value === 'failed'
  ? demoScenario.attempts.blocked
  : demoScenario.attempts.corrected);

const isApproved = computed(() => step.value === 'approved' || step.value === 'published');
const isPublished = computed(() => step.value === 'published');
const isChanged = computed(() => step.value === 'changed');
const selectedFile = computed(() => {
  const files = currentAttempt.value.files || [];
  return files[Math.min(selectedFileIndex.value, Math.max(files.length - 1, 0))] || null;
});
const reviewLabel = computed(() => {
  if (step.value === 'changed') return 'Approval invalidated';
  if (step.value === 'published') return 'Simulated draft PR opened';
  if (step.value === 'approved') return 'Simulated approval recorded for this candidate';
  if (step.value === 'review') return 'Checks passed; approval not yet given';
  return 'Needs a correction';
});
const outcome = computed(() => {
  if (step.value === 'changed') {
    return 'The fictional candidate changed after simulated approval. The previous approval no longer applies; fresh checks and approval are required. Publication remains blocked.';
  }
  if (step.value === 'published') {
    return 'Simulated draft PR ready for this candidate. No GitHub request was made, no external URL exists, and merging remains a human action.';
  }
  if (step.value === 'approved') {
    return 'Simulated approval is recorded for this exact fictional candidate. Publishing is a separate deliberate step and creates one simulated draft PR, never a merge.';
  }
  return currentAttempt.value.outcome;
});

const stepNotice = computed(() => {
  if (step.value === 'published') return `Simulated draft PR at ${demoTimestamps.simulatedPublishedAt} · fictional only · no external link`;
  if (step.value === 'changed') return `Candidate changed at ${demoTimestamps.candidateChangedAt} · previous approval invalidated`;
  if (step.value === 'approved') return `Simulated approval at ${demoTimestamps.simulatedApprovedAt} · local demo state only`;
  if (step.value === 'review') return `Attempt 2 linked from attempt 1 · fresh checks passed at ${demoTimestamps.correctedCompletedAt} · a human must still approve`;
  return `Attempt 1 blocked at ${demoTimestamps.blockedCompletedAt} · checks_failed · nothing published`;
});
const activityEvents = computed(() => isChanged.value
  ? [
      ...currentAttempt.value.events,
      {
        time: '10:27',
        label: 'Candidate changed — previous approval invalidated',
        detail: 'The changed candidate needs fresh checks and a fresh human approval before any publication.',
        technical: 'run.candidate_changed'
      }
    ]
  : currentAttempt.value.events);

function goStep(next: DemoStep) {
  step.value = next;
  failureNotice.value = '';
  notice.value = '';
  selectedFileIndex.value = 0;
  if (next === 'review') activeTab.value = 'changes';
  else activeTab.value = 'overview';
}

function createCorrectedAttempt() {
  goStep('review');
  notice.value = 'Pre-scripted correction: linked attempt 2 uses the same task and base revision; attempt 1 remains in history.';
}

function attemptPublish() {
  failureNotice.value = '';
  notice.value = '';
  if (step.value === 'failed') {
    failureNotice.value = 'Publication blocked: the required API contract check failed for this candidate. Correct the application and fixture, then rerun checks. No external request was made.';
    return;
  }
  if (step.value === 'review') {
    failureNotice.value = 'Publication blocked: approve this exact candidate before publishing. Checks passing alone is not approval.';
    return;
  }
  if (step.value === 'changed') {
    failureNotice.value = 'Publication blocked: the candidate changed after approval. Reload the current candidate, rerun checks, and approve again.';
    return;
  }
  if (step.value === 'approved') {
    goStep('published');
    notice.value = 'Simulated draft PR opened against feature/phase-10. No GitHub request was sent and nothing was merged.';
    return;
  }
  notice.value = 'This fictional draft PR already exists in the local demo; there is no real external PR to open.';
}

function simulateApproval() {
  if (step.value !== 'review') return;
  goStep('approved');
  notice.value = 'Simulated approval recorded for this exact candidate in local demo state only. Publication is still a separate action.';
}

function simulateCandidateChange() {
  goStep('changed');
  failureNotice.value = 'A changed candidate invalidated the earlier simulated approval. Publication is blocked until checks and approval are refreshed.';
}

function resetDemo() {
  goStep('failed');
  failureNotice.value = '';
  notice.value = 'Demo reset to the initial failed check. No data was stored or sent.';
}

function openTab(tab: DemoTab) {
  activeTab.value = tab;
  requestAnimationFrame(() => document.getElementById(`demo-tab-${tab}`)?.focus());
}

function onTabKeydown(event: KeyboardEvent) {
  const tabs: DemoTab[] = ['overview', 'changes', 'checks', 'activity'];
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
</script>

<template>
  <div class="page public-demo">
    <div class="demo-label" role="note">
      <strong>{{ demoScenarioNotice }}</strong>
      <span>{{ stepNotice }}</span>
    </div>

    <section class="demo-controls card" aria-labelledby="demo-steps-heading">
      <div class="section-head">
        <div>
          <p class="eyebrow">Interactive demo · fictional task</p>
          <h2 id="demo-steps-heading">Fictional task walkthrough</h2>
        </div>
        <button type="button" class="button" @click="resetDemo">Reset demo</button>
      </div>
      <div class="attempt-switcher" role="group" aria-label="Demo steps">
        <button type="button" class="button" :class="{ primary: step === 'failed' }" :aria-pressed="step === 'failed'" @click="goStep('failed')">1 · Failed check</button>
        <button type="button" class="button" :class="{ primary: step === 'review' }" :aria-pressed="step === 'review'" @click="goStep('review')">2 · Corrected review</button>
        <button type="button" class="button" :class="{ primary: step === 'approved' }" :aria-pressed="step === 'approved'" @click="goStep('approved')">3 · Simulated approval</button>
        <button type="button" class="button" :class="{ primary: step === 'published' }" :aria-pressed="step === 'published'" @click="goStep('published')">4 · Simulated draft PR</button>
        <button type="button" class="button" :class="{ primary: step === 'changed' }" :aria-pressed="step === 'changed'" @click="goStep('changed')">Candidate changed</button>
      </div>
      <p class="subtle">Guided route or free exploration. All names, timestamps, checks and diffs are fictional and stay in this browser tab. No model, GitHub or operator API is called.</p>
    </section>

    <div v-if="failureNotice" class="notice error" role="alert">{{ failureNotice }}</div>
    <div v-if="notice" class="success-note" role="status">{{ notice }}</div>

    <section class="task-header">
      <div>
        <p class="eyebrow">
          Attempt {{ isChanged ? 3 : currentAttempt.attempt }}
          <template v-if="isChanged">· changed after approval</template>
          <template v-else-if="currentAttempt.parentAttempt">· parent attempt {{ currentAttempt.parentAttempt }}</template>
          · Fictional candidate
        </p>
        <h1>{{ demoScenario.title }}</h1>
        <p class="subtle">{{ demoScenario.repositoryLabel }} · synthetic scope only</p>
      </div>
      <span class="status-badge" :class="isPublished ? 'review_ready' : step === 'failed' || isChanged ? 'blocked' : 'review_ready'">{{ reviewLabel }}</span>
    </section>

    <section class="card task-action-strip" aria-label="Simulated next action">
      <div>
        <p class="eyebrow">Next action</p>
        <strong>{{ outcome }}</strong>
      </div>
      <div class="button-row">
        <button v-if="step === 'failed'" type="button" class="button primary" @click="createCorrectedAttempt">Create corrected attempt</button>
        <button v-if="step === 'review'" type="button" class="button primary" @click="simulateApproval">Approve these changes (simulated)</button>
        <button v-if="step === 'review' || step === 'failed' || step === 'changed'" type="button" class="button" @click="attemptPublish">Simulate publish draft PR</button>
        <button v-if="step === 'approved'" type="button" class="button primary" @click="attemptPublish">Publish draft PR (simulated)</button>
        <button v-if="step === 'published'" type="button" class="button" @click="simulateCandidateChange">Try candidate changed</button>
        <button v-if="step === 'changed'" type="button" class="button primary" @click="goStep('review')">Reload corrected candidate</button>
        <button v-if="isPublished || step === 'approved' || step === 'changed'" type="button" class="button" @click="resetDemo">Reset demo</button>
        <a class="button" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
      </div>
    </section>

    <div class="tabs" role="tablist" aria-label="Demo task details">
      <button id="demo-tab-overview" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'overview'" :tabindex="activeTab === 'overview' ? 0 : -1" aria-controls="demo-panel" @click="openTab('overview')" @keydown="onTabKeydown">Overview</button>
      <button id="demo-tab-changes" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'changes'" :tabindex="activeTab === 'changes' ? 0 : -1" aria-controls="demo-panel" @click="openTab('changes')" @keydown="onTabKeydown">Changes</button>
      <button id="demo-tab-checks" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'checks'" :tabindex="activeTab === 'checks' ? 0 : -1" aria-controls="demo-panel" @click="openTab('checks')" @keydown="onTabKeydown">Checks</button>
      <button id="demo-tab-activity" type="button" role="tab" class="tab-button" :aria-selected="activeTab === 'activity'" :tabindex="activeTab === 'activity' ? 0 : -1" aria-controls="demo-panel" @click="openTab('activity')" @keydown="onTabKeydown">Activity</button>
    </div>

    <section id="demo-panel" role="tabpanel" :aria-labelledby="`demo-tab-${activeTab}`" tabindex="0" class="task-tab-panel">
      <template v-if="activeTab === 'overview'">
        <div class="card">
          <h2>Outcome</h2>
          <p>{{ outcome }}</p>
          <div v-if="step === 'failed'" class="notice error" role="note">
            <strong>Publication blocked.</strong>
            <span>{{ currentAttempt.blockedReason }}</span>
          </div>
          <div v-if="step === 'published'" class="notice" role="note">
            <strong>Simulated draft PR summary:</strong> one fictional draft against <code>feature/phase-10</code>. There is no external URL, no GitHub call, and no merge action.
          </div>
          <div v-if="step === 'changed'" class="notice error" role="note">
            <strong>Approval invalidated.</strong> This is a local candidate-change scenario; publish stays blocked until a fresh review.
          </div>
          <h3>Approved scope</h3>
          <p>{{ demoScenario.repositoryLabel }} · files limited to <code v-for="path in demoScenario.approvedPaths" :key="path">{{ path }} </code></p>
          <h3>Acceptance criteria</h3>
          <ul class="criteria-list">
            <li v-for="criterion in demoScenario.acceptanceCriteria" :key="criterion">{{ criterion }}</li>
          </ul>
        </div>
      </template>

      <template v-else-if="activeTab === 'changes'">
        <div class="changes-layout">
          <aside class="card">
            <h2>Changed files</h2>
            <ul class="diff-file-list">
              <li v-for="(file, index) in currentAttempt.files" :key="file.path">
                <button type="button" class="file-button" :aria-current="index === selectedFileIndex" @click="selectedFileIndex = index; activeTab = 'changes'">
                  {{ file.path }}
                  <span v-if="file.binary" class="tag">Binary</span>
                  <span v-else-if="!file.diff" class="tag">No text diff</span>
                </button>
              </li>
            </ul>
            <p class="subtle">Select one file to inspect its diff.</p>
          </aside>
          <section class="card diff-panel">
            <div class="diff-toolbar">
              <h2>{{ selectedFile?.path }}</h2>
              <span class="tag">Fictional candidate</span>
            </div>
            <div v-if="selectedFile?.binary" class="empty-state">
              <h3>Binary file — preview not available</h3>
              <p class="subtle">The fictional file list marks this binary asset; no text diff is invented.</p>
            </div>
            <div v-else-if="!selectedFile?.diff" class="empty-state">
              <h3>No text diff to preview</h3>
              <p class="subtle">This fictional file is listed as changed without text content. Nothing is inferred or invented.</p>
            </div>
            <pre v-else class="diff-output" tabindex="0" :aria-label="`Demo diff for ${selectedFile?.path}`">{{ selectedFile?.diff }}</pre>
          </section>
        </div>
      </template>

      <template v-else-if="activeTab === 'checks'">
        <div v-if="isChanged" class="notice warning" role="note">
          <strong>Stale evidence.</strong>
          <span>These checks were produced for the previous candidate and cannot support approval of a later change.</span>
        </div>
        <div class="check-list">
          <article v-for="check in currentAttempt.checks" :key="check.checkKey" class="check-card">
            <div class="check-head">
              <div class="check-title">
                <span aria-hidden="true">{{ check.status === 'passed' ? '✓' : '!' }}</span>
                {{ check.checkKey }}
                <span class="tag">{{ check.required ? 'Required' : 'Optional' }}</span>
              </div>
              <span class="status-badge" :class="check.status">{{ check.status }}</span>
            </div>
            <p class="check-meta">{{ check.detail }}</p>
            <details>
              <summary>View log</summary>
              <pre class="log-output" tabindex="0" :aria-label="`${check.checkKey} demo log`">{{ check.log }}</pre>
            </details>
          </article>
        </div>
      </template>

      <template v-else>
        <ol class="timeline">
          <li v-for="event in activityEvents" :key="`${event.time}-${event.label}`" class="timeline-item">
            <span class="timeline-seq">{{ event.time }}</span>
            <div>
              <span class="timeline-description">{{ event.label }}</span>
              <p class="subtle">{{ event.detail }}</p>
              <details>
                <summary>Technical details</summary>
                <code>{{ event.technical }}</code>
              </details>
            </div>
          </li>
        </ol>
      </template>
    </section>

    <div class="public-demo-footer">
      <RouterLink class="button" to="/">Exit demo</RouterLink>
      <RouterLink class="button" to="/docs/">Docs and limits</RouterLink>
      <a class="button primary" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
    </div>
  </div>
</template>
