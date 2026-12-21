import { PLAYER_ID_STORAGE_KEY } from '@/config/constants';

/** 与后端 middleware/player.js 保持一致：UUID v1–v5 */
export const PLAYER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let cachedPlayerId = '';

/** 校验 playerId 格式（大小写不敏感） */
export function isValidPlayerId(value) {
  return typeof value === 'string' && PLAYER_ID_PATTERN.test(value);
}

function readStorage(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function randomHex(bytes) {
  const buffer = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buffer);
  } else {
    for (let i = 0; i < bytes; i += 1) buffer[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 生成一个 UUID v4 小写字符串 */
export function generatePlayerId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID().toLowerCase();
    } catch {
      // 非安全上下文等情况下降级到 getRandomValues
    }
  }
  const hex = randomHex(16).split('');
  // 版本位 4，变体位 8/9/a/b
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const raw = hex.join('');
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
}

/**
 * 读取本机 playerId；不存在或格式非法时生成一个新的并写入 localStorage。
 * localStorage 不可用时退回内存缓存（刷新后数据不可访问，属于演示级限制）。
 */
export function getPlayerId() {
  if (isValidPlayerId(cachedPlayerId)) return cachedPlayerId;
  const stored = readStorage(PLAYER_ID_STORAGE_KEY);
  if (isValidPlayerId(stored)) {
    cachedPlayerId = stored.toLowerCase();
    return cachedPlayerId;
  }
  const next = generatePlayerId();
  cachedPlayerId = next;
  writeStorage(PLAYER_ID_STORAGE_KEY, next);
  return next;
}

/** 当服务端返回 INVALID_PLAYER_ID 时重新生成并覆盖本机标识 */
export function regeneratePlayerId() {
  const next = generatePlayerId();
  cachedPlayerId = next;
  writeStorage(PLAYER_ID_STORAGE_KEY, next);
  return next;
}

/** 仅供测试使用：清空模块级缓存 */
export function resetPlayerIdCache() {
  cachedPlayerId = '';
}
