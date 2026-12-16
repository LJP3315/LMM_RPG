let fallbackCounter = 0;

/** 生成唯一 ID；优先使用 crypto.randomUUID，降级到时间戳 + 计数器 */
export function createId(prefix = 'id') {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    try {
      return `${prefix}-${globalThis.crypto.randomUUID()}`;
    } catch {
      // 某些非安全上下文会抛错，继续走降级逻辑
    }
  }
  fallbackCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}
