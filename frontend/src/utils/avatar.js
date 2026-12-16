import { PLACEHOLDER_AVATAR } from '@/config/constants';

/** 图片加载失败时切换到统一占位图（只切换一次，避免死循环） */
export function applyAvatarFallback(event) {
  const img = event && event.target;
  if (!img || img.dataset.fallback === '1') return;
  img.dataset.fallback = '1';
  img.src = PLACEHOLDER_AVATAR;
}
