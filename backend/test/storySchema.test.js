import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../src/config/limits.js';
import {
  StoryConfigError,
  validateStoryConfig,
  evaluateConditions,
  executeEffects,
  clampAffinity,
  cleanupExpiredNotes,
  createStoryLogEntry,
} from '../src/story/schema.js';
import {
  STORY_CONFIGS,
  getStoryConfig,
  getAllStories,
  validateAllStories,
} from '../src/story/index.js';
import { STORY_METADATA, getEnding } from '../src/story/metadata.js';

const KNOWN_CHARACTERS = ['zhixia', 'baiye', 'natsume'];
const PREFIX = '[zhixia] ';

function cloneZhixia() {
  return structuredClone(STORY_CONFIGS.zhixia);
}

function validate(story, options = {}) {
  return validateStoryConfig(story, { knownCharacterIds: KNOWN_CHARACTERS, ...options });
}

function hasError(errors, pattern) {
  return errors.some((error) => pattern.test(error));
}

function expectError(errors, pattern, message) {
  assert.ok(
    hasError(errors, pattern),
    `${message ?? '期望包含错误'} ${String(pattern)}\n实际错误：\n${errors.join('\n')}`,
  );
}

function makeEffectConfig() {
  return {
    characterId: 'test',
    version: 1,
    chapters: [
      { id: 'test-ch1', title: '第一章', order: 1, summary: '第一章摘要' },
      { id: 'test-ch2', title: '第二章', order: 2, summary: '第二章摘要' },
      { id: 'test-ch3', title: '第三章', order: 3, summary: '第三章摘要' },
    ],
    quests: [
      {
        id: 'test.quest.a',
        chapterId: 'test-ch1',
        title: '任务A',
        description: '任务A描述',
        completeConditions: {},
        onComplete: {
          narration: '任务A完成旁白',
          effects: [
            { type: 'affinity', delta: 5 },
            { type: 'setFlag', key: 'questDone', value: true },
          ],
        },
      },
      {
        id: 'test.quest.b',
        chapterId: 'test-ch2',
        title: '任务B',
        description: '',
        completeConditions: {},
        onComplete: { narration: '', effects: [] },
      },
    ],
    endings: [
      {
        id: 'test.ending.a',
        chapterId: 'test-ch2',
        title: '结局A',
        priority: 20,
        mode: 'auto',
        conditions: {},
        judgeIntent: null,
        summary: '结局A摘要',
        epilogue: '结局A尾声',
        afterstoryPrompt: '结局A后日谈提示',
      },
      {
        id: 'test.ending.b',
        chapterId: 'test-ch2',
        title: '结局B',
        priority: 10,
        mode: 'auto',
        conditions: {},
        judgeIntent: null,
        summary: '结局B摘要',
        epilogue: '结局B尾声',
        afterstoryPrompt: '结局B后日谈提示',
      },
    ],
    events: [],
    initialState: { chapterId: 'test-ch1', affinity: 0, flags: {} },
  };
}

function makeStory(overrides = {}) {
  return {
    version: 1,
    chapterId: 'zhixia-ch1',
    affinity: 50,
    flags: {},
    activeQuestId: null,
    completedQuestIds: [],
    triggeredEventIds: [],
    endingId: null,
    userTurnsInChapter: 0,
    totalUserTurns: 0,
    notes: [],
    log: [],
    ...overrides,
  };
}

const FIXED_NOW = '2026-01-01T00:00:00.000Z';

function runEffects(effects, storyOverrides = {}, options = {}) {
  const story = makeStory(storyOverrides);
  const warnings = [];
  const result = executeEffects({
    effects,
    story,
    config: options.config ?? makeEffectConfig(),
    messageId: options.messageId === undefined ? 'msg_test_1' : options.messageId,
    now: options.now ?? FIXED_NOW,
    maxNotes: options.maxNotes,
    onWarn: (reason) => warnings.push(reason),
  });
  return { story, warnings, result };
}

// ---------------------------------------------------------------------------
// §11.1 配置校验
// ---------------------------------------------------------------------------

test('配置校验：三个角色配置全部通过且注册表一致', () => {
  assert.equal(validateAllStories(), true);
  assert.equal(validateAllStories({ characterIds: KNOWN_CHARACTERS }), true);

  for (const characterId of KNOWN_CHARACTERS) {
    const config = STORY_CONFIGS[characterId];
    assert.deepEqual(validate(config), [], `${characterId} 配置应无错误`);
    assert.equal(getStoryConfig(characterId), config);
  }
  assert.equal(getStoryConfig('ghost'), null);
  assert.equal(getStoryConfig(null), null);
  assert.equal(getStoryConfig(123), null);
  assert.equal(getAllStories().length, 3);
  assert.deepEqual(
    getAllStories().map((story) => story.characterId),
    KNOWN_CHARACTERS,
  );

  // 每个角色至少 2 个结局且至少 1 个 auto；结局 afterstoryPrompt 合法且与 metadata 一致
  for (const characterId of KNOWN_CHARACTERS) {
    const config = STORY_CONFIGS[characterId];
    assert.ok(config.endings.length >= 2, `${characterId} 至少 2 个结局`);
    assert.ok(
      config.endings.some((ending) => ending.mode === 'auto'),
      `${characterId} 至少 1 个 auto 结局`,
    );
    for (const ending of config.endings) {
      assert.equal(typeof ending.afterstoryPrompt, 'string');
      assert.ok(ending.afterstoryPrompt.trim().length > 0);
      assert.ok(ending.afterstoryPrompt.length <= 300);

      const metaEnding = getEnding(characterId, ending.id);
      assert.ok(metaEnding, `${characterId} metadata 缺少结局 ${ending.id}`);
      assert.equal(metaEnding.id, ending.id);
      assert.equal(metaEnding.title, ending.title);
      assert.equal(metaEnding.epilogue, ending.epilogue);
      assert.equal(metaEnding.afterstoryPrompt, ending.afterstoryPrompt);
    }
    const meta = STORY_METADATA[characterId];
    assert.equal(meta.endings.length, config.endings.length);
  }
});

