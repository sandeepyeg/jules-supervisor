<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router';
import { PUBLIC_DOC_LINKS, SELF_HOST_URL } from './links';
import brandMark from './assets/brand-mark.svg';
import iconLicense from './assets/lucide-LICENSE.txt?url&no-inline';
import fontLicenses from './assets/fonts/licenses.txt?url&no-inline';

function focusMain(event: MouseEvent) {
  event.preventDefault();
  const main = document.getElementById('public-main');
  main?.focus();
  main?.scrollIntoView?.({ block: 'start' });
}
</script>

<template>
  <div class="public-shell">
    <a class="skip-link" href="#public-main" @click="focusMain">Skip to main content</a>
    <header class="site-header public-site-header">
      <RouterLink to="/" class="brand-link">
        <img class="brand-mark" :src="brandMark" alt="" width="40" height="40" />
        <span><strong>Agent Supervisor</strong></span>
      </RouterLink>
      <nav aria-label="Public navigation">
        <RouterLink :to="{ path: '/', query: { section: 'how-it-works' } }">How it works</RouterLink>
        <RouterLink to="/demo/">Demo</RouterLink>
        <RouterLink to="/docs/">Docs</RouterLink>
      </nav>
      <a class="button primary" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
    </header>
    <main id="public-main" tabindex="-1">
      <RouterView />
    </main>
    <footer class="site-footer public-site-footer">
      <span>Agent Supervisor</span>
      <RouterLink to="/docs/">Docs</RouterLink>
      <a :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
      <a :href="PUBLIC_DOC_LINKS.quickstart" rel="noopener noreferrer">Quickstart</a>
      <a :href="iconLicense">Icon license</a>
      <a :href="fontLicenses">Font licenses</a>
      <span>Public site · browser-only demo</span>
    </footer>
  </div>
</template>
