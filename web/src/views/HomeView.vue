<template>
  <div class="page home-page">
    <section class="hero" aria-labelledby="home-heading">
      <p class="eyebrow">Self-hosted developer tool · Formerly Jules Supervisor</p>
      <h1 id="home-heading">Agent Supervisor</h1>
      <p class="hero-lead">
        Take a planned issue through a Claude Code, Codex, or OpenCode run, independent verification, and human draft-PR review.
        Your code, credentials, and run history stay on your infrastructure.
      </p>
      <div class="hero-actions">
        <RouterLink class="button primary large" to="/demo">Try the demo</RouterLink>
        <RouterLink class="button large" to="/connect">Connect your repo</RouterLink>
      </div>
      <p class="subtle">No sign-in needed to replay the recorded synthetic demo. Agent Supervisor never merges automatically.</p>
    </section>

    <section class="feature-grid" aria-label="How Agent Supervisor works">
      <article class="card">
        <h2>Plan work your way</h2>
        <p>Organize epics, stories, tasks, and dependencies. Link an existing GitHub issue, preview and publish a new one, or keep tasks internal by default.</p>
      </article>
      <article class="card">
        <h2>Choose an approved runner</h2>
        <p>Use the repository default or pick an enabled runner for one task. Pinned CLI versions, explicit provider configuration, and readiness are checked before queueing.</p>
      </article>
      <article class="card">
        <h2>Verify independently</h2>
        <p>Run the repository's configured tests plus an OpenAPI response contract check in a fresh verification workspace. Evidence is bound to the exact candidate patch.</p>
      </article>
      <article class="card">
        <h2>Review and publish a draft</h2>
        <p>A human approves the verified candidate. Publication opens one draft PR against an allowed branch; merging stays governed by repository rules.</p>
      </article>
    </section>

    <section class="card callout">
      <h2>What you can inspect in the demo</h2>
      <p>The recorded permit-form run shows a first attempt that passes tests but diverges from the API contract and is blocked, followed by a corrected attempt that passes fresh checks and becomes a draft PR.</p>
      <RouterLink class="button primary" to="/demo">Open the recorded replay</RouterLink>
    </section>
  </div>
</template>
