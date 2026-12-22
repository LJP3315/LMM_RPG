import { LIMITS } from '../config/limits.js';
import { cleanBlock, cleanInline, isPlainObject } from '../services/memoryRules.js';
import { newStoryLogId, newStoryNoteId, nowIso } from '../utils/ids.js';

/**
 * 剧情配置校验、条件求值与效果执行器（docs/02-story-engine.md §3、§5.3）。
 * 所有效果只来自服务端静态配置；模型输出永远不会直接修改剧情状态。
 */

export class StoryConfigError extends Error {
  constructor(errors = []) {
    const list = (Array.isArray(errors) ? errors : [errors]).map((item) => String(item));
    super(`剧情配置校验失败：\n${list.map((item) => `- ${item}`).join('\n')}`);
    this.name = 'StoryConfigError';
    this.code = 'STORY_CONFIG_INVALID';
    this.errors = list;
  }
}

export const EVENT_MODES = Object.freeze(['auto', 'keyword', 'semantic']);
export const ENDING_MODES = Object.freeze(['auto', 'semantic']);
export const EFFECT_TYPES = Object.freeze([
  'affinity',
  'setFlag',
  'unsetFlag',
  'startQuest',
  'completeQuest',
  'advanceChapter',
  'ending',
  'note',
]);

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONDITION_KEYS = new Set([
  'minAffinity',
  'maxAffinity',
  'flags',
  'minUserTurns',
  'minUserTurnsInChapter',
  'activeQuestId',
  'completedQuestIds',
  'triggeredEventIds',
  'notTriggeredEventIds',
]);

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringWithin(value, maxLength, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') return false;
  if (!allowEmpty && value.trim().length === 0) return false;
  return value.length <= maxLength;
}

function isIntegerInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidFlagKey(key) {
  return (
    typeof key === 'string' &&
    key.trim().length > 0 &&
    key.length <= LIMITS.MAX_STORY_FLAG_KEY_LENGTH &&
    !DANGEROUS_KEYS.has(key)
  );
}

function isValidFlagValue(value) {
  if (typeof value === 'boolean') return true;
  if (isFiniteNumber(value)) return true;
  if (typeof value === 'string') return value.length <= LIMITS.MAX_STORY_FLAG_STRING_LENGTH;
  return false;
}

function hasValidIdPrefix(id, characterId) {
  return id.startsWith(`${characterId}.`) || id.startsWith(`${characterId}-`);
}

function addError(errors, prefix, path, message) {
  errors.push(`${prefix}${path}: ${message}`);
}

/** 收集所有会被写入的 flag 键（initialState + setFlag），用于校验条件引用 */
function collectFlagKeys(story) {
  const keys = new Set();
  const addFromEffects = (effects) => {
    if (!Array.isArray(effects)) return;
    for (const effect of effects) {
      if (isPlainObject(effect) && effect.type === 'setFlag' && isValidFlagKey(effect.key)) {
        keys.add(effect.key);
      }
    }
  };
  if (isPlainObject(story?.initialState?.flags)) {
    for (const key of Object.keys(story.initialState.flags)) {
      if (isValidFlagKey(key)) keys.add(key);
    }
  }
  for (const event of Array.isArray(story?.events) ? story.events : []) {
    addFromEffects(event?.effects);
  }
  for (const quest of Array.isArray(story?.quests) ? story.quests : []) {
    addFromEffects(quest?.onComplete?.effects);
  }
  return keys;
}

function validateIdList(value, path, allowedIds, label, errors, prefix) {
  if (!Array.isArray(value)) {
    addError(errors, prefix, path, '必须是数组。');
    return;
  }
  const seen = new Set();
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (typeof item !== 'string' || !item.trim()) {
      addError(errors, prefix, `${path}[${index}]`, '必须是非空字符串。');
      continue;
    }
    if (seen.has(item)) {
      addError(errors, prefix, `${path}[${index}]`, `重复引用 ${item}。`);
      continue;
    }
    seen.add(item);
    if (!allowedIds.has(item)) {
      addError(errors, prefix, `${path}[${index}]`, `引用了不存在的${label} ${item}。`);
    }
  }
}