test('配置校验：缺失引用全部报错', () => {
  // 事件引用不存在的章节
  {
    const story = cloneZhixia();
    story.events[0].chapterId = 'zhixia-ch9';
    const errors = validate(story);
    expectError(
      errors,
      new RegExp(`^\\${PREFIX}events\\[0\\]\\.chapterId: 引用了不存在的章节 zhixia-ch9。$`),
      '事件章节引用',
    );
  }

  // 效果引用不存在的任务/章节/结局
  {
    const story = cloneZhixia();
    story.events[0].effects = [
      { type: 'startQuest', questId: 'zhixia.quest.missing' },
      { type: 'completeQuest', questId: 'zhixia.quest.missing' },
      { type: 'advanceChapter', chapterId: 'zhixia-ch9' },
      { type: 'ending', endingId: 'zhixia.ending.missing' },
    ];
    const errors = validate(story);
    expectError(
      errors,
      /^\[zhixia\] events\[0\]\.effects\[0\]\.questId: 引用了不存在的任务 zhixia\.quest\.missing。$/,
    );
    expectError(
      errors,
      /^\[zhixia\] events\[0\]\.effects\[1\]\.questId: 引用了不存在的任务 zhixia\.quest\.missing。$/,
    );
    expectError(
      errors,
      /^\[zhixia\] events\[0\]\.effects\[2\]\.chapterId: 引用了不存在的章节 zhixia-ch9。$/,
    );
    expectError(
      errors,
      /^\[zhixia\] events\[0\]\.effects\[3\]\.endingId: 引用了不存在的结局 zhixia\.ending\.missing。$/,
    );
  }

  // advanceChapter 不能指向当前或更早章节
  {
    const story = cloneZhixia();
    story.events[0].effects = [{ type: 'advanceChapter', chapterId: 'zhixia-ch1' }];
    const errors = validate(story);
    expectError(
      errors,
      /events\[0\]\.effects\[0\]\.chapterId: 目标章节 zhixia-ch1 的 order 必须大于当前章节 zhixia-ch1。/,
    );
  }

  // 条件引用不存在的任务/事件、重复引用、从未写入的 flag
  {
    const story = cloneZhixia();
    story.events[0].conditions = {
      activeQuestId: 'zhixia.quest.missing',
      completedQuestIds: ['zhixia.quest.letter', 'zhixia.quest.missing', 'zhixia.quest.letter'],
      triggeredEventIds: ['zhixia.ch1.missing'],
      notTriggeredEventIds: ['zhixia.ch2.waiting'],
      flags: { neverWrittenFlag: true },
    };
    const errors = validate(story);
    expectError(
      errors,
      /events\[0\]\.conditions\.activeQuestId: 引用了不存在的任务 zhixia\.quest\.missing。/,
    );
    expectError(
      errors,
      /events\[0\]\.conditions\.completedQuestIds\[1\]: 引用了不存在的任务 zhixia\.quest\.missing。/,
    );
    expectError(
      errors,
      /events\[0\]\.conditions\.completedQuestIds\[2\]: 重复引用 zhixia\.quest\.letter。/,
    );
    expectError(
      errors,
      /events\[0\]\.conditions\.triggeredEventIds\[0\]: 引用了不存在的事件 zhixia\.ch1\.missing。/,
    );
    expectError(
      errors,
      /events\[0\]\.conditions\.flags\.neverWrittenFlag: 条件引用了从未写入的 flag。/,
    );
  }

  // 任务/结局/初始状态引用不存在的章节
  {
    const story = cloneZhixia();
    story.quests[0].chapterId = 'zhixia-ch9';
    story.endings[0].chapterId = 'zhixia-ch9';
    story.initialState.chapterId = 'zhixia-ch9';
    const errors = validate(story);
    expectError(errors, /quests\[0\]\.chapterId: 引用了不存在的章节 zhixia-ch9。/);
    expectError(errors, /endings\[0\]\.chapterId: 引用了不存在的章节 zhixia-ch9。/);
    expectError(errors, /initialState\.chapterId: 引用了不存在的章节 zhixia-ch9。/);
  }

  // 同一章节最多一个任务
  {
    const story = cloneZhixia();
    story.quests.push({
      ...structuredClone(story.quests[0]),
      id: 'zhixia.quest.extra',
    });
    const errors = validate(story);
    expectError(
      errors,
      /quests\[1\]\.chapterId: 同一章节最多只能有一个任务（章节 zhixia-ch1 已定义任务）。/,
    );
  }
});

