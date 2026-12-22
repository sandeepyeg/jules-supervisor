import { createRouter, createWebHistory } from 'vue-router';
import HomeView from './views/HomeView.vue';
import DemoView from './views/DemoView.vue';
import ConnectView from './views/ConnectView.vue';
import ProjectView from './views/ProjectView.vue';
import NewTaskView from './views/NewTaskView.vue';
import SettingsView from './views/SettingsView.vue';
import PlanningView from './views/PlanningView.vue';
import RunReviewView from './views/RunReviewView.vue';

export const routes = [
  { path: '/', name: 'home', component: HomeView, meta: { shell: 'public' } },
  { path: '/demo', name: 'demo', component: DemoView, meta: { shell: 'public' } },
  { path: '/connect', name: 'connect', component: ConnectView, meta: { shell: 'public' } },
  { path: '/projects/:repositoryId/new', name: 'new-task', component: NewTaskView, meta: { shell: 'workspace' } },
  { path: '/projects/:repositoryId/settings', name: 'settings', component: SettingsView, meta: { shell: 'workspace' } },
  { path: '/projects/:repositoryId/runs/:runId', name: 'run-review', component: RunReviewView, meta: { shell: 'task' } },
  { path: '/projects/:repositoryId?', name: 'project', component: ProjectView, meta: { shell: 'workspace' } },
  { path: '/planning/:repositoryId?', name: 'planning', component: PlanningView, meta: { shell: 'workspace' } }
];

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior() {
    return { top: 0 };
  }
});
