<script setup lang="ts">
import { nextTick, onMounted, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { SELF_HOST_URL } from '../links';
import taskIcon from '../assets/plus.svg';
import diffIcon from '../assets/file-diff.svg';
import checksIcon from '../assets/list-checks.svg';
import pullRequestIcon from '../assets/git-pull-request.svg';
import workflowIllustration from '../assets/workflow.svg';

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

    <section class="public-example" aria-labelledby="example-heading">
      <div>
        <p class="eyebrow">Concrete example</p>
        <h2 id="example-heading">A failed contract check becomes a reviewed change</h2>
        <p class="lead">The synthetic permit task first passes ordinary tests but misses a required API response field. Correcting the application and fixture produces a fresh candidate with bound check evidence, ready for human review.</p>
        <RouterLink class="button" to="/demo/">Open the interactive demo</RouterLink>
      </div>
      <div class="card example-card" aria-label="Example task summary">
        <div class="example-row"><strong>Task</strong><span>Add contact preference to a synthetic permit response</span></div>
        <div class="example-row"><strong>Failed check</strong><span>API contract: contactPreference is missing from the response fixture.</span></div>
        <div class="example-row"><strong>Corrected candidate</strong><span>src/form.js + fixtures/api-responses.json · 2 checks passed</span></div>
        <div class="example-row"><strong>Human decision</strong><span>Approve the exact candidate, then publish one draft PR. Merging stays manual.</span></div>
      </div>
    </section>

    <section id="how-it-works" class="public-section" aria-labelledby="how-heading">
      <p class="eyebrow">How it works</p>
      <h2 id="how-heading">A clear path from task to pull request</h2>
      <figure class="workflow-illustration">
        <img :src="workflowIllustration" width="960" height="280" loading="lazy" decoding="async" alt="Define a scoped task, inspect its changes, review checks and approve as a human, then publish a draft pull request." />
        <figcaption>Illustrated workflow. Explore the fictional example in the demo.</figcaption>
      </figure>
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