test('配置校验：重复 ID、前缀错误与跨配置重复', () => {
  // 事件 ID 与章节 ID 冲突（章节先注册）
  {
    const story = cloneZhixia();
    story.events[0].id = 'zhixia-ch1';
    const errors = validate(story);
    expectError(
      errors,
      /^\[zhixia\] events\[0\]\.id: ID zhixia-ch1 重复（已在 zhixia 中使用）。$/,
    );
  }

  // 两个事件 ID 相同
  {
    const story = cloneZhixia();
    story.events[1].id = story.events[0].id;
    const errors = validate(story);
    expectError(
      errors,
      new RegExp(`events\\[1\\]\\.id: ID ${story.events[0].id.replace(/\./g, '\\.')} 重复（已在 zhixia 中使用）。`),
    );
  }

  // 前缀错误
  {
    const story = cloneZhixia();
    story.events[0].id = 'baiye.ch1.stolen';
    const errors = validate(story);
    expectError(
      errors,
      /^\[zhixia\] events\[0\]\.id: ID baiye\.ch1\.stolen 必须以角色 ID "zhixia" 为前缀。$/,
    );
  }

  // 共享 seenIds：同一配置校验两次，第二次全部报重复
  {
    const seenIds = new Map();
    const story = cloneZhixia();
    assert.deepEqual(validate(story, { seenIds }), []);
    const secondErrors = validate(story, { seenIds });
    expectError(secondErrors, /chapters\[0\]\.id: ID zhixia-ch1 重复（已在 zhixia 中使用）。/);
    expectError(secondErrors, /events\[0\]\.id: ID zhixia\.ch1\.rain_talk 重复（已在 zhixia 中使用）。/);
  }

  // 不同角色使用相同事件 ID 也会被共享 seenIds 发现
  {
    const seenIds = new Map();
    validate(cloneZhixia(), { seenIds });
    const baiye = structuredClone(STORY_CONFIGS.baiye);
    baiye.events[0].id = 'zhixia.ch1.rain_talk';
    const errors = validateStoryConfig(baiye, {
      knownCharacterIds: KNOWN_CHARACTERS,
      seenIds,
    });
    expectError(errors, /ID zhixia\.ch1\.rain_talk 重复（已在 zhixia 中使用）。/);
  }
});

test('配置校验：非法效果与非法条件', () => {
  // 非法效果
  {
    const story = cloneZhixia();
    story.events[0].effects = [
      { type: 'teleport' },
      { type: 'affinity', delta: 21 },
      { type: 'affinity', delta: -21 },
      { type: 'affinity', delta: 1.5 },
      { type: 'setFlag', key: 'constructor', value: true },
      { type: 'setFlag', key: 'ok', value: { nested: true } },
      { type: 'setFlag', key: 'ok', value: 'x'.repeat(33) },
      { type: 'unsetFlag', key: '' },
      { type: 'startQuest', questId: 'zhixia.quest.none' },
      { type: 'note', text: '   ', ttlTurns: 0 },
    ];
    const errors = validate(story);
    expectError(errors, /events\[0\]\.effects\[0\]\.type: 未知效果类型 teleport。/);
    expectError(errors, /events\[0\]\.effects\[1\]\.delta: 必须是 -20–20 的整数。/);
    expectError(errors, /events\[0\]\.effects\[2\]\.delta: 必须是 -20–20 的整数。/);
    expectError(errors, /events\[0\]\.effects\[3\]\.delta: 必须是 -20–20 的整数。/);
    expectError(errors, /events\[0\]\.effects\[4\]\.key: flag 键名不合法。/);
    expectError(
      errors,
      /events\[0\]\.effects\[5\]\.value: flag 值必须是布尔值、有限数字或不超过 32 字的字符串。/,
    );
    expectError(
      errors,
      /events\[0\]\.effects\[6\]\.value: flag 值必须是布尔值、有限数字或不超过 32 字的字符串。/,
    );
    expectError(errors, /events\[0\]\.effects\[7\]\.key: flag 键名不合法。/);
    expectError(
      errors,
      /events\[0\]\.effects\[8\]\.questId: 引用了不存在的任务 zhixia\.quest\.none。/,
    );
    expectError(
      errors,
      /events\[0\]\.effects\[9\]\.text: 必须是不超过 120 字的非空字符串。/,
    );
    expectError(errors, /events\[0\]\.effects\[9\]\.ttlTurns: 必须是 1–50 的整数。/);
  }

  // 效果超过 10 个
  {
    const story = cloneZhixia();
    story.events[0].effects = Array.from({ length: 11 }, () => ({
      type: 'affinity',
      delta: 1,
    }));
    const errors = validate(story);
    expectError(errors, /events\[0\]\.effects: 最多允许 10 个效果（当前 11 个）。/);
  }

  // 非法条件
  {
    const story = cloneZhixia();
    story.events[0].conditions = {
      unknownField: true,
      minAffinity: 101,
      maxAffinity: 200,
      minUserTurns: -1,
      minUserTurnsInChapter: 1.5,
      flags: { heardAboutLetter: { bad: true }, ['k'.repeat(41)]: true },
    };
    const errors = validate(story);
    expectError(errors, /events\[0\]\.conditions\.unknownField: 未知条件字段。/);
    expectError(errors, /events\[0\]\.conditions\.minAffinity: 必须是 0–100 的整数。/);
    expectError(errors, /events\[0\]\.conditions\.maxAffinity: 必须是 0–100 的整数。/);
    expectError(errors, /events\[0\]\.conditions\.minUserTurns: 必须是非负整数。/);
    expectError(errors, /events\[0\]\.conditions\.minUserTurnsInChapter: 必须是非负整数。/);
    expectError(errors, /events\[0\]\.conditions\.flags\.heardAboutLetter: flag 值不合法。/);
    expectError(errors, /events\[0\]\.conditions\.flags\.k{41}: flag 键名不合法。/);
  }

  // minAffinity > maxAffinity 与条件非对象
  {
    const story = cloneZhixia();
    story.events[0].conditions = { minAffinity: 60, maxAffinity: 40 };
    story.events[1].conditions = 'not-an-object';
    const errors = validate(story);
    expectError(errors, /events\[0\]\.conditions: minAffinity 不能大于 maxAffinity。/);
    expectError(errors, /events\[1\]\.conditions: 必须是对象。/);
  }
});

