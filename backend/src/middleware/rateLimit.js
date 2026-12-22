/**
 * 轻量级内存固定窗口限流器（按 IP 计数）。
 * 单实例部署足够使用；多实例部署时应替换为 Redis 等共享存储方案。
 */
export function createRateLimiter({
  windowMs,
  max,
  keyGenerator,
  code = 'RATE_LIMITED',
  message,
} = {}) {
  const hits = new Map();
  const resolveKey =
    keyGenerator ?? ((req) => req.ip || req.socket?.remoteAddress || 'unknown');
  const resolveMessage = (retryAfterSeconds) => {
    if (typeof message === 'function') return message(retryAfterSeconds);
    if (typeof message === 'string' && message) return message;
    return `消息发得太快了，休息 ${retryAfterSeconds} 秒再继续吧。`;
  };

  // 定期清理过期计数，unref 避免阻止进程退出（测试环境友好）
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.max(windowMs, 30000));
  cleanupTimer.unref?.();

  function middleware(req, res, next) {
    const now = Date.now();
    const key = resolveKey(req);
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: {
          code,
          message: resolveMessage(retryAfterSeconds),
          retryable: true,
        },
      });
    }

    return next();
  }

  middleware.reset = () => hits.clear();
  middleware.clearKey = (key) => hits.delete(key);
  middleware.stop = () => clearInterval(cleanupTimer);

  return middleware;
}
