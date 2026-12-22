<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router';
</script>

<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <header class="site-header">
      <div class="brand">
        <RouterLink to="/" class="brand-link">
          <span class="brand-mark" aria-hidden="true">AS</span>
          <span>
            <strong>Agent Supervisor</strong>
            <span class="brand-sub">Formerly Jules Supervisor</span>
          </span>
        </RouterLink>
      </div>
      <nav aria-label="Primary">
        <RouterLink to="/">Home</RouterLink>
        <RouterLink to="/demo">Demo</RouterLink>
        <RouterLink to="/connect">Connect your repo</RouterLink>
        <RouterLink to="/planning">Planning</RouterLink>
        <RouterLink to="/projects">Operator workspace</RouterLink>
      </nav>
    </header>
    <main id="main-content" tabindex="-1">
      <RouterView />
    </main>
    <footer class="site-footer">
      <p>Agent Supervisor · Formerly Jules Supervisor · Self-hosted · Human merge required</p>
    </footer>
  </div>
</template>