test('配置校验：空关键词与 semantic 缺少 judgeIntent', () => {
  // keyword 模式空关键词 / 空白关键词 / 超长关键词
  {
    const story = cloneZhixia();
    story.events[0].mode = 'keyword';
    story.events[0].judgeIntent = null;
    story.events[0].keywords = [];
    let errors = validate(story);
    expectError(errors, /events\[0\]\.keywords: keyword 模式必须提供非空关键词数组。/);

    story.events[0].keywords = ['   ', 'x'.repeat(61)];
    errors = validate(story);
    expectError(errors, /events\[0\]\.keywords\[0\]: 必须是不超过 60 字的非空字符串。/);
    expectError(errors, /events\[0\]\.keywords\[1\]: 必须是不超过 60 字的非空字符串。/);
  }

  // semantic 事件缺少 judgeIntent / 空白 / 超长
  for (const judgeIntent of [undefined, null, '', '   ', 'x'.repeat(201)]) {
    const story = cloneZhixia();
    story.events[0].judgeIntent = judgeIntent;
    const errors = validate(story);
    expectError(
      errors,
      /events\[0\]\.judgeIntent: semantic 事件必须提供不超过 200 字的 judgeIntent。/,
      `judgeIntent=${JSON.stringify(judgeIntent)}`,
    );
  }

  // semantic 事件 keywords 非数组 / 非法项
  {
    const story = cloneZhixia();
    story.events[0].keywords = 'rain';
    let errors = validate(story);
    expectError(errors, /events\[0\]\.keywords: 必须是字符串数组。/);

    story.events[0].keywords = ['', 'x'.repeat(61)];
    errors = validate(story);
    expectError(errors, /events\[0\]\.keywords\[0\]: 必须是不超过 60 字的非空字符串。/);
    expectError(errors, /events\[0\]\.keywords\[1\]: 必须是不超过 60 字的非空字符串。/);
  }

  // semantic 结局缺少 judgeIntent；auto 结局 judgeIntent 必须为 null
  {
    const story = cloneZhixia();
    story.endings[0].mode = 'semantic';
    story.endings[0].judgeIntent = undefined;
    story.endings[1].judgeIntent = '不该出现';
    const errors = validate(story);
    expectError(
      errors,
      /endings\[0\]\.judgeIntent: semantic 结局必须提供不超过 200 字的 judgeIntent。/,
    );
    expectError(errors, /endings\[1\]\.judgeIntent: auto 结局的 judgeIntent 必须为 null。/);
  }
});

test('配置校验：结局数量、auto 保底与 afterstoryPrompt', () => {
  // 少于 2 个结局
  {
    const story = cloneZhixia();
    story.endings = [story.endings[0]];
    const errors = validate(story);
    expectError(errors, /endings: 每个角色至少需要 2 个结局。/);
  }

  // 全部 semantic（无 auto 保底）
  {
    const story = cloneZhixia();
    for (const ending of story.endings) {
      ending.mode = 'semantic';
      ending.judgeIntent = '玩家明确表达了心意。';
    }
    const errors = validate(story);
    expectError(errors, /endings: 至少需要 1 个 auto 结局。/);
  }

  // 结局数组为空
  {
    const story = cloneZhixia();
    story.endings = [];
    const errors = validate(story);
    expectError(errors, /endings: 必须是非空数组（至少 2 个结局）。/);
  }

  // afterstoryPrompt 缺失 / 空白 / 超过 300 字
  for (const afterstoryPrompt of [undefined, null, '   ', '字'.repeat(301)]) {
    const story = cloneZhixia();
    story.endings[0].afterstoryPrompt = afterstoryPrompt;
    const errors = validate(story);
    expectError(
      errors,
      /endings\[0\]\.afterstoryPrompt: 必须是不超过 300 字的非空字符串。/,
      `afterstoryPrompt 长度=${afterstoryPrompt?.length}`,
    );
  }

  // 恰好 300 字通过
  {
    const story = cloneZhixia();
    story.endings[0].afterstoryPrompt = '字'.repeat(300);
    assert.deepEqual(validate(story), []);
  }
});

test('配置校验：注册表异常与基础结构错误', () => {
  // 注册表：缺少配置 / 未注册配置
  assert.throws(
    () => validateAllStories({ characterIds: [...KNOWN_CHARACTERS, 'ghost'] }),
    (error) => {
      assert.ok(error instanceof StoryConfigError);
      assert.equal(error.code, 'STORY_CONFIG_INVALID');
      assert.match(error.message, /剧情配置校验失败/);
      assert.ok(error.errors.includes('[ghost] 缺少剧情配置。'));
      return true;
    },
  );
  assert.throws(
    () => validateAllStories({ characterIds: ['zhixia', 'baiye'] }),
    (error) => {
      assert.ok(error instanceof StoryConfigError);
      assert.ok(error.errors.includes('[natsume] 未在角色注册表中注册。'));
      return true;
    },
  );

  // 非对象 / 未知角色 / 版本 / 空数组
  assert.deepEqual(validateStoryConfig(null), ['剧情配置必须是对象。']);

  {
    const story = cloneZhixia();
    story.characterId = 'ghost';
    const errors = validate(story);
    expectError(errors, /^\[ghost\] characterId: 角色 ghost 未在角色注册表中注册。$/);
  }
  {
    const story = cloneZhixia();
    story.version = 2;
    const errors = validate(story);
    expectError(errors, /^\[zhixia\] version: 必须为 1。$/);
  }
  {
    const story = cloneZhixia();
    story.chapters = [];
    story.events = [];
    story.quests = [];
    story.endings = [];
    const errors = validate(story);
    expectError(errors, /chapters: 必须是非空数组。/);
    expectError(errors, /events: 必须是非空数组（至少 1 个事件）。/);
    expectError(errors, /quests: 必须是非空数组（至少 1 个任务）。/);
    expectError(errors, /endings: 必须是非空数组（至少 2 个结局）。/);
  }
  {
    const story = cloneZhixia();
    story.initialState = 'bad';
    const errors = validate(story);
    expectError(errors, /initialState: 必须是对象。/);
  }
});

