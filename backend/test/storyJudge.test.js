import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../src/config/limits.js';
import {
  STORY_JUDGE_SYSTEM_PROMPT,
  StoryJudgeParseError,
  buildEventJudgeMessages,
  buildEndingJudgeMessages,
  parseEventJudgeOutput,
  parseEndingJudgeOutput,
} from '../src/prompts/storyJudge.js';
import { createStoryEngine } from '../src/services/storyEngine.js';
import { createSession } from '../src/services/sessionModel.js';
import { getCharacter } from '../src/characters/index.js';

const FIXED_NOW = '2026-01-02T00:00:00.000Z';
const PLAYER_ID = 'player-1';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createFakeStore(initialSession) {
  let current = structuredClone(initialSession);
  return {
    get session() {
      return current;
    },
    async withPlayerLock(_playerId, fn) {
      return fn();
    },
    async readSession(_playerId, sessionId) {
      return sessionId === current.id ? structuredClone(current) : null;
    },
    async writeSession(_playerId, next) {
      current = structuredClone(next);
    },
    async mutateIndex(_playerId, fn) {
      fn({ sessions: [] });
    },
  };
}

function makeSession({ playerId = PLAYER_ID, story = {}, ...overrides } = {}) {
  const now = '2026-01-01T00:00:00.000Z';
  const session = createSession({
    playerId,
    character: getCharacter('zhixia'),
    title: '测试会话',
    now,
  });
  const userId = 'msg_user-0001';
  const assistantId = 'msg_asst-0001';
  session.messages.push(
    { id: userId, role: 'user', kind: 'chat', content: '你好', createdAt: now },
    { id: assistantId, role: 'assistant', kind: 'chat', content: '你好呀。', createdAt: now },
  );
  Object.assign(session, overrides);
  session.story = { ...session.story, ...story };
  return { session, userId, assistantId };
}

function createJudgeLlm(handler = () => '{"events":[]}') {
  const calls = [];
  return {
    calls,
    isConfigured: () => true,
    async generateReply(messages, options) {
      calls.push({ messages: structuredClone(messages), options });
      return handler(messages, options, calls.length);
    },
  };
}

function makeEvent(overrides = {}) {
  return {
    id: 'zhixia.ch1.auto',
    chapterId: 'zhixia-ch1',
    title: '自动事件',
    mode: 'auto',
    once: true,
    priority: 10,
    conditions: {},
    narration: '自动旁白',
    effects: [],
    ...overrides,
  };
}

function makeEnding(overrides = {}) {
  return {
    id: 'zhixia.ending.a',
    chapterId: 'zhixia-ch2',
    title: '测试结局A',
    priority: 20,
    mode: 'auto',
    conditions: {},
    judgeIntent: null,
    summary: '结局A摘要',
    epilogue: '结局A尾声',
    afterstoryPrompt: '结局A后日谈',
    ...overrides,
  };
}

function makeCustomConfig({ events = [], quests = [], endings, chapters, initialState } = {}) {
  return {
    characterId: 'zhixia',
    version: 1,
    chapters: chapters ?? [
      { id: 'zhixia-ch1', title: '第一章 · 测试', order: 1, summary: '第一章摘要' },
      { id: 'zhixia-ch2', title: '第二章 · 测试', order: 2, summary: '第二章摘要' },
    ],
    quests,
    endings: endings ?? [makeEnding({ id: 'zhixia.ending.a', priority: 20 }), makeEnding({ id: 'zhixia.ending.b', priority: 10 })],
    events,
    initialState: initialState ?? { chapterId: 'zhixia-ch1', affinity: 0, flags: {} },
  };
}

function createEngine({ config, session, llm, engineConfig = {}, memoryService = null }) {
  const store = createFakeStore(session);
  const warnings = [];
  const logger = {
    info() {},
    warn(...args) {
      warnings.push(args);
    },
    error(...args) {
      warnings.push(args);
    },
  };
  const engine = createStoryEngine({
    llmClient: llm,
    store,
    logger,
    memoryService,
    now: () => FIXED_NOW,
    configResolver: () => config,
    config: {
      storyEnabled: true,
      storyMaxCandidates: 3,
      storyJudgeTimeoutMs: 500,
      storyJudgeMinConfidence: 0.65,
      storyJudgeRecentMessages: 6,
      storyJudgeMaxTokens: 400,
      storyJudgeTemperature: 0,
      storyModelName: 'judge-model',
      storyNotesMax: 8,
      storyLogMax: 50,
      ...engineConfig,
    },
  });
  return { engine, store, warnings };
}

function hasWarning(warnings, text) {
  return warnings.some((args) => String(args[0]).includes(text));
}

function runTurn(engine, { sessionId, messageId, playerMessage = '你好' }) {
  return engine.processTurn({
    playerId: PLAYER_ID,
    sessionId,
    messageId,
    playerMessage,
  });
}

function eventJudgeReply(events) {
  return JSON.stringify({ events });
}

function endingJudgeReply(ending) {
  return JSON.stringify({ ending });
}

const SEMANTIC_EVENT = {
  id: 'zhixia.ch1.sem',
  title: '语义事件',
  mode: 'semantic',
  priority: 10,
  keywords: ['fallback'],
  judgeIntent: '玩家主动提起雨天。',
  narration: '语义旁白',
  effects: [{ type: 'affinity', delta: 7 }],
};

// ---------------------------------------------------------------------------
// §11.3 判定 Prompt
// ---------------------------------------------------------------------------

