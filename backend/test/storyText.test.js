import test from 'node:test';
import assert from 'node:assert/strict';
import { characters, getCharacter } from '../src/characters/index.js';
import { STORY_CONFIGS } from '../src/story/index.js';
import { STORY_METADATA } from '../src/story/metadata.js';
import { STORY_METADATA as FRONTEND_STORY_METADATA } from '../../frontend/src/config/story.js';

const CHARACTER_IDS = ['zhixia', 'baiye', 'natsume'];
const FEMALE_IDS = ['zhixia', 'baiye'];
const MALE_IDS = ['natsume'];

/** 匹配独立使用的男性第三人称代词“他”，排除“其他 / 他们 / 他人”等固定词 */
const MASCULINE_PRONOUN = /(?<!其)他(?![们人])/u;
const FEMININE_PRONOUN = /她/u;

/** 收集角色剧情配置 / metadata / 前端展示配置中的全部字符串（跳过 ID 与内部键） */
function collectText(value, skipKeys = new Set(['id', 'characterId', 'chapterId', 'type', 'mode'])) {
  const out = [];
  const walk = (node) => {
    if (typeof node === 'string') {
      out.push(node);
    } else if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) {
        if (skipKeys.has(key)) continue;
        walk(child);
      }
    }
  };
  walk(value);
  return out;
}

function configCopy(characterId) {
  const config = STORY_CONFIGS[characterId];
  return {
    chapters: config.chapters.map(({ id, title, summary }) => ({ id, title, summary })),
    quests: config.quests.map(({ id, chapterId, title, description }) => ({
      id,
      chapterId,
      title,
      description,
    })),
    endings: config.endings.map(
      ({ id, chapterId, title, summary, epilogue, afterstoryPrompt }) => ({
        id,
        chapterId,
        title,
        summary,
        epilogue,
        afterstoryPrompt,
      }),
    ),
  };
}

function metadataCopy(characterId) {
  const meta = STORY_METADATA[characterId];
  return {
    chapters: meta.chapters.map(({ id, title, summary }) => ({ id, title, summary })),
    quests: meta.quests.map(({ id, chapterId, title, description }) => ({
      id,
      chapterId,
      title,
      description,
    })),
    endings: meta.endings.map(({ id, chapterId, title, summary, epilogue, afterstoryPrompt }) => ({
      id,
      chapterId,
      title,
      summary,
      epilogue,
      afterstoryPrompt,
    })),
  };
}

function frontendCopy(characterId) {
  const meta = FRONTEND_STORY_METADATA[characterId];
  return {
    chapters: meta.chapters.map(({ id, title, summary }) => ({ id, title, summary })),
    quests: meta.quests.map(({ id, chapterId, title, description }) => ({
      id,
      chapterId,
      title,
      description,
    })),
    endings: meta.endings.map(({ id, title }) => ({ id, title })),
  };
}

test('文案一致性：三个角色的剧情配置、后端 metadata 与前端展示配置逐项一致', () => {
  for (const characterId of CHARACTER_IDS) {
    const config = configCopy(characterId);
    const metadata = metadataCopy(characterId);
    const frontend = frontendCopy(characterId);

    assert.deepEqual(metadata, config, `${characterId} 的 metadata 应与剧情配置完全一致`);
    assert.deepEqual(frontend.chapters, config.chapters, `${characterId} 前端章节文案应一致`);
    assert.deepEqual(frontend.quests, config.quests, `${characterId} 前端任务文案应一致`);
    assert.deepEqual(
      frontend.endings,
      config.endings.map(({ id, title }) => ({ id, title })),
      `${characterId} 前端结局标题应一致`,
    );

    // 前端展示配置不内置结局尾声与后日谈背景（只从后端读取）
    for (const ending of FRONTEND_STORY_METADATA[characterId].endings) {
      assert.equal('epilogue' in ending, false);
      assert.equal('afterstoryPrompt' in ending, false);
      assert.equal('summary' in ending, false);
    }
  }
});