function validateConditions(conditions, path, ctx, errors) {
  const { prefix, chapterIds, questIds, eventIds, flagKeys } = ctx;
  if (conditions === undefined || conditions === null) return;
  if (!isPlainObject(conditions)) {
    addError(errors, prefix, path, '必须是对象。');
    return;
  }

  for (const key of Object.keys(conditions)) {
    if (!CONDITION_KEYS.has(key)) {
      addError(errors, prefix, `${path}.${key}`, '未知条件字段。');
    }
  }

  for (const key of ['minAffinity', 'maxAffinity']) {
    if (conditions[key] === undefined) continue;
    if (!isIntegerInRange(conditions[key], 0, 100)) {
      addError(errors, prefix, `${path}.${key}`, '必须是 0–100 的整数。');
    }
  }
  if (
    isFiniteNumber(conditions.minAffinity) &&
    isFiniteNumber(conditions.maxAffinity) &&
    conditions.minAffinity > conditions.maxAffinity
  ) {
    addError(errors, prefix, path, 'minAffinity 不能大于 maxAffinity。');
  }

  if (conditions.flags !== undefined) {
    if (!isPlainObject(conditions.flags)) {
      addError(errors, prefix, `${path}.flags`, '必须是对象。');
    } else {
      for (const [key, value] of Object.entries(conditions.flags)) {
        if (!isValidFlagKey(key)) {
          addError(errors, prefix, `${path}.flags.${key}`, 'flag 键名不合法。');
          continue;
        }
        if (!isValidFlagValue(value)) {
          addError(errors, prefix, `${path}.flags.${key}`, 'flag 值不合法。');
          continue;
        }
        if (!flagKeys.has(key)) {
          addError(errors, prefix, `${path}.flags.${key}`, '条件引用了从未写入的 flag。');
        }
      }
    }
  }

  for (const key of ['minUserTurns', 'minUserTurnsInChapter']) {
    if (conditions[key] === undefined) continue;
    if (!Number.isInteger(conditions[key]) || conditions[key] < 0) {
      addError(errors, prefix, `${path}.${key}`, '必须是非负整数。');
    }
  }

  if (conditions.activeQuestId !== undefined) {
    if (conditions.activeQuestId !== null) {
      if (typeof conditions.activeQuestId !== 'string' || !conditions.activeQuestId.trim()) {
        addError(errors, prefix, `${path}.activeQuestId`, '必须是任务 ID 或 null。');
      } else if (!questIds.has(conditions.activeQuestId)) {
        addError(
          errors,
          prefix,
          `${path}.activeQuestId`,
          `引用了不存在的任务 ${conditions.activeQuestId}。`,
        );
      }
    }
  }

  if (conditions.completedQuestIds !== undefined) {
    validateIdList(
      conditions.completedQuestIds,
      `${path}.completedQuestIds`,
      questIds,
      '任务',
      errors,
      prefix,
    );
  }
  if (conditions.triggeredEventIds !== undefined) {
    validateIdList(
      conditions.triggeredEventIds,
      `${path}.triggeredEventIds`,
      eventIds,
      '事件',
      errors,
      prefix,
    );
  }
  if (conditions.notTriggeredEventIds !== undefined) {
    validateIdList(
      conditions.notTriggeredEventIds,
      `${path}.notTriggeredEventIds`,
      eventIds,
      '事件',
      errors,
      prefix,
    );
  }

  // chapterIds 仅用于保持上下文完整，条件本身不直接引用章节
  void chapterIds;
}

function validateEffect(effect, path, ctx, errors, sourceChapterId) {
  const { prefix, chapterMap, questIds, endingIds } = ctx;
  if (!isPlainObject(effect)) {
    addError(errors, prefix, path, '效果必须是对象。');
    return;
  }
  if (!EFFECT_TYPES.includes(effect.type)) {
    addError(errors, prefix, `${path}.type`, `未知效果类型 ${String(effect.type)}。`);
    return;
  }

  switch (effect.type) {
    case 'affinity': {
      if (
        !Number.isInteger(effect.delta) ||
        effect.delta < -LIMITS.MAX_STORY_AFFINITY_DELTA ||
        effect.delta > LIMITS.MAX_STORY_AFFINITY_DELTA
      ) {
        addError(
          errors,
          prefix,
          `${path}.delta`,
          `必须是 -${LIMITS.MAX_STORY_AFFINITY_DELTA}–${LIMITS.MAX_STORY_AFFINITY_DELTA} 的整数。`,
        );
      }
      break;
    }
    case 'setFlag': {
      if (!isValidFlagKey(effect.key)) {
        addError(errors, prefix, `${path}.key`, 'flag 键名不合法。');
      }
      if (!isValidFlagValue(effect.value)) {
        addError(errors, prefix, `${path}.value`, 'flag 值必须是布尔值、有限数字或不超过 32 字的字符串。');
      }
      break;
    }
    case 'unsetFlag': {
      if (!isValidFlagKey(effect.key)) {
        addError(errors, prefix, `${path}.key`, 'flag 键名不合法。');
      }
      break;
    }
    case 'startQuest':
    case 'completeQuest': {
      if (typeof effect.questId !== 'string' || !questIds.has(effect.questId)) {
        addError(errors, prefix, `${path}.questId`, `引用了不存在的任务 ${String(effect.questId)}。`);
      }
      break;
    }
    case 'advanceChapter': {
      if (typeof effect.chapterId !== 'string' || !chapterMap.has(effect.chapterId)) {
        addError(
          errors,
          prefix,
          `${path}.chapterId`,
          `引用了不存在的章节 ${String(effect.chapterId)}。`,
        );
        break;
      }
      const target = chapterMap.get(effect.chapterId);
      const source = chapterMap.get(sourceChapterId);
      if (source && target.order <= source.order) {
        addError(
          errors,
          prefix,
          `${path}.chapterId`,
          `目标章节 ${effect.chapterId} 的 order 必须大于当前章节 ${sourceChapterId}。`,
        );
      }
      break;
    }
    case 'ending': {
      if (typeof effect.endingId !== 'string' || !endingIds.has(effect.endingId)) {
        addError(
          errors,
          prefix,
          `${path}.endingId`,
          `引用了不存在的结局 ${String(effect.endingId)}。`,
        );
      }
      break;
    }
    case 'note': {
      if (!isStringWithin(effect.text, LIMITS.MAX_STORY_NOTE_TEXT_LENGTH)) {
        addError(
          errors,
          prefix,
          `${path}.text`,
          `必须是不超过 ${LIMITS.MAX_STORY_NOTE_TEXT_LENGTH} 字的非空字符串。`,
        );
      }
      if (
        !Number.isInteger(effect.ttlTurns) ||
        effect.ttlTurns < 1 ||
        effect.ttlTurns > LIMITS.MAX_STORY_NOTE_TTL_TURNS
      ) {
        addError(
          errors,
          prefix,
          `${path}.ttlTurns`,
          `必须是 1–${LIMITS.MAX_STORY_NOTE_TTL_TURNS} 的整数。`,
        );
      }
      break;
    }
    default:
      break;
  }
}