test('判定 Prompt：只包含候选 ID 与 judgeIntent，不泄露条件、效果与结局', () => {
  const messages = buildEventJudgeMessages({
    characterName: '林知夏',
    chapter: { title: '第一章 · 雨季来信' },
    story: { affinity: 45, totalUserTurns: 2, notes: [] },
    activeQuest: null,
    notes: [{ text: '知夏提起了一封信。', createdAt: '2026-01-01T00:00:00.000Z' }],
    candidates: [
      {
        id: 'zhixia.ch1.secret_event',
        title: '秘密事件',
        mode: 'semantic',
        judgeIntent: '玩家主动提起旧书店。',
        keywords: ['秘密关键词'],
        conditions: { minAffinity: 90, flags: { secretConditionFlag: true } },
        narration: '秘密旁白',
        effects: [{ type: 'setFlag', key: 'secretEffectFlag', value: true }],
      },
      {
        id: 'zhixia.ch1.auto_event',
        title: '自动事件',
        mode: 'auto',
        judgeIntent: null,
        conditions: { minUserTurns: 1 },
      },
    ],
    recentMessages: [
      { role: 'user', content: '我们去旧书店吧' },
      { role: 'assistant', content: '好呀。' },
    ],
  });

  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[0].content, STORY_JUDGE_SYSTEM_PROMPT);
  assert.equal(messages[1].role, 'user');

  const user = messages[1].content;
  assert.ok(user.includes('【当前状态】'));
  assert.ok(user.includes('章节：第一章 · 雨季来信'));
  assert.ok(user.includes('关系：亲近'));
  assert.ok(user.includes('进行中的任务：无'));
  assert.ok(user.includes('最近发生的事：\n- 知夏提起了一封信。'));
  assert.ok(
    user.includes(
      '【候选事件】\n- zhixia.ch1.secret_event｜秘密事件\n  触发意图：玩家主动提起旧书店。\n\n【最近对话】',
    ),
  );
  assert.ok(user.includes('玩家：我们去旧书店吧'));
  assert.ok(user.includes('林知夏：好呀。'));
  assert.ok(user.endsWith('只输出 JSON。'));

  // 非 semantic 候选与任何条件/效果/关键词/旁白都不进入 Prompt
  for (const forbidden of [
    'zhixia.ch1.auto_event',
    '自动事件',
    '秘密关键词',
    '秘密旁白',
    'secretConditionFlag',
    'secretEffectFlag',
    'minAffinity',
    '90',
  ]) {
    assert.ok(!user.includes(forbidden), `Prompt 不应包含 ${forbidden}`);
  }
});

test('判定 Prompt：空状态回退与任务/好感带展示', () => {
  const empty = buildEventJudgeMessages({ candidates: [], recentMessages: [] });
  const emptyUser = empty[1].content;
  assert.ok(emptyUser.includes('章节：未知章节'));
  assert.ok(emptyUser.includes('关系：陌生'));
  assert.ok(emptyUser.includes('进行中的任务：无'));
  assert.ok(emptyUser.includes('最近发生的事：\n- （无）'));
  assert.ok(emptyUser.includes('【候选事件】\n（无）\n\n【最近对话】\n（无）'));
  assert.ok(emptyUser.endsWith('只输出 JSON。'));

  const withQuest = buildEventJudgeMessages({
    chapter: { title: '第二章 · 雨停之后' },
    story: { affinity: 80, notes: [] },
    activeQuest: { id: 'zhixia.quest.letter', title: '未寄出的信' },
    candidates: [],
    recentMessages: [],
  });
  const questUser = withQuest[1].content;
  assert.ok(questUser.includes('章节：第二章 · 雨停之后'));
  assert.ok(questUser.includes('关系：很重要的人'));
  assert.ok(questUser.includes('进行中的任务：未寄出的信'));
});

test('判定 Prompt：结局判定只包含候选 ID 与 judgeIntent', () => {
  const messages = buildEndingJudgeMessages({
    characterName: '林知夏',
    chapter: { title: '第二章 · 雨停之后' },
    story: { affinity: 80, notes: [] },
    activeQuest: null,
    notes: [],
    candidates: [
      {
        id: 'zhixia.ending.secret',
        title: '秘密结局',
        mode: 'semantic',
        judgeIntent: '玩家明确向知夏告白。',
        conditions: { flags: { confessed: true }, minAffinity: 90 },
        summary: '隐藏结局摘要',
        epilogue: '隐藏结局尾声',
        afterstoryPrompt: '隐藏结局后日谈',
      },
      {
        id: 'zhixia.ending.auto',
        title: '保底结局',
        mode: 'auto',
        judgeIntent: null,
      },
    ],
    recentMessages: [
      { role: 'user', content: '我想一直陪着你。' },
      { role: 'assistant', content: '……嗯。' },
    ],
  });

  assert.equal(messages.length, 2);
  assert.equal(messages[0].content, STORY_JUDGE_SYSTEM_PROMPT);
  const user = messages[1].content;
  assert.ok(user.includes('【候选结局】'));
  assert.ok(
    user.includes(
      '【候选结局】\n- zhixia.ending.secret｜秘密结局\n  触发意图：玩家明确向知夏告白。\n\n【最近对话】',
    ),
  );
  assert.ok(user.includes('输出格式：'));
  assert.ok(
    user.includes(
      '{ "ending": { "id": "候选ID", "triggered": false, "confidence": 0.0, "reason": "不超过 30 字" } }',
    ),
  );
  assert.ok(user.includes('玩家：我想一直陪着你。'));
  assert.ok(user.includes('林知夏：……嗯。'));
  assert.ok(user.endsWith('只输出 JSON。'));

  for (const forbidden of [
    'zhixia.ending.auto',
    '保底结局',
    '隐藏结局摘要',
    '隐藏结局尾声',
    '隐藏结局后日谈',
    'confessed',
    'minAffinity',
  ]) {
    assert.ok(!user.includes(forbidden), `Prompt 不应包含 ${forbidden}`);
  }
});

// ---------------------------------------------------------------------------
// §11.3 判定结果解析
// ---------------------------------------------------------------------------

