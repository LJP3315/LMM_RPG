import { MAX_STORED_MESSAGES, STORAGE_KEY } from '@/config/constants';
import { createId } from '@/utils/id';

const STORAGE_VERSION = 1;
const MAX_STORED_CONTENT_LENGTH = 8000;
const CHARACTER_ID_PATTERN = /^[a-z0-9_-]{1,32}$/i;

function getStorage() {
  try {
    if (typeof globalThis.localStorage === 'undefined' || !globalThis.localStorage) return null;
    return globalThis.localStorage;
  } catch {
    // 某些隐私模式下访问 localStorage 本身就会抛错
    return null;
  }
}

function sanitizeMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const role = raw.role;
  if (role !== 'user' && role !== 'assistant') return null;
  if (typeof raw.content !== 'string') return null;
  const content = raw.content.trim();
  if (!content) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : createId('msg'),
    role,
    content: content.slice(0, MAX_STORED_CONTENT_LENGTH),
    createdAt: Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? raw.createdAt : Date.now(),
    ...(role === 'assistant' && raw.isGreeting === true ? { isGreeting: true } : {}),
    ...(role === 'assistant' && raw.isGreeting !== true && raw.stopped === true
      ? { stopped: true }
      : {}),
  };
}

function sanitizeSlot(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.messages)) return null;
  const messages = raw.messages
    .map(sanitizeMessage)
    .filter(Boolean)
    .slice(-MAX_STORED_MESSAGES);
  const last = messages[messages.length - 1];
  const hasReal = messages.some((message) => !message.isGreeting);
  const lastMessage =
    typeof raw.lastMessage === 'string' && raw.lastMessage.trim()
      ? raw.lastMessage.trim().slice(0, MAX_STORED_CONTENT_LENGTH)
      : last
        ? last.content
        : '';
  let lastActiveTime = null;
  if (Number.isFinite(raw.lastActiveTime) && raw.lastActiveTime > 0) {
    lastActiveTime = raw.lastActiveTime;
  } else if (hasReal && last) {
    lastActiveTime = last.createdAt;
  }
  return { messages, lastMessage, lastActiveTime };
}

/** 清洗本地存储读出的数据，只保留已知角色与合法字段 */
export function sanitizeStoredConversations(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.version !== STORAGE_VERSION) return null;
  const source = parsed.conversations;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const result = {};
  for (const [characterId, rawSlot] of Object.entries(source)) {
    if (!CHARACTER_ID_PATTERN.test(characterId)) continue;
    const slot = sanitizeSlot(rawSlot);
    if (slot) result[characterId] = slot;
  }
  return result;
}

/**
 * 读取本地保存的对话。
 * @returns {{ ok: boolean, data: Record<string, {messages: Array, lastMessage: string, lastActiveTime: number|null}> | null }}
 * ok=false 表示浏览器存储不可用或数据损坏（此时 data 为 null，调用方回退到初始状态）。
 */
export function loadStoredConversations() {
  const storage = getStorage();
  if (!storage) return { ok: false, data: null };
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { ok: false, data: null };
  }
  if (raw === null || raw === undefined) return { ok: true, data: null };
  try {
    const parsed = JSON.parse(raw);
    const data = sanitizeStoredConversations(parsed);
    if (data === null) return { ok: false, data: null };
    return { ok: true, data };
  } catch {
    return { ok: false, data: null };
  }
}

/**
 * 保存对话快照。任何异常（配额不足、隐私模式等）都不会向外抛出，仅返回 false。
 * @param {Record<string, {messages: Array, lastMessage: string, lastActiveTime: number|null}>} conversations
 */
export function saveStoredConversations(conversations) {
  const storage = getStorage();
  if (!storage) return false;
  try {
    const payload = {
      version: STORAGE_VERSION,
      savedAt: Date.now(),
      conversations: {},
    };
    for (const [characterId, slot] of Object.entries(conversations || {})) {
      if (!CHARACTER_ID_PATTERN.test(characterId) || !slot) continue;
      payload.conversations[characterId] = {
        messages: (slot.messages || []).slice(-MAX_STORED_MESSAGES),
        lastMessage: typeof slot.lastMessage === 'string' ? slot.lastMessage : '',
        lastActiveTime: Number.isFinite(slot.lastActiveTime) ? slot.lastActiveTime : null,
      };
    }
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
