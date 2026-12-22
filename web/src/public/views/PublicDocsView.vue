<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { PUBLIC_DOC_LINKS, SELF_HOST_URL } from '../links';
</script>

<template>
  <div class="page public-docs">
    <header class="page-header">
      <p class="eyebrow">Docs</p>
      <h1>Run Agent Supervisor on your own infrastructure</h1>
      <p class="lead">This public site is a standalone static artifact. It needs no backend, database, provider key or operator account. The private operator workspace and worker are installed separately.</p>
    </header>

    <section class="card" aria-labelledby="quickstart-heading">
      <h2 id="quickstart-heading">Quickstart on GitHub</h2>
      <p>Follow the repository quickstart to install the private web/API service, configure MySQL and a persistent portal secret, then open the operator workspace at <code>/app/</code>.</p>
      <p><a :href="PUBLIC_DOC_LINKS.quickstart" rel="noopener noreferrer">Open the self-hosting guide on GitHub</a></p>
    </section>

    <section class="card" aria-labelledby="milestones-heading">
      <h2 id="milestones-heading">Separate readiness milestones</h2>
      <ol class="steps-list">
        <li><strong>Web/API available:</strong> Node.js 24, locked dependencies or tested image, MySQL configured and <code>/health</code> reports the expected database mode.</li>
        <li><strong>Worker ready:</strong> a supported host/boundary, a pinned runner CLI, explicit provider configuration, repository mirror, preflight and isolation check pass. A healthy app container does not prove worker readiness.</li>
        <li><strong>Synthetic task completed:</strong> an explicitly authorized synthetic repository run demonstrates task, checks, correction, human approval and draft PR publication separately from this static demo.</li>
      </ol>
    </section>

    <section class="card" aria-labelledby="boundaries-heading">
      <h2 id="boundaries-heading">Access, privacy and current limits</h2>
      <ul class="criteria-list">
        <li>The private operator API uses a shared portal secret; it is not individual user identity or role-based access control. Keep the operator instance behind appropriate access controls.</li>
        <li>Self-hosting does not mean offline: configured model providers and GitHub receive task, code or repository data according to their configuration and terms.</li>
        <li>Verification checks validate supplied fixture samples and configured commands; they do not prove every runtime behavior. A human reviewer remains responsible for the diff and scope.</li>
        <li>The public demo is fictional and browser-only. It does not demonstrate live model quality or a production deployment.</li>
        <li>No public licence has been selected yet; confirm licensing and repository visibility before redistribution or public hosting.</li>
      </ul>
    </section>

    <section class="card" aria-labelledby="links-heading">
      <h2 id="links-heading">Detailed documentation</h2>
      <ul class="criteria-list">
        <li><a :href="PUBLIC_DOC_LINKS.runnerSetup" rel="noopener noreferrer">Runner setup, pinned versions and worker boundary</a></li>
        <li><a :href="PUBLIC_DOC_LINKS.deployment" rel="noopener noreferrer">Deployment, packaging and CI</a></li>
        <li><a :href="PUBLIC_DOC_LINKS.trustBoundary" rel="noopener noreferrer">Trust boundary, data flows and operator recovery</a></li>
        <li><a :href="PUBLIC_DOC_LINKS.syntheticTrial" rel="noopener noreferrer">Authorized synthetic workflow runbook</a></li>
      </ul>
      <div class="button-row">
        <RouterLink class="button" to="/demo/">Try interactive demo</RouterLink>
        <a class="button primary" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
      </div>
    </section>
  </div>
</template>