// ---------------------------------------------------------------------------
// §11.2 条件与效果
// ---------------------------------------------------------------------------

test('条件求值：好感、flag、回合数、任务与事件', () => {
  const story = makeStory({
    affinity: 50,
    flags: { met: true, promised: false, score: 3, label: 'x' },
    activeQuestId: 'zhixia.quest.letter',
    completedQuestIds: ['zhixia.quest.old'],
    triggeredEventIds: ['zhixia.ch1.rain_talk'],
    totalUserTurns: 10,
    userTurnsInChapter: 4,
  });

  // 空条件 / 非对象视为通过
  assert.equal(evaluateConditions(undefined, story), true);
  assert.equal(evaluateConditions(null, story), true);
  assert.equal(evaluateConditions({}, story), true);
  assert.equal(evaluateConditions('bad', story), true);

  // 好感上下界（含边界）
  assert.equal(evaluateConditions({ minAffinity: 50 }, story), true);
  assert.equal(evaluateConditions({ minAffinity: 51 }, story), false);
  assert.equal(evaluateConditions({ maxAffinity: 50 }, story), true);
  assert.equal(evaluateConditions({ maxAffinity: 49 }, story), false);
  assert.equal(evaluateConditions({ minAffinity: 20, maxAffinity: 80 }, story), true);
  assert.equal(evaluateConditions({ minAffinity: 60, maxAffinity: 80 }, story), false);

  // flag 严格相等；未设置的 flag 视为 false
  assert.equal(evaluateConditions({ flags: { met: true } }, story), true);
  assert.equal(evaluateConditions({ flags: { promised: false } }, story), true);
  assert.equal(evaluateConditions({ flags: { promised: true } }, story), false);
  assert.equal(evaluateConditions({ flags: { missing: false } }, story), true);
  assert.equal(evaluateConditions({ flags: { missing: true } }, story), false);
  assert.equal(evaluateConditions({ flags: { score: 3 } }, story), true);
  assert.equal(evaluateConditions({ flags: { score: '3' } }, story), false);
  assert.equal(evaluateConditions({ flags: { label: 'x' } }, story), true);
  assert.equal(evaluateConditions({ flags: { met: true, missing: true } }, story), false);

  // 回合数
  assert.equal(evaluateConditions({ minUserTurns: 10 }, story), true);
  assert.equal(evaluateConditions({ minUserTurns: 11 }, story), false);
  assert.equal(evaluateConditions({ minUserTurnsInChapter: 4 }, story), true);
  assert.equal(evaluateConditions({ minUserTurnsInChapter: 5 }, story), false);

  // activeQuestId
  assert.equal(evaluateConditions({ activeQuestId: 'zhixia.quest.letter' }, story), true);
  assert.equal(evaluateConditions({ activeQuestId: 'zhixia.quest.other' }, story), false);
  assert.equal(evaluateConditions({ activeQuestId: null }, story), false);
  assert.equal(
    evaluateConditions({ activeQuestId: null }, makeStory({ activeQuestId: null })),
    true,
  );

  // 已完成任务
  assert.equal(evaluateConditions({ completedQuestIds: ['zhixia.quest.old'] }, story), true);
  assert.equal(
    evaluateConditions(
      { completedQuestIds: ['zhixia.quest.old', 'zhixia.quest.letter'] },
      story,
    ),
    false,
  );
  assert.equal(evaluateConditions({ completedQuestIds: [] }, story), true);

  // 已触发 / 未触发事件
  assert.equal(evaluateConditions({ triggeredEventIds: ['zhixia.ch1.rain_talk'] }, story), true);
  assert.equal(evaluateConditions({ triggeredEventIds: ['zhixia.ch1.find_letter'] }, story), false);
  assert.equal(
    evaluateConditions({ notTriggeredEventIds: ['zhixia.ch1.find_letter'] }, story),
    true,
  );
  assert.equal(
    evaluateConditions({ notTriggeredEventIds: ['zhixia.ch1.rain_talk'] }, story),
    false,
  );

  // AND 组合
  assert.equal(
    evaluateConditions(
      {
        minAffinity: 40,
        maxAffinity: 60,
        flags: { met: true, missing: false },
        minUserTurnsInChapter: 4,
        activeQuestId: 'zhixia.quest.letter',
        triggeredEventIds: ['zhixia.ch1.rain_talk'],
        notTriggeredEventIds: ['zhixia.ch1.find_letter'],
      },
      story,
    ),
    true,
  );
  assert.equal(
    evaluateConditions({ minAffinity: 40, activeQuestId: 'zhixia.quest.other' }, story),
    false,
  );
});