test('事件判定解析：容错、去重、未知 ID 忽略与置信度归一', () => {
  const ids = ['zhixia.ch1.a', 'zhixia.ch1.b', 'zhixia.ch1.c', 'zhixia.ch1.d'];
  const raw = JSON.stringify({
    events: [
      { id: 'zhixia.ch1.a', triggered: true, confidence: 0.9 },
      { id: 'zhixia.ch1.unknown', triggered: true, confidence: 1 },
      { id: 'zhixia.ch1.b', triggered: 'true', confidence: 2 },
      { id: 'zhixia.ch1.c', triggered: true, confidence: 0.4 },
      { id: 'zhixia.ch1.c', triggered: false, confidence: 0.8 },
      { id: 'zhixia.ch1.d', triggered: false, confidence: 0.5 },
      { id: 'zhixia.ch1.d', triggered: true, confidence: 0.5 },
      'not-an-object',
      null,
      { triggered: true, confidence: 1 },
      { id: 123, triggered: true, confidence: 1 },
    ],
  });

  const result = parseEventJudgeOutput(raw, ids);
  assert.ok(result instanceof Map);
  assert.equal(result.size, 4);
  assert.deepEqual(result.get('zhixia.ch1.a'), { triggered: true, confidence: 0.9 });
  // 非布尔 true 不算触发；置信度夹紧到 1
  assert.deepEqual(result.get('zhixia.ch1.b'), { triggered: false, confidence: 1 });
  // 重复 ID 取更高置信度
  assert.deepEqual(result.get('zhixia.ch1.c'), { triggered: false, confidence: 0.8 });
  // 置信度相同时优先触发
  assert.deepEqual(result.get('zhixia.ch1.d'), { triggered: true, confidence: 0.5 });
  assert.equal(result.has('zhixia.ch1.unknown'), false);

  // 非数字置信度视为 0；负数夹紧到 0
  const normalized = parseEventJudgeOutput(
    JSON.stringify({
      events: [
        { id: 'zhixia.ch1.a', triggered: true, confidence: 'high' },
        { id: 'zhixia.ch1.b', triggered: true, confidence: -1 },
      ],
    }),
    ids,
  );
  assert.deepEqual(normalized.get('zhixia.ch1.a'), { triggered: true, confidence: 0 });
  assert.deepEqual(normalized.get('zhixia.ch1.b'), { triggered: true, confidence: 0 });

  // 空候选列表忽略所有 ID
  assert.equal(parseEventJudgeOutput(raw, []).size, 0);
});

test('事件判定解析：容忍代码块与前后缀文本，非法输出抛出解析错误', () => {
  const fenced = '```json\n{"events":[{"id":"zhixia.ch1.a","triggered":true,"confidence":0.7}]}\n```';
  assert.deepEqual(parseEventJudgeOutput(fenced, ['zhixia.ch1.a']).get('zhixia.ch1.a'), {
    triggered: true,
    confidence: 0.7,
  });

  const wrapped = '结果如下：{"events":[{"id":"zhixia.ch1.a","triggered":true,"confidence":0.7}]} 以上。';
  assert.deepEqual(parseEventJudgeOutput(wrapped, ['zhixia.ch1.a']).get('zhixia.ch1.a'), {
    triggered: true,
    confidence: 0.7,
  });

  for (const raw of ['', '   ', 'not json', '{"events": "oops"}', '{"events": null}', '{"foo":1}', '[]', null, 123]) {
    assert.throws(
      () => parseEventJudgeOutput(raw, ['zhixia.ch1.a']),
      (error) => {
        assert.ok(error instanceof StoryJudgeParseError, `raw=${JSON.stringify(raw)}`);
        assert.equal(error.code, 'STORY_JUDGE_PARSE_FAILED');
        return true;
      },
      `raw=${JSON.stringify(raw)} 应抛出解析错误`,
    );
  }
});

test('结局判定解析：只接受候选 ID，结构错误或未知 ID 返回 null', () => {
  const ids = ['zhixia.ending.sem', 'zhixia.ending.other'];

  assert.deepEqual(
    parseEndingJudgeOutput(
      endingJudgeReply({ id: 'zhixia.ending.sem', triggered: true, confidence: 0.9 }),
      ids,
    ),
    { id: 'zhixia.ending.sem', triggered: true, confidence: 0.9 },
  );

  // triggered 必须严格为 true；置信度夹紧
  assert.deepEqual(
    parseEndingJudgeOutput(
      endingJudgeReply({ id: 'zhixia.ending.sem', triggered: 'true', confidence: 3 }),
      ids,
    ),
    { id: 'zhixia.ending.sem', triggered: false, confidence: 1 },
  );
  assert.deepEqual(
    parseEndingJudgeOutput(
      endingJudgeReply({ id: 'zhixia.ending.sem', triggered: true, confidence: -1 }),
      ids,
    ),
    { id: 'zhixia.ending.sem', triggered: true, confidence: 0 },
  );

  // 代码块包裹
  assert.deepEqual(
    parseEndingJudgeOutput(
      '```json\n{"ending":{"id":"zhixia.ending.other","triggered":true,"confidence":0.7}}\n```',
      ids,
    ),
    { id: 'zhixia.ending.other', triggered: true, confidence: 0.7 },
  );

  // 未知 ID / 空候选 / 非 JSON / 结构错误 → null
  const invalidCases = [
    [endingJudgeReply({ id: 'zhixia.ending.unknown', triggered: true, confidence: 0.99 }), ids],
    [endingJudgeReply({ id: 'zhixia.ending.sem', triggered: true, confidence: 0.99 }), []],
    ['not json', ids],
    ['{"events":[]}', ids],
    ['{"ending":"oops"}', ids],
    [null, ids],
    [123, ids],
  ];
  for (const [raw, candidateIds] of invalidCases) {
    assert.equal(
      parseEndingJudgeOutput(raw, candidateIds),
      null,
      `raw=${JSON.stringify(raw)} 应返回 null`,
    );
  }
});

// ---------------------------------------------------------------------------
// §11.3 引擎判定行为
// ---------------------------------------------------------------------------

