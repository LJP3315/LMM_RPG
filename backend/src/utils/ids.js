import crypto from 'node:crypto';

export const PLAYER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SESSION_ID_PATTERN = /^ses_[a-z0-9-]{8,64}$/;
export const SAVE_ID_PATTERN = /^sav_[a-z0-9-]{8,64}$/;
export const AFTERSTORY_ID_PATTERN = /^aft_[a-z0-9-]{8,64}$/;
export const MESSAGE_ID_PATTERN = /^msg_[a-z0-9-]{8,64}$/;
export const MEMORY_FACT_ID_PATTERN = /^mem_[a-z0-9-]{8,64}$/;
export const STORY_NOTE_ID_PATTERN = /^note_[a-z0-9-]{8,64}$/;
export const STORY_LOG_ID_PATTERN = /^log_[a-z0-9-]{8,64}$/;

export function isPlayerId(value) {
  return typeof value === 'string' && PLAYER_ID_PATTERN.test(value);
}
export function isSessionId(value) {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}
export function isSaveId(value) {
  return typeof value === 'string' && SAVE_ID_PATTERN.test(value);
}
export function isAfterstoryId(value) {
  return typeof value === 'string' && AFTERSTORY_ID_PATTERN.test(value);
}
export function isMessageId(value) {
  return typeof value === 'string' && MESSAGE_ID_PATTERN.test(value);
}
export function isMemoryFactId(value) {
  return typeof value === 'string' && MEMORY_FACT_ID_PATTERN.test(value);
}
export function isStoryNoteId(value) {
  return typeof value === 'string' && STORY_NOTE_ID_PATTERN.test(value);
}
export function isStoryLogId(value) {
  return typeof value === 'string' && STORY_LOG_ID_PATTERN.test(value);
}

/** 任意带前缀的实体 ID（用于判断 aft_ 等特殊前缀） */
export function hasPrefix(value, prefix) {
  return typeof value === 'string' && value.startsWith(prefix);
}

export function newSessionId() {
  return `ses_${crypto.randomUUID()}`;
}
export function newSaveId() {
  return `sav_${crypto.randomUUID()}`;
}
export function newAfterstoryId() {
  return `aft_${crypto.randomUUID()}`;
}
export function newMessageId() {
  return `msg_${crypto.randomUUID()}`;
}
export function newMemoryFactId() {
  return `mem_${crypto.randomUUID()}`;
}
export function newStoryNoteId() {
  return `note_${crypto.randomUUID()}`;
}
export function newStoryLogId() {
  return `log_${crypto.randomUUID()}`;
}

export function nowIso() {
  return new Date().toISOString();
}

/** 日志中只使用 playerId 的前 8 位，避免完整标识落日志 */
export function shortPlayerId(playerId) {
  return typeof playerId === 'string' ? playerId.slice(0, 8) : '';
}
