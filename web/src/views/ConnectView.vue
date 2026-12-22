<template>
  <div class="page connect-page">
    <header class="page-header">
      <p class="eyebrow">Self-hosted setup</p>
      <h1>Connect your repository</h1>
      <p class="lead">
        Agent Supervisor runs on your own server or developer machine. Account onboarding is not required yet — configure one explicitly opted-in repository and the runner you have approved.
      </p>
    </header>

    <div class="connect-grid">
      <section class="card">
        <h2>1. Install and configure</h2>
        <ol class="steps-list">
          <li>Install the Node.js app dependencies and create <code>.env</code> from <code>.env.example</code>.</li>
          <li>Set <code>PORTAL_SECRET</code>, MySQL connection values, and <code>AGENT_REPOSITORY_IDS</code> to the one repository you are connecting.</li>
          <li>Set <code>GITHUB_OWNER</code>, <code>GITHUB_REPO</code>, and a least-privilege <code>GITHUB_TOKEN</code> for that repository only.</li>
          <li>Set <code>AGENT_REPOSITORY_SOURCE_DIR</code> to a local clone/mirror and keep worker credentials out of the runner environment.</li>
        </ol>
      </section>
      <section class="card">
        <h2>2. Approve a runner and checks</h2>
        <ol class="steps-list">
          <li>Install a pinned Claude Code, Codex, or OpenCode CLI and set its <code>AGENT_*_VERSION</code>, model/provider, and permission variables.</li>
          <li>Run <code>node scripts/agent-isolation-check.js</code> in the dedicated worker account or container. Sentinel files and host GitHub credentials must be unreachable.</li>
          <li>Configure the repository's enabled runners, required default runner, and allowed draft-PR base branches in the operator workspace.</li>
          <li>Register the repository's check profile (tests command plus OpenAPI fixture path) before launching work.</li>
        </ol>
      </section>
      <section class="card">
        <h2>3. Open the operator workspace</h2>
        <p>Sign in with <code>PORTAL_SECRET</code> to import an issue or create an internal task, launch a run, review evidence, approve, and publish a draft PR.</p>
        <RouterLink class="button primary" to="/projects">Open operator workspace</RouterLink>
        <p class="subtle">See <code>docs/agent-supervisor/github-setup.md</code>, <code>docs/agent-supervisor/runner-setup.md</code>, and <code>docs/agent-supervisor/cutover.md</code> in the repository for full setup and rollback instructions.</p>
      </section>
    </div>

    <section class="card callout">
      <h2>Not ready to connect yet?</h2>
      <p>Replay the synthetic permit-form run to see the blocked and passing review states.</p>
      <RouterLink class="button" to="/demo">Try the demo</RouterLink>
    </section>
  </div>
</template>
