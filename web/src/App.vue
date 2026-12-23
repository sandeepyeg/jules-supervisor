<script setup lang="ts">
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, setUnauthorizedHandler } from './api';
import { session, setSessionRepositories, signOutPortal, selectSessionRepository } from './session';
import SignInPanel from './components/SignInPanel.vue';
import brandMark from './public/assets/brand-mark.svg';

const HELP_URL = 'https://github.com/sandeepyeg/jules-supervisor#self-hosting';
const route = useRoute();
const router = useRouter();
const accountOpen = ref(false);
const accountButton = ref<HTMLButtonElement | null>(null);
const headerReposLoading = ref(false);
let headerReposSeq = 0;

const taskShell = computed(() => route.meta.shell === 'task');
const authenticated = computed(() => Boolean(session.portalKey));
const currentRepositoryId = computed(() => {
  const routeId = typeof route.params.repositoryId === 'string' ? route.params.repositoryId : '';
  return routeId || session.selectedRepositoryId || '';
});
const projectTarget = computed(() => currentRepositoryId.value
  ? { name: 'project', params: { repositoryId: currentRepositoryId.value } }
  : { name: 'project' });
const planningTarget = computed(() => currentRepositoryId.value
  ? { name: 'planning', params: { repositoryId: currentRepositoryId.value } }
  : { name: 'planning' });
const settingsTarget = computed(() => currentRepositoryId.value
  ? { name: 'settings', params: { repositoryId: currentRepositoryId.value } }
  : { name: 'project' });
const isWorkSection = computed(() => ['project', 'run-review'].includes(String(route.name || '')));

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

function closeAccountMenu() {
  accountOpen.value = false;
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && accountOpen.value) {
    accountOpen.value = false;
    accountButton.value?.focus();
  }
}

function focusMain(event: MouseEvent) {
  event.preventDefault();
  const main = document.getElementById('main-content');
  main?.focus();
  main?.scrollIntoView?.({ block: 'start' });
}

async function loadHeaderRepositories() {
  if (!session.portalKey || session.repositories.length || headerReposLoading.value) return;
  headerReposLoading.value = true;
  const seq = ++headerReposSeq;
  try {
    const result = await api.listRepositories();
    if (seq !== headerReposSeq || !session.portalKey) return;
    setSessionRepositories(Array.isArray(result.repositories) ? result.repositories : []);
  } catch {
    // Route views surface their own API errors; keep the current repository visible.
  } finally {
    if (seq === headerReposSeq) headerReposLoading.value = false;
  }
}

watch(() => session.portalKey, key => {
  headerReposSeq += 1;
  headerReposLoading.value = false;
  if (key) loadHeaderRepositories();
});

let unauthorizedHandler: (() => void) | null = null;
onMounted(() => {
  unauthorizedHandler = () => {
    signOutPortal();
    session.authMessage = 'Check the value provided by your administrator and try again.';
  };
  setUnauthorizedHandler(unauthorizedHandler);
  loadHeaderRepositories();
  document.addEventListener('click', closeAccountMenu);
  document.addEventListener('keydown', onDocumentKeydown);
});

onBeforeUnmount(() => {
  headerReposSeq += 1;
  document.removeEventListener('click', closeAccountMenu);
  document.removeEventListener('keydown', onDocumentKeydown);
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
      <nav class="workspace-nav" aria-label="Workspace navigation">
        <RouterLink :to="projectTarget" class="nav-pill" :class="{ active: isWorkSection }">Work</RouterLink>
        <RouterLink :to="planningTarget" class="nav-pill" active-class="active">Planning</RouterLink>
        <RouterLink :to="settingsTarget" class="nav-pill" active-class="active">Project settings</RouterLink>
      </nav>
      <div class="header-right">
        <div v-if="session.repositories.length || currentRepositoryId" class="project-select-wrap">
          <label for="header-repo-select" class="sr-only">Current project</label>
          <select
            id="header-repo-select"
            :value="currentRepositoryId"
            :title="currentRepositoryId"
            :disabled="!session.repositories.length"
            :aria-busy="!session.repositories.length ? 'true' : undefined"
            @change="switchRepository(($event.target as HTMLSelectElement).value)"
          >
            <option v-if="!currentRepositoryId" value="">Choose project…</option>
            <option v-if="currentRepositoryId && !session.repositories.some(repo => repo.repositoryId === currentRepositoryId)" :value="currentRepositoryId">{{ currentRepositoryId }}</option>
            <option v-for="repo in session.repositories" :key="repo.repositoryId" :value="repo.repositoryId">{{ repo.repositoryId }}</option>
          </select>
        </div>
        <div class="header-utilities">
          <a class="icon-button" :href="HELP_URL" target="_blank" rel="noopener noreferrer" aria-label="Help" title="Help">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.6 9.2a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.3 1-1.3 2" />
              <circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none" />
            </svg>
            <span class="sr-only">Help</span>
          </a>
          <div class="account-menu-wrap" @click.stop>
            <button
              ref="accountButton"
              type="button"
              class="icon-button"
              :aria-expanded="accountOpen"
              aria-haspopup="menu"
              aria-controls="account-menu"
              aria-label="Account"
              title="Account"
              @click="toggleAccount"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="3.2" />
                <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
              </svg>
              <span class="sr-only">Account</span>
            </button>
            <div v-if="accountOpen" id="account-menu" class="account-menu" role="menu" aria-label="Account">
              <div class="account-menu-head">
                <p class="eyebrow">Operator session</p>
                <strong>Agent Supervisor</strong>
                <span class="subtle">Signed in with your local portal secret.</span>
              </div>
              <button type="button" class="account-menu-item" role="menuitem" @click="signOut">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M10 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4" />
                  <path d="m15 16 4-4-4-4" />
                  <path d="M19 12H9" />
                </svg>
                Sign out
              </button>
            </div>
          </div>
        </div>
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
