import { ApiError, request } from '@/api/http';
import { PLACEHOLDER_AVATAR } from '@/config/constants';

function asString(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : [];
}

function normalizeCharacter(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, name, greeting } = raw;
  if (typeof id !== 'string' || !id || typeof name !== 'string' || !name) return null;
  if (typeof greeting !== 'string' || !greeting.trim()) return null;
  return {
    id,
    name,
    age: typeof raw.age === 'number' || typeof raw.age === 'string' ? raw.age : '',
    identity: asString(raw.identity),
    avatar: asString(raw.avatar, PLACEHOLDER_AVATAR) || PLACEHOLDER_AVATAR,
    chatAvatar: asString(raw.chatAvatar),
    description: asString(raw.description),
    personality: asStringArray(raw.personality),
    quote: asString(raw.quote),
    greeting,
    starters: asStringArray(raw.starters).slice(0, 6),
  };
}

/** 获取三位角色的公开档案（不含 System Prompt） */
export async function fetchCharacters() {
  const payload = await request({ url: '/characters', method: 'GET' });
  if (!payload || payload.success !== true || !Array.isArray(payload.data)) {
    throw new ApiError('角色档案读取失败，请稍后再试。', {
      code: 'INVALID_RESPONSE',
      retryable: true,
    });
  }
  const list = payload.data.map(normalizeCharacter).filter(Boolean);
  if (list.length === 0) {
    throw new ApiError('暂时没有可用的角色资料，请稍后再试。', {
      code: 'INVALID_RESPONSE',
      retryable: true,
    });
  }
  return list;
}
