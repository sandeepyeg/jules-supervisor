<script setup lang="ts">
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { setUnauthorizedHandler } from './api';
import { session, signOutPortal, selectSessionRepository } from './session';
import SignInPanel from './components/SignInPanel.vue';
import brandMark from './public/assets/brand-mark.svg';

const HELP_URL = 'https://github.com/sandeepyeg/jules-supervisor#self-hosting';
const route = useRoute();
const router = useRouter();
const accountOpen = ref(false);

const taskShell = computed(() => route.meta.shell === 'task');
const authenticated = computed(() => Boolean(session.portalKey));
const currentRepositoryId = computed(() => {
  const routeId = typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '';
  return routeId || session.selectedRepositoryId || '';
});
const projectTarget = computed(() => currentRepositoryId.value
  ? { name: 'project', params: { repositoryId: currentRepositoryId.value } }
  : { name: 'project' });

function switchRepository(repositoryId: string) {
  if (!repositoryId) return;
  selectSessionRepository(repositoryId);
  const targetName = taskShell.value ? 'project' : (route.name || 'project');
  const allowedTargets = ['project', 'new-task', 'settings', 'planning'];
  router.push({
    name: allowedTargets.includes(String(targetName)) ? String(targetName) : 'project',
    params: { repositoryId }
  });
}

function signOut() {
  accountOpen.value = false;
  const repositoryId = currentRepositoryId.value;
  signOutPortal();
  router.replace(repositoryId ? { name: 'project', params: { repositoryId } } : { name: 'project' });
}

function toggleAccount() {
  accountOpen.value = !accountOpen.value;
}

function focusMain(event: MouseEvent) {
  event.preventDefault();
  const main = document.getElementById('main-content');
  main?.focus();
  main?.scrollIntoView?.({ block: 'start' });
}

let unauthorizedHandler: (() => void) | null = null;
onMounted(() => {
  unauthorizedHandler = () => {
    signOutPortal();
    session.authMessage = 'Check the value provided by your administrator and try again.';
  };
  setUnauthorizedHandler(unauthorizedHandler);
});

onBeforeUnmount(() => {
  if (unauthorizedHandler) setUnauthorizedHandler(null);
});
</script>

<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content" @click="focusMain">Skip to main content</a>
    <header v-if="!authenticated" class="site-header minimal-header">
      <RouterLink :to="projectTarget" class="brand-link">
        <img class="brand-mark" :src="brandMark" alt="" width="40" height="40" />
        <span><strong>Agent Supervisor</strong></span>
      </RouterLink>
      <a :href="HELP_URL" target="_blank" rel="noopener noreferrer">Help</a>
    </header>

    <header v-else class="site-header workspace-header">
      <RouterLink :to="projectTarget" class="brand-link">
        <img class="brand-mark" :src="brandMark" alt="" width="40" height="40" />
        <span><strong>Agent Supervisor</strong></span>
      </RouterLink>
      <RouterLink v-if="!taskShell" :to="projectTarget" class="nav-pill" active-class="active">
        Work
      </RouterLink>
      <span v-if="taskShell" class="context-label">Task detail</span>
      <div v-if="session.repositories.length" class="project-select-wrap">
        <label for="header-repo-select" class="sr-only">Current project</label>
        <select id="header-repo-select" :value="currentRepositoryId" @change="switchRepository(($event.target as HTMLSelectElement).value)">
          <option v-if="!currentRepositoryId" value="">Choose project…</option>
          <option v-for="repo in session.repositories" :key="repo.repositoryId" :value="repo.repositoryId">{{ repo.repositoryId }}</option>
        </select>
      </div>
      <span v-else-if="currentRepositoryId" class="context-pill">{{ currentRepositoryId }}</span>
      <div class="header-utilities">
        <a :href="HELP_URL" class="link-button" target="_blank" rel="noopener noreferrer">Help</a>
        <button type="button" class="link-button" :aria-expanded="accountOpen" @click="toggleAccount">Account ▾</button>
        <button v-if="accountOpen" type="button" class="button" role="menuitem" @click="signOut">Sign out</button>
      </div>
    </header>

    <main id="main-content" tabindex="-1">
      <div v-if="!authenticated" class="auth-gate">
        <SignInPanel />
      </div>
      <RouterView v-else :key="`${route.fullPath}:in`" />
    </main>
  </div>
</template>