test('auto 事件不调用 LLM，只触发一次', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        narration: '自动旁白',
        effects: [{ type: 'affinity', delta: 3 }],
      }),
    ],
  });
  const { session, userId } = makeSession();
  const llm = createJudgeLlm();
  const { engine, store } = createEngine({ config, session, llm });

  const first = await runTurn(engine, { sessionId: session.id, messageId: userId });
  assert.equal(llm.calls.length, 0);
  assert.equal(first.enabled, true);
  assert.equal(first.ended, false);
  assert.equal(first.storyEvents.length, 1);

  const [event] = first.storyEvents;
  assert.match(event.id, /^log_[a-z0-9-]{8,64}$/);
  assert.equal(event.type, 'event');
  assert.equal(event.refId, 'zhixia.ch1.auto');
  assert.equal(event.title, '自动事件');
  assert.equal(event.text, '自动旁白');
  assert.deepEqual(event.effects, [{ type: 'affinity', delta: 3 }]);
  // SSE 事件不暴露 messageId / at
  assert.equal('messageId' in event, false);
  assert.equal('at' in event, false);

  assert.equal(first.session.story.affinity, 3);
  assert.deepEqual(first.session.story.triggeredEventIds, ['zhixia.ch1.auto']);
  assert.equal(store.session.story.log.length, 1);
  assert.equal(store.session.story.log[0].messageId, userId);
  assert.equal(store.session.story.log[0].type, 'event');
  assert.equal(store.session.story.log[0].refId, 'zhixia.ch1.auto');

  // 第二轮 once 事件不再触发
  const second = await runTurn(engine, { sessionId: session.id, messageId: userId });
  assert.equal(llm.calls.length, 0);
  assert.deepEqual(second.storyEvents, []);
  assert.equal(second.session.story.affinity, 3);
  assert.equal(second.session.story.log.length, 1);
});

test('keyword 事件大小写不敏感，按优先级执行', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.kw1',
        title: '开门',
        mode: 'keyword',
        priority: 20,
        keywords: ['Open Sesame', 'Rain'],
        narration: '门开了。',
        effects: [{ type: 'affinity', delta: 2 }],
      }),
      makeEvent({
        id: 'zhixia.ch1.kw2',
        title: '重复开门',
        mode: 'keyword',
        priority: 10,
        keywords: ['OPEN SESAME'],
        narration: '又开了。',
        effects: [{ type: 'affinity', delta: 4 }],
      }),
    ],
  });

  {
    const { session, userId } = makeSession();
    const llm = createJudgeLlm();
    const { engine } = createEngine({ config, session, llm });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage: 'please open sesame, it is RAINING today',
    });
    assert.equal(llm.calls.length, 0);
    assert.deepEqual(
      result.storyEvents.map((event) => event.refId),
      ['zhixia.ch1.kw1', 'zhixia.ch1.kw2'],
    );
    assert.deepEqual(result.storyEvents.map((event) => event.type), ['event', 'event']);
    assert.equal(result.storyEvents[0].text, '门开了。');
    assert.equal(result.session.story.affinity, 6);
    assert.deepEqual(result.session.story.triggeredEventIds, [
      'zhixia.ch1.kw1',
      'zhixia.ch1.kw2',
    ]);
  }

  // 未命中关键词
  {
    const { session, userId } = makeSession();
    const llm = createJudgeLlm();
    const { engine } = createEngine({ config, session, llm });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage: 'hello there',
    });
    assert.equal(llm.calls.length, 0);
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.session.story.affinity, 0);
  }
});

test('semantic 事件：触发、未触发、低置信度、未知 ID 与阈值边界', async () => {
  const config = makeCustomConfig({ events: [makeEvent(SEMANTIC_EVENT)] });

  async function runSemantic(judgeOutput, playerMessage = '今天下雨了') {
    const llm = createJudgeLlm(() => judgeOutput);
    const { session, userId } = makeSession();
    const { engine, warnings } = createEngine({ config, session, llm });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage,
    });
    return { result, llm, warnings };
  }

  // 触发
  {
    const { result, llm, warnings } = await runSemantic(
      eventJudgeReply([{ id: 'zhixia.ch1.sem', triggered: true, confidence: 0.9 }]),
    );
    assert.equal(llm.calls.length, 1);
    assert.equal(result.storyEvents.length, 1);
    assert.equal(result.storyEvents[0].refId, 'zhixia.ch1.sem');
    assert.equal(result.storyEvents[0].text, '语义旁白');
    assert.equal(result.session.story.affinity, 7);
    assert.deepEqual(warnings, []);
  }

  // 高置信度但未触发
  {
    const { result, llm } = await runSemantic(
      eventJudgeReply([{ id: 'zhixia.ch1.sem', triggered: false, confidence: 0.99 }]),
    );
    assert.equal(llm.calls.length, 1);
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.session.story.affinity, 0);
  }

  // 低置信度不触发
  {
    const { result } = await runSemantic(
      eventJudgeReply([{ id: 'zhixia.ch1.sem', triggered: true, confidence: 0.5 }]),
    );
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.session.story.affinity, 0);
  }

  // 置信度恰好等于阈值（0.65）触发
  {
    const { result } = await runSemantic(
      eventJudgeReply([{ id: 'zhixia.ch1.sem', triggered: true, confidence: 0.65 }]),
    );
    assert.equal(result.storyEvents.length, 1);
    assert.equal(result.session.story.affinity, 7);
  }

  // 未知 ID 忽略：判定结果合法（不是失败），不回退关键词
  {
    const { result, llm, warnings } = await runSemantic(
      eventJudgeReply([{ id: 'zhixia.ch1.unknown', triggered: true, confidence: 0.99 }]),
      'fallback 关键词出现了',
    );
    assert.equal(llm.calls.length, 1);
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.session.story.affinity, 0);
    assert.deepEqual(warnings, []);
  }

  // 判定返回空列表时不回退关键词
  {
    const { result } = await runSemantic(eventJudgeReply([]), 'fallback 关键词出现了');
    assert.deepEqual(result.storyEvents, []);
  }
});

