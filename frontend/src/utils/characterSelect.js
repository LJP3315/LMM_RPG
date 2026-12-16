import { relativeTime } from '@/utils/message';

/** 章节序号：01 / 02 / 03 */
export function chapterOf(index) {
  const safe = Number.isInteger(index) && index >= 0 ? index + 1 : 1;
  return String(safe).padStart(2, '0');
}

/** 取角色前两个性格关键词，作为核心性格标签 */
export function coreTraitsOf(character, limit = 2) {
  const list = Array.isArray(character?.personality) ? character.personality : [];
  return list
    .filter((item) => typeof item === 'string' && item.trim())
    .slice(0, limit)
    .map((item) => item.trim());
}

/** 统计真实对话条数（排除开场白） */
export function countRealMessages(conversation) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : [];
  return messages.filter((message) => !message.isGreeting).length;
}

/** 进入对话按钮文案 */
export function enterLabelOf({ selecting = false, started = false } = {}) {
  if (selecting) return '正在进入…';
  return started ? '继续故事' : '开始相遇';
}

/** 已有对话时的轻量提示，例如「已留下 3 条回响 · 今天 21:04」 */
export function historyNoteOf(conversation) {
  const count = countRealMessages(conversation);
  if (count === 0) return '';
  const time = relativeTime(conversation?.lastActiveTime);
  return time ? `已留下 ${count} 条回响 · ${time}` : `已留下 ${count} 条回响`;
}
