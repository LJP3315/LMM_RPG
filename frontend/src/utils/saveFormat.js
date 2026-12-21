function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 本地时间格式化为 MM-DD HH:mm（与后端自动备份命名风格一致） */
export function formatMonthDayTime(value) {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  if (Number.isNaN(date.getTime())) return '';
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * 生成存档弹窗的默认名称：{角色名} · {章节名} · {MM-DD HH:mm}
 * 若当前会话已结束，则在时间前加上结局名。
 */
export function buildDefaultSaveName({ characterName, chapterTitle, endingTitle, ended = false, now = Date.now() } = {}) {
  const parts = [];
  if (typeof characterName === 'string' && characterName.trim()) parts.push(characterName.trim());
  if (typeof chapterTitle === 'string' && chapterTitle.trim()) parts.push(chapterTitle.trim());
  if (ended && typeof endingTitle === 'string' && endingTitle.trim()) parts.push(`结局 · ${endingTitle.trim()}`);
  parts.push(formatMonthDayTime(now));
  return parts.join(' · ');
}

/** 导入预览中的单条描述行（全部按纯文本展示） */
export function describeImportSave(save) {
  const name = save && typeof save.name === 'string' && save.name.trim() ? save.name.trim() : '未命名存档';
  const characterId = save && typeof save.characterId === 'string' ? save.characterId : '';
  const snapshot = save && save.snapshot && typeof save.snapshot === 'object' ? save.snapshot : {};
  const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  const story = snapshot.story && typeof snapshot.story === 'object' ? snapshot.story : {};
  const hasEnding = typeof story.endingId === 'string' && story.endingId.trim().length > 0;
  return {
    name,
    characterId,
    messageCount: messages.length,
    hasEnding,
  };
}

/** 把时间（ISO 字符串或毫秒）转成毫秒时间戳；无法解析时返回 null */
export function toTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
