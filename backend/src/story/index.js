import { characters } from '../characters/index.js';
import { StoryConfigError, validateStoryConfig } from './schema.js';
import zhixiaStory from './zhixia.js';
import baiyeStory from './baiye.js';
import natsumeStory from './natsume.js';

/**
 * 剧情配置注册表。剧情是代码，不是可上传的 JSON（docs/02-story-engine.md §3.1）。
 */
export const STORY_CONFIGS = Object.freeze({
  zhixia: zhixiaStory,
  baiye: baiyeStory,
  natsume: natsumeStory,
});

export function getStoryConfig(characterId) {
  if (typeof characterId !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(STORY_CONFIGS, characterId)
    ? STORY_CONFIGS[characterId]
    : null;
}

export function getAllStories() {
  return Object.values(STORY_CONFIGS);
}

/**
 * 启动时校验全部剧情配置：ID 全局唯一、引用完整、字段合法、角色都有配置。
 * 校验失败抛出 StoryConfigError（阻止服务启动）。
 * @param {{ characterIds?: string[] }} [options]
 */
export function validateAllStories({ characterIds } = {}) {
  const knownIds = Array.isArray(characterIds)
    ? characterIds
    : characters.map((character) => character.id);
  const known = new Set(knownIds);
  const errors = [];
  const seenIds = new Map();

  for (const id of Object.keys(STORY_CONFIGS)) {
    if (!known.has(id)) {
      errors.push(`[${id}] 未在角色注册表中注册。`);
    }
  }
  for (const characterId of knownIds) {
    if (!getStoryConfig(characterId)) {
      errors.push(`[${characterId}] 缺少剧情配置。`);
    }
  }
  for (const [id, story] of Object.entries(STORY_CONFIGS)) {
    if (story?.characterId !== id) {
      errors.push(`[${id}] characterId 与注册键不一致。`);
    }
    errors.push(...validateStoryConfig(story, { knownCharacterIds: knownIds, seenIds }));
  }

  if (errors.length > 0) {
    throw new StoryConfigError(errors);
  }
  return true;
}

export { StoryConfigError, validateStoryConfig };