function validateEffects(effects, path, ctx, errors, sourceChapterId) {
  if (effects === undefined) return;
  if (!Array.isArray(effects)) {
    addError(errors, ctx.prefix, path, '必须是数组。');
    return;
  }
  if (effects.length > LIMITS.MAX_STORY_EFFECTS) {
    addError(
      errors,
      ctx.prefix,
      path,
      `最多允许 ${LIMITS.MAX_STORY_EFFECTS} 个效果（当前 ${effects.length} 个）。`,
    );
  }
  effects.forEach((effect, index) => {
    validateEffect(effect, `${path}[${index}]`, ctx, errors, sourceChapterId);
  });
}

/**
 * 校验单个角色剧情配置。
 * @returns {string[]} 错误列表；空数组表示通过。
 */
export function validateStoryConfig(story, { knownCharacterIds = null, seenIds = null } = {}) {
  const errors = [];
  if (!isPlainObject(story)) return ['剧情配置必须是对象。'];

  const characterId = typeof story.characterId === 'string' ? story.characterId.trim() : '';
  const prefix = characterId ? `[${characterId}] ` : '[未知角色] ';
  if (!characterId) {
    addError(errors, prefix, 'characterId', '必须是非空字符串。');
  } else if (Array.isArray(knownCharacterIds) && !knownCharacterIds.includes(characterId)) {
    addError(errors, prefix, 'characterId', `角色 ${characterId} 未在角色注册表中注册。`);
  }
  if (story.version !== 1) {
    addError(errors, prefix, 'version', '必须为 1。');
  }

  const globalSeen = seenIds instanceof Map ? seenIds : new Map();
  const registerId = (id, path, kind) => {
    if (!isNonEmptyString(id)) {
      addError(errors, prefix, path, `${kind} ID 必须是非空字符串。`);
      return false;
    }
    if (characterId && !hasValidIdPrefix(id, characterId)) {
      addError(errors, prefix, path, `ID ${id} 必须以角色 ID "${characterId}" 为前缀。`);
    }
    if (globalSeen.has(id)) {
      const owner = globalSeen.get(id);
      addError(errors, prefix, path, `ID ${id} 重复（已在 ${owner} 中使用）。`);
      return false;
    }
    globalSeen.set(id, characterId || 'unknown');
    return true;
  };

  // ---- 章节 ----
  const chapters = Array.isArray(story.chapters) ? story.chapters : [];
  const chapterMap = new Map();
  if (!Array.isArray(story.chapters) || chapters.length === 0) {
    addError(errors, prefix, 'chapters', '必须是非空数组。');
  } else {
    const orderSeen = new Map();
    chapters.forEach((chapter, index) => {
      const path = `chapters[${index}]`;
      if (!isPlainObject(chapter)) {
        addError(errors, prefix, path, '必须是对象。');
        return;
      }
      if (registerId(chapter.id, `${path}.id`, '章节') && !chapterMap.has(chapter.id)) {
        chapterMap.set(chapter.id, chapter);
      }
      if (!isStringWithin(chapter.title, LIMITS.MAX_STORY_TITLE_LENGTH)) {
        addError(
          errors,
          prefix,
          `${path}.title`,
          `必须是不超过 ${LIMITS.MAX_STORY_TITLE_LENGTH} 字的非空字符串。`,
        );
      }
      if (!isFiniteNumber(chapter.order) || !Number.isInteger(chapter.order) || chapter.order < 0) {
        addError(errors, prefix, `${path}.order`, '必须是非负整数。');
      } else if (orderSeen.has(chapter.order)) {
        addError(errors, prefix, `${path}.order`, `与 chapters[${orderSeen.get(chapter.order)}] 的 order 重复。`);
      } else {
        orderSeen.set(chapter.order, index);
      }
      if (chapter.summary !== undefined && !isStringWithin(chapter.summary, 200, { allowEmpty: true })) {
        addError(errors, prefix, `${path}.summary`, '必须是不超过 200 字的字符串。');
      }
    });
  }

  // ---- 收集事件/任务/结局 ID ----
  const events = Array.isArray(story.events) ? story.events : [];
  const quests = Array.isArray(story.quests) ? story.quests : [];
  const endings = Array.isArray(story.endings) ? story.endings : [];
  const eventIds = new Set();
  const questIds = new Set();
  const endingIds = new Set();

  if (!Array.isArray(story.events) || events.length === 0) {
    addError(errors, prefix, 'events', '必须是非空数组（至少 1 个事件）。');
  } else {
    events.forEach((event, index) => {
      if (isPlainObject(event) && isNonEmptyString(event.id)) eventIds.add(event.id);
    });
  }
  if (!Array.isArray(story.quests) || quests.length === 0) {
    addError(errors, prefix, 'quests', '必须是非空数组（至少 1 个任务）。');
  } else {
    quests.forEach((quest, index) => {
      if (isPlainObject(quest) && isNonEmptyString(quest.id)) questIds.add(quest.id);
    });
  }
  if (!Array.isArray(story.endings) || endings.length === 0) {
    addError(errors, prefix, 'endings', '必须是非空数组（至少 2 个结局）。');
  } else {
    endings.forEach((ending) => {
      if (isPlainObject(ending) && isNonEmptyString(ending.id)) endingIds.add(ending.id);
    });
  }

  const flagKeys = collectFlagKeys(story);
  const ctx = {
    prefix,
    chapterIds: new Set(chapterMap.keys()),
    chapterMap,
    eventIds,
    questIds,
    endingIds,
    flagKeys,
  };

  // ---- 事件 ----
  events.forEach((event, index) => {
    const path = `events[${index}]`;
    if (!isPlainObject(event)) {
      addError(errors, prefix, path, '必须是对象。');
      return;
    }
    registerId(event.id, `${path}.id`, '事件');
    if (typeof event.chapterId !== 'string' || !chapterMap.has(event.chapterId)) {
      addError(errors, prefix, `${path}.chapterId`, `引用了不存在的章节 ${String(event.chapterId)}。`);
    }
    if (!isStringWithin(event.title, LIMITS.MAX_STORY_TITLE_LENGTH)) {
      addError(
        errors,
        prefix,
        `${path}.title`,
        `必须是不超过 ${LIMITS.MAX_STORY_TITLE_LENGTH} 字的非空字符串。`,
      );
    }
    if (!EVENT_MODES.includes(event.mode)) {
      addError(errors, prefix, `${path}.mode`, `必须是 ${EVENT_MODES.join(' / ')} 之一。`);
    }
    if (event.once !== undefined && typeof event.once !== 'boolean') {
      addError(errors, prefix, `${path}.once`, '必须是布尔值。');
    }
    if (event.priority !== undefined && !isFiniteNumber(event.priority)) {
      addError(errors, prefix, `${path}.priority`, '必须是数字。');
    }
    if (
      event.cooldownTurns !== undefined &&
      (!Number.isInteger(event.cooldownTurns) || event.cooldownTurns < 0)
    ) {
      addError(errors, prefix, `${path}.cooldownTurns`, '必须是非负整数。');
    }
    validateConditions(event.conditions, `${path}.conditions`, ctx, errors);

    if (event.mode === 'keyword') {
      if (!Array.isArray(event.keywords) || event.keywords.length === 0) {
        addError(errors, prefix, `${path}.keywords`, 'keyword 模式必须提供非空关键词数组。');
      } else {
        event.keywords.forEach((keyword, keywordIndex) => {
          if (!isNonEmptyString(keyword) || keyword.length > 60) {
            addError(
              errors,
              prefix,
              `${path}.keywords[${keywordIndex}]`,
              '必须是不超过 60 字的非空字符串。',
            );
          }
        });
      }
    } else if (event.mode === 'semantic') {
      if (event.keywords !== undefined) {
        if (!Array.isArray(event.keywords)) {
          addError(errors, prefix, `${path}.keywords`, '必须是字符串数组。');
        } else {
          event.keywords.forEach((keyword, keywordIndex) => {
            if (!isNonEmptyString(keyword) || keyword.length > 60) {
              addError(
                errors,
                prefix,
                `${path}.keywords[${keywordIndex}]`,
                '必须是不超过 60 字的非空字符串。',
              );
            }
          });
        }
      }
    }

    if (event.mode === 'semantic') {
      if (
        !isStringWithin(event.judgeIntent, LIMITS.MAX_STORY_JUDGE_INTENT_LENGTH)
      ) {
        addError(
          errors,
          prefix,
          `${path}.judgeIntent`,
          `semantic 事件必须提供不超过 ${LIMITS.MAX_STORY_JUDGE_INTENT_LENGTH} 字的 judgeIntent。`,
        );
      }
    } else if (event.judgeIntent !== undefined && event.judgeIntent !== null) {
      if (!isStringWithin(event.judgeIntent, LIMITS.MAX_STORY_JUDGE_INTENT_LENGTH, { allowEmpty: true })) {
        addError(
          errors,
          prefix,
          `${path}.judgeIntent`,
          `必须是不超过 ${LIMITS.MAX_STORY_JUDGE_INTENT_LENGTH} 字的字符串。`,
        );
      }
    }

    if (event.narration !== undefined) {
      if (!isStringWithin(event.narration, LIMITS.MAX_STORY_NARRATION_LENGTH, { allowEmpty: true })) {
        addError(
          errors,
          prefix,
          `${path}.narration`,
          `必须是不超过 ${LIMITS.MAX_STORY_NARRATION_LENGTH} 字的字符串。`,
        );
      }
    }
    validateEffects(event.effects, `${path}.effects`, ctx, errors, event.chapterId);
  });

  // ---- 任务 ----
  const questChapters = new Map();
  quests.forEach((quest, index) => {
    const path = `quests[${index}]`;
    if (!isPlainObject(quest)) {
      addError(errors, prefix, path, '必须是对象。');
      return;
    }
    registerId(quest.id, `${path}.id`, '任务');
    if (typeof quest.chapterId !== 'string' || !chapterMap.has(quest.chapterId)) {
      addError(errors, prefix, `${path}.chapterId`, `引用了不存在的章节 ${String(quest.chapterId)}。`);
    } else if (questChapters.has(quest.chapterId)) {
      addError(
        errors,
        prefix,
        `${path}.chapterId`,
        `同一章节最多只能有一个任务（章节 ${quest.chapterId} 已定义任务）。`,
      );
    } else {
      questChapters.set(quest.chapterId, quest.id);
    }
    if (!isStringWithin(quest.title, LIMITS.MAX_STORY_TITLE_LENGTH)) {
      addError(
        errors,
        prefix,
        `${path}.title`,
        `必须是不超过 ${LIMITS.MAX_STORY_TITLE_LENGTH} 字的非空字符串。`,
      );
    }
    if (!isStringWithin(quest.description, LIMITS.MAX_STORY_DESCRIPTION_LENGTH, { allowEmpty: true })) {
      addError(
        errors,
        prefix,
        `${path}.description`,
        `必须是不超过 ${LIMITS.MAX_STORY_DESCRIPTION_LENGTH} 字的字符串。`,
      );
    }
    validateConditions(quest.completeConditions, `${path}.completeConditions`, ctx, errors);

    if (!isPlainObject(quest.onComplete)) {
      addError(errors, prefix, `${path}.onComplete`, '必须是对象。');
    } else {
      if (
        quest.onComplete.narration !== undefined &&
        !isStringWithin(quest.onComplete.narration, LIMITS.MAX_STORY_NARRATION_LENGTH, {
          allowEmpty: true,
        })
      ) {
        addError(
          errors,
          prefix,
          `${path}.onComplete.narration`,
          `必须是不超过 ${LIMITS.MAX_STORY_NARRATION_LENGTH} 字的字符串。`,
        );
      }
      validateEffects(
        quest.onComplete.effects,
        `${path}.onComplete.effects`,
        ctx,
        errors,
        quest.chapterId,
      );
    }
  });

  // ---- 结局 ----
  let autoEndingCount = 0;
  endings.forEach((ending, index) => {
    const path = `endings[${index}]`;
    if (!isPlainObject(ending)) {
      addError(errors, prefix, path, '必须是对象。');
      return;
    }
    registerId(ending.id, `${path}.id`, '结局');
    if (typeof ending.chapterId !== 'string' || !chapterMap.has(ending.chapterId)) {
      addError(errors, prefix, `${path}.chapterId`, `引用了不存在的章节 ${String(ending.chapterId)}。`);
    }
    if (!isStringWithin(ending.title, LIMITS.MAX_STORY_TITLE_LENGTH)) {
      addError(
        errors,
        prefix,
        `${path}.title`,
        `必须是不超过 ${LIMITS.MAX_STORY_TITLE_LENGTH} 字的非空字符串。`,
      );
    }
    if (ending.priority !== undefined && !isFiniteNumber(ending.priority)) {
      addError(errors, prefix, `${path}.priority`, '必须是数字。');
    }
    if (!ENDING_MODES.includes(ending.mode)) {
      addError(errors, prefix, `${path}.mode`, `必须是 ${ENDING_MODES.join(' / ')} 之一。`);
    }
    if (ending.mode === 'auto') autoEndingCount += 1;
    validateConditions(ending.conditions, `${path}.conditions`, ctx, errors);

    if (ending.mode === 'semantic') {
      if (!isStringWithin(ending.judgeIntent, LIMITS.MAX_STORY_JUDGE_INTENT_LENGTH)) {
        addError(
          errors,
          prefix,
          `${path}.judgeIntent`,
          `semantic 结局必须提供不超过 ${LIMITS.MAX_STORY_JUDGE_INTENT_LENGTH} 字的 judgeIntent。`,
        );
      }
    } else if (ending.judgeIntent !== undefined && ending.judgeIntent !== null) {
      addError(errors, prefix, `${path}.judgeIntent`, 'auto 结局的 judgeIntent 必须为 null。');
    }

    if (ending.summary !== undefined && !isStringWithin(ending.summary, 200, { allowEmpty: true })) {
      addError(errors, prefix, `${path}.summary`, '必须是不超过 200 字的字符串。');
    }
    if (!isStringWithin(ending.epilogue, LIMITS.MAX_STORY_EPILOGUE_LENGTH)) {
      addError(
        errors,
        prefix,
        `${path}.epilogue`,
        `必须是不超过 ${LIMITS.MAX_STORY_EPILOGUE_LENGTH} 字的非空字符串。`,
      );
    }
    if (!isStringWithin(ending.afterstoryPrompt, LIMITS.MAX_STORY_AFTERSTORY_PROMPT_LENGTH)) {
      addError(
        errors,
        prefix,
        `${path}.afterstoryPrompt`,
        `必须是不超过 ${LIMITS.MAX_STORY_AFTERSTORY_PROMPT_LENGTH} 字的非空字符串。`,
      );
    }
  });
  if (Array.isArray(story.endings) && endings.length > 0) {
    if (endings.length < 2) {
      addError(errors, prefix, 'endings', '每个角色至少需要 2 个结局。');
    }
    if (autoEndingCount < 1) {
      addError(errors, prefix, 'endings', '至少需要 1 个 auto 结局。');
    }
  }

  // ---- 初始状态 ----
  if (!isPlainObject(story.initialState)) {
    addError(errors, prefix, 'initialState', '必须是对象。');
  } else {
    const initial = story.initialState;
    if (typeof initial.chapterId !== 'string' || !chapterMap.has(initial.chapterId)) {
      addError(
        errors,
        prefix,
        'initialState.chapterId',
        `引用了不存在的章节 ${String(initial.chapterId)}。`,
      );
    }
    if (initial.affinity !== undefined && !isIntegerInRange(initial.affinity, 0, 100)) {
      addError(errors, prefix, 'initialState.affinity', '必须是 0–100 的整数。');
    }
    if (initial.flags !== undefined) {
      if (!isPlainObject(initial.flags)) {
        addError(errors, prefix, 'initialState.flags', '必须是对象。');
      } else {
        for (const [key, value] of Object.entries(initial.flags)) {
          if (!isValidFlagKey(key)) {
            addError(errors, prefix, `initialState.flags.${key}`, 'flag 键名不合法。');
          } else if (!isValidFlagValue(value)) {
            addError(errors, prefix, `initialState.flags.${key}`, 'flag 值不合法。');
          }
        }
      }
    }
  }

  return errors;
}