test('semantic 事件判定超时或非法 JSON 时降级关键词', async () => {
  const config = makeCustomConfig({ events: [makeEvent(SEMANTIC_EVENT)] });

  async function runCase({ handler, playerMessage, engineConfig = {} }) {
    const llm = createJudgeLlm(handler);
    const { session, userId } = makeSession();
    const { engine, warnings } = createEngine({ config, session, llm, engineConfig });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage,
    });
    return { result, llm, warnings };
  }

  // 超时 + 关键词命中 → 降级触发
  {
    const { result, llm, warnings } = await runCase({
      handler: async () => {
        await sleep(80);
        return eventJudgeReply([]);
      },
      playerMessage: '请使用 FALLBACK 触发',
      engineConfig: { storyJudgeTimeoutMs: 15 },
    });
    assert.equal(llm.calls.length, 1);
    assert.equal(result.storyEvents.length, 1);
    assert.equal(result.storyEvents[0].refId, 'zhixia.ch1.sem');
    assert.equal(result.session.story.affinity, 7);
    assert.ok(hasWarning(warnings, 'event judge failed; falling back to keywords'));
    // 日志不包含玩家对话内容
    assert.ok(!JSON.stringify(warnings).includes('FALLBACK'));
  }

  // 超时 + 关键词未命中 → 不触发
  {
    const { result, warnings } = await runCase({
      handler: async () => {
        await sleep(80);
        return eventJudgeReply([{ id: 'zhixia.ch1.sem', triggered: true, confidence: 0.99 }]);
      },
      playerMessage: '今天天气不错',
      engineConfig: { storyJudgeTimeoutMs: 15 },
    });
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.session.story.affinity, 0);
    assert.ok(hasWarning(warnings, 'event judge failed; falling back to keywords'));
  }

  // 非法 JSON + 关键词命中 → 降级触发
  {
    const { result, warnings } = await runCase({
      handler: () => '这不是 JSON',
      playerMessage: 'fallback 出现',
    });
    assert.equal(result.storyEvents.length, 1);
    assert.equal(result.session.story.affinity, 7);
    assert.ok(hasWarning(warnings, 'event judge failed; falling back to keywords'));
  }

  // 结构非法 JSON + 关键词未命中 → 不触发
  {
    const { result, warnings } = await runCase({
      handler: () => '{"events": "oops"}',
      playerMessage: '今天天气不错',
    });
    assert.deepEqual(result.storyEvents, []);
    assert.ok(hasWarning(warnings, 'event judge failed; falling back to keywords'));
  }
});

test('多个 semantic 候选合并为一次调用，并按 maxCandidates 截断', async () => {
  const events = [
    makeEvent({
      id: 'zhixia.ch1.sem1',
      title: '事件1',
      mode: 'semantic',
      priority: 10,
      judgeIntent: '意图1',
      effects: [{ type: 'affinity', delta: 1 }],
    }),
    makeEvent({
      id: 'zhixia.ch1.sem2',
      title: '事件2',
      mode: 'semantic',
      priority: 20,
      judgeIntent: '意图2',
      effects: [{ type: 'affinity', delta: 2 }],
    }),
    makeEvent({
      id: 'zhixia.ch1.sem3',
      title: '事件3',
      mode: 'semantic',
      priority: 30,
      judgeIntent: '意图3',
      effects: [{ type: 'affinity', delta: 3 }],
    }),
    makeEvent({
      id: 'zhixia.ch1.sem4',
      title: '事件4',
      mode: 'semantic',
      priority: 40,
      judgeIntent: '意图4',
      effects: [{ type: 'affinity', delta: 4 }],
    }),
  ];
  const config = makeCustomConfig({ events });

  const handler = (messages) => {
    const user = messages[1].content;
    const candidates = [];
    for (const id of ['zhixia.ch1.sem4', 'zhixia.ch1.sem3', 'zhixia.ch1.sem2']) {
      if (user.includes(`- ${id}｜`)) {
        candidates.push({
          id,
          triggered: id !== 'zhixia.ch1.sem3',
          confidence: id === 'zhixia.ch1.sem4' ? 0.9 : 0.8,
        });
      }
    }
    return eventJudgeReply(candidates);
  };

  {
    const llm = createJudgeLlm(handler);
    const { session, userId } = makeSession();
    const { engine } = createEngine({ config, session, llm });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage: '我们一起聊聊吧',
    });

    assert.equal(llm.calls.length, 1);
    const user = llm.calls[0].messages[1].content;
    assert.ok(user.includes('- zhixia.ch1.sem4｜事件4'));
    assert.ok(user.includes('  触发意图：意图4'));
    assert.ok(user.includes('- zhixia.ch1.sem3｜事件3'));
    assert.ok(user.includes('  触发意图：意图3'));
    assert.ok(user.includes('- zhixia.ch1.sem2｜事件2'));
    assert.ok(user.includes('  触发意图：意图2'));
    // 第 4 个候选被 maxCandidates 截断
    assert.ok(!user.includes('zhixia.ch1.sem1'));
    assert.ok(!user.includes('意图1'));

    assert.deepEqual(
      result.storyEvents.map((event) => event.refId),
      ['zhixia.ch1.sem4', 'zhixia.ch1.sem2'],
    );
    assert.equal(result.session.story.affinity, 6);
  }

  // maxCandidates = 1 时只把优先级最高的候选交给判定
  {
    const llm = createJudgeLlm(handler);
    const { session, userId } = makeSession();
    const { engine } = createEngine({
      config,
      session,
      llm,
      engineConfig: { storyMaxCandidates: 1 },
    });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage: '我们一起聊聊吧',
    });
    assert.equal(llm.calls.length, 1);
    const user = llm.calls[0].messages[1].content;
    assert.ok(user.includes('- zhixia.ch1.sem4｜事件4'));
    assert.ok(!user.includes('zhixia.ch1.sem3'));
    assert.ok(!user.includes('zhixia.ch1.sem2'));
    assert.ok(!user.includes('zhixia.ch1.sem1'));
    assert.deepEqual(
      result.storyEvents.map((event) => event.refId),
      ['zhixia.ch1.sem4'],
    );
    assert.equal(result.session.story.affinity, 4);
  }
});

