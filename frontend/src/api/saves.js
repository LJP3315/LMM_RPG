import { ApiError, request, toApiError } from '@/api/http';
import { getPlayerId } from '@/utils/playerId';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

function saveUrl(saveId, suffix = '') {
  return `/saves/${encodeURIComponent(saveId)}${suffix}`;
}

/** 存档摘要列表（可按角色 / 类型过滤） */
export function listSaves({ characterId, kind } = {}) {
  const params = {};
  if (typeof characterId === 'string' && characterId) params.characterId = characterId;
  if (kind === 'manual' || kind === 'auto') params.kind = kind;
  return request({ url: '/saves', method: 'GET', params });
}

/** 存档完整内容（含 snapshot） */
export function getSave(saveId) {
  return request({ url: saveUrl(saveId), method: 'GET' });
}

/** 分页读取存档快照中的消息 */
export function getSaveMessages(saveId, { limit = 50, before } = {}) {
  const params = { limit };
  if (before) params.before = before;
  return request({ url: saveUrl(saveId, '/messages'), method: 'GET', params });
}

/** 为当前会话创建手动存档 */
export function createSave({ sessionId, name, note = '' }) {
  return request({ url: '/saves', method: 'POST', data: { sessionId, name, note } });
}

/** 重命名 / 修改备注 */
export function updateSave(saveId, patch = {}) {
  return request({ url: saveUrl(saveId), method: 'PATCH', data: patch });
}

/** 删除存档 */
export function deleteSave(saveId) {
  return request({ url: saveUrl(saveId), method: 'DELETE' });
}

/** 读档：mode = 'branch'（默认）| 'overwrite' */
export function loadSave(saveId, mode = 'branch') {
  return request({ url: saveUrl(saveId, '/load'), method: 'POST', data: { mode } });
}

/** 提交导入信封（echoes.save / echoes.saves） */
export function importSaves(envelope) {
  return request({ url: '/saves/import', method: 'POST', data: envelope });
}

/** 解析 Content-Disposition 中的文件名（优先 RFC 5987 filename*） */
export function parseContentDispositionFilename(header) {
  if (typeof header !== 'string' || !header) return '';
  const starMatch = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;]+)/i.exec(header);
  if (starMatch) {
    const raw = starMatch[1].trim().replace(/^"|"$/g, '');
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  const match = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  if (!match) return '';
  return (match[1] || match[2] || '').trim();
}

async function fetchExport(path) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Player-Id': getPlayerId(),
      },
    });
  } catch {
    throw new ApiError('连接不上服务，请确认后端已启动、网络正常。', {
      code: 'NETWORK_ERROR',
      retryable: true,
    });
  }

  if (!response.ok) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    throw toApiError({ response: { status: response.status, data } });
  }

  const text = await response.text();
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new ApiError('导出文件格式异常，请稍后重试。', {
      code: 'INVALID_EXPORT',
      retryable: true,
    });
  }
  const filename =
    parseContentDispositionFilename(response.headers?.get?.('content-disposition')) ||
    (/^\/saves\/export(?:\?|$)/.test(path) ? 'echoes-saves.json' : 'echoes-save.json');
  return { filename, envelope, text };
}

/** 导出单份存档：返回 { filename, envelope, text }，由调用方决定何时触发下载 */
export function exportSave(saveId) {
  return fetchExport(saveUrl(saveId, '/export'));
}

/** 导出全部手动存档（可选按角色过滤） */
export function exportAllSaves({ characterId } = {}) {
  const query =
    typeof characterId === 'string' && characterId ? `?characterId=${encodeURIComponent(characterId)}` : '';
  return fetchExport(`/saves/export${query}`);
}
