import { createRouter, createWebHistory } from 'vue-router';
import ProjectView from './views/ProjectView.vue';
import NewTaskView from './views/NewTaskView.vue';
import SettingsView from './views/SettingsView.vue';
import PlanningView from './views/PlanningView.vue';
import RunReviewView from './views/RunReviewView.vue';

export const routes = [
  { path: '/', redirect: { name: 'project' } },
  { path: '/demo', redirect: { name: 'project' } },
  { path: '/connect', redirect: { name: 'project' } },
  { path: '/projects/:repositoryId/new', name: 'new-task', component: NewTaskView, meta: { shell: 'workspace' } },
  { path: '/projects/:repositoryId/settings', name: 'settings', component: SettingsView, meta: { shell: 'workspace' } },
  { path: '/projects/:repositoryId/runs/:runId', name: 'run-review', component: RunReviewView, meta: { shell: 'task' } },
  { path: '/projects/:repositoryId?', name: 'project', component: ProjectView, meta: { shell: 'workspace' } },
  { path: '/planning/:repositoryId?', name: 'planning', component: PlanningView, meta: { shell: 'workspace' } },
  { path: '/:pathMatch(.*)*', redirect: { name: 'project' } }
];

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior() {
    return { top: 0 };
  }
});
