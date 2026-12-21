import { LIMITS } from '../config/limits.js';
import { AppError } from '../errors.js';
import { getCharacter } from '../characters/index.js';
import {
  hasPrefix,
  isAfterstoryId,
  isSessionId,
} from '../utils/ids.js';

function invalid(status, code, message) {
  return new AppError({ status, code, message, retryable: false });
}

/**
 * 清洗客户端提交的历史记录：
 * - 只接受 user / assistant 两种角色，system、tool 等一律丢弃（历史只能作为上下文，不能成为指令）
 * - 合并连续同角色消息，避免部分模型接口报错
 * - 保证历史以 user 开头
 * - 按条数上限与总字符预算从最新消息向前截断
 *
 * @param {unknown[]} rawHistory
 * @returns {Array<{role: 'user'|'assistant', content: string}>}
 */
export function sanitizeHistory(rawHistory) {
  const cleaned = [];

  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.content !== 'string') continue;

    const content = item.content.trim().slice(0, LIMITS.MAX_HISTORY_ITEM_LENGTH);
    if (!content) continue;

    const previous = cleaned[cleaned.length - 1];
    if (previous && previous.role === item.role) {
      // 合并连续同角色消息时保留较新的内容尾部，并限制长度
      const merged = `${previous.content}\n\n${content}`;
      previous.content = merged.slice(-LIMITS.MAX_HISTORY_ITEM_LENGTH * 2);
    } else {
      cleaned.push({ role: item.role, content });
    }
  }

  // 历史必须从 user 开始，去掉开头的 assistant 消息
  while (cleaned.length > 0 && cleaned[0].role !== 'user') cleaned.shift();

  // 从最新往前保留，满足条数与总字符预算
  const kept = [];
  let totalChars = 0;
  for (let i = cleaned.length - 1; i >= 0; i -= 1) {
    const item = cleaned[i];
    if (kept.length >= LIMITS.MAX_HISTORY_MESSAGES) break;
    if (totalChars + item.content.length > LIMITS.MAX_HISTORY_TOTAL_CHARS) break;
    kept.push(item);
    totalChars += item.content.length;
  }
  kept.reverse();

  // 截断后若首条又变成 assistant，则继续丢弃
  while (kept.length > 0 && kept[0].role !== 'user') kept.shift();

  return kept;
}

/**
 * 校验并标准化 POST /api/chat 的请求体。
 * @param {unknown} body
 */
export function validateChatRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid(400, 'INVALID_REQUEST', '请求格式不正确。');
  }

  const { characterId, message, history } = body;

  if (typeof characterId !== 'string' || !characterId.trim()) {
    throw invalid(400, 'INVALID_CHARACTER', '没有找到这位角色，请返回角色选择界面重新选择。');
  }
  const character = getCharacter(characterId.trim());
  if (!character) {
    throw invalid(400, 'INVALID_CHARACTER', '没有找到这位角色，请返回角色选择界面重新选择。');
  }

  if (typeof message !== 'string') {
    throw invalid(400, 'EMPTY_MESSAGE', '消息不能为空，说点什么再发送吧。');
  }
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    throw invalid(400, 'EMPTY_MESSAGE', '消息不能为空，说点什么再发送吧。');
  }
  if (trimmedMessage.length > LIMITS.MAX_MESSAGE_LENGTH) {
    throw invalid(
      400,
      'MESSAGE_TOO_LONG',
      `消息太长了，请控制在 ${LIMITS.MAX_MESSAGE_LENGTH} 字以内。`,
    );
  }

  // sessionId：会话模式下服务端会话是唯一事实来源，忽略客户端 history
  const rawSessionId = body.sessionId;
  let sessionId = null;
  let isAfterstory = false;
  if (rawSessionId !== undefined && rawSessionId !== null && rawSessionId !== '') {
    if (typeof rawSessionId !== 'string') {
      throw invalid(400, 'INVALID_SESSION_ID', '会话标识无效。');
    }
    const candidate = rawSessionId.trim();
    if (hasPrefix(candidate, 'aft_')) {
      if (!isAfterstoryId(candidate)) {
        throw invalid(400, 'INVALID_SESSION_ID', '会话标识无效。');
      }
      sessionId = candidate;
      isAfterstory = true;
    } else if (isSessionId(candidate)) {
      sessionId = candidate;
    } else {
      throw invalid(400, 'INVALID_SESSION_ID', '会话标识无效。');
    }
  }

  let clientMessageId = null;
  if (sessionId) {
    if (typeof body.clientMessageId !== 'string') {
      throw invalid(400, 'VALIDATION_ERROR', '缺少消息标识（clientMessageId）。');
    }
    const candidate = body.clientMessageId.trim();
    if (!candidate || candidate.length > LIMITS.CLIENT_MESSAGE_ID_MAX_LENGTH) {
      throw invalid(400, 'VALIDATION_ERROR', '消息标识（clientMessageId）格式不正确。');
    }
    clientMessageId = candidate;
  }

  let sanitizedHistory = [];
  if (!sessionId) {
    if (history !== undefined && !Array.isArray(history)) {
      throw invalid(400, 'INVALID_HISTORY', '对话历史格式不正确。');
    }
    if (Array.isArray(history) && history.length > LIMITS.MAX_RAW_HISTORY_ITEMS) {
      throw invalid(400, 'HISTORY_TOO_LONG', '对话历史太长了，请开启新对话后再继续。');
    }
    sanitizedHistory = sanitizeHistory(Array.isArray(history) ? history : []);
  }

  return {
    character,
    message: trimmedMessage,
    history: sanitizedHistory,
    stream: body.stream === true,
    sessionId,
    clientMessageId,
    isAfterstory,
  };
}
