import { zhixia } from './zhixia.js';
import { baiye } from './baiye.js';
import { natsume } from './natsume.js';

/** 角色顺序即前端展示顺序 */
export const characters = Object.freeze([zhixia, baiye, natsume]);

const characterMap = new Map(characters.map((character) => [character.id, character]));

/**
 * 按 ID 查找角色配置（含 systemPrompt，仅服务端使用）。
 * @param {string} id
 */
export function getCharacter(id) {
  return characterMap.get(id) ?? null;
}

/**
 * 生成可安全返回给前端的公开角色档案，剥离 systemPrompt。
 * @param {object} character
 */
export function toPublicCharacter(character) {
  const { systemPrompt: _systemPrompt, ...publicProfile } = character;
  return publicProfile;
}
