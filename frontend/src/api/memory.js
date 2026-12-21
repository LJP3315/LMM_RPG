import { request } from '@/api/http';

function memoryUrl(sessionId, suffix = '') {
  return `/sessions/${encodeURIComponent(sessionId)}${suffix}`;
}

/** 读取当前会话的长期记忆（只返回 active 事实） */
export function getSessionMemory(sessionId) {
  return request({ url: memoryUrl(sessionId, '/memory'), method: 'GET' });
}

/** 让角色忘记单条事实 */
export function deleteSessionMemoryFact(sessionId, factId) {
  return request({
    url: memoryUrl(sessionId, `/memory/facts/${encodeURIComponent(factId)}`),
    method: 'DELETE',
  });
}

/** 清空当前会话的全部记忆（事实与摘要） */
export function clearSessionMemory(sessionId) {
  return request({ url: memoryUrl(sessionId, '/memory'), method: 'DELETE' });
}

/** 手动触发一次记忆抽取（仅 active 会话可用，每分钟限 3 次） */
export function extractSessionMemory(sessionId) {
  return request({ url: memoryUrl(sessionId, '/memory/extract'), method: 'POST' });
}