test('判定调用参数：模型回退、token/温度/超时与不泄露秘密字段', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.sem',
        title: '秘密事件',
        mode: 'semantic',
        priority: 10,
        keywords: ['秘密关键词'],
        judgeIntent: '玩家主动提起雨天。',
        narration: '秘密旁白',
        conditions: { flags: { secretConditionFlag: false } },
        effects: [
          { type: 'setFlag', key: 'secretEffectFlag', value: true },
          { type: 'affinity', delta: 5 },
        ],
      }),
    ],
    endings: [
      makeEnding({
        id: 'zhixia.ending.hidden',
        chapterId: 'zhixia-ch1',
        title: '隐藏结局',
        priority: 1,
        mode: 'auto',
        conditions: { minAffinity: 99 },
        summary: '隐藏结局摘要',
        epilogue: '隐藏结局尾声',
        afterstoryPrompt: '隐藏结局后日谈',
      }),
      makeEnding({
        id: 'zhixia.ending.other',
        chapterId: 'zhixia-ch2',
        title: '第二章结局',
        priority: 1,
        summary: '',
        epilogue: '第二章结局尾声',
        afterstoryPrompt: '第二章结局后日谈',
      }),
    ],
  });

  const llm = createJudgeLlm(() =>
    eventJudgeReply([{ id: 'zhixia.ch1.sem', triggered: true, confidence: 0.9 }]),
  );
  const { session } = makeSession();
  const messageId = 'msg_user-0002';
  session.messages.push({
    id: messageId,
    role: 'user',
    kind: 'chat',
    content: '今天又下雨了',
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const { engine, warnings } = createEngine({
    config,
    session,
    llm,
    engineConfig: {
      storyModelName: '   ',
      modelName: 'fallback-model',
      storyJudgeMaxTokens: 321,
      storyJudgeTemperature: 0.2,
      storyJudgeTimeoutMs: 4321,
    },
  });

  const result = await runTurn(engine, {
    sessionId: session.id,
    messageId,
    playerMessage: '今天又下雨了',
  });

  assert.equal(llm.calls.length, 1);
  const [{ messages, options }] = llm.calls;
  assert.equal(options.model, 'fallback-model');
  assert.equal(options.maxTokens, 321);
  assert.equal(options.temperature, 0.2);
  assert.equal(options.timeoutMs, 4321);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(messages[0].content, STORY_JUDGE_SYSTEM_PROMPT);

  const user = messages[1].content;
  assert.ok(user.includes('- zhixia.ch1.sem｜秘密事件'));
  assert.ok(user.includes('触发意图：玩家主动提起雨天。'));
  assert.ok(user.includes('玩家：今天又下雨了'));

  for (const forbidden of [
    'secretConditionFlag',
    'secretEffectFlag',
    'minAffinity',
    '隐藏结局',
    '隐藏结局摘要',
    '隐藏结局尾声',
    '隐藏结局后日谈',
    '第二章结局',
    '秘密关键词',
    '秘密旁白',
  ]) {
    assert.ok(!user.includes(forbidden), `判定 Prompt 不应包含 ${forbidden}`);
  }

  // 条件满足（未设置的 flag 视为 false），事件正常触发
  assert.equal(result.storyEvents.length, 1);
  assert.equal(result.session.story.affinity, 5);
  assert.equal(result.session.story.flags.secretEffectFlag, true);
  assert.deepEqual(warnings, []);
});

test('semantic 结局：命中后结束会话并先于事件日志记录', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        narration: '自动旁白',
        effects: [{ type: 'affinity', delta: 1 }],
      }),
    ],
    endings: [
      makeEnding({
        id: 'zhixia.ending.sem',
        chapterId: 'zhixia-ch1',
        title: '语义结局',
        priority: 100,
        mode: 'semantic',
        conditions: {},
        judgeIntent: '玩家明确向知夏承诺会一直陪着她。',
        summary: '语义结局摘要',
        epilogue: '语义结局尾声',
        afterstoryPrompt: '语义结局后日谈',
      }),
      makeEnding({
        id: 'zhixia.ending.auto',
        chapterId: 'zhixia-ch1',
        title: '自动结局',
        priority: 1,
        mode: 'auto',
        conditions: { minAffinity: 99 },
        summary: '自动结局摘要',
        epilogue: '自动结局尾声',
        afterstoryPrompt: '自动结局后日谈',
      }),
    ],
  });

  const handler = (messages) => {
    const user = messages[1].content;
    if (user.includes('【候选结局】')) {
      return endingJudgeReply({ id: 'zhixia.ending.sem', triggered: true, confidence: 0.9 });
    }
    return eventJudgeReply([]);
  };

  const llm = createJudgeLlm(handler);
  const { session, userId } = makeSession();
  const { engine, store, warnings } = createEngine({ config, session, llm });
  const result = await runTurn(engine, {
    sessionId: session.id,
    messageId: userId,
    playerMessage: '我想一直陪着你。',
  });

  // 没有 semantic 事件候选，只调用一次结局判定
  assert.equal(llm.calls.length, 1);
  const user = llm.calls[0].messages[1].content;
  assert.ok(user.includes('【候选结局】'));
  assert.ok(user.includes('- zhixia.ending.sem｜语义结局'));
  assert.ok(user.includes('  触发意图：玩家明确向知夏承诺会一直陪着她。'));
  for (const forbidden of [
    'zhixia.ending.auto',
    '自动结局',
    '语义结局摘要',
    '语义结局尾声',
    '语义结局后日谈',
    'minAffinity',
  ]) {
    assert.ok(!user.includes(forbidden), `结局判定 Prompt 不应包含 ${forbidden}`);
  }

  assert.equal(result.enabled, true);
  assert.equal(result.ended, true);
  assert.equal(result.session.status, 'ended');
  assert.equal(result.session.story.endingId, 'zhixia.ending.sem');
  assert.equal(result.session.story.affinity, 1);
  assert.deepEqual(
    result.storyEvents.map((event) => event.type),
    ['event', 'ending'],
  );
  assert.deepEqual(
    result.storyEvents.map((event) => event.refId),
    ['zhixia.ch1.auto', 'zhixia.ending.sem'],
  );
  const endingEvent = result.storyEvents[1];
  assert.equal(endingEvent.title, '语义结局');
  assert.equal(endingEvent.text, '语义结局摘要');
  assert.deepEqual(endingEvent.effects, []);
  // 结局回合落库为 ended
  assert.equal(store.session.status, 'ended');
  assert.equal(store.session.story.endingId, 'zhixia.ending.sem');
  assert.deepEqual(warnings, []);
});

