/**
 * 前端展示用的剧情静态元数据（与 backend/src/story/metadata.js 保持一致）。
 * 只包含标题 / 摘要 / 区间标签等展示信息，不参与任何剧情判定。
 * 注意：结局的 epilogue / afterstoryPrompt 只从后端接口读取，不在这里内置。
 */

export const AFFINITY_BANDS = Object.freeze([
  Object.freeze({ min: 0, max: 19, label: '陌生' }),
  Object.freeze({ min: 20, max: 39, label: '有些熟悉' }),
  Object.freeze({ min: 40, max: 59, label: '亲近' }),
  Object.freeze({ min: 60, max: 79, label: '信任' }),
  Object.freeze({ min: 80, max: 100, label: '很重要的人' }),
]);

export const STORY_METADATA = Object.freeze({
  zhixia: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({
        id: 'zhixia-ch1',
        title: '第一章 · 雨季来信',
        summary: '雨天，图书馆。知夏总在雨天来，似乎和一封没有寄出的信有关。',
      }),
      Object.freeze({
        id: 'zhixia-ch2',
        title: '第二章 · 雨停之后',
        summary: '信有了去处，你们之间有些话也到了该说的时候。',
      }),
    ]),
    quests: Object.freeze([
      Object.freeze({
        id: 'zhixia.quest.letter',
        chapterId: 'zhixia-ch1',
        title: '未寄出的信',
        description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
      }),
    ]),
    endings: Object.freeze([
      Object.freeze({ id: 'zhixia.ending.rain_clear', title: '雨停之后' }),
      Object.freeze({ id: 'zhixia.ending.unsent_letter', title: '未寄出的信' }),
    ]),
  }),
  baiye: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({
        id: 'baiye-ch1',
        title: '第一章 · 凌晨两点的报错',
        summary: '白夜在做一个整理笔记的小工具，被一个 bug 卡了三天，连续熬夜。',
      }),
      Object.freeze({
        id: 'baiye-ch2',
        title: '第二章 · 天亮之前',
        summary: 'bug 解决了，天也快亮了，你们聊起各自为什么停不下来。',
      }),
    ]),
    quests: Object.freeze([
      Object.freeze({
        id: 'baiye.quest.bug',
        chapterId: 'baiye-ch1',
        title: '最后一行报错',
        description: '陪白夜一起找出那个卡了三天的 bug，也让她愿意停下来歇一会儿。',
      }),
    ]),
    endings: Object.freeze([
      Object.freeze({ id: 'baiye.ending.first_light', title: '天亮之前' }),
      Object.freeze({ id: 'baiye.ending.null_pointer', title: '空指针' }),
    ]),
  }),
  natsume: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({
        id: 'natsume-ch1',
        title: '第一章 · 周末逃跑计划',
        summary: '夏目发现城郊旧车站改成了周末市集，想拉你一起去，又怕自己安排得太满。',
      }),
      Object.freeze({
        id: 'natsume-ch2',
        title: '第二章 · 暴雨之后',
        summary: '预报有暴雨，计划被打乱，你们决定换个方式过这个周末。',
      }),
    ]),
    quests: Object.freeze([
      Object.freeze({
        id: 'natsume.quest.weekend',
        chapterId: 'natsume-ch1',
        title: '周末出走计划',
        description: '和夏目一起把周末的市集之行安排妥当，也准备好应对天气的变数。',
      }),
    ]),
    endings: Object.freeze([
      Object.freeze({ id: 'natsume.ending.after_rain', title: '雨后的彩虹' }),
      Object.freeze({ id: 'natsume.ending.next_time', title: '下次一定' }),
    ]),
  }),
});

export const SESSION_STATUS_LABELS = Object.freeze({
  active: '进行中',
  ended: '已结束',
  archived: '已归档',
});

export const FACT_CATEGORY_LABELS = Object.freeze({
  identity: '身份',
  preference: '喜好',
  relationship: '关系',
  goal: '目标',
  event: '经历',
  boundary: '边界',
});

/** 记忆面板的分组顺序（与 backend/src/services/memoryRules.js 的 FACT_CATEGORY_ORDER 一致） */
export const FACT_CATEGORY_ORDER = Object.freeze([
  'boundary',
  'identity',
  'event',
  'relationship',
  'goal',
  'preference',
]);

