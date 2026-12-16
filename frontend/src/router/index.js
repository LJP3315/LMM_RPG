import { createRouter, createWebHistory } from 'vue-router';
import { SITE_TITLE } from '@/config/constants';

const routes = [
  {
    path: '/',
    name: 'select',
    component: () => import('@/views/CharacterSelectView.vue'),
    meta: { title: SITE_TITLE },
  },
  {
    path: '/chat/:characterId',
    name: 'chat',
    component: () => import('@/views/ChatView.vue'),
    meta: { title: `对话中 · ${SITE_TITLE}` },
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/',
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

router.afterEach((to) => {
  if (typeof document !== 'undefined') {
    document.title = (to.meta && to.meta.title) || SITE_TITLE;
  }
});

export default router;
