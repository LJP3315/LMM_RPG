import { request } from '@/api/http';

/**
 * 后日谈接口（docs/04-afterstory.md §9.1、Phase 3.5）。
 * 后日谈是已结束会话的临时分支，生命周期只到返回结局或 TTL 过期。
 */
function afterstoryUrl(afterstoryId, suffix = '') {
  return `/afterstory/${encodeURIComponent(afterstoryId)}${suffix}`;
}

/** 从已结束的会话创建后日谈临时分支 */
export function createAfterstory(sessionId) {
  return request({ url: `/sessions/${encodeURIComponent(sessionId)}/afterstory`, method: 'POST' });
}

/** 读取后日谈临时分支（刷新恢复） */
export function getAfterstory(afterstoryId) {
  return request({ url: afterstoryUrl(afterstoryId), method: 'GET' });
}

/** 分页读取后日谈消息 */
export function getAfterstoryMessages(afterstoryId, { limit = 50, before } = {}) {
  const params = { limit };
  if (before) params.before = before;
  return request({ url: afterstoryUrl(afterstoryId, '/messages'), method: 'GET', params });
}

/** 退出后日谈：删除临时文件（幂等） */
export function deleteAfterstory(afterstoryId) {
  return request({ url: afterstoryUrl(afterstoryId), method: 'DELETE' });
}

/** 读取后日谈的独立记忆快照 */
export function getAfterstoryMemory(afterstoryId) {
  return request({ url: afterstoryUrl(afterstoryId, '/memory'), method: 'GET' });
}

/** 清空后日谈的独立记忆 */
export function clearAfterstoryMemory(afterstoryId) {
  return request({ url: afterstoryUrl(afterstoryId, '/memory'), method: 'DELETE' });
}

/** 删除后日谈记忆中的单条事实 */
export function deleteAfterstoryMemoryFact(afterstoryId, factId) {
  return request({
    url: afterstoryUrl(afterstoryId, `/memory/facts/${encodeURIComponent(factId)}`),
    method: 'DELETE',
  });
}

/** 手动触发一次后日谈记忆抽取 */
export function extractAfterstoryMemory(afterstoryId) {
  return request({ url: afterstoryUrl(afterstoryId, '/memory/extract'), method: 'POST' });
}