/**
 * 条件求值：所有条件字段 AND（§3.6）。
 * flags 严格相等；未设置的 flag 视为 false，因此期望 false 时匹配未设置。
 */
export function evaluateConditions(conditions, story) {
  if (!isPlainObject(conditions)) return true;
  const current = story ?? {};
  const affinity = isFiniteNumber(current.affinity) ? Math.trunc(current.affinity) : 0;
  const totalTurns = isFiniteNumber(current.totalUserTurns) ? current.totalUserTurns : 0;
  const chapterTurns = isFiniteNumber(current.userTurnsInChapter)
    ? current.userTurnsInChapter
    : 0;
  const flags = isPlainObject(current.flags) ? current.flags : {};
  const completedQuestIds = Array.isArray(current.completedQuestIds)
    ? current.completedQuestIds
    : [];
  const triggeredEventIds = Array.isArray(current.triggeredEventIds)
    ? current.triggeredEventIds
    : [];

  if (isFiniteNumber(conditions.minAffinity) && affinity < conditions.minAffinity) return false;
  if (isFiniteNumber(conditions.maxAffinity) && affinity > conditions.maxAffinity) return false;
  if (isFiniteNumber(conditions.minUserTurns) && totalTurns < conditions.minUserTurns) return false;
  if (
    isFiniteNumber(conditions.minUserTurnsInChapter) &&
    chapterTurns < conditions.minUserTurnsInChapter
  ) {
    return false;
  }

  if (isPlainObject(conditions.flags)) {
    for (const [key, expected] of Object.entries(conditions.flags)) {
      const hasKey = Object.prototype.hasOwnProperty.call(flags, key);
      const actual = hasKey ? flags[key] : false;
      if (actual !== expected) return false;
    }
  }

  if (conditions.activeQuestId !== undefined) {
    const activeQuestId = current.activeQuestId ?? null;
    if (conditions.activeQuestId === null) {
      if (activeQuestId !== null) return false;
    } else if (activeQuestId !== conditions.activeQuestId) {
      return false;
    }
  }

  if (Array.isArray(conditions.completedQuestIds)) {
    for (const questId of conditions.completedQuestIds) {
      if (!completedQuestIds.includes(questId)) return false;
    }
  }
  if (Array.isArray(conditions.triggeredEventIds)) {
    for (const eventId of conditions.triggeredEventIds) {
      if (!triggeredEventIds.includes(eventId)) return false;
    }
  }
  if (Array.isArray(conditions.notTriggeredEventIds)) {
    for (const eventId of conditions.notTriggeredEventIds) {
      if (triggeredEventIds.includes(eventId)) return false;
    }
  }
  return true;
}