test('效果：好感夹紧 0–100 并只汇报实际变化量', () => {
  assert.equal(clampAffinity(-5), 0);
  assert.equal(clampAffinity(150), 100);
  assert.equal(clampAffinity(49.6), 50);
  assert.equal(clampAffinity(Number.NaN), 0);
  assert.equal(clampAffinity(Number.POSITIVE_INFINITY), 0);
  assert.equal(clampAffinity('50'), 0);
  assert.equal(clampAffinity(null), 0);

  // 上限夹紧：95 + 10 → 100，汇报 +5
  {
    const { story, result, warnings } = runEffects([{ type: 'affinity', delta: 10 }], {
      affinity: 95,
    });
    assert.equal(story.affinity, 100);
    assert.deepEqual(result.summaries, [{ type: 'affinity', delta: 5 }]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(result.logs, []);
  }

  // 下限夹紧：3 - 10 → 0，汇报 -3
  {
    const { story, result } = runEffects([{ type: 'affinity', delta: -10 }], { affinity: 3 });
    assert.equal(story.affinity, 0);
    assert.deepEqual(result.summaries, [{ type: 'affinity', delta: -3 }]);
  }

  // 实际变化为 0 时不产生摘要
  {
    const { story, result } = runEffects([{ type: 'affinity', delta: 5 }], { affinity: 100 });
    assert.equal(story.affinity, 100);
    assert.deepEqual(result.summaries, []);
  }

  // 非法 delta 跳过并告警，后续效果继续执行
  {
    const { story, result, warnings } = runEffects(
      [
        { type: 'affinity', delta: 21 },
        { type: 'affinity', delta: 1.5 },
        { type: 'affinity', delta: 2 },
      ],
      { affinity: 10 },
    );
    assert.equal(story.affinity, 12);
    assert.deepEqual(warnings, ['invalid affinity delta', 'invalid affinity delta']);
    assert.deepEqual(result.summaries, [{ type: 'affinity', delta: 2 }]);
  }
});

test('效果：flag 写入与删除', () => {
  // 正常写入 / 覆盖 / 删除，不产生 UI 摘要与日志
  {
    const { story, result, warnings } = runEffects(
      [
        { type: 'setFlag', key: 'met', value: true },
        { type: 'setFlag', key: 'score', value: 3 },
        { type: 'setFlag', key: 'label', value: 'x'.repeat(32) },
        { type: 'unsetFlag', key: 'met' },
      ],
      { flags: { old: 1 } },
    );
    assert.deepEqual(story.flags, { old: 1, score: 3, label: 'x'.repeat(32) });
    assert.deepEqual(result.summaries, []);
    assert.deepEqual(result.logs, []);
    assert.deepEqual(warnings, []);
  }

  // 非法键名 / 危险键 / 非法值 / 非法 unset
  {
    const { story, result, warnings } = runEffects([
      { type: 'setFlag', key: 'constructor', value: true },
      { type: 'setFlag', key: '__proto__', value: true },
      { type: 'setFlag', key: 'ok', value: { nested: true } },
      { type: 'setFlag', key: 'ok', value: 'x'.repeat(33) },
      { type: 'setFlag', key: '', value: true },
      { type: 'unsetFlag', key: 'prototype' },
    ]);
    assert.deepEqual(story.flags, {});
    assert.deepEqual(warnings, [
      'invalid setFlag',
      'invalid setFlag',
      'invalid setFlag',
      'invalid setFlag',
      'invalid setFlag',
      'invalid unsetFlag',
    ]);
    assert.deepEqual(result.summaries, []);
  }

  // flag 数量达到上限后拒绝新键，但允许更新已有键
  {
    const flags = {};
    for (let index = 0; index < LIMITS.MAX_STORY_FLAGS; index += 1) {
      flags[`k${index}`] = index;
    }
    const { story, warnings } = runEffects(
      [
        { type: 'setFlag', key: 'overflow', value: true },
        { type: 'setFlag', key: 'k0', value: 999 },
      ],
      { flags },
    );
    assert.equal(Object.keys(story.flags).length, LIMITS.MAX_STORY_FLAGS);
    assert.equal(story.flags.overflow, undefined);
    assert.equal(story.flags.k0, 999);
    assert.deepEqual(warnings, ['flag limit reached']);
  }
});

test('效果：startQuest / completeQuest 的任务状态与只执行一次', () => {
  // 正常开始任务
  {
    const { story, result, warnings } = runEffects([
      { type: 'startQuest', questId: 'test.quest.a' },
    ]);
    assert.equal(story.activeQuestId, 'test.quest.a');
    assert.deepEqual(result.summaries, [{ type: 'quest_start', title: '任务A' }]);
    assert.equal(result.logs.length, 1);
    const log = result.logs[0];
    assert.match(log.id, /^log_/);
    assert.equal(log.type, 'quest_start');
    assert.equal(log.refId, 'test.quest.a');
    assert.equal(log.title, '任务A');
    assert.equal(log.text, '任务A描述');
    assert.equal(log.messageId, 'msg_test_1');
    assert.equal(log.at, FIXED_NOW);
    assert.deepEqual(log.effects, []);
    assert.deepEqual(warnings, []);
  }

  // 已有进行中任务时忽略 startQuest
  {
    const { story, result, warnings } = runEffects(
      [{ type: 'startQuest', questId: 'test.quest.a' }],
      { activeQuestId: 'test.quest.b' },
    );
    assert.equal(story.activeQuestId, 'test.quest.b');
    assert.deepEqual(result.summaries, []);
    assert.deepEqual(result.logs, []);
    assert.deepEqual(warnings, ['startQuest ignored: another quest is active']);
  }

  // 已完成的任务不能重新开始
  {
    const { story, result, warnings } = runEffects(
      [{ type: 'startQuest', questId: 'test.quest.a' }],
      { activeQuestId: null, completedQuestIds: ['test.quest.a'] },
    );
    assert.equal(story.activeQuestId, null);
    assert.deepEqual(result.summaries, []);
    assert.deepEqual(warnings, ['startQuest ignored: quest already completed']);
  }

  // 不存在任务 / 非进行中任务
  {
    const { result, warnings } = runEffects([
      { type: 'startQuest', questId: 'test.quest.missing' },
      { type: 'completeQuest', questId: 'test.quest.missing' },
      { type: 'completeQuest', questId: 'test.quest.a' },
    ]);
    assert.deepEqual(result.summaries, []);
    assert.deepEqual(warnings, [
      'startQuest target missing',
      'completeQuest target missing',
      'completeQuest ignored: quest is not active',
    ]);
  }

  // completeQuest 正常完成，嵌套 onComplete 效果与日志，且只执行一次
  {
    const { story, result, warnings } = runEffects(
      [
        { type: 'completeQuest', questId: 'test.quest.a' },
        { type: 'completeQuest', questId: 'test.quest.a' },
      ],
      { affinity: 10, activeQuestId: 'test.quest.a' },
    );
    assert.equal(story.activeQuestId, null);
    assert.deepEqual(story.completedQuestIds, ['test.quest.a']);
    assert.equal(story.affinity, 15);
    assert.equal(story.flags.questDone, true);
    // 嵌套 onComplete 效果只写入任务日志的 effects，不重复出现在顶层摘要中
    assert.deepEqual(result.summaries, [{ type: 'quest_complete', title: '任务A' }]);
    assert.deepEqual(warnings, ['completeQuest ignored: quest is not active']);
    assert.equal(result.logs.length, 1);
    const log = result.logs[0];
    assert.equal(log.type, 'quest_complete');
    assert.equal(log.refId, 'test.quest.a');
    assert.equal(log.title, '任务A');
    assert.equal(log.text, '任务A完成旁白');
    assert.equal(log.messageId, 'msg_test_1');
    assert.deepEqual(log.effects, [{ type: 'affinity', delta: 5 }]);
  }
});

test('效果：advanceChapter 重置章节计数并停止后续事件', () => {
  {
    const { story, result, warnings } = runEffects(
      [
        { type: 'advanceChapter', chapterId: 'test-ch2' },
        { type: 'affinity', delta: 5 },
        { type: 'setFlag', key: 'afterAdvance', value: true },
      ],
      { chapterId: 'test-ch1', userTurnsInChapter: 7, totalUserTurns: 9, affinity: 20 },
    );
    assert.equal(story.chapterId, 'test-ch2');
    assert.equal(story.userTurnsInChapter, 0);
    assert.equal(story.totalUserTurns, 9);
    assert.equal(story.affinity, 20);
    assert.equal(story.flags.afterAdvance, undefined);
    assert.equal(result.stop, true);
    assert.equal(result.chapterAdvanced, true);
    assert.equal(result.ending, false);
    assert.deepEqual(result.summaries, [{ type: 'chapter_advance', title: '第二章' }]);
    assert.equal(result.logs.length, 1);
    const log = result.logs[0];
    assert.equal(log.type, 'chapter_advance');
    assert.equal(log.refId, 'test-ch2');
    assert.equal(log.title, '第二章');
    assert.equal(log.text, '第二章摘要');
    assert.equal(log.messageId, 'msg_test_1');
    assert.deepEqual(warnings, []);
  }

  // 不能回退或停在当前章节
  for (const chapterId of ['test-ch1', 'test-ch0']) {
    const config = makeEffectConfig();
    config.chapters.push({ id: 'test-ch0', title: '序章', order: 0, summary: '' });
    const { story, result, warnings } = runEffects(
      [{ type: 'advanceChapter', chapterId }],
      { chapterId: 'test-ch1', userTurnsInChapter: 3 },
      { config },
    );
    assert.equal(story.chapterId, 'test-ch1');
    assert.equal(story.userTurnsInChapter, 3);
    assert.equal(result.stop, false);
    assert.equal(result.chapterAdvanced, false);
    assert.deepEqual(warnings, ['advanceChapter ignored: target is not a later chapter']);
  }

  // 目标章节不存在
  {
    const { result, warnings } = runEffects([{ type: 'advanceChapter', chapterId: 'test-ch9' }]);
    assert.equal(result.stop, false);
    assert.deepEqual(warnings, ['advanceChapter target missing']);
  }

  // 可跨级推进到更后面的章节
  {
    const { story, result } = runEffects(
      [{ type: 'advanceChapter', chapterId: 'test-ch3' }],
      { chapterId: 'test-ch1', userTurnsInChapter: 4 },
    );
    assert.equal(story.chapterId, 'test-ch3');
    assert.equal(story.userTurnsInChapter, 0);
    assert.equal(result.stop, true);
    assert.deepEqual(result.summaries, [{ type: 'chapter_advance', title: '第三章' }]);
  }
});

test('效果：ending 设置结局并停止后续效果', () => {
  {
    const { story, result, warnings } = runEffects(
      [
        { type: 'ending', endingId: 'test.ending.a' },
        { type: 'affinity', delta: 5 },
        { type: 'setFlag', key: 'afterEnding', value: true },
      ],
      { affinity: 30 },
    );
    assert.equal(story.endingId, 'test.ending.a');
    assert.equal(story.affinity, 30);
    assert.equal(story.flags.afterEnding, undefined);
    assert.equal(result.stop, true);
    assert.equal(result.ending, true);
    assert.deepEqual(result.summaries, [{ type: 'ending', title: '结局A' }]);
    assert.equal(result.logs.length, 1);
    const log = result.logs[0];
    assert.equal(log.type, 'ending');
    assert.equal(log.refId, 'test.ending.a');
    assert.equal(log.title, '结局A');
    assert.equal(log.text, '结局A摘要');
    assert.equal(log.messageId, 'msg_test_1');
    assert.deepEqual(warnings, []);
  }

  // 已有结局时忽略
  {
    const { story, result, warnings } = runEffects(
      [{ type: 'ending', endingId: 'test.ending.b' }],
      { endingId: 'test.ending.a' },
    );
    assert.equal(story.endingId, 'test.ending.a');
    assert.equal(result.stop, false);
    assert.equal(result.ending, false);
    assert.deepEqual(result.summaries, []);
    assert.deepEqual(warnings, ['ending ignored: ending already set']);
  }

  // 结局不存在
  {
    const { result, warnings } = runEffects([
      { type: 'ending', endingId: 'test.ending.missing' },
    ]);
    assert.equal(result.stop, false);
    assert.equal(result.ending, false);
    assert.deepEqual(warnings, ['ending target missing']);
  }
});

test('注记：写入、裁剪、TTL 过期清理', () => {
  // 正常写入：清理空白、计算过期回合
  {
    const { story, result, warnings } = runEffects(
      [{ type: 'note', text: '  记得带伞  ', ttlTurns: 3 }],
      { totalUserTurns: 10 },
    );
    assert.equal(story.notes.length, 1);
    const note = story.notes[0];
    assert.match(note.id, /^note_[a-z0-9-]{8,64}$/);
    assert.equal(note.text, '记得带伞');
    assert.equal(note.createdAt, FIXED_NOW);
    assert.equal(note.expiresAtTurn, 13);
    assert.deepEqual(result.summaries, []);
    assert.deepEqual(warnings, []);
  }

  // 非法文本 / TTL
  {
    const { story, warnings } = runEffects(
      [
        { type: 'note', text: '', ttlTurns: 3 },
        { type: 'note', text: 'x'.repeat(121), ttlTurns: 3 },
        { type: 'note', text: 'ok', ttlTurns: 0 },
        { type: 'note', text: 'ok', ttlTurns: 51 },
        { type: 'note', text: 'ok', ttlTurns: 1.5 },
      ],
      { totalUserTurns: 0 },
    );
    assert.equal(story.notes.length, 0);
    assert.deepEqual(warnings, [
      'invalid note text',
      'invalid note text',
      'invalid note ttl',
      'invalid note ttl',
      'invalid note ttl',
    ]);
  }

  // 最多 8 条：超出时淘汰最早过期（ttl 最短）的注记
  {
    const effects = Array.from({ length: 10 }, (_, index) => ({
      type: 'note',
      text: `注记${index + 1}`,
      ttlTurns: index + 1,
    }));
    const { story } = runEffects(effects, { totalUserTurns: 0 });
    assert.equal(story.notes.length, LIMITS.MAX_STORY_NOTES);
    assert.deepEqual(
      story.notes.map((note) => note.expiresAtTurn),
      [3, 4, 5, 6, 7, 8, 9, 10],
    );
    assert.deepEqual(
      story.notes.map((note) => note.text),
      ['注记3', '注记4', '注记5', '注记6', '注记7', '注记8', '注记9', '注记10'],
    );
  }

  // cleanupExpiredNotes：totalUserTurns > expiresAtTurn 视为过期
  {
    const story = makeStory({
      totalUserTurns: 5,
      notes: [
        { id: 'note_keep-edge', text: '边界仍在', createdAt: FIXED_NOW, expiresAtTurn: 5 },
        { id: 'note_expired', text: '已过期', createdAt: FIXED_NOW, expiresAtTurn: 4 },
        { id: 'note_no-expiry', text: '永不过期', createdAt: FIXED_NOW },
        { id: 'note_blank', text: '   ', createdAt: FIXED_NOW, expiresAtTurn: 9 },
        null,
      ],
    });
    const removed = cleanupExpiredNotes(story);
    assert.equal(removed, 3);
    assert.deepEqual(
      story.notes.map((note) => note.id),
      ['note_keep-edge', 'note_no-expiry'],
    );
  }

  // 非法入参安全返回
  assert.equal(cleanupExpiredNotes({ notes: 'bad' }), 0);
  assert.equal(cleanupExpiredNotes(null), 0);
});

test('日志：字段清理、长度上限与 messageId', () => {
  // 正常日志条目
  {
    const entry = createStoryLogEntry({
      type: 'event',
      refId: 'zhixia.ch1.rain_talk',
      title: '雨声里的沉默',
      text: '知夏望向窗外。',
      effects: [{ type: 'affinity', delta: 8 }],
      messageId: 'msg_123',
      now: FIXED_NOW,
    });
    assert.match(entry.id, /^log_[a-z0-9-]{8,64}$/);
    assert.equal(entry.at, FIXED_NOW);
    assert.equal(entry.messageId, 'msg_123');
    assert.equal(entry.type, 'event');
    assert.equal(entry.refId, 'zhixia.ch1.rain_talk');
    assert.equal(entry.title, '雨声里的沉默');
    assert.equal(entry.text, '知夏望向窗外。');
    assert.deepEqual(entry.effects, [{ type: 'affinity', delta: 8 }]);
  }

  // 标题单行且 ≤80，正文保留换行且 ≤500，effects ≤20
  {
    const entry = createStoryLogEntry({
      type: 'event',
      title: `第一行\n第二行${'标'.repeat(100)}`,
      text: `第一行\n第二行${'文'.repeat(600)}`,
      effects: Array.from({ length: 25 }, (_, index) => ({ index })),
    });
    assert.ok(entry.title.length <= LIMITS.MAX_STORY_LOG_TITLE_LENGTH);
    assert.ok(!entry.title.includes('\n'));
    assert.ok(entry.title.startsWith('第一行 第二行'));
    assert.ok(entry.text.length <= LIMITS.MAX_STORY_LOG_TEXT_LENGTH);
    assert.ok(entry.text.startsWith('第一行\n第二行'));
    assert.equal(entry.effects.length, LIMITS.MAX_STORY_LOG_EFFECTS);
  }

  // 默认值与非字符串 messageId
  {
    const entry = createStoryLogEntry({ type: 'event', messageId: 123 });
    assert.equal(entry.messageId, null);
    assert.equal(entry.refId, null);
    assert.equal(entry.title, '');
    assert.equal(entry.text, '');
    assert.deepEqual(entry.effects, []);
    assert.ok(!Number.isNaN(Date.parse(entry.at)));
  }
});
