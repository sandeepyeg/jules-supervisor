<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { SELF_HOST_URL } from '../links';
import WorkflowExplorer from '../components/WorkflowExplorer.vue';
import taskIcon from '../assets/plus.svg';
import diffIcon from '../assets/file-diff.svg';
import checksIcon from '../assets/list-checks.svg';
import pullRequestIcon from '../assets/git-pull-request.svg';
import workShot from '../assets/screenshots/workspace-work.jpg';
import planningShot from '../assets/screenshots/workspace-planning.jpg';
import createTaskShot from '../assets/screenshots/workspace-create-task.jpg';
import settingsShot from '../assets/screenshots/workspace-settings.jpg';
import memoryShot from '../assets/screenshots/workspace-memory.jpg';
import outcomeShot from '../assets/screenshots/workspace-outcome.jpg';
import diffShot from '../assets/screenshots/workspace-diff.jpg';
import checksShot from '../assets/screenshots/workspace-checks.jpg';
import activityShot from '../assets/screenshots/workspace-activity.jpg';

const route = useRoute();

const showcaseItems = [
  {
    src: workShot,
    title: 'Prioritized work dashboard',
    caption: 'Blocked and waiting tasks surface first with a clear next action, search, filters and consistent pagination.',
    alt: 'Work dashboard showing blocked, needs-input and review-ready tasks with next actions and pagination'
  },
  {
    src: planningShot,
    title: 'Epic and dependency planning',
    caption: 'Group work into epics with scoped tasks, acceptance criteria, check profiles and dependency ordering.',
    alt: 'Planning board showing epics with scoped tasks, acceptance criteria, dependencies and status'
  },
  {
    src: createTaskShot,
    title: 'Focused task creation',
    caption: 'A centered, scroll-locked modal groups task basics, optional GitHub issue linking and the task contract.',
    alt: 'Focused add story or task modal with task basics, GitHub issue option and task contract sections'
  },
  {
    src: settingsShot,
    title: 'Tabbed project settings',
    caption: 'Connection, publishing target, runners, routing and repository memory are organized into focused tabs.',
    alt: 'Project settings with tabs for General, Runners, Model routing and Memory plus connection and publishing controls'
  },
  {
    src: memoryShot,
    title: 'Repository memory',
    caption: 'Bounded lessons from failed checks and verified changes can be inspected, added or removed before future prompts use them.',
    alt: 'Project settings Memory tab showing repository convention and pitfall notes with controls to add or remove them'
  },
  {
    src: outcomeShot,
    title: 'Outcome and next action',
    caption: 'Readable agent summaries, review status and the next safe action at a glance.',
    alt: 'Task review overview showing the agent outcome, review status and draft PR action'
  },
  {
    src: diffShot,
    title: 'Clear, GitHub-style diffs',
    caption: 'Green additions, red removals, line numbers, changed-file stats and full-patch download.',
    alt: 'GitHub-style diff view with green additions, red removals, line numbers and patch downloads'
  },
  {
    src: checksShot,
    title: 'Independent check evidence',
    caption: 'Required checks are bound to the candidate and shown with their status and logs.',
    alt: 'Independent check results showing tests and API contract checks passed for the candidate'
  },
  {
    src: activityShot,
    title: 'Readable activity history',
    caption: 'Paginated events explain what the worker did, with expandable technical details.',
    alt: 'Paginated activity timeline showing worker progress, tool use and review events'
  }
];

const selectedShowcaseIndex = ref<number | null>(null);
const selectedShowcase = computed(() => (
  selectedShowcaseIndex.value === null ? null : showcaseItems[selectedShowcaseIndex.value]
));
const lightboxPosition = computed(() => (
  selectedShowcaseIndex.value === null ? '' : `${selectedShowcaseIndex.value + 1} / ${showcaseItems.length}`
));
let previousBodyOverflow = '';
let previousFocus: HTMLElement | null = null;

function openShowcase(index: number) {
  if (selectedShowcaseIndex.value === null) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  selectedShowcaseIndex.value = index;
  nextTick(() => document.querySelector<HTMLElement>('.public-lightbox-close')?.focus());
}

function closeShowcase() {
  if (selectedShowcaseIndex.value === null) return;
  selectedShowcaseIndex.value = null;
  document.body.style.overflow = previousBodyOverflow;
  const target = previousFocus;
  previousFocus = null;
  if (target && document.contains(target)) nextTick(() => target.focus());
}

function stepShowcase(direction: 1 | -1) {
  if (selectedShowcaseIndex.value === null) return;
  const next = (selectedShowcaseIndex.value + direction + showcaseItems.length) % showcaseItems.length;
  selectedShowcaseIndex.value = next;
}

function handleShowcaseKeydown(event: KeyboardEvent) {
  if (selectedShowcaseIndex.value === null) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeShowcase();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stepShowcase(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    stepShowcase(1);
  }
}

async function scrollToRequestedSection() {
  await nextTick();
  if (route.query.section !== 'how-it-works') return;
  requestAnimationFrame(() => document.getElementById('how-it-works')?.scrollIntoView?.({ block: 'start' }));
}

onMounted(() => {
  window.addEventListener('keydown', handleShowcaseKeydown);
  scrollToRequestedSection();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleShowcaseKeydown);
  closeShowcase();
});
watch(() => route.query.section, scrollToRequestedSection);
</script>

