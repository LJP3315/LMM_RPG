/**
 * 前端展示用的剧情静态元数据（与 backend/src/story/metadata.js 保持一致）。
 * 只包含标题 / 区间标签等展示信息，不参与任何剧情判定。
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
      Object.freeze({ id: 'zhixia-ch1', title: '第一章 · 雨季来信' }),
      Object.freeze({ id: 'zhixia-ch2', title: '第二章 · 雨停之后' }),
    ]),
    quests: Object.freeze([Object.freeze({ id: 'zhixia.quest.letter', title: '未寄出的信' })]),
    endings: Object.freeze([
      Object.freeze({ id: 'zhixia.ending.rain_clear', title: '雨停之后' }),
      Object.freeze({ id: 'zhixia.ending.unsent_letter', title: '未寄出的信' }),
    ]),
  }),
  baiye: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({ id: 'baiye-ch1', title: '第一章 · 凌晨两点的报错' }),
      Object.freeze({ id: 'baiye-ch2', title: '第二章 · 天亮之前' }),
    ]),
    quests: Object.freeze([Object.freeze({ id: 'baiye.quest.bug', title: '最后一行报错' })]),
    endings: Object.freeze([
      Object.freeze({ id: 'baiye.ending.first_light', title: '天亮之前' }),
      Object.freeze({ id: 'baiye.ending.null_pointer', title: '空指针' }),
    ]),
  }),
  natsume: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({ id: 'natsume-ch1', title: '第一章 · 周末逃跑计划' }),
      Object.freeze({ id: 'natsume-ch2', title: '第二章 · 暴雨之后' }),
    ]),
    quests: Object.freeze([Object.freeze({ id: 'natsume.quest.weekend', title: '周末出走计划' })]),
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

function getCharacterStory(characterId) {
  return STORY_METADATA[characterId] ?? null;
}

/** 章节标题；未知章节回退为 chapterId 本身（与后端一致） */
export function chapterTitleOf(characterId, chapterId) {
  if (!chapterId) return '';
  const story = getCharacterStory(characterId);
  const chapter = story?.chapters?.find((item) => item.id === chapterId);
  return chapter ? chapter.title : chapterId;
}

/** 任务标题；未知任务返回“未知任务”（与后端一致） */
export function questTitleOf(characterId, questId) {
  if (!questId) return '';
  const story = getCharacterStory(characterId);
  const quest = story?.quests?.find((item) => item.id === questId);
  return quest ? quest.title : '未知任务';
}

/** 结局标题；未知结局返回 null（保留 endingId 本身由调用方决定如何展示） */
export function endingTitleOf(characterId, endingId) {
  if (!endingId) return null;
  const story = getCharacterStory(characterId);
  const ending = story?.endings?.find((item) => item.id === endingId);
  return ending ? ending.title : null;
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