/** 与后端 MAX_STORY_LOG / STORY_LOG_MAX 一致的日志上限 */
export const STORY_LOG_LIMIT = 50;

/** 剧情日志条目的中文标签 */
export const STORY_LOG_TYPE_LABELS = Object.freeze({
  event: '事件',
  quest_start: '任务开启',
  quest_complete: '任务完成',
  chapter_advance: '章节推进',
  ending: '结局',
});

/** 消息流中剧情卡片的展示元数据 */
export const STORY_CARD_META = Object.freeze({
  event: Object.freeze({ label: '剧情', icon: 'sparkles' }),
  quest_start: Object.freeze({ label: '新任务', icon: 'flag' }),
  quest_complete: Object.freeze({ label: '任务完成', icon: 'trophy' }),
  chapter_advance: Object.freeze({ label: '章节', icon: 'book' }),
  ending: Object.freeze({ label: '结局', icon: 'heart' }),
});

function getCharacterStory(characterId) {
  return STORY_METADATA[characterId] ?? null;
}

/** 章节完整信息（含摘要）；未知章节回退为 id 标题，空值返回 null */
export function chapterOf(characterId, chapterId) {
  if (!chapterId) return null;
  const story = getCharacterStory(characterId);
  const chapter = story?.chapters?.find((item) => item.id === chapterId);
  if (chapter) return chapter;
  return { id: chapterId, title: chapterId, summary: '' };
}

/** 章节标题；未知章节回退为 chapterId 本身（与后端一致） */
export function chapterTitleOf(characterId, chapterId) {
  if (!chapterId) return '';
  return chapterOf(characterId, chapterId)?.title ?? chapterId;
}

/** 任务完整信息（含描述）；未知任务回退标题“未知任务”，空值返回 null */
export function questOf(characterId, questId) {
  if (!questId) return null;
  const story = getCharacterStory(characterId);
  const quest = story?.quests?.find((item) => item.id === questId);
  if (quest) return quest;
  return { id: questId, title: '未知任务', description: '' };
}

/** 任务标题；未知任务返回“未知任务”（与后端一致） */
export function questTitleOf(characterId, questId) {
  if (!questId) return '';
  return questOf(characterId, questId)?.title ?? '未知任务';
}

/** 结局元数据；未知结局返回 null（endingId 仍保留在剧情状态中） */
export function endingOf(characterId, endingId) {
  if (!endingId) return null;
  const story = getCharacterStory(characterId);
  return story?.endings?.find((item) => item.id === endingId) ?? null;
}

/** 结局标题；未知结局返回 null（保留 endingId 本身由调用方决定如何展示） */
export function endingTitleOf(characterId, endingId) {
  return endingOf(characterId, endingId)?.title ?? null;
}

/** 结局序号：{ index: 1-based, total }；未知结局返回 null */
export function endingPositionOf(characterId, endingId) {
  const story = getCharacterStory(characterId);
  if (!story || !endingId) return null;
  const index = story.endings.findIndex((item) => item.id === endingId);
  if (index < 0) return null;
  return { index: index + 1, total: story.endings.length };
}

export function affinityBandOf(affinity) {
  const value = Number.isFinite(affinity) ? Math.max(0, Math.min(100, Math.trunc(affinity))) : 0;
  const band = AFFINITY_BANDS.find((item) => value >= item.min && value <= item.max);
  return band ? band.label : AFFINITY_BANDS[0].label;
}

export function sessionStatusLabel(status) {
  return SESSION_STATUS_LABELS[status] || SESSION_STATUS_LABELS.active;
}

export function factCategoryLabel(category) {
  return FACT_CATEGORY_LABELS[category] || '记忆';
}

/** 将后端可能出现的别名（如 chapter）归一为日志类型键 */
export function normalizeStoryType(type) {
  if (type === 'chapter') return 'chapter_advance';
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(STORY_LOG_TYPE_LABELS, type)) {
    return type;
  }
  return 'event';
}

/** 剧情卡片元数据；未知类型回退为 event */
export function storyTypeMeta(type) {
  return STORY_CARD_META[normalizeStoryType(type)] || STORY_CARD_META.event;
}

/** 剧情日志类型的中文标签；未知类型回退为“记录” */
export function storyLogTypeLabel(type) {
  if (typeof type !== 'string') return '记录';
  return STORY_LOG_TYPE_LABELS[normalizeStoryType(type)] || '记录';
}

