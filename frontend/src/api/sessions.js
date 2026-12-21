import { request } from '@/api/http';

function sessionUrl(sessionId, suffix = '') {
  return `/sessions/${encodeURIComponent(sessionId)}${suffix}`;
}

/**
 * 创建或复用会话。
 * - reuseActive=true：同角色已有 active 会话时直接返回它
 * - reuseActive=false：归档旧 active 并创建新会话
 */
export function createSession({ characterId, reuseActive = true, title } = {}) {
  const data = { characterId, reuseActive };
  if (typeof title === 'string' && title.trim()) data.title = title.trim();
  return request({ url: '/sessions', method: 'POST', data });
}

/** 会话摘要列表（按 updatedAt 倒序） */
export function listSessions() {
  return request({ url: '/sessions', method: 'GET' });
}

/** 完整会话（含 messages / memory / story / stats 及装饰字段） */
export function getSession(sessionId) {
  return request({ url: sessionUrl(sessionId), method: 'GET' });
}

/** 分页读取会话消息 */
export function getSessionMessages(sessionId, { limit = 50, before } = {}) {
  const params = { limit };
  if (before) params.before = before;
  return request({ url: sessionUrl(sessionId, '/messages'), method: 'GET', params });
}

/** 会话剧情状态与日志 */
export function getSessionStory(sessionId) {
  return request({ url: sessionUrl(sessionId, '/story'), method: 'GET' });
}

/** 更新会话标题或归档会话（仅允许 title / status:"archived"） */
export function updateSession(sessionId, patch = {}) {
  return request({ url: sessionUrl(sessionId), method: 'PATCH', data: patch });
}

/** 删除会话（会级联删除派生的后日谈临时文件） */
export function deleteSession(sessionId) {
  return request({ url: sessionUrl(sessionId), method: 'DELETE' });
}

/** 把旧 localStorage 对话迁移到服务端（每个角色最多一次） */
export function migrateLocal(conversations) {
  return request({
    url: '/migrate/local',
    method: 'POST',
    data: { version: 1, conversations },
  });
}
