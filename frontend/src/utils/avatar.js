import { PLACEHOLDER_AVATAR } from '@/config/constants';

/** 对话中显示的圆形头像：优先使用专用头像，未提供时回退到角色立绘 */
export function resolveChatAvatar(character) {
  return character?.chatAvatar || character?.avatar || PLACEHOLDER_AVATAR;
}

/**
 * 图片加载失败时切换兜底图（只切换一次，避免死循环）。
 * 若图片带有 data-fallback-src，会先切到该地址（例如专用头像失败时回退到立绘），
 * 再失败才切换到统一占位图。
 */
export function applyAvatarFallback(event) {
  const img = event && event.target;
  if (!img) return;
  const step = img.dataset.fallback || '0';
  const fallbackSrc = img.dataset.fallbackSrc;
  if (step === '0' && fallbackSrc && img.getAttribute('src') !== fallbackSrc) {
    img.dataset.fallback = '1';
    img.src = fallbackSrc;
    return;
  }
  if (step === '2') return;
  img.dataset.fallback = '2';
  img.src = PLACEHOLDER_AVATAR;
}
