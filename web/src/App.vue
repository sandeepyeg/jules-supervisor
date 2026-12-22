<script setup lang="ts">
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { setUnauthorizedHandler } from './api';
import { session, signOutPortal, selectSessionRepository } from './session';
import SignInPanel from './components/SignInPanel.vue';

const route = useRoute();
const router = useRouter();
const accountOpen = ref(false);

const publicShell = computed(() => route.meta.shell === 'public');
const taskShell = computed(() => route.meta.shell === 'task');
const authenticated = computed(() => Boolean(session.portalKey));
const currentRepositoryId = computed(() => {
  const routeId = typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '';
  return routeId || session.selectedRepositoryId || '';
});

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
  signOutPortal();
  const repositoryId = currentRepositoryId.value;
  router.replace(repositoryId ? { name: 'project', params: { repositoryId } } : { name: 'project' });
}

function toggleAccount() {
  accountOpen.value = !accountOpen.value;
}

let unauthorizedHandler: (() => void) | null = null;
onMounted(() => {
  unauthorizedHandler = () => {
    session.authMessage = 'Check the value provided by your administrator and try again.';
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
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <header v-if="publicShell" class="site-header public-site-header">
      <RouterLink to="/" class="brand-link">
        <span class="brand-mark" aria-hidden="true">AS</span>
        <span><strong>Agent Supervisor</strong></span>
      </RouterLink>
      <nav aria-label="Public navigation">
        <RouterLink to="/">How it works</RouterLink>
        <RouterLink to="/demo">Demo</RouterLink>
        <RouterLink to="/connect">Docs</RouterLink>
      </nav>
    </header>

    <header v-else-if="!authenticated" class="site-header minimal-header">
      <RouterLink to="/" class="brand-link">
        <span class="brand-mark" aria-hidden="true">AS</span>
        <span><strong>Agent Supervisor</strong></span>
      </RouterLink>
      <RouterLink to="/connect">Help</RouterLink>
    </header>

    <header v-else class="site-header workspace-header">
      <RouterLink :to="{ name: 'project', params: { repositoryId: currentRepositoryId } }" class="brand-link">
        <span class="brand-mark" aria-hidden="true">AS</span>
        <span><strong>Agent Supervisor</strong></span>
      </RouterLink>
      <RouterLink v-if="!taskShell" :to="{ name: 'project', params: { repositoryId: currentRepositoryId } }" class="nav-pill" active-class="active">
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
        <RouterLink to="/connect" class="link-button">Help</RouterLink>
        <button type="button" class="link-button" :aria-expanded="accountOpen" @click="toggleAccount">Account ▾</button>
        <button v-if="accountOpen" type="button" class="button" role="menuitem" @click="signOut">Sign out</button>
      </div>
    </header>

    <main id="main-content" tabindex="-1">
      <div v-if="!publicShell && !authenticated" class="auth-gate">
        <SignInPanel />
      </div>
      <RouterView v-else :key="`${route.fullPath}:${authenticated ? 'in' : 'out'}`" />
    </main>

    <footer v-if="publicShell" class="site-footer public-site-footer">
      <span>Agent Supervisor</span>
      <RouterLink to="/connect">Docs</RouterLink>
      <span>Public site · browser-only demo</span>
    </footer>
  </div>
</template>
