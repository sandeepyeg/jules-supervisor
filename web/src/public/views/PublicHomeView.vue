<script setup lang="ts">
import { nextTick, onMounted, watch } from 'vue';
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
import outcomeShot from '../assets/screenshots/workspace-outcome.jpg';
import diffShot from '../assets/screenshots/workspace-diff.jpg';
import checksShot from '../assets/screenshots/workspace-checks.jpg';
import activityShot from '../assets/screenshots/workspace-activity.jpg';

const route = useRoute();

async function scrollToRequestedSection() {
  await nextTick();
  if (route.query.section !== 'how-it-works') return;
  requestAnimationFrame(() => document.getElementById('how-it-works')?.scrollIntoView?.({ block: 'start' }));
}

onMounted(scrollToRequestedSection);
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
        <figure class="public-showcase-card">
          <img :src="workShot" alt="Work dashboard showing blocked, needs-input and review-ready tasks with next actions and pagination" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Prioritized work dashboard</strong>
            <span>Blocked and waiting tasks surface first with a clear next action, search, filters and consistent pagination.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="planningShot" alt="Planning board showing epics with scoped tasks, acceptance criteria, dependencies and status" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Epic and dependency planning</strong>
            <span>Group work into epics with scoped tasks, acceptance criteria, check profiles and dependency ordering.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="createTaskShot" alt="Focused add story or task modal with task basics, GitHub issue option and task contract sections" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Focused task creation</strong>
            <span>A centered, scroll-locked modal groups task basics, optional GitHub issue linking and the task contract.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="settingsShot" alt="Project settings with tabs for General, Runners, Model routing and Memory plus connection and publishing controls" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Tabbed project settings</strong>
            <span>Connection, publishing target, runners, routing and repository memory are organized into focused tabs.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="outcomeShot" alt="Task review overview showing the agent outcome, review status and draft PR action" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Outcome and next action</strong>
            <span>Readable agent summaries, review status and the next safe action at a glance.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="diffShot" alt="GitHub-style diff view with green additions, red removals, line numbers and patch downloads" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Clear, GitHub-style diffs</strong>
            <span>Green additions, red removals, line numbers, changed-file stats and full-patch download.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="checksShot" alt="Independent check results showing tests and API contract checks passed for the candidate" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Independent check evidence</strong>
            <span>Required checks are bound to the candidate and shown with their status and logs.</span>
          </figcaption>
        </figure>
        <figure class="public-showcase-card">
          <img :src="activityShot" alt="Paginated activity timeline showing worker progress, tool use and review events" width="1440" height="900" loading="lazy" decoding="async" />
          <figcaption>
            <strong>Readable activity history</strong>
            <span>Paginated events explain what the worker did, with expandable technical details.</span>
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
  </div>
</template>