export function clampAffinity(value) {
  if (!isFiniteNumber(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function buildConfigMaps(config) {
  const chapters = new Map();
  const quests = new Map();
  const endings = new Map();
  for (const chapter of Array.isArray(config?.chapters) ? config.chapters : []) {
    if (chapter?.id) chapters.set(chapter.id, chapter);
  }
  for (const quest of Array.isArray(config?.quests) ? config.quests : []) {
    if (quest?.id) quests.set(quest.id, quest);
  }
  for (const ending of Array.isArray(config?.endings) ? config.endings : []) {
    if (ending?.id) endings.set(ending.id, ending);
  }
  return { chapters, quests, endings };
}

function ensureStoryRuntimeShape(story) {
  if (!isPlainObject(story)) return story;
  if (!isPlainObject(story.flags)) story.flags = {};
  if (!Array.isArray(story.completedQuestIds)) story.completedQuestIds = [];
  if (!Array.isArray(story.triggeredEventIds)) story.triggeredEventIds = [];
  if (!Array.isArray(story.notes)) story.notes = [];
  if (!Array.isArray(story.log)) story.log = [];
  if (!isFiniteNumber(story.affinity)) story.affinity = 0;
  story.affinity = clampAffinity(story.affinity);
  if (!isFiniteNumber(story.totalUserTurns)) story.totalUserTurns = 0;
  if (!isFiniteNumber(story.userTurnsInChapter)) story.userTurnsInChapter = 0;
  if (story.activeQuestId === undefined) story.activeQuestId = null;
  if (story.endingId === undefined) story.endingId = null;
  return story;
}

export function createStoryLogEntry({
  type,
  refId = null,
  title = '',
  text = '',
  effects = [],
  messageId = null,
  now = nowIso(),
} = {}) {
  const safeTitle = cleanInline(title).slice(0, LIMITS.MAX_STORY_LOG_TITLE_LENGTH);
  const safeText = cleanBlock(text).slice(0, LIMITS.MAX_STORY_LOG_TEXT_LENGTH);
  return {
    id: newStoryLogId(),
    at: now,
    messageId: typeof messageId === 'string' ? messageId : null,
    type,
    refId,
    title: safeTitle,
    text: safeText,
    effects: Array.isArray(effects) ? effects.slice(0, LIMITS.MAX_STORY_LOG_EFFECTS) : [],
  };
}

function trimNotes(story, maxNotes) {
  const limit = Number.isInteger(maxNotes) && maxNotes > 0 ? maxNotes : LIMITS.MAX_STORY_NOTES;
  while (story.notes.length > limit) {
    let removeIndex = 0;
    let bestExpiry = Number.POSITIVE_INFINITY;
    for (let index = 0; index < story.notes.length; index += 1) {
      const note = story.notes[index];
      const expiry = isFiniteNumber(note?.expiresAtTurn)
        ? note.expiresAtTurn
        : Number.NEGATIVE_INFINITY;
      if (expiry < bestExpiry) {
        bestExpiry = expiry;
        removeIndex = index;
      }
    }
    story.notes.splice(removeIndex, 1);
  }
}

function createEffectContext({ story, config, messageId, now, maxNotes, onWarn }) {
  const maps = buildConfigMaps(config);
  const warn =
    typeof onWarn === 'function'
      ? onWarn
      : () => {};
  return {
    story,
    config,
    maps,
    messageId: typeof messageId === 'string' ? messageId : null,
    now,
    maxNotes,
    warn,
  };
}

function applyEffect(effect, ctx, state, summaries, logs) {
  const { story, maps, messageId, now, warn } = ctx;
  if (!isPlainObject(effect)) {
    warn('invalid effect');
    return;
  }

  switch (effect.type) {
    case 'affinity': {
      if (
        !Number.isInteger(effect.delta) ||
        effect.delta < -LIMITS.MAX_STORY_AFFINITY_DELTA ||
        effect.delta > LIMITS.MAX_STORY_AFFINITY_DELTA
      ) {
        warn('invalid affinity delta');
        return;
      }
      const before = clampAffinity(story.affinity);
      const after = clampAffinity(before + effect.delta);
      story.affinity = after;
      const applied = after - before;
      if (applied !== 0) summaries.push({ type: 'affinity', delta: applied });
      return;
    }
    case 'setFlag': {
      if (!isValidFlagKey(effect.key) || !isValidFlagValue(effect.value)) {
        warn('invalid setFlag');
        return;
      }
      if (
        !Object.prototype.hasOwnProperty.call(story.flags, effect.key) &&
        Object.keys(story.flags).length >= LIMITS.MAX_STORY_FLAGS
      ) {
        warn('flag limit reached');
        return;
      }
      story.flags[effect.key] = effect.value;
      return;
    }
    case 'unsetFlag': {
      if (!isValidFlagKey(effect.key)) {
        warn('invalid unsetFlag');
        return;
      }
      delete story.flags[effect.key];
      return;
    }
    case 'startQuest': {
      const quest = maps.quests.get(effect.questId);
      if (!quest) {
        warn('startQuest target missing');
        return;
      }
      if (story.activeQuestId) {
        warn('startQuest ignored: another quest is active');
        return;
      }
      if (story.completedQuestIds.includes(quest.id)) {
        warn('startQuest ignored: quest already completed');
        return;
      }
      story.activeQuestId = quest.id;
      logs.push(
        createStoryLogEntry({
          type: 'quest_start',
          refId: quest.id,
          title: quest.title,
          text: quest.description ?? '',
          messageId,
          now,
        }),
      );
      summaries.push({ type: 'quest_start', title: quest.title });
      return;
    }
    case 'completeQuest': {
      const quest = maps.quests.get(effect.questId);
      if (!quest) {
        warn('completeQuest target missing');
        return;
      }
      if (story.activeQuestId !== quest.id) {
        warn('completeQuest ignored: quest is not active');
        return;
      }
      story.activeQuestId = null;
      if (!story.completedQuestIds.includes(quest.id)) {
        story.completedQuestIds.push(quest.id);
      }
      summaries.push({ type: 'quest_complete', title: quest.title });

      const questLog = createStoryLogEntry({
        type: 'quest_complete',
        refId: quest.id,
        title: quest.title,
        text: quest.onComplete?.narration ?? '',
        messageId,
        now,
      });
      const nestedSummaries = [];
      const nestedLogs = [];
      runEffects(quest.onComplete?.effects, ctx, state, nestedSummaries, nestedLogs);
      questLog.effects = nestedSummaries.slice(0, LIMITS.MAX_STORY_LOG_EFFECTS);
      logs.push(questLog, ...nestedLogs);
      return;
    }
    case 'advanceChapter': {
      const target = maps.chapters.get(effect.chapterId);
      const current = maps.chapters.get(story.chapterId);
      if (!target) {
        warn('advanceChapter target missing');
        return;
      }
      if (!current || !Number.isFinite(target.order) || target.order <= current.order) {
        warn('advanceChapter ignored: target is not a later chapter');
        return;
      }
      story.chapterId = target.id;
      story.userTurnsInChapter = 0;
      logs.push(
        createStoryLogEntry({
          type: 'chapter_advance',
          refId: target.id,
          title: target.title,
          text: target.summary ?? '',
          messageId,
          now,
        }),
      );
      summaries.push({ type: 'chapter_advance', title: target.title });
      state.chapterAdvanced = true;
      state.stop = true;
      return;
    }
    case 'ending': {
      const ending = maps.endings.get(effect.endingId);
      if (!ending) {
        warn('ending target missing');
        return;
      }
      if (story.endingId) {
        warn('ending ignored: ending already set');
        return;
      }
      story.endingId = ending.id;
      logs.push(
        createStoryLogEntry({
          type: 'ending',
          refId: ending.id,
          title: ending.title,
          text: ending.summary ?? '',
          messageId,
          now,
        }),
      );
      summaries.push({ type: 'ending', title: ending.title });
      state.ending = true;
      state.stop = true;
      return;
    }
    case 'note': {
      if (!isStringWithin(effect.text, LIMITS.MAX_STORY_NOTE_TEXT_LENGTH)) {
        warn('invalid note text');
        return;
      }
      if (
        !Number.isInteger(effect.ttlTurns) ||
        effect.ttlTurns < 1 ||
        effect.ttlTurns > LIMITS.MAX_STORY_NOTE_TTL_TURNS
      ) {
        warn('invalid note ttl');
        return;
      }
      const text = cleanInline(effect.text).slice(0, LIMITS.MAX_STORY_NOTE_TEXT_LENGTH);
      if (!text) {
        warn('empty note text');
        return;
      }
      story.notes.push({
        id: newStoryNoteId(),
        text,
        createdAt: now,
        expiresAtTurn: story.totalUserTurns + effect.ttlTurns,
      });
      trimNotes(story, ctx.maxNotes);
      return;
    }
    default:
      warn('unknown effect type');
  }
}

function runEffects(effects, ctx, state, summaries, logs) {
  if (!Array.isArray(effects)) return;
  for (const effect of effects) {
    if (state.stop) break;
    if (state.steps >= LIMITS.MAX_STORY_EFFECT_QUEUE) {
      ctx.warn('effect queue limit reached');
      break;
    }
    state.steps += 1;
    applyEffect(effect, ctx, state, summaries, logs);
  }
}

/**
 * 执行效果列表，直接修改 story，返回本批效果的 UI 摘要、日志与停止标记。
 * 递归的 completeQuest -> onComplete.effects 共享同一个 20 步队列上限。
 */
export function executeEffects({
  effects = [],
  story,
  config,
  messageId = null,
  now = nowIso(),
  maxNotes = LIMITS.MAX_STORY_NOTES,
  onWarn = null,
} = {}) {
  if (!isPlainObject(story)) {
    return { summaries: [], logs: [], stop: false, ending: false, chapterAdvanced: false, steps: 0 };
  }
  ensureStoryRuntimeShape(story);
  const ctx = createEffectContext({ story, config, messageId, now, maxNotes, onWarn });
  const state = { steps: 0, stop: false, ending: false, chapterAdvanced: false };
  const summaries = [];
  const logs = [];
  runEffects(effects, ctx, state, summaries, logs);
  return {
    summaries,
    logs,
    stop: state.stop,
    ending: state.ending,
    chapterAdvanced: state.chapterAdvanced,
    steps: state.steps,
  };
}

/** 清理过期注记：totalUserTurns > expiresAtTurn 视为过期（与 promptBuilder 一致） */
export function cleanupExpiredNotes(story) {
  if (!isPlainObject(story) || !Array.isArray(story.notes)) return 0;
  const totalTurns = isFiniteNumber(story.totalUserTurns) ? story.totalUserTurns : 0;
  const before = story.notes.length;
  story.notes = story.notes.filter((note) => {
    if (!isPlainObject(note)) return false;
    if (typeof note.expiresAtTurn === 'number' && totalTurns > note.expiresAtTurn) return false;
    return typeof note.text === 'string' && note.text.trim().length > 0;
  });
  return before - story.notes.length;
}
