import { createRouter, createWebHistory } from 'vue-router';
import HomeView from './views/HomeView.vue';
import DemoView from './views/DemoView.vue';
import ConnectView from './views/ConnectView.vue';
import ProjectView from './views/ProjectView.vue';
import PlanningView from './views/PlanningView.vue';
import RunReviewView from './views/RunReviewView.vue';

export const routes = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/demo', name: 'demo', component: DemoView },
  { path: '/connect', name: 'connect', component: ConnectView },
  { path: '/projects/:repositoryId?', name: 'project', component: ProjectView },
  { path: '/planning/:repositoryId?', name: 'planning', component: PlanningView },
  { path: '/projects/:repositoryId/runs/:runId', name: 'run-review', component: RunReviewView }
];

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior() {
    return { top: 0 };
  }
});
