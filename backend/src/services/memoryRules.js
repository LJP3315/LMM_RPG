import { LIMITS } from '../config/limits.js';

/** 长期记忆事实分类白名单（docs/01-long-term-memory.md §4.2） */
export const FACT_CATEGORIES = new Set([
  'identity',
  'preference',
  'relationship',
  'goal',
  'event',
  'boundary',
]);

/** 事实状态（§4.1） */
export const FACT_STATUSES = new Set(['active', 'superseded', 'forgotten']);

/** 分类权重：数字越大越优先保留/注入（§4.4、§8.2） */
export const FACT_CATEGORY_WEIGHTS = Object.freeze({
  boundary: 10,
  identity: 9,
  event: 8,
  relationship: 7,
  goal: 6,
  preference: 5,
});

/** 从高到低的分类顺序（用于排序与展示） */
export const FACT_CATEGORY_ORDER = Object.freeze([
  'boundary',
  'identity',
  'event',
  'relationship',
  'goal',
  'preference',
]);

/** 01-long-term-memory.md §7.1 敏感信息兜底正则 */
export const SENSITIVE_PATTERNS = [
  /\b\d{17}[\dXx]\b/,
  /\b\d{16,19}\b/,
  /(密码|口令|验证码)\s*[:：是]\s*\S+/,
  /(住在|地址)\s*[:：]?\s*.{6,}/,
];

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 清洗单行文本：控制字符/换行折叠为空格，去掉首尾空白 */
export function cleanInline(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 清洗多行文本（摘要）：保留换行，移除其他控制字符 */
export function cleanBlock(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
}

export function isSensitive(...texts) {
  const joined = texts.filter((text) => typeof text === 'string' && text).join(' ');
  if (!joined) return false;
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(joined));
}

/** 去重用的 key 规范化（§7.2） */
export function normalizeFactKey(key) {
  if (typeof key !== 'string') return '';
  return key.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 置信度夹取到 0–1；非法值回退到 0.5 */
export function clampConfidence(value, fallback = 0.5) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

/**
 * 摘要截断：超过 maxLength 时尽量截到最后一个句号（含句号）；
 * 前半段没有句号时硬截断到 maxLength。
 */
export function truncateSummary(text, maxLength = LIMITS.MAX_MEMORY_SUMMARY_LENGTH) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxLength) return text;
  const slice = text.slice(0, maxLength);
  const lastStop = slice.lastIndexOf('。');
  if (lastStop >= 0) return slice.slice(0, lastStop + 1);
  return slice.trimEnd();
}

/** 过滤来源消息 ID：只保留当前窗口内、去重、最多 MAX_FACT_SOURCE_IDS 条 */
export function filterSourceMessageIds(rawIds, allowedIds) {
  const result = [];
  if (!Array.isArray(rawIds)) return result;
  const seen = new Set();
  for (const sourceId of rawIds) {
    if (typeof sourceId !== 'string' || !allowedIds.has(sourceId) || seen.has(sourceId)) {
      continue;
    }
    seen.add(sourceId);
    result.push(sourceId);
    if (result.length >= LIMITS.MAX_FACT_SOURCE_IDS) break;
  }
  return result;
}

/** 合并来源消息 ID：去重并保留最近 MAX_FACT_SOURCE_IDS 条 */
export function mergeSourceMessageIds(existingIds, incomingIds) {
  const existing = Array.isArray(existingIds) ? existingIds : [];
  const incoming = Array.isArray(incomingIds) ? incomingIds : [];
  const merged = [];
  const seen = new Set();
  for (const id of [...existing, ...incoming]) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  return merged.slice(-LIMITS.MAX_FACT_SOURCE_IDS);
}