test('semantic 结局：低置信度、未触发、ID 不匹配、非法输出与超时均不结束', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        narration: '自动旁白',
        effects: [{ type: 'affinity', delta: 1 }],
      }),
    ],
    endings: [
      makeEnding({
        id: 'zhixia.ending.sem',
        chapterId: 'zhixia-ch1',
        title: '语义结局',
        priority: 100,
        mode: 'semantic',
        conditions: {},
        judgeIntent: '玩家明确向知夏承诺会一直陪着她。',
      }),
      makeEnding({
        id: 'zhixia.ending.auto',
        chapterId: 'zhixia-ch1',
        title: '自动结局',
        priority: 1,
        conditions: { minAffinity: 99 },
      }),
    ],
  });

  const cases = [
    {
      name: '低置信度',
      handler: () =>
        endingJudgeReply({ id: 'zhixia.ending.sem', triggered: true, confidence: 0.5 }),
      expectWarning: false,
    },
    {
      name: 'ID 不匹配',
      handler: () =>
        endingJudgeReply({ id: 'zhixia.ending.other', triggered: true, confidence: 0.99 }),
      expectWarning: false,
    },
    {
      name: '未触发',
      handler: () =>
        endingJudgeReply({ id: 'zhixia.ending.sem', triggered: false, confidence: 0.99 }),
      expectWarning: false,
    },
    {
      name: '非法 JSON',
      handler: () => 'not json',
      expectWarning: false,
    },
    {
      name: '结构错误',
      handler: () => '{"ending":"oops"}',
      expectWarning: false,
    },
    {
      name: '超时',
      handler: async () => {
        await sleep(80);
        return endingJudgeReply({ id: 'zhixia.ending.sem', triggered: true, confidence: 0.99 });
      },
      engineConfig: { storyJudgeTimeoutMs: 15 },
      expectWarning: true,
    },
  ];

  for (const item of cases) {
    const llm = createJudgeLlm(item.handler);
    const { session, userId } = makeSession();
    const { engine, store, warnings } = createEngine({
      config,
      session,
      llm,
      engineConfig: item.engineConfig ?? {},
    });
    const result = await runTurn(engine, {
      sessionId: session.id,
      messageId: userId,
      playerMessage: '我想一直陪着你。',
    });

    assert.equal(llm.calls.length, 1, `${item.name} 应调用一次结局判定`);
    assert.equal(result.ended, false, `${item.name} 不应结束`);
    assert.equal(result.session.status, 'active', `${item.name} 会话仍应 active`);
    assert.equal(result.session.story.endingId, null, `${item.name} 不应写入结局`);
    assert.equal(result.session.story.affinity, 1, `${item.name} 事件仍应生效`);
    assert.deepEqual(
      result.storyEvents.map((event) => event.type),
      ['event'],
      `${item.name} 只应有事件日志`,
    );
    assert.equal(store.session.status, 'active');
    assert.equal(
      hasWarning(warnings, 'ending judge failed; treating as not triggered'),
      item.expectWarning,
      `${item.name} 告警行为`,
    );
  }
});

test('多个 semantic 结局合并为一次判定，只有被选中的结局生效', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        narration: '自动旁白',
        effects: [],
      }),
    ],
    endings: [
      makeEnding({
        id: 'zhixia.ending.s1',
        chapterId: 'zhixia-ch1',
        title: '结局一',
        priority: 20,
        mode: 'semantic',
        conditions: {},
        judgeIntent: '玩家选择了结局一。',
      }),
      makeEnding({
        id: 'zhixia.ending.s2',
        chapterId: 'zhixia-ch1',
        title: '结局二',
        priority: 10,
        mode: 'semantic',
        conditions: {},
        judgeIntent: '玩家选择了结局二。',
      }),
      makeEnding({
        id: 'zhixia.ending.auto',
        chapterId: 'zhixia-ch1',
        title: '保底结局',
        priority: 1,
        conditions: { minAffinity: 99 },
      }),
    ],
  });

  const llm = createJudgeLlm((messages) =>
    endingJudgeReply({ id: 'zhixia.ending.s2', triggered: true, confidence: 0.9 }),
  );
  const { session, userId } = makeSession();
  const { engine } = createEngine({ config, session, llm });
  const result = await runTurn(engine, {
    sessionId: session.id,
    messageId: userId,
    playerMessage: '我选第二个。',
  });

  assert.equal(llm.calls.length, 1);
  const user = llm.calls[0].messages[1].content;
  assert.ok(user.includes('- zhixia.ending.s1｜结局一'));
  assert.ok(user.includes('  触发意图：玩家选择了结局一。'));
  assert.ok(user.includes('- zhixia.ending.s2｜结局二'));
  assert.ok(user.includes('  触发意图：玩家选择了结局二。'));
  assert.ok(!user.includes('zhixia.ending.auto'));
  assert.ok(!user.includes('保底结局'));

  assert.equal(result.ended, true);
  assert.equal(result.session.story.endingId, 'zhixia.ending.s2');
  assert.equal(result.session.status, 'ended');
  assert.deepEqual(
    result.storyEvents.map((event) => event.type),
    ['event', 'ending'],
  );
  assert.equal(result.storyEvents[1].refId, 'zhixia.ending.s2');
});

test('STORY_ENABLED=false：不判定、不执行效果、不落库剧情', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        narration: '自动旁白',
        effects: [{ type: 'affinity', delta: 3 }],
      }),
    ],
  });
  const { session, userId } = makeSession();
  const llm = createJudgeLlm();
  const { engine, store } = createEngine({
    config,
    session,
    llm,
    engineConfig: { storyEnabled: false },
  });

  assert.equal(engine.enabled, false);
  const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
  assert.deepEqual(result, { enabled: false, session: null, storyEvents: [], ended: false });
  assert.equal(llm.calls.length, 0);
  assert.equal(store.session.story.affinity, 0);
  assert.deepEqual(store.session.story.log, []);
  assert.deepEqual(store.session.story.triggeredEventIds, []);
});