/** 单条剧情效果的中文描述 */
export function effectLabel(effect) {
  if (!effect || typeof effect !== 'object') return '';
  switch (effect.type) {
    case 'affinity': {
      const delta = Number.isFinite(effect.delta) ? Math.trunc(effect.delta) : 0;
      return `好感 ${delta >= 0 ? '+' : ''}${delta}`;
    }
    case 'quest_start':
      return effect.title ? `开启任务：${effect.title}` : '开启任务';
    case 'quest_complete':
      return effect.title ? `完成任务：${effect.title}` : '完成任务';
    case 'chapter_advance':
      return effect.title ? `进入新章节：${effect.title}` : '进入新章节';
    case 'ending':
      return effect.title ? `抵达结局：${effect.title}` : '抵达结局';
    default:
      return typeof effect.title === 'string' && effect.title ? effect.title : '';
  }
}

/** 取出日志 / 卡片条目上的效果数组（只保留对象项） */
export function effectsOf(entry) {
  const effects = Array.isArray(entry?.effects) ? entry.effects : [];
  return effects.filter((effect) => effect && typeof effect === 'object');
}

/**
 * 归一化一条剧情日志 / SSE story 事件为前端卡片对象。
 * overrides 可补充 live 事件缺失的 messageId / at / index。
 */
export function normalizeStoryCard(entry, overrides = {}) {
  const source = entry && typeof entry === 'object' ? entry : {};
  const rawType = typeof source.type === 'string' ? source.type : 'event';
  const type = normalizeStoryType(rawType);
  const messageId =
    overrides.messageId !== undefined ? overrides.messageId : (source.messageId ?? null);
  const at = overrides.at !== undefined ? overrides.at : (source.at ?? null);
  const index = Number.isInteger(overrides.index) ? overrides.index : 0;
  const id =
    typeof source.id === 'string' && source.id
      ? source.id
      : `story-${messageId || 'live'}-${index}-${type}`;
  return {
    id,
    type,
    rawType,
    refId: typeof source.refId === 'string' ? source.refId : null,
    title: typeof source.title === 'string' ? source.title : '',
    text: typeof source.text === 'string' ? source.text : '',
    effects: effectsOf(source),
    messageId: typeof messageId === 'string' && messageId ? messageId : null,
    at: typeof at === 'string' ? at : null,
  };
}

/**
 * 把剧情日志合并进消息时间线：卡片按 messageId 插在对应 assistant 消息之后。
 * 返回 [{ kind: 'message', key, message } | { kind: 'story', key, card }]。
 * 未匹配到已加载消息的日志条目：默认追加到末尾（includeUnmatched=true），
 * 档案回顾分页加载时可传 false 避免旧卡片被错误地堆在底部。
 */
export function mergeStoryCardsIntoMessages(messages, log, options = {}) {
  const includeUnmatched = options.includeUnmatched !== false;
  const messageList = Array.isArray(messages) ? messages : [];
  const logList = Array.isArray(log) ? log : [];

  const cardsByMessageId = new Map();
  const unmatched = [];
  logList.forEach((entry, index) => {
    const card = normalizeStoryCard(entry, { index });
    if (card.messageId) {
      const bucket = cardsByMessageId.get(card.messageId);
      if (bucket) bucket.push(card);
      else cardsByMessageId.set(card.messageId, [card]);
    } else {
      unmatched.push(card);
    }
  });

  const timeline = [];
  const emitted = new Set();
  messageList.forEach((message) => {
    timeline.push({ kind: 'message', key: `message-${message.id}`, message });
    if (message?.role !== 'assistant') return;
    const cards = cardsByMessageId.get(message.id);
    if (!cards || emitted.has(message.id)) return;
    emitted.add(message.id);
    cards.forEach((card) => {
      timeline.push({ kind: 'story', key: `story-${card.id}`, card });
    });
  });

  if (includeUnmatched) {
    for (const [messageId, cards] of cardsByMessageId.entries()) {
      if (emitted.has(messageId)) continue;
      cards.forEach((card) => {
        timeline.push({ kind: 'story', key: `story-${card.id}`, card });
      });
    }
    unmatched.forEach((card) => {
      timeline.push({ kind: 'story', key: `story-${card.id}`, card });
    });
  }

  return timeline;
}
