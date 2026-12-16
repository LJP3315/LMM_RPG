import { ApiError, request } from '@/api/http';

/**
 * 请求后端与指定角色对话。
 * @param {{ characterId: string, message: string, history: Array<{role: 'user'|'assistant', content: string}> }} payload
 * @returns {Promise<string>} 角色回复文本
 */
export async function sendChatMessage({ characterId, message, history = [] }) {
  const payload = await request({
    url: '/chat',
    method: 'POST',
    data: { characterId, message, history },
  });

  if (!payload || payload.success !== true) {
    throw new ApiError('回应没能送达，请稍后再试一次。', {
      code: 'INVALID_RESPONSE',
      retryable: true,
    });
  }
  if (typeof payload.reply !== 'string' || !payload.reply.trim()) {
    throw new ApiError('对方似乎走神了，没有说出话来。再试一次吧。', {
      code: 'EMPTY_REPLY',
      retryable: true,
    });
  }
  return payload.reply.trim();
}