test('文案性别：女性角色（知夏、白夜）全部文案不使用“他”，男性角色（夏目）使用“他”', () => {
  for (const characterId of FEMALE_IDS) {
    const texts = [
      ...collectText(STORY_CONFIGS[characterId]),
      ...collectText(STORY_METADATA[characterId]),
      ...collectText(FRONTEND_STORY_METADATA[characterId]),
    ];
    for (const text of texts) {
      assert.equal(
        MASCULINE_PRONOUN.test(text),
        false,
        `${characterId} 文案中出现“他”：${text}`,
      );
    }
    assert.ok(
      texts.some((text) => FEMININE_PRONOUN.test(text)),
      `${characterId} 剧情文案应使用“她”`,
    );
  }

  for (const characterId of MALE_IDS) {
    const texts = [
      ...collectText(STORY_CONFIGS[characterId]),
      ...collectText(STORY_METADATA[characterId]),
      ...collectText(FRONTEND_STORY_METADATA[characterId]),
    ];
    for (const text of texts) {
      assert.equal(FEMININE_PRONOUN.test(text), false, `${characterId} 文案中出现“她”：${text}`);
    }
    assert.ok(
      texts.some((text) => MASCULINE_PRONOUN.test(text)),
      `${characterId} 剧情文案应使用“他”`,
    );
  }
});

test('角色人设：三位角色 System Prompt 均明确性别，白夜人设不出现男性代词', () => {
  assert.equal(characters.length, 3);
  const expected = {
    zhixia: /女大学生/u,
    baiye: /女大学生/u,
    natsume: /男大学生/u,
  };
  for (const characterId of CHARACTER_IDS) {
    const prompt = getCharacter(characterId).systemPrompt;
    assert.match(prompt, expected[characterId], `${characterId} System Prompt 应写明性别`);
  }

  const baiyePrompt = getCharacter('baiye').systemPrompt;
  assert.equal(MASCULINE_PRONOUN.test(baiyePrompt), false, '白夜 System Prompt 不应出现“他”');
});

test('文案完整性：每个 NPC 均有章节、任务、事件、两个结局与后日谈背景', () => {
  const afterstoryPrompts = new Set();
  for (const characterId of CHARACTER_IDS) {
    const config = STORY_CONFIGS[characterId];
    assert.ok(config.chapters.length >= 2, `${characterId} 至少 2 章`);
    assert.ok(config.quests.length >= 1, `${characterId} 至少 1 个任务`);
    assert.ok(config.events.length >= 4, `${characterId} 至少 4 个事件`);
    assert.ok(config.endings.length >= 2, `${characterId} 至少 2 个结局`);

    for (const event of config.events) {
      assert.ok(event.title.trim().length > 0, `${event.id} 缺少标题`);
      assert.ok(event.narration.trim().length > 0, `${event.id} 缺少旁白`);
    }
    for (const quest of config.quests) {
      assert.ok(quest.title.trim().length > 0, `${quest.id} 缺少标题`);
      assert.ok(quest.description.trim().length > 0, `${quest.id} 缺少描述`);
      assert.ok(quest.onComplete.narration.trim().length > 0, `${quest.id} 缺少完成旁白`);
    }
    for (const ending of config.endings) {
      assert.ok(ending.summary.trim().length > 0, `${ending.id} 缺少摘要`);
      assert.ok(ending.epilogue.trim().length > 0, `${ending.id} 缺少尾声`);
      assert.ok(ending.afterstoryPrompt.trim().length > 0, `${ending.id} 缺少后日谈背景`);
      assert.equal(
        afterstoryPrompts.has(ending.afterstoryPrompt),
        false,
        `${ending.id} 的 afterstoryPrompt 与其他结局重复`,
      );
      afterstoryPrompts.add(ending.afterstoryPrompt);
    }
  }
  assert.equal(afterstoryPrompts.size, 6);
});
