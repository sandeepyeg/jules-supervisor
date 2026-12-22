import { createRouter, createWebHashHistory } from 'vue-router';
import PublicHomeView from './views/PublicHomeView.vue';
import PublicDemoView from './views/PublicDemoView.vue';
import PublicDocsView from './views/PublicDocsView.vue';
import PublicNotFoundView from './views/PublicNotFoundView.vue';

export const publicRoutes = [
  { path: '/', name: 'public-home', component: PublicHomeView },
  { path: '/demo/', name: 'public-demo', component: PublicDemoView },
  { path: '/docs/', name: 'public-docs', component: PublicDocsView },
  { path: '/:pathMatch(.*)*', name: 'public-not-found', component: PublicNotFoundView }
];

export function createPublicRouter() {
  return createRouter({
    history: createWebHashHistory(),
    routes: publicRoutes,
    scrollBehavior(to, _from, savedPosition) {
      if (savedPosition) return savedPosition;
      if (to.hash) return { el: to.hash, top: 16 };
      return { top: 0 };
    }
  });
}

export const publicRouter = createPublicRouter();