<template>
  <div class="page public-home">
    <section class="hero public-hero" aria-labelledby="public-home-heading">
      <p class="eyebrow">Scoped coding tasks · inspectable changes</p>
      <h1 id="public-home-heading">From coding task to reviewed changes.</h1>
      <p class="hero-lead">Run a task with your configured coding agent, inspect the patch and check results, then open a draft pull request.</p>
      <div class="hero-actions">
        <RouterLink class="button primary large" to="/demo/">Try interactive demo</RouterLink>
        <a class="button large" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
      </div>
    </section>

    <section id="how-it-works" class="public-section public-interactive-section" aria-labelledby="how-heading">
      <p class="eyebrow">Interactive example</p>
      <h2 id="how-heading">See why a passing test is not enough.</h2>
      <p class="lead">Inspect a fictional permit response, apply a predefined application-and-fixture correction, run scripted sample checks, and decide separately whether to approve and create a simulated draft.</p>
      <WorkflowExplorer mode="compact" />
    </section>

    <section id="workspace-preview" class="public-section public-showcase" aria-labelledby="showcase-heading">
      <p class="eyebrow">Inside the operator workspace</p>
      <h2 id="showcase-heading">Built for planning, reviewing and verifying exact changes.</h2>
      <p class="lead">Anonymized screenshots from a local synthetic permit workspace: organize epics and tasks, configure runners and checks, then inspect outcomes, line-by-line diffs, independent checks and activity history.</p>
      <div class="public-showcase-grid">
        <figure v-for="(item, index) in showcaseItems" :key="item.title" class="public-showcase-card">
          <button type="button" class="public-showcase-open" :aria-label="`Open screenshot: ${item.title}`" @click="openShowcase(index)">
            <img :src="item.src" :alt="item.alt" width="1440" height="900" loading="lazy" decoding="async" />
            <span class="public-showcase-zoom" aria-hidden="true">View</span>
          </button>
          <figcaption>
            <strong>{{ item.title }}</strong>
            <span>{{ item.caption }}</span>
          </figcaption>
        </figure>
      </div>
    </section>

    <section class="public-section" aria-labelledby="features-heading">
      <p class="eyebrow">Workflow safeguards</p>
      <h2 id="features-heading">A clear path from task to pull request</h2>
      <div class="feature-grid">
        <article class="card">
          <img class="feature-icon" :src="taskIcon" width="24" height="24" alt="" aria-hidden="true" />
          <h3>Describe the change</h3>
          <p>Set acceptance criteria and approved files. Project defaults are shown once before you start.</p>
        </article>
        <article class="card">
          <img class="feature-icon" :src="diffIcon" width="24" height="24" alt="" aria-hidden="true" />
          <h3>Inspect the exact change and checks</h3>
          <p>Review the diff and independent check evidence, with failed requirements explained in plain language.</p>
        </article>
        <article class="card">
          <img class="feature-icon" :src="checksIcon" width="24" height="24" alt="" aria-hidden="true" />
          <h3>Approve as a human</h3>
          <p>Checks passing is not approval. A reviewer approves the exact candidate and its digest.</p>
        </article>
        <article class="card">
          <img class="feature-icon" :src="pullRequestIcon" width="24" height="24" alt="" aria-hidden="true" />
          <h3>Publish one draft PR</h3>
          <p>An explicit action opens one draft pull request against a configured target branch. Merging stays manual.</p>
        </article>
      </div>
    </section>

    <section class="public-section" aria-labelledby="limits-heading">
      <p class="eyebrow">Self-hosted and honest about limits</p>
      <h2 id="limits-heading">Run it on your own infrastructure.</h2>
      <p>Agent Supervisor is a self-hosted operator workspace. This public site and browser-only demo are separate from the private operator instance you install and run.</p>
      <p>Supported adapters are Claude Code, Codex and OpenCode with explicit pinned versions and readiness checks—not arbitrary plug-and-play agents. This demo is fictional; no live execution or verified production deployment is claimed.</p>
      <p>Task prompts and the files your agent reads may be sent to the model provider you configure. Review provider data-handling terms before using private information.</p>
      <div class="hero-actions">
        <a class="button primary" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
        <RouterLink class="button" to="/docs/">Read docs and limits</RouterLink>
      </div>
    </section>

    <div v-if="selectedShowcase" class="public-lightbox" role="dialog" aria-modal="true" :aria-label="`Screenshot: ${selectedShowcase.title}`" @click.self="closeShowcase">
      <div class="public-lightbox-card">
        <div class="public-lightbox-head">
          <div>
            <strong>{{ selectedShowcase.title }}</strong>
            <span>{{ selectedShowcase.caption }}</span>
          </div>
          <button type="button" class="public-lightbox-close" aria-label="Close screenshot" @click="closeShowcase">×</button>
        </div>
        <div class="public-lightbox-media">
          <img :src="selectedShowcase.src" :alt="selectedShowcase.alt" width="1440" height="900" />
        </div>
        <div class="public-lightbox-foot">
          <button type="button" class="button small" @click="stepShowcase(-1)">← Previous</button>
          <span class="subtle">{{ lightboxPosition }}</span>
          <button type="button" class="button small" @click="stepShowcase(1)">Next →</button>
        </div>
      </div>
    </div>
  </div>
</template>