test('日志最多保留 storyLogMax 条，并记录 messageId', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '新事件',
        narration: '新旁白',
        effects: [{ type: 'affinity', delta: 1 }],
      }),
    ],
  });
  const seededLogs = Array.from({ length: 60 }, (_, index) => ({
    id: `log_seed-${String(index).padStart(4, '0')}`,
    at: '2026-01-01T00:00:00.000Z',
    messageId: `msg_seed-${String(index).padStart(4, '0')}`,
    type: 'event',
    refId: 'zhixia.ch1.seed',
    title: '种子日志',
    text: '',
    effects: [],
  }));
  const { session, userId } = makeSession({ story: { log: seededLogs } });
  const llm = createJudgeLlm();
  const { engine, store } = createEngine({ config, session, llm });

  const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
  assert.equal(result.storyEvents.length, 1);
  assert.equal(result.session.story.log.length, LIMITS.MAX_STORY_LOG);
  assert.equal(store.session.story.log.length, LIMITS.MAX_STORY_LOG);
  // 61 条日志裁剪最后 50 条：丢弃前 11 条种子日志
  assert.equal(result.session.story.log[0].id, 'log_seed-0011');
  const last = result.session.story.log[result.session.story.log.length - 1];
  assert.equal(last.refId, 'zhixia.ch1.auto');
  assert.equal(last.messageId, userId);
  assert.equal(last.type, 'event');
});

test('非 active 会话、缺失会话与无配置角色不触发剧情', async () => {
  const config = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        effects: [{ type: 'affinity', delta: 3 }],
      }),
    ],
  });

  for (const status of ['ended', 'archived']) {
    const { session, userId } = makeSession({ status });
    const llm = createJudgeLlm();
    const { engine, store } = createEngine({ config, session, llm });
    const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
    assert.equal(result.enabled, true);
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.session.status, status);
    assert.equal(result.ended, status === 'ended');
    assert.equal(llm.calls.length, 0);
    assert.equal(store.session.story.affinity, 0);
    assert.deepEqual(store.session.story.log, []);
  }

  // 缺失会话
  {
    const { session } = makeSession();
    const llm = createJudgeLlm();
    const { engine } = createEngine({ config, session, llm });
    const result = await engine.processTurn({
      playerId: PLAYER_ID,
      sessionId: 'ses_missing',
      messageId: 'msg_user-0001',
      playerMessage: '你好',
    });
    assert.deepEqual(result, { enabled: true, session: null, storyEvents: [], ended: false });
    assert.equal(llm.calls.length, 0);
  }

  // 无剧情配置
  {
    const { session, userId } = makeSession();
    const llm = createJudgeLlm();
    const { engine } = createEngine({ config: null, session, llm });
    const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
    assert.equal(result.enabled, true);
    assert.equal(result.session.status, 'active');
    assert.deepEqual(result.storyEvents, []);
    assert.equal(result.ended, false);
    assert.equal(result.session.story.affinity, 0);
    assert.equal(llm.calls.length, 0);
  }
});

test('结局回合：锁定阶段外刷新记忆，记忆刷新失败不影响结局落库', async () => {
  const endingConfig = makeCustomConfig({
    events: [
      makeEvent({
        id: 'zhixia.ch1.auto',
        title: '自动事件',
        narration: '自动旁白',
        effects: [{ type: 'affinity', delta: 1 }],
      }),
    ],
    endings: [
      makeEnding({
        id: 'zhixia.ending.a',
        chapterId: 'zhixia-ch1',
        priority: 100,
        conditions: {},
      }),
      makeEnding({
        id: 'zhixia.ending.b',
        chapterId: 'zhixia-ch1',
        priority: 10,
        conditions: { minAffinity: 99 },
      }),
    ],
  });

  // 结局触发时调用 flushBeforeArchive，并保留刷新后的记忆
  {
    let storeRef = null;
    const memoryService = {
      calls: [],
      async flushBeforeArchive(playerId, sessionId, options) {
        this.calls.push({ playerId, sessionId, options });
        const latest = await storeRef.readSession(playerId, sessionId);
        latest.memory.summary = '结局前抽取';
        await storeRef.writeSession(playerId, latest);
      },
    };
    const llm = createJudgeLlm();
    const { session, userId } = makeSession();
    const { engine, store, warnings } = createEngine({
      config: endingConfig,
      session,
      llm,
      memoryService,
    });
    storeRef = store;

    const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
    assert.equal(result.ended, true);
    assert.equal(result.session.status, 'ended');
    assert.equal(result.session.story.endingId, 'zhixia.ending.a');
    assert.equal(memoryService.calls.length, 1);
    assert.equal(memoryService.calls[0].playerId, PLAYER_ID);
    assert.equal(memoryService.calls[0].sessionId, session.id);
    assert.deepEqual(memoryService.calls[0].options, {
      timeoutMs: LIMITS.STORY_ARCHIVE_FLUSH_TIMEOUT_MS,
    });
    assert.equal(result.session.memory.summary, '结局前抽取');
    assert.equal(store.session.memory.summary, '结局前抽取');
    assert.deepEqual(warnings, []);
  }

  // 记忆刷新失败：记录告警，但结局仍然落库
  {
    const memoryService = {
      calls: [],
      async flushBeforeArchive(playerId, sessionId, options) {
        this.calls.push({ playerId, sessionId, options });
        throw new Error('extract failed');
      },
    };
    const llm = createJudgeLlm();
    const { session, userId } = makeSession();
    const { engine, store, warnings } = createEngine({
      config: endingConfig,
      session,
      llm,
      memoryService,
    });
    const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
    assert.equal(result.ended, true);
    assert.equal(result.session.status, 'ended');
    assert.equal(result.session.story.endingId, 'zhixia.ending.a');
    assert.equal(store.session.status, 'ended');
    assert.equal(memoryService.calls.length, 1);
    assert.ok(hasWarning(warnings, 'memory flush before ending failed'));
  }

  // 未触发结局的回合不调用记忆刷新
  {
    const memoryService = {
      calls: [],
      async flushBeforeArchive(playerId, sessionId, options) {
        this.calls.push({ playerId, sessionId, options });
      },
    };
    const llm = createJudgeLlm();
    const { session, userId } = makeSession();
    const { engine } = createEngine({
      config: makeCustomConfig({
        events: [
          makeEvent({
            id: 'zhixia.ch1.auto',
            title: '自动事件',
            effects: [{ type: 'affinity', delta: 1 }],
          }),
        ],
      }),
      session,
      llm,
      memoryService,
    });
    const result = await runTurn(engine, { sessionId: session.id, messageId: userId });
    assert.equal(result.ended, false);
    assert.equal(result.session.status, 'active');
    assert.equal(memoryService.calls.length, 0);
  }
});
