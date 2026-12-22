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
    path: '/archive',
    name: 'archive',
    component: () => import('@/views/ArchiveView.vue'),
    meta: { title: `故事档案 · ${SITE_TITLE}` },
  },
  {
    path: '/archive/sessions/:id',
    name: 'archive-session',
    component: () => import('@/views/ArchiveReviewView.vue'),
    meta: { title: `会话回顾 · ${SITE_TITLE}` },
  },
  {
    path: '/archive/saves/:id',
    name: 'archive-save',
    component: () => import('@/views/ArchiveReviewView.vue'),
    meta: { title: `存档回顾 · ${SITE_TITLE}` },
  },
  {
    path: '/afterstory/:afterstoryId',
    name: 'afterstory',
    component: () => import('@/views/AfterstoryView.vue'),
    meta: { requiresPlayer: true, title: `后日谈 · ${SITE_TITLE}` },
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
