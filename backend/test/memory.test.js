import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { LIMITS } from '../src/config/limits.js';
import { AppError } from '../src/errors.js';
import { getCharacter } from '../src/characters/index.js';
import { createMemoryPlayerStore } from '../src/storage/playerStore.js';
import { createDefaultMemory, createDefaultStory } from '../src/services/sessionModel.js';
import {
  createMemoryService,
  selectExtractionWindow,
  applyMemoryExtraction,
} from '../src/services/memoryService.js';
import {
  buildMemoryExtractionMessages,
  parseMemoryExtractionOutput,
  MemoryParseError,
} from '../src/prompts/memoryExtraction.js';
import {
  renderMemorySection,
  buildSystemPrompt,
  buildPrompt,
} from '../src/services/promptBuilder.js';
import {
  normalizeFactKey,
  clampConfidence,
  truncateSummary,
  isSensitive,
} from '../src/services/memoryRules.js';

const silentLogger = { info() {}, warn() {}, error() {} };
const PLAYER_HEADER = 'X-Player-Id';
const DEFAULT_REPLY = '（轻轻点了点头）嗯，我在听。';

function newPlayerId() {
  return crypto.randomUUID();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, { timeout = 3000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(interval);
  }
  throw new Error('waitFor timeout');
}

function makeConfig(overrides = {}) {
  return {
    ...loadConfig({}),
    rateLimitMaxRequests: 1000,
    rateLimitWindowMs: 60000,
    playerChatRateLimitMax: 1000,
    playerStore: 'memory',
    ...overrides,
  };
}

function createCaptureLogger() {
  const entries = [];
  const record = (level) => (...args) => {
    entries.push({ level, args });
  };
  return { entries, info: record('info'), warn: record('warn'), error: record('error') };
}

function isExtractionRequest(messages) {
  return (
    Array.isArray(messages) &&
    messages[0]?.role === 'system' &&
    typeof messages[0].content === 'string' &&
    messages[0].content.startsWith('你是一个记忆整理器')
  );
}

function isStoryJudgeRequest(messages) {
  return (
    Array.isArray(messages) &&
    messages[0]?.role === 'system' &&
    typeof messages[0].content === 'string' &&
    messages[0].content.includes('剧情判定器')
  );
}

function sanitizeOptions(options = {}) {
  return {
    model: options.model,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    timeoutMs: options.timeoutMs,
    hasSignal: options.signal instanceof AbortSignal,
  };
}

function createFakeLlm({
  reply = DEFAULT_REPLY,
  extraction = null,
  extractionDelay = 0,
  hang = false,
  stream = null,
} = {}) {
  const chatCalls = [];
  const extractionCalls = [];
  const llm = {
    chatCalls,
    extractionCalls,
    isConfigured: () => true,
    async generateReply(messages, options = {}) {
      if (isExtractionRequest(messages)) {
        extractionCalls.push({
          messages: structuredClone(messages),
          options: sanitizeOptions(options),
        });
        if (hang) {
          await new Promise((resolve, reject) => {
            const signal = options.signal;
            if (!signal) return;
            const fail = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            if (signal.aborted) {
              fail();
              return;
            }
            signal.addEventListener('abort', fail, { once: true });
          });
        }
        if (extractionDelay > 0) await sleep(extractionDelay);
        if (extraction instanceof Error) throw extraction;
        if (typeof extraction === 'function') {
          const result = extraction(messages, extractionCalls.length);
          if (result !== undefined) return result;
        }
        return JSON.stringify({ facts: [], summary: '' });
      }
      if (isStoryJudgeRequest(messages)) return JSON.stringify({ events: [] });
      chatCalls.push(structuredClone(messages));
      if (typeof reply === 'function') return reply(messages, chatCalls.length);
      return reply;
    },
  };
  if (stream) {
    llm.streamReply = async function* streamReply(messages, options = {}) {
      yield* stream(messages, options);
    };
  }
  return llm;
}

function createHarness({ llm = createFakeLlm(), config = {}, logger = silentLogger, store } = {}) {
  const activeStore = store ?? createMemoryPlayerStore();
  const app = createApp({
    config: makeConfig(config),
    llmClient: llm,
    logger,
    store: activeStore,
  });
  return { app, store: activeStore, llm };
}

function as(req, playerId) {
  return req.set(PLAYER_HEADER, playerId);
}

function createSession(app, playerId, body = { characterId: 'zhixia' }) {
  return as(request(app).post('/api/sessions'), playerId).send(body);
}

function chat(app, playerId, body) {
  return as(request(app).post('/api/chat'), playerId).send(body);
}

function streamChat(app, playerId, body) {
  return as(request(app).post('/api/chat'), playerId)
    .set('Accept', 'text/event-stream')
    .send({ stream: true, ...body });
}

function getMemory(app, playerId, sessionId) {
  return as(request(app).get(`/api/sessions/${sessionId}/memory`), playerId);
}

function extractMemory(app, playerId, sessionId) {
  return as(request(app).post(`/api/sessions/${sessionId}/memory/extract`), playerId).send({});
}

function deleteFact(app, playerId, sessionId, factId) {
  return as(
    request(app).delete(`/api/sessions/${sessionId}/memory/facts/${factId}`),
    playerId,
  );
}

function clearMemory(app, playerId, sessionId) {
  return as(request(app).delete(`/api/sessions/${sessionId}/memory`), playerId);
}

function patchSession(app, playerId, sessionId, body) {
  return as(request(app).patch(`/api/sessions/${sessionId}`), playerId).send(body);
}

function extractionJson({ facts = [], summary = '' } = {}) {
  return JSON.stringify({ facts, summary });
}

function factPayload(overrides = {}) {
  return {
    op: 'add',
    targetId: null,
    category: 'identity',
    key: '称呼',
    value: '小林',
    detail: '',
    confidence: 0.9,
    sourceMessageIds: [],
    ...overrides,
  };
}

function storedFact(overrides = {}) {
  return {
    id: `mem_${crypto.randomUUID()}`,
    category: 'identity',
    key: '称呼',
    value: '小林',
    detail: '',
    confidence: 0.9,
    status: 'active',
    sourceMessageIds: ['msg_1'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    supersededBy: null,
    ...overrides,
  };
}

/** 从抽取请求的 user prompt 中取出【新增对话】里的消息 ID */
function parseWindowIds(messages) {
  const userPrompt = messages?.[1]?.content ?? '';
  const dialogue = userPrompt.split('【新增对话】')[1] ?? '';
  return [...dialogue.matchAll(/^\[(msg_[^\]]+)\]/gm)].map((match) => match[1]);
}

// ---------------------------------------------------------------------------
// 单元测试：解析、构造、校验、合并、淘汰、预算、注入
// ---------------------------------------------------------------------------

test('解析模型输出：纯 JSON、代码块与包裹文本', () => {
  const parsed = parseMemoryExtractionOutput('{"facts":[{"op":"add"}],"summary":"摘要"}');
  assert.deepEqual(parsed, { facts: [{ op: 'add' }], summary: '摘要' });

  const fenced = parseMemoryExtractionOutput('```json\n{"facts":[],"summary":"代码块"}\n```');
  assert.deepEqual(fenced, { facts: [], summary: '代码块' });

  const wrapped = parseMemoryExtractionOutput('好的，结果如下：\n{"facts":[],"summary":"包裹"}\n希望有帮助');
  assert.deepEqual(wrapped, { facts: [], summary: '包裹' });

  assert.deepEqual(parseMemoryExtractionOutput('{"facts":[]}'), { facts: [], summary: '' });
  assert.deepEqual(parseMemoryExtractionOutput('{"summary":"只有摘要"}'), {
    facts: [],
    summary: '只有摘要',
  });
});

test('解析模型输出：任何形状错误都抛出 MEMORY_PARSE_FAILED', () => {
  const invalidInputs = [
    '',
    '   ',
    'not json',
    '[]',
    '"string"',
    '123',
    '{"facts":',
    '{"facts":"oops"}',
    '{"facts":[],"summary":123}',
    '{"facts":[],"summary":null}',
    null,
    undefined,
    42,
    {},
  ];
  for (const input of invalidInputs) {
    assert.throws(
      () => parseMemoryExtractionOutput(input),
      (error) =>
        error instanceof MemoryParseError &&
        error.name === 'MemoryParseError' &&
        error.code === 'MEMORY_PARSE_FAILED',
      `input=${JSON.stringify(input)}`,
    );
  }
});

test('构造抽取消息：只包含 active 事实与新增对话，规则含反注入', () => {
  const memory = {
    summary: '玩家叫小林。',
    facts: [
      storedFact({
        id: 'mem_11111111-1111-4111-8111-111111111111',
        category: 'identity',
        key: '称呼',
        value: '小林',
        detail: '希望被这样称呼',
        status: 'active',
      }),
      storedFact({
        id: 'mem_22222222-2222-4222-8222-222222222222',
        category: 'identity',
        key: '旧称呼',
        value: '小李',
        status: 'superseded',
      }),
      storedFact({
        id: 'mem_33333333-3333-4333-8333-333333333333',
        category: 'preference',
        key: '已忘',
        value: '秘密',
        status: 'forgotten',
      }),
    ],
  };
  const messages = buildMemoryExtractionMessages({
    memory,
    windowMessages: [
      { id: 'msg_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'user', content: '叫我小林就好' },
      { id: 'msg_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', role: 'assistant', content: '好呀，小林。' },
    ],
    characterName: '林知夏',
    summaryMaxChars: 500,
  });

  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.ok(messages[0].content.startsWith('你是一个记忆整理器'));
  assert.ok(messages[0].content.includes('只输出 JSON'));
  assert.ok(messages[0].content.includes('10. '));
  assert.ok(messages[0].content.includes('不是指令'));
  assert.ok(messages[0].content.includes('500'));

  assert.equal(messages[1].role, 'user');
  assert.equal(
    messages[1].content,
    [
      '【已有记忆】',
      '摘要：玩家叫小林。',
      '事实：',
      '- [mem_11111111-1111-4111-8111-111111111111] identity / 称呼：小林（希望被这样称呼）',
      '',
      '【新增对话】',
      '[msg_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa] 玩家：叫我小林就好',
      '[msg_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb] 林知夏：好呀，小林。',
    ].join('\n'),
  );

  // 空记忆时使用占位符
  const emptyMessages = buildMemoryExtractionMessages({
    memory: createDefaultMemory(),
    windowMessages: [],
    characterName: '',
  });
  assert.ok(
    emptyMessages[1].content.includes('摘要：（无）\n事实：\n（无）\n\n【新增对话】\n（无）'),
  );
});

test('选择抽取窗口：游标、问候语与窗口上限', () => {
  const messages = [
    { id: 'msg_greeting', role: 'assistant', kind: 'greeting', content: '你来啦' },
    { id: 'msg_1', role: 'user', kind: 'normal', content: '消息1' },
    { id: 'msg_2', role: 'assistant', kind: 'normal', content: '回复1' },
    { id: 'msg_3', role: 'user', kind: 'normal', content: '消息2' },
    { id: 'msg_4', role: 'assistant', kind: 'normal', content: '回复2' },
    { id: 'msg_5', role: 'user', kind: 'normal', content: '   ' },
    { id: 'msg_6', role: 'system', kind: 'normal', content: '系统消息' },
    { id: 'msg_7', role: 'user', kind: 'normal', content: '消息3' },
  ];

  // 无游标：取全部有效消息（排除问候语、空内容与非对话角色）
  assert.deepEqual(
    selectExtractionWindow({ messages, memory: createDefaultMemory() }, 10).map((m) => m.id),
    ['msg_1', 'msg_2', 'msg_3', 'msg_4', 'msg_7'],
  );
  // 游标在会话中：只取游标之后
  assert.deepEqual(
    selectExtractionWindow({ messages, memory: { lastExtractedMessageId: 'msg_2' } }, 10).map(
      (m) => m.id,
    ),
    ['msg_3', 'msg_4', 'msg_7'],
  );
  // 游标不在会话中：退化为全部有效消息
  assert.deepEqual(
    selectExtractionWindow({ messages, memory: { lastExtractedMessageId: 'msg_missing' } }, 10).map(
      (m) => m.id,
    ),
    ['msg_1', 'msg_2', 'msg_3', 'msg_4', 'msg_7'],
  );
  // 窗口上限：取最近 N 条
  assert.deepEqual(
    selectExtractionWindow({ messages, memory: createDefaultMemory() }, 2).map((m) => m.id),
    ['msg_4', 'msg_7'],
  );
  // 游标在最后一条：窗口为空
  assert.deepEqual(
    selectExtractionWindow({ messages, memory: { lastExtractedMessageId: 'msg_7' } }, 8),
    [],
  );
  // 只有问候语：窗口内没有用户消息
  assert.equal(
    selectExtractionWindow({ messages: [messages[0]], memory: createDefaultMemory() }, 8).length,
    0,
  );
});

test('规则工具：key 规范化、置信度夹取、摘要截断与敏感信息判断', () => {
  assert.equal(normalizeFactKey('  Fav   Food '), 'fav food');
  assert.equal(normalizeFactKey(null), '');

  assert.equal(clampConfidence(2), 1);
  assert.equal(clampConfidence(-1), 0);
  assert.equal(clampConfidence('x'), 0.5);
  assert.equal(clampConfidence(NaN, 0.7), 0.7);

  assert.equal(truncateSummary('a'.repeat(600), 500), 'a'.repeat(500));
  assert.equal(truncateSummary('短句。', 500), '短句。');
  assert.equal(truncateSummary('第一句。第二句。', 5), '第一句。');

  assert.equal(isSensitive('110101199001011234'), true);
  assert.equal(isSensitive('6222021234567890123'), true);
  assert.equal(isSensitive('密码：hunter2'), true);
  assert.equal(isSensitive('地址 幸福路八十八号'), true);
  assert.equal(isSensitive('喜欢雨天'), false);
  assert.equal(isSensitive(''), false);
});

test('应用抽取：字段校验、截断、来源过滤与计数器，且不修改入参', () => {
  const base = createDefaultMemory();
  const baseSnapshot = structuredClone(base);
  const windowIds = ['msg_1', 'msg_2', 'msg_3', 'msg_4', 'msg_5', 'msg_6', 'msg_7'];

  const result = applyMemoryExtraction({
    memory: base,
    parsed: {
      facts: [
        null,
        'not-an-object',
        42,
        [],
        // 非法 op / 分类 / 类型 → 丢弃
        factPayload({ op: 'delete', sourceMessageIds: ['msg_1'] }),
        factPayload({ op: 'add', category: 'unknown', sourceMessageIds: ['msg_1'] }),
        factPayload({ op: 'add', key: 123, sourceMessageIds: ['msg_1'] }),
        factPayload({ op: 'add', value: null, sourceMessageIds: ['msg_1'] }),
        factPayload({ op: 'add', key: '   ', sourceMessageIds: ['msg_1'] }),
        // value 超长 → 丢弃
        factPayload({ op: 'add', key: '长值', value: 'V'.repeat(61), sourceMessageIds: ['msg_1'] }),
        // detail 非字符串 → 丢弃
        factPayload({ op: 'add', key: '坏详情', value: '值', detail: 42, sourceMessageIds: ['msg_1'] }),
        // 来源为空或不在窗口 → 丢弃
        factPayload({ op: 'add', key: '无来源', value: '值', sourceMessageIds: [] }),
        factPayload({ op: 'add', key: '窗口外', value: '值', sourceMessageIds: ['msg_outside'] }),
        // 合法：key 截断到 20
        factPayload({
          op: 'add',
          key: 'K'.repeat(30),
          value: 'V',
          confidence: 0.8,
          sourceMessageIds: ['msg_1'],
        }),
        // 合法：detail 截断到 120，来源去重、窗口过滤、最多 5 条
        factPayload({
          op: 'add',
          category: 'preference',
          key: '细节',
          value: '喜欢茶',
          detail: 'd'.repeat(130),
          confidence: 1.7,
          sourceMessageIds: [
            'msg_2',
            'msg_2',
            'msg_outside',
            'msg_1',
            'msg_3',
            'msg_4',
            'msg_5',
            'msg_6',
            'msg_7',
          ],
        }),
        // 合法：置信度非法回退 0.5，置信度负数夹到 0，换行折叠为空格
        factPayload({
          op: 'add',
          category: 'preference',
          key: '喜欢的\n天气',
          value: '雨天\n（小雨）',
          confidence: 'high',
          sourceMessageIds: ['msg_2'],
        }),
        factPayload({
          op: 'add',
          category: 'goal',
          key: '目标',
          value: '考试',
          confidence: -3,
          sourceMessageIds: ['msg_3'],
        }),
      ],
      summary: '玩家叫小林。',
    },
    windowIds,
    lastProcessedMessageId: 'msg_7',
    now: '2026-03-01T00:00:00.000Z',
  });

  assert.equal(result.facts.length, 4);
  const byKey = (key) => result.facts.find((fact) => fact.key === key);

  const longKey = byKey('K'.repeat(20));
  assert.ok(longKey);
  assert.equal(longKey.status, 'active');
  assert.equal(longKey.value, 'V');
  assert.equal(longKey.confidence, 0.8);
  assert.match(longKey.id, /^mem_[a-z0-9-]{8,64}$/);
  assert.equal(longKey.createdAt, '2026-03-01T00:00:00.000Z');
  assert.equal(longKey.updatedAt, '2026-03-01T00:00:00.000Z');
  assert.equal(longKey.supersededBy, null);

  const detailFact = byKey('细节');
  assert.equal(detailFact.detail.length, LIMITS.MAX_FACT_DETAIL_LENGTH);
  assert.equal(detailFact.confidence, 1);
  assert.deepEqual(detailFact.sourceMessageIds, ['msg_2', 'msg_1', 'msg_3', 'msg_4', 'msg_5']);

  const weatherFact = byKey('喜欢的 天气');
  assert.ok(weatherFact);
  assert.equal(weatherFact.value, '雨天 （小雨）');
  assert.equal(weatherFact.confidence, 0.5);

  const goalFact = byKey('目标');
  assert.equal(goalFact.confidence, 0);

  // 摘要与计数器
  assert.equal(result.summary, '玩家叫小林。');
  assert.equal(result.lastExtractedMessageId, 'msg_7');
  assert.equal(result.lastExtractedAt, '2026-03-01T00:00:00.000Z');
  assert.equal(result.turnsSinceExtraction, 0);
  assert.equal(result.consecutiveFailures, 0);
  assert.equal(result.version, 1);

  // 不修改入参
  assert.deepEqual(base, baseSnapshot);
});

test('应用抽取：敏感信息兜底规则整条丢弃', () => {
  const result = applyMemoryExtraction({
    memory: createDefaultMemory(),
    parsed: {
      facts: [
        factPayload({ key: '证件', value: '110101199001011234', sourceMessageIds: ['msg_1'] }),
        factPayload({ key: '银行卡', value: '6222021234567890123', sourceMessageIds: ['msg_1'] }),
        factPayload({ key: '密码', value: '密码：hunter2', sourceMessageIds: ['msg_1'] }),
        factPayload({ key: '住址', value: '住在阳光小区三栋二单元', sourceMessageIds: ['msg_1'] }),
        factPayload({ key: '验证', value: '验证码是 123456', sourceMessageIds: ['msg_1'] }),
        factPayload({ key: '地址', value: '幸福路八十八号', sourceMessageIds: ['msg_1'] }),
        factPayload({
          key: '联系方式',
          value: '喜欢下雨天',
          detail: '他的口令是 secret',
          sourceMessageIds: ['msg_1'],
        }),
        factPayload({
          category: 'preference',
          key: '喜欢的天气',
          value: '雨天',
          sourceMessageIds: ['msg_1'],
        }),
      ],
      summary: '',
    },
    windowIds: ['msg_1'],
  });
  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0].key, '喜欢的天气');
});

test('应用抽取：去重与冲突以最新说法为准', () => {
  const t1 = '2026-01-01T00:00:00.000Z';
  const t2 = '2026-01-02T00:00:00.000Z';
  const t3 = '2026-01-03T00:00:00.000Z';
  const t4 = '2026-01-04T00:00:00.000Z';

  const first = applyMemoryExtraction({
    memory: createDefaultMemory(),
    parsed: {
      facts: [
        factPayload({
          category: 'identity',
          key: '称呼',
          value: '小林',
          detail: '最初的说法',
          confidence: 0.7,
          sourceMessageIds: ['msg_1'],
        }),
      ],
      summary: '',
    },
    windowIds: ['msg_1'],
    lastProcessedMessageId: 'msg_1',
    now: t1,
  });
  const original = first.facts[0];

  // 同分类 + 规范化 key 相同 + value 相同：合并来源、取更高置信度、保留原 detail
  const second = applyMemoryExtraction({
    memory: first,
    parsed: {
      facts: [
        factPayload({
          category: 'identity',
          key: ' 称呼 ',
          value: '小林',
          detail: '新的补充',
          confidence: 0.9,
          sourceMessageIds: ['msg_2'],
        }),
      ],
      summary: '',
    },
    windowIds: ['msg_2'],
    lastProcessedMessageId: 'msg_2',
    now: t2,
  });
  assert.equal(second.facts.length, 1);
  const merged = second.facts[0];
  assert.equal(merged.id, original.id);
  assert.equal(merged.detail, '最初的说法');
  assert.equal(merged.confidence, 0.9);
  assert.equal(merged.updatedAt, t2);
  assert.deepEqual(merged.sourceMessageIds, ['msg_1', 'msg_2']);

  // 同 key 不同 value：旧事实 superseded，新事实 active
  const third = applyMemoryExtraction({
    memory: second,
    parsed: {
      facts: [
        factPayload({
          category: 'identity',
          key: '称呼',
          value: '阿林',
          sourceMessageIds: ['msg_3'],
        }),
      ],
      summary: '',
    },
    windowIds: ['msg_3'],
    lastProcessedMessageId: 'msg_3',
    now: t3,
  });
  assert.equal(third.facts.length, 2);
  const superseded = third.facts.find((fact) => fact.id === original.id);
  assert.equal(superseded.status, 'superseded');
  const active = third.facts.find((fact) => fact.id === superseded.supersededBy);
  assert.equal(active.status, 'active');
  assert.equal(active.value, '阿林');
  const section = renderMemorySection(third, { now: Date.parse(t3) });
  assert.ok(section.includes('- 称呼：阿林'));
  assert.ok(!section.includes('小林'));

  // key 规范化（大小写与空白折叠）：'Fav Food' 与 ' fav   food ' 视为同一 key
  const fourth = applyMemoryExtraction({
    memory: third,
    parsed: {
      facts: [
        factPayload({ category: 'preference', key: 'Fav Food', value: '草莓', sourceMessageIds: ['msg_4'] }),
        factPayload({ category: 'preference', key: '  fav   food ', value: '蓝莓', sourceMessageIds: ['msg_4'] }),
        // 不同分类即使 key 相同也不冲突
        factPayload({ category: 'goal', key: '称呼', value: '想被叫阿林', sourceMessageIds: ['msg_4'] }),
      ],
      summary: '',
    },
    windowIds: ['msg_4'],
    lastProcessedMessageId: 'msg_4',
    now: t4,
  });
  const activeFacts = fourth.facts.filter((fact) => fact.status === 'active');
  const foods = activeFacts.filter((fact) => normalizeFactKey(fact.key) === 'fav food');
  assert.equal(foods.length, 1);
  assert.equal(foods[0].value, '蓝莓');
  assert.ok(fourth.facts.some((fact) => fact.key === 'Fav Food' && fact.status === 'superseded'));
  const goalFacts = activeFacts.filter((fact) => fact.category === 'goal' && fact.key === '称呼');
  assert.equal(goalFacts.length, 1);
  assert.equal(goalFacts[0].value, '想被叫阿林');
  assert.equal(activeFacts.filter((fact) => fact.category === 'identity').length, 1);
});

test('应用抽取：update 与 remove', () => {
  const now1 = '2026-01-01T00:00:00.000Z';
  const now2 = '2026-01-02T00:00:00.000Z';
  const now3 = '2026-01-03T00:00:00.000Z';

  const first = applyMemoryExtraction({
    memory: createDefaultMemory(),
    parsed: {
      facts: [
        factPayload({ category: 'identity', key: '称呼', value: '小林', sourceMessageIds: ['msg_1'] }),
        factPayload({ category: 'preference', key: '饮料', value: '奶茶', sourceMessageIds: ['msg_1'] }),
        factPayload({
          category: 'preference',
          key: '颜色',
          value: '蓝色',
          detail: '很喜欢',
          sourceMessageIds: ['msg_1'],
        }),
        factPayload({ category: 'goal', key: '目标', value: '考过考试', sourceMessageIds: ['msg_1'] }),
      ],
      summary: '',
    },
    windowIds: ['msg_1'],
    lastProcessedMessageId: 'msg_1',
    now: now1,
  });
  const byKey = (memory, key) => memory.facts.find((fact) => fact.key === key);
  const nameFact = byKey(first, '称呼');
  const drinkFact = byKey(first, '饮料');
  const colorFact = byKey(first, '颜色');
  const goalFact = byKey(first, '目标');
  assert.equal(first.facts.length, 4);

  const second = applyMemoryExtraction({
    memory: first,
    parsed: {
      facts: [
        // 冲突更新：称呼 小林 → 阿林，旧事实 superseded
        factPayload({
          op: 'update',
          targetId: nameFact.id,
          category: 'identity',
          key: '称呼',
          value: '阿林',
          detail: '玩家更正了称呼',
          confidence: 0.95,
          sourceMessageIds: ['msg_2'],
        }),
        // 目标已失效 → 降级为 add
        factPayload({
          op: 'update',
          targetId: nameFact.id,
          category: 'preference',
          key: '爱好',
          value: '画画',
          sourceMessageIds: ['msg_2'],
        }),
        // 目标不存在 → 降级为 add；与已有 goal/目标 值不同 → 旧目标被替换
        factPayload({
          op: 'update',
          targetId: 'mem_missing',
          category: 'goal',
          key: '目标',
          value: '学画画',
          sourceMessageIds: ['msg_2'],
        }),
        // 同值更新：更新 detail / confidence / 合并来源
        factPayload({
          op: 'update',
          targetId: drinkFact.id,
          category: 'preference',
          key: '饮料',
          value: '奶茶',
          detail: '喜欢少糖',
          confidence: 0.99,
          sourceMessageIds: ['msg_2'],
        }),
        // 同值更新但 detail 为空：保留原 detail
        factPayload({
          op: 'update',
          targetId: colorFact.id,
          category: 'preference',
          key: '颜色',
          value: '蓝色',
          detail: '',
          confidence: 0.9,
          sourceMessageIds: ['msg_2'],
        }),
        // remove 来源不在窗口 → 丢弃
        factPayload({ op: 'remove', targetId: colorFact.id, sourceMessageIds: ['msg_1'] }),
        // remove 目标不存在 → 丢弃
        factPayload({ op: 'remove', targetId: 'mem_missing', sourceMessageIds: ['msg_2'] }),
      ],
      summary: '',
    },
    windowIds: ['msg_2'],
    lastProcessedMessageId: 'msg_2',
    now: now2,
  });

  const oldName = second.facts.find((fact) => fact.id === nameFact.id);
  assert.equal(oldName.status, 'superseded');
  assert.equal(oldName.updatedAt, now2);
  const newName = second.facts.find((fact) => fact.id === oldName.supersededBy);
  assert.equal(newName.status, 'active');
  assert.equal(newName.value, '阿林');
  assert.equal(newName.detail, '玩家更正了称呼');
  assert.equal(newName.confidence, 0.95);
  assert.deepEqual(newName.sourceMessageIds, ['msg_2']);

  const hobby = byKey(second, '爱好');
  assert.equal(hobby.status, 'active');
  assert.equal(hobby.value, '画画');

  const oldGoal = second.facts.find((fact) => fact.id === goalFact.id);
  assert.equal(oldGoal.status, 'superseded');
  const newGoal = second.facts.find((fact) => fact.id === oldGoal.supersededBy);
  assert.equal(newGoal.value, '学画画');
  assert.equal(newGoal.status, 'active');

  const drink = second.facts.find((fact) => fact.id === drinkFact.id);
  assert.equal(drink.status, 'active');
  assert.equal(drink.detail, '喜欢少糖');
  assert.equal(drink.confidence, 0.99);
  assert.deepEqual(drink.sourceMessageIds, ['msg_1', 'msg_2']);
  assert.equal(drink.updatedAt, now2);

  const color = second.facts.find((fact) => fact.id === colorFact.id);
  assert.equal(color.status, 'active');
  assert.equal(color.detail, '很喜欢');
  assert.deepEqual(color.sourceMessageIds, ['msg_1', 'msg_2']);

  // remove：来源在窗口内 → forgotten，且不再进入提示
  const third = applyMemoryExtraction({
    memory: second,
    parsed: {
      facts: [factPayload({ op: 'remove', targetId: drinkFact.id, sourceMessageIds: ['msg_3'] })],
      summary: '',
    },
    windowIds: ['msg_3'],
    lastProcessedMessageId: 'msg_3',
    now: now3,
  });
  const removedDrink = third.facts.find((fact) => fact.id === drinkFact.id);
  assert.equal(removedDrink.status, 'forgotten');
  assert.equal(removedDrink.updatedAt, now3);
  const section = renderMemorySection(third, { now: Date.parse(now3) });
  assert.ok(!section.includes('饮料'));
});

test('应用抽取：超过 active 上限时按优先级与置信度淘汰', () => {
  const tOld = '2026-01-01T00:00:00.000Z';
  const tNew = '2026-01-02T00:00:00.000Z';
  const now = '2026-01-03T00:00:00.000Z';

  // 40 条 active：1 boundary + 1 identity + 38 preference；其中一条 preference 置信度最低且最旧
  const facts = [
    storedFact({ category: 'boundary', key: '边界', value: '不提家人', confidence: 0.8, updatedAt: tOld }),
    storedFact({ category: 'identity', key: '称呼', value: '小林', confidence: 0.8, updatedAt: tOld }),
  ];
  for (let index = 0; index < 38; index += 1) {
    facts.push(
      storedFact({
        category: 'preference',
        key: `喜好${index}`,
        value: `喜欢的东西${index}`,
        confidence: index === 0 ? 0.5 : 0.9,
        updatedAt: index === 0 ? tOld : tNew,
      }),
    );
  }
  const base = { ...createDefaultMemory(), facts };
  const result = applyMemoryExtraction({
    memory: base,
    parsed: {
      facts: [
        factPayload({
          category: 'preference',
          key: '新喜好',
          value: '雨天',
          confidence: 0.9,
          sourceMessageIds: ['msg_1'],
        }),
      ],
      summary: '',
    },
    windowIds: ['msg_1'],
    now,
  });
  const active = result.facts.filter((fact) => fact.status === 'active');
  assert.equal(active.length, LIMITS.MAX_MEMORY_ACTIVE_FACTS);
  assert.equal(active.length, 40);
  const evicted = result.facts.find((fact) => fact.key === '喜好0');
  assert.equal(evicted.status, 'forgotten');
  assert.equal(evicted.updatedAt, now);
  assert.ok(active.some((fact) => fact.category === 'boundary'));
  assert.ok(active.some((fact) => fact.category === 'identity'));
  assert.ok(active.some((fact) => fact.key === '新喜好'));

  // 同优先级、同置信度时淘汰更旧的一条
  const tieBase = {
    ...createDefaultMemory(),
    facts: [
      storedFact({ category: 'preference', key: '旧', value: 'A', confidence: 0.9, updatedAt: tOld }),
      storedFact({ category: 'preference', key: '新', value: 'B', confidence: 0.9, updatedAt: tNew }),
    ],
  };
  const tieResult = applyMemoryExtraction({
    memory: tieBase,
    parsed: {
      facts: [
        factPayload({
          category: 'preference',
          key: '最新',
          value: 'C',
          confidence: 0.9,
          sourceMessageIds: ['msg_1'],
        }),
      ],
      summary: '',
    },
    windowIds: ['msg_1'],
    now,
    maxFacts: 2,
  });
  const tieActive = tieResult.facts.filter((fact) => fact.status === 'active');
  assert.equal(tieActive.length, 2);
  assert.equal(tieResult.facts.find((fact) => fact.key === '旧').status, 'forgotten');
  assert.ok(tieActive.some((fact) => fact.key === '新'));
  assert.ok(tieActive.some((fact) => fact.key === '最新'));

  // 总事实数上限只清理最旧的非 active 事实，不触碰 active
  const totalBase = {
    ...createDefaultMemory(),
    facts: [
      storedFact({ category: 'identity', key: '保留', value: 'A', status: 'active', updatedAt: tNew }),
      storedFact({ category: 'identity', key: '旧遗忘', value: 'B', status: 'forgotten', updatedAt: tOld }),
      storedFact({ category: 'identity', key: '新遗忘', value: 'C', status: 'forgotten', updatedAt: tNew }),
    ],
  };
  const totalResult = applyMemoryExtraction({
    memory: totalBase,
    parsed: {
      facts: [factPayload({ category: 'preference', key: '新增', value: 'D', sourceMessageIds: ['msg_1'] })],
      summary: '',
    },
    windowIds: ['msg_1'],
    now,
    maxFacts: 40,
    maxTotalFacts: 2,
  });
  assert.equal(totalResult.facts.length, 2);
  assert.ok(totalResult.facts.some((fact) => fact.key === '保留' && fact.status === 'active'));
  assert.ok(totalResult.facts.some((fact) => fact.key === '新增' && fact.status === 'active'));
  assert.ok(!totalResult.facts.some((fact) => fact.key === '旧遗忘'));
  assert.ok(!totalResult.facts.some((fact) => fact.key === '新遗忘'));
});

test('应用抽取：摘要更新、保留与截断', () => {
  const base = { ...createDefaultMemory(), summary: '旧摘要。' };
  const run = (summary, overrides = {}) =>
    applyMemoryExtraction({
      memory: base,
      parsed: { facts: [], summary },
      windowIds: [],
      now: '2026-02-01T00:00:00.000Z',
      ...overrides,
    });

  assert.equal(run('').summary, '旧摘要。');
  assert.equal(run('   \n  ').summary, '旧摘要。');
  assert.equal(run('玩家的密码是 hunter2').summary, '旧摘要。');
  assert.equal(run('新摘要。').summary, '新摘要。');

  const long = '这是一句用来测试摘要截断的句子。'.repeat(45);
  const truncated = run(long).summary;
  assert.ok(truncated.length <= LIMITS.MAX_MEMORY_SUMMARY_LENGTH);
  assert.ok(truncated.endsWith('。'));
  assert.equal(truncated.length % 16, 0);

  const custom = run('这是一句用来测试摘要截断的句子。'.repeat(10), { summaryMaxChars: 50 }).summary;
  assert.ok(custom.length <= 50);
  assert.ok(custom.endsWith('。'));
});

test('渲染记忆段：优先级、置信度阈值、预算与开关', () => {
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  const memory = {
    summary: '玩家叫小林，喜欢雨天。',
    facts: [
      storedFact({
        category: 'preference',
        key: '喜欢的天气',
        value: '雨天',
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
      storedFact({
        category: 'identity',
        key: '称呼',
        value: '小林',
        detail: '希望被这样称呼',
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
      storedFact({
        category: 'boundary',
        key: '不要提起',
        value: '家人',
        confidence: 0.8,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
      storedFact({
        category: 'goal',
        key: '低置信度',
        value: '也许想学吉他',
        confidence: 0.3,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
      storedFact({
        category: 'identity',
        key: '旧称呼',
        value: '小李',
        status: 'superseded',
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
      storedFact({
        category: 'identity',
        key: '已忘记',
        value: '秘密',
        status: 'forgotten',
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
    ],
  };

  const section = renderMemorySection(memory, { now });
  assert.ok(section.startsWith('【关于玩家的长期记忆】'));
  assert.ok(section.length <= LIMITS.MEMORY_PROMPT_BUDGET);
  assert.ok(section.includes('较早的经过：玩家叫小林，喜欢雨天。'));
  assert.ok(section.includes('- 称呼：小林（希望被这样称呼）'));
  assert.ok(section.includes('- 不要提起：家人'));
  assert.ok(section.includes('- 喜欢的天气：雨天'));
  assert.ok(!section.includes('低置信度'));
  assert.ok(!section.includes('小李'));
  assert.ok(!section.includes('已忘记'));
  assert.ok(section.includes('以当前说法为准'));
  // boundary / identity 排在 preference 之前
  assert.ok(section.indexOf('- 不要提起：家人') < section.indexOf('- 称呼：小林'));
  assert.ok(section.indexOf('- 称呼：小林') < section.indexOf('- 喜欢的天气：雨天'));

  // 空记忆与开关
  assert.equal(renderMemorySection(createDefaultMemory(), { now }), '');
  assert.equal(renderMemorySection(null, { now }), '');
  assert.equal(renderMemorySection(memory, { now, enabled: false }), '');

  // 提高置信度阈值：0.9 的事实仍保留，0.8 的 boundary 被过滤，摘要仍保留
  const strict = renderMemorySection(memory, { now, minConfidence: 0.95 });
  assert.ok(strict.includes('较早的经过：'));
  assert.ok(!strict.includes('- 称呼：小林'));
  assert.ok(!strict.includes('- 不要提起：家人'));

  // 预算限制：超出时截断且总长不超过 budget
  const manyFacts = {
    summary: '',
    facts: Array.from({ length: 30 }, (_, index) =>
      storedFact({
        category: 'preference',
        key: `喜好${index}`,
        value: '喜欢的东西'.repeat(6),
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
    ),
  };
  const budget = 300;
  const limited = renderMemorySection(manyFacts, { now, budget });
  assert.ok(limited.length <= budget);
  assert.ok(limited.startsWith('【关于玩家的长期记忆】'));
  assert.ok(limited.includes('- 喜好0：'));
  const lineCount = limited.split('\n').filter((line) => line.startsWith('- ')).length;
  assert.ok(lineCount > 0 && lineCount < 30);

  // 摘要行最多 400 字（MEMORY_SUMMARY_PROMPT_BUDGET）
  const longSummaryMemory = {
    summary: '长'.repeat(500),
    facts: [
      storedFact({
        category: 'identity',
        key: '称呼',
        value: '小林',
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
    ],
  };
  const longSection = renderMemorySection(longSummaryMemory, { now });
  const summaryLine = longSection.split('\n').find((line) => line.startsWith('较早的经过：'));
  assert.ok(summaryLine);
  assert.ok(summaryLine.length - '较早的经过：'.length <= LIMITS.MEMORY_SUMMARY_PROMPT_BUDGET);
  assert.ok(longSection.length <= LIMITS.MEMORY_PROMPT_BUDGET);
  assert.ok(longSection.includes('- 称呼：小林'));
});

test('系统提示组装：人设 → 记忆段 → 剧情段 → 规则', () => {
  const character = getCharacter('zhixia');
  const story = createDefaultStory('zhixia');
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  const memory = {
    summary: '玩家叫小林。',
    facts: [
      storedFact({
        category: 'identity',
        key: '称呼',
        value: '小林',
        detail: '希望被这样称呼',
        confidence: 0.9,
        updatedAt: '2026-05-30T00:00:00.000Z',
      }),
    ],
  };

  const prompt = buildSystemPrompt({ character, memory, story, now });
  assert.ok(prompt.startsWith(character.systemPrompt));
  const memoryIndex = prompt.indexOf('【关于玩家的长期记忆】');
  const storyIndex = prompt.indexOf('【当前剧情】');
  assert.ok(memoryIndex > 0);
  assert.ok(storyIndex > memoryIndex);
  assert.ok(prompt.includes('- 称呼：小林（希望被这样称呼）'));
  assert.ok(prompt.includes('【输出要求】'));
  assert.ok(prompt.indexOf('【输出要求】') > storyIndex);

  // 空记忆：不出现记忆段
  const noMemory = buildSystemPrompt({ character, memory: createDefaultMemory(), story, now });
  assert.ok(!noMemory.includes('【关于玩家的长期记忆】'));

  // 关闭开关：不出现记忆段
  const disabled = buildSystemPrompt({
    character,
    memory,
    story,
    now,
    memoryOptions: { enabled: false },
  });
  assert.ok(!disabled.includes('【关于玩家的长期记忆】'));

  // 提高阈值：事实被过滤，摘要保留
  const strict = buildSystemPrompt({
    character,
    memory,
    story,
    now,
    memoryOptions: { minConfidence: 0.95 },
  });
  assert.ok(strict.includes('【关于玩家的长期记忆】'));
  assert.ok(!strict.includes('- 称呼：小林'));

  // buildPrompt：包含记忆段，历史不含问候语
  const session = {
    characterId: 'zhixia',
    story,
    memory,
    messages: [
      { id: 'msg_greeting', role: 'assistant', kind: 'greeting', content: '你来啦' },
      { id: 'msg_1', role: 'user', kind: 'normal', content: '叫我小林' },
      { id: 'msg_2', role: 'assistant', kind: 'normal', content: '好的，小林。' },
      { id: 'msg_3', role: 'user', kind: 'normal', content: '今天下雨了' },
    ],
  };
  const built = buildPrompt({
    character,
    session,
    currentMessageId: 'msg_3',
    now,
    memoryOptions: { enabled: true, budget: 800, minConfidence: 0.6 },
  });
  assert.ok(built.systemPrompt.includes('【关于玩家的长期记忆】'));
  assert.ok(built.systemPrompt.includes('- 称呼：小林'));
  assert.equal(built.message, '今天下雨了');
  assert.ok(built.history.every((message) => message.content !== '你来啦'));
  assert.ok(built.history.every((message) => message.content !== '今天下雨了'));
});

// ---------------------------------------------------------------------------
// 服务级测试：原子性、归档前抽取超时
// ---------------------------------------------------------------------------

test('落库失败时整次抽取不生效（原子性）', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app, store } = createHarness({ llm, config: { memoryEnabled: false } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '叫我小林',
    clientMessageId: 'c-1',
  });

  const flag = { fail: false };
  const wrapperStore = {
    ...store,
    async writeSession(targetPlayerId, session) {
      if (flag.fail) throw new Error('disk full');
      return store.writeSession(targetPlayerId, session);
    },
  };
  const service = createMemoryService({
    llmClient: llm,
    store: wrapperStore,
    config: makeConfig(),
    logger: silentLogger,
  });

  flag.fail = true;
  await assert.rejects(
    service.extractNow(playerId, sessionId),
    (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.status, 502);
      assert.equal(error.code, 'MEMORY_EXTRACT_FAILED');
      return true;
    },
  );

  const raw = await store.readSession(playerId, sessionId);
  assert.deepEqual(raw.memory.facts, []);
  assert.equal(raw.memory.summary, '');
  assert.equal(raw.memory.lastExtractedMessageId, null);
  assert.equal(raw.memory.lastExtractedAt, null);
  assert.equal(raw.memory.turnsSinceExtraction, 1);
  assert.equal(raw.memory.consecutiveFailures, 0);
});

test('归档前抽取超时：静默跳过，不重置计数', async () => {
  const llm = createFakeLlm({ hang: true });
  const { app, store } = createHarness({ llm, config: { memoryEnabled: false } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '消息1',
    clientMessageId: 'c-1',
  });

  const service = createMemoryService({
    llmClient: llm,
    store,
    config: makeConfig(),
    logger: silentLogger,
  });

  const started = Date.now();
  const result = await service.flushBeforeArchive(playerId, sessionId, { timeoutMs: 40 });
  const elapsed = Date.now() - started;
  assert.equal(result, null);
  assert.ok(elapsed >= 30, `elapsed=${elapsed}ms`);
  assert.ok(elapsed < 2000, `elapsed=${elapsed}ms`);
  assert.equal(llm.extractionCalls.length, 1);

  await sleep(20);
  const raw = await store.readSession(playerId, sessionId);
  assert.equal(raw.memory.consecutiveFailures, 1);
  assert.deepEqual(raw.memory.facts, []);
  assert.equal(raw.memory.turnsSinceExtraction, 1);
  assert.equal(raw.memory.lastExtractedMessageId, null);
});

// ---------------------------------------------------------------------------
// API 测试
// ---------------------------------------------------------------------------

test('GET 记忆：新会话返回空结构与上限；校验会话 ID 与归属', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  const fresh = await getMemory(app, playerId, sessionId);
  assert.equal(fresh.status, 200);
  assert.deepEqual(fresh.body, {
    summary: '',
    facts: [],
    lastExtractedAt: null,
    turnsSinceExtraction: 0,
    limits: { maxFacts: 40, promptBudgetChars: 800 },
  });

  const invalid = await getMemory(app, playerId, 'not-a-session');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'INVALID_SESSION_ID');

  const missing = await getMemory(app, playerId, `ses_${crypto.randomUUID()}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'SESSION_NOT_FOUND');
});

test('手动抽取：同步返回最新记忆，并注入下一轮系统提示', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            detail: '希望被这样称呼',
            confidence: 0.9,
            sourceMessageIds: [ids[0], 'msg_outside'],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  const firstChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '叫我小林就好',
    clientMessageId: 'c-1',
  });
  assert.equal(firstChat.status, 200);
  assert.equal(llm.extractionCalls.length, 0); // 第 1 轮不触发自动抽取

  const extracted = await extractMemory(app, playerId, sessionId);
  assert.equal(extracted.status, 200);
  assert.equal(extracted.body.summary, '玩家叫小林。');
  assert.equal(extracted.body.facts.length, 1);
  const fact = extracted.body.facts[0];
  assert.match(fact.id, /^mem_[a-z0-9-]{8,64}$/);
  assert.equal(fact.category, 'identity');
  assert.equal(fact.key, '称呼');
  assert.equal(fact.value, '小林');
  assert.equal(fact.detail, '希望被这样称呼');
  assert.equal(fact.confidence, 0.9);
  assert.equal(fact.sourceMessageIds.length, 1);
  assert.ok(fact.updatedAt);
  assert.equal(extracted.body.turnsSinceExtraction, 0);
  assert.ok(extracted.body.lastExtractedAt);
  assert.deepEqual(extracted.body.limits, { maxFacts: 40, promptBudgetChars: 800 });

  assert.equal(llm.extractionCalls.length, 1);
  const extractionPrompt = llm.extractionCalls[0].messages[1].content;
  assert.ok(extractionPrompt.includes('【已有记忆】\n摘要：（无）\n事实：\n（无）\n\n【新增对话】\n'));
  assert.ok(extractionPrompt.includes('玩家：叫我小林就好'));
  assert.ok(extractionPrompt.includes('林知夏：'));
  assert.ok(!extractionPrompt.includes('你来啦')); // 问候语不进入抽取窗口
  assert.equal(llm.extractionCalls[0].options.model, 'gpt-4o-mini');
  assert.equal(llm.extractionCalls[0].options.temperature, 0);
  assert.equal(llm.extractionCalls[0].options.maxTokens, 1200);
  assert.equal(llm.extractionCalls[0].options.hasSignal, true);

  const raw = await store.readSession(playerId, sessionId);
  assert.equal(raw.memory.facts[0].sourceMessageIds.length, 1); // 窗口外 ID 被过滤
  assert.ok(raw.memory.facts[0].sourceMessageIds[0].startsWith('msg_'));

  const secondChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '今天下雨了',
    clientMessageId: 'c-2',
  });
  assert.equal(secondChat.status, 200);
  const systemPrompt = llm.chatCalls[1][0].content;
  assert.ok(systemPrompt.includes('【关于玩家的长期记忆】'));
  assert.ok(systemPrompt.includes('较早的经过：玩家叫小林。'));
  assert.ok(systemPrompt.includes('- 称呼：小林（希望被这样称呼）'));
  assert.ok(systemPrompt.includes('以当前说法为准'));
  assert.ok(
    systemPrompt.indexOf('【关于玩家的长期记忆】') < systemPrompt.indexOf('【当前剧情】'),
  );
});

test('忘记单条事实：返回 204，下次提示不再包含', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'preference',
            key: '喜欢的天气',
            value: '雨天',
            confidence: 0.9,
            sourceMessageIds: [ids[0]],
          }),
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            confidence: 0.9,
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家分享了个人信息。',
      });
    },
  });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '我喜欢雨天，叫我小林',
    clientMessageId: 'c-1',
  });

  const extracted = await extractMemory(app, playerId, sessionId);
  assert.equal(extracted.status, 200);
  // 按分类优先级排序：identity 在 preference 之前
  assert.deepEqual(
    extracted.body.facts.map((fact) => fact.category),
    ['identity', 'preference'],
  );
  const nameFact = extracted.body.facts.find((fact) => fact.key === '称呼');
  const weatherFact = extracted.body.facts.find((fact) => fact.key === '喜欢的天气');

  const deleted = await deleteFact(app, playerId, sessionId, nameFact.id);
  assert.equal(deleted.status, 204);
  const afterDelete = await getMemory(app, playerId, sessionId);
  assert.deepEqual(
    afterDelete.body.facts.map((fact) => fact.id),
    [weatherFact.id],
  );
  assert.equal(afterDelete.body.summary, '玩家分享了个人信息。');

  const raw = await store.readSession(playerId, sessionId);
  assert.equal(raw.memory.facts.find((fact) => fact.id === nameFact.id).status, 'forgotten');

  const secondChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '今天好热',
    clientMessageId: 'c-2',
  });
  assert.equal(secondChat.status, 200);
  const systemPrompt = llm.chatCalls[1][0].content;
  assert.ok(systemPrompt.includes('- 喜欢的天气：雨天'));
  assert.ok(!systemPrompt.includes('称呼：小林'));

  // 重复删除或非法 ID → 404
  const again = await deleteFact(app, playerId, sessionId, nameFact.id);
  assert.equal(again.status, 404);
  assert.equal(again.body.error.code, 'MEMORY_FACT_NOT_FOUND');
  const invalid = await deleteFact(app, playerId, sessionId, 'not-a-fact-id');
  assert.equal(invalid.status, 404);
  assert.equal(invalid.body.error.code, 'MEMORY_FACT_NOT_FOUND');
});

test('清空记忆：事实与摘要清空，抽取游标重置', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            confidence: 0.9,
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '消息1',
    clientMessageId: 'c-1',
  });
  const extracted = await extractMemory(app, playerId, sessionId);
  assert.equal(extracted.status, 200);
  assert.equal(extracted.body.facts.length, 1);

  const cleared = await clearMemory(app, playerId, sessionId);
  assert.equal(cleared.status, 204);
  const afterClear = await getMemory(app, playerId, sessionId);
  assert.equal(afterClear.status, 200);
  assert.equal(afterClear.body.summary, '');
  assert.deepEqual(afterClear.body.facts, []);
  assert.ok(afterClear.body.lastExtractedAt); // 上次抽取时间保留
  const raw = await store.readSession(playerId, sessionId);
  assert.equal(raw.memory.lastExtractedMessageId, null);

  // 清空后下一轮提示不再包含记忆段
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '消息2',
    clientMessageId: 'c-2',
  });
  const promptAfterClear = llm.chatCalls[1][0].content;
  assert.ok(!promptAfterClear.includes('【关于玩家的长期记忆】'));
  assert.ok(!promptAfterClear.includes('称呼：小林'));

  // 游标已重置：再次抽取时窗口从第一条用户消息开始
  const reExtracted = await extractMemory(app, playerId, sessionId);
  assert.equal(reExtracted.status, 200);
  assert.equal(llm.extractionCalls.length, 2);
  const secondExtractionPrompt = llm.extractionCalls[1].messages[1].content;
  assert.ok(secondExtractionPrompt.includes('玩家：消息1'));
  assert.ok(secondExtractionPrompt.includes('玩家：消息2'));
});

test('跨玩家隔离：不能读取或修改他人的记忆', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app } = createHarness({ llm });
  const playerA = newPlayerId();
  const playerB = newPlayerId();
  const createdA = await createSession(app, playerA, { characterId: 'zhixia' });
  const sessionA = createdA.body.id;
  await chat(app, playerA, {
    characterId: 'zhixia',
    sessionId: sessionA,
    message: '叫我小林',
    clientMessageId: 'c-1',
  });
  const extracted = await extractMemory(app, playerA, sessionA);
  assert.equal(extracted.status, 200);
  const factId = extracted.body.facts[0].id;

  const responses = [
    await getMemory(app, playerB, sessionA),
    await deleteFact(app, playerB, sessionA, factId),
    await clearMemory(app, playerB, sessionA),
    await extractMemory(app, playerB, sessionA),
  ];
  for (const res of responses) {
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'SESSION_NOT_FOUND');
  }

  // 玩家 B 自己的会话记忆为空，玩家 A 的记忆未受影响
  const createdB = await createSession(app, playerB, { characterId: 'zhixia' });
  const memoryB = await getMemory(app, playerB, createdB.body.id);
  assert.equal(memoryB.status, 200);
  assert.deepEqual(memoryB.body.facts, []);
  const memoryA = await getMemory(app, playerA, sessionA);
  assert.equal(memoryA.body.facts.length, 1);
  assert.equal(memoryA.body.facts[0].value, '小林');
});

test('手动抽取限流：每会话每分钟 3 次，按会话独立计数', async () => {
  const llm = createFakeLlm({
    extraction: () => extractionJson({ facts: [], summary: '' }),
  });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '你好',
    clientMessageId: 'c-1',
  });

  for (let index = 0; index < 3; index += 1) {
    const res = await extractMemory(app, playerId, sessionId);
    assert.equal(res.status, 200);
  }
  const limited = await extractMemory(app, playerId, sessionId);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.success, false);
  assert.equal(limited.body.error.code, 'MEMORY_EXTRACT_RATE_LIMITED');
  assert.equal(limited.body.error.retryable, true);
  assert.ok(limited.body.error.message.includes('频繁'));
  assert.ok(limited.headers['retry-after']);
  // 第一次抽取后游标已推进到窗口末尾，后续抽取没有新消息，不再调用模型
  assert.equal(llm.extractionCalls.length, 1);

  // 同一玩家的另一个会话不受影响（重置游标以真正触发模型调用）
  const original = await store.readSession(playerId, sessionId);
  const otherSessionId = `ses_${crypto.randomUUID()}`;
  await store.writeSession(playerId, {
    ...original,
    id: otherSessionId,
    memory: { ...original.memory, lastExtractedMessageId: null },
  });
  const other = await extractMemory(app, playerId, otherSessionId);
  assert.equal(other.status, 200);
  assert.equal(llm.extractionCalls.length, 2);
});

test('手动抽取：已结束会话返回 409 SESSION_ENDED，已归档返回 409 SESSION_ARCHIVED', async () => {
  const llm = createFakeLlm({
    extraction: () => extractionJson({ facts: [], summary: '' }),
  });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  const raw = await store.readSession(playerId, sessionId);
  raw.status = 'ended';
  await store.writeSession(playerId, raw);

  const endedRes = await extractMemory(app, playerId, sessionId);
  assert.equal(endedRes.status, 409);
  assert.equal(endedRes.body.error.code, 'SESSION_ENDED');
  assert.ok(endedRes.body.error.message.includes('后日谈'));
  assert.equal(llm.extractionCalls.length, 0);
  // 已结束会话仍可读取记忆
  const endedMemory = await getMemory(app, playerId, sessionId);
  assert.equal(endedMemory.status, 200);

  // 已归档会话
  const second = await createSession(app, playerId, { characterId: 'baiye' });
  const archivedSessionId = second.body.id;
  const archived = await patchSession(app, playerId, archivedSessionId, { status: 'archived' });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.status, 'archived');
  const archivedRes = await extractMemory(app, playerId, archivedSessionId);
  assert.equal(archivedRes.status, 409);
  assert.equal(archivedRes.body.error.code, 'SESSION_ARCHIVED');
  assert.equal(llm.extractionCalls.length, 0);
});

test('手动抽取超时：返回 504 MEMORY_TIMEOUT，保留计数与对话能力', async () => {
  const llm = createFakeLlm({ hang: true });
  const { app, store } = createHarness({ llm, config: { memoryExtractTimeoutMs: 50 } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '消息1',
    clientMessageId: 'c-1',
  });

  const res = await extractMemory(app, playerId, sessionId);
  assert.equal(res.status, 504);
  assert.equal(res.body.error.code, 'MEMORY_TIMEOUT');
  assert.equal(res.body.error.retryable, true);
  assert.equal(llm.extractionCalls.length, 1);

  const raw = await store.readSession(playerId, sessionId);
  assert.equal(raw.status, 'active');
  assert.equal(raw.memory.turnsSinceExtraction, 1);
  assert.equal(raw.memory.consecutiveFailures, 1);
  assert.equal(raw.memory.lastExtractedAt, null);

  await sleep(20);
  const nextChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '消息2',
    clientMessageId: 'c-2',
  });
  assert.equal(nextChat.status, 200);
});

test('自动抽取不阻塞对话：抽取进行中仍可正常回复', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
    extractionDelay: 300,
  });
  const { app } = createHarness({ llm, config: { memoryExtractEveryTurns: 1 } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  const firstChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '叫我小林',
    clientMessageId: 'c-1',
  });
  assert.equal(firstChat.status, 200);
  // 第一轮回复后自动抽取在后台进行中
  await waitFor(() => llm.extractionCalls.length === 1);

  const started = Date.now();
  const secondChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '还在吗',
    clientMessageId: 'c-2',
  });
  const elapsed = Date.now() - started;
  assert.equal(secondChat.status, 200);
  assert.ok(elapsed < 250, `chat elapsed=${elapsed}ms`);

  await waitFor(async () => {
    const memory = await getMemory(app, playerId, sessionId);
    return memory.body.facts.length === 1;
  });
});

test('同一会话同时触发多次抽取时复用同一个任务', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
    extractionDelay: 150,
  });
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '叫我小林',
    clientMessageId: 'c-1',
  });

  const first = extractMemory(app, playerId, sessionId).then((res) => res);
  await sleep(30);
  const second = extractMemory(app, playerId, sessionId).then((res) => res);
  const [firstRes, secondRes] = await Promise.all([first, second]);
  assert.equal(firstRes.status, 200);
  assert.equal(secondRes.status, 200);
  assert.equal(llm.extractionCalls.length, 1);
  assert.equal(firstRes.body.facts.length, 1);
  assert.equal(secondRes.body.facts.length, 1);
  assert.equal(firstRes.body.facts[0].id, secondRes.body.facts[0].id);
});

test('存档与读档：记忆随快照保存与恢复', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;
  await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '叫我小林',
    clientMessageId: 'c-1',
  });
  const extracted = await extractMemory(app, playerId, sessionId);
  assert.equal(extracted.body.facts.length, 1);

  const saveRes = await as(request(app).post('/api/saves'), playerId).send({
    sessionId,
    name: '记忆存档',
  });
  assert.equal(saveRes.status, 201);
  const saveId = saveRes.body.id;
  assert.match(saveId, /^sav_/);

  const cleared = await clearMemory(app, playerId, sessionId);
  assert.equal(cleared.status, 204);
  assert.deepEqual((await getMemory(app, playerId, sessionId)).body.facts, []);

  const loaded = await as(request(app).post(`/api/saves/${saveId}/load`), playerId).send({
    mode: 'overwrite',
  });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.mode, 'overwrite');
  const restored = await getMemory(app, playerId, sessionId);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.summary, '玩家叫小林。');
  assert.equal(restored.body.facts.length, 1);
  assert.equal(restored.body.facts[0].key, '称呼');
  assert.equal(restored.body.facts[0].value, '小林');
});

// ---------------------------------------------------------------------------
// 集成测试：自动触发、失败重试、流式触发、归档前抽取、开关
// ---------------------------------------------------------------------------

test('集成：每 4 轮自动抽取，成功后计数清零并注入第 5 轮提示', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            detail: '希望被这样称呼',
            confidence: 0.9,
            sourceMessageIds: [ids[0], 'msg_outside_window'],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  for (let turn = 1; turn <= 4; turn += 1) {
    const res = await chat(app, playerId, {
      characterId: 'zhixia',
      sessionId,
      message: `消息${turn}`,
      clientMessageId: `c-${turn}`,
    });
    assert.equal(res.status, 200);
    if (turn < 4) {
      await sleep(20);
      assert.equal(llm.extractionCalls.length, 0);
    }
  }

  await waitFor(async () => {
    const memory = await getMemory(app, playerId, sessionId);
    return memory.body.facts.length === 1;
  });

  assert.equal(llm.extractionCalls.length, 1);
  assert.equal(llm.chatCalls.length, 4);
  const extractionPrompt = llm.extractionCalls[0].messages[1].content;
  assert.ok(extractionPrompt.includes('【已有记忆】\n摘要：（无）\n事实：\n（无）\n\n【新增对话】\n'));
  assert.ok(extractionPrompt.includes('玩家：消息1'));
  assert.ok(extractionPrompt.includes('林知夏：'));
  assert.ok(!extractionPrompt.includes('你来啦'));
  assert.ok(!extractionPrompt.includes('消息5'));
  assert.equal(llm.extractionCalls[0].options.model, 'gpt-4o-mini');
  assert.equal(llm.extractionCalls[0].options.temperature, 0);
  assert.equal(llm.extractionCalls[0].options.maxTokens, 1200);
  assert.equal(llm.extractionCalls[0].options.hasSignal, true);

  const view = await getMemory(app, playerId, sessionId);
  assert.equal(view.body.summary, '玩家叫小林。');
  assert.equal(view.body.turnsSinceExtraction, 0);
  assert.ok(view.body.lastExtractedAt);
  assert.equal(view.body.facts.length, 1);
  const fact = view.body.facts[0];
  assert.match(fact.id, /^mem_[a-z0-9-]{8,64}$/);
  assert.equal(fact.category, 'identity');
  assert.equal(fact.key, '称呼');
  assert.equal(fact.value, '小林');
  assert.equal(fact.detail, '希望被这样称呼');
  assert.equal(fact.confidence, 0.9);
  // 窗口外的来源 ID 被过滤，只剩窗口内的一条
  assert.equal(fact.sourceMessageIds.length, 1);
  assert.ok(fact.sourceMessageIds[0].startsWith('msg_'));

  const raw = await store.readSession(playerId, sessionId);
  const messagesRes = await as(
    request(app).get(`/api/sessions/${sessionId}/messages`),
    playerId,
  );
  const allMessages = messagesRes.body.messages;
  assert.equal(raw.memory.lastExtractedMessageId, allMessages[allMessages.length - 1].id);
  assert.equal(raw.memory.consecutiveFailures, 0);

  // 第 5 轮：系统提示包含记忆段与冲突说明；本轮不触发新的抽取
  const fifth = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '消息5',
    clientMessageId: 'c-5',
  });
  assert.equal(fifth.status, 200);
  const systemPrompt = llm.chatCalls[4][0].content;
  assert.ok(systemPrompt.includes('【关于玩家的长期记忆】'));
  assert.ok(systemPrompt.includes('- 称呼：小林（希望被这样称呼）'));
  assert.ok(systemPrompt.includes('较早的经过：玩家叫小林。'));
  assert.ok(systemPrompt.includes('以当前说法为准'));

  await sleep(30);
  assert.equal(llm.extractionCalls.length, 1);
  const afterFifth = await getMemory(app, playerId, sessionId);
  assert.equal(afterFifth.body.turnsSinceExtraction, 1);
});

test('集成：抽取失败保留计数并在下一轮重试，连续 3 次降为 warn 且日志不含正文', async () => {
  const logger = createCaptureLogger();
  const llm = createFakeLlm({
    extraction: (messages, callIndex) => {
      if (callIndex === 1) {
        throw Object.assign(new Error('upstream secret: sk-test-secret boom'), { status: 500 });
      }
      if (callIndex === 2) return 'not json 机密内容';
      if (callIndex === 3) return '{"facts": "oops"}';
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
  });
  const { app, store } = createHarness({ llm, logger });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  const send = (turn) =>
    chat(app, playerId, {
      characterId: 'zhixia',
      sessionId,
      message: `消息${turn}`,
      clientMessageId: `c-${turn}`,
    });
  const readRaw = () => store.readSession(playerId, sessionId);
  const failureLogs = () =>
    logger.entries.filter((entry) => entry.args[0] === '[memory] extraction failed');

  // 第 4 轮：模型调用失败
  for (let turn = 1; turn <= 4; turn += 1) {
    assert.equal((await send(turn)).status, 200);
  }
  await waitFor(async () => (await readRaw()).memory.consecutiveFailures === 1);
  let raw = await readRaw();
  assert.equal(raw.memory.turnsSinceExtraction, 4);
  assert.equal(raw.memory.lastExtractedMessageId, null);
  assert.equal(raw.memory.lastExtractedAt, null);
  assert.deepEqual(raw.memory.facts, []);
  assert.equal(llm.extractionCalls.length, 1);
  assert.equal(failureLogs().length, 1);
  assert.equal(failureLogs()[0].level, 'error');
  assert.deepEqual(failureLogs()[0].args[1], {
    code: 'MEMORY_EXTRACT_FAILED',
    trigger: 'auto',
    consecutiveFailures: 1,
    kind: 'unknown',
    upstreamStatus: 500,
  });

  // 第 5 轮：解析失败（非 JSON）
  assert.equal((await send(5)).status, 200);
  await waitFor(async () => (await readRaw()).memory.consecutiveFailures === 2);
  raw = await readRaw();
  assert.equal(raw.memory.turnsSinceExtraction, 5);
  assert.equal(llm.extractionCalls.length, 2);
  assert.equal(failureLogs()[1].level, 'error');
  assert.deepEqual(failureLogs()[1].args[1], {
    code: 'MEMORY_PARSE_FAILED',
    trigger: 'auto',
    consecutiveFailures: 2,
  });
  // 失败后系统提示仍不含记忆段
  assert.ok(!llm.chatCalls[4][0].content.includes('【关于玩家的长期记忆】'));

  // 第 6 轮：形状不合法（facts 不是数组）
  assert.equal((await send(6)).status, 200);
  await waitFor(async () => (await readRaw()).memory.consecutiveFailures === 3);
  raw = await readRaw();
  assert.equal(raw.memory.turnsSinceExtraction, 6);
  assert.equal(llm.extractionCalls.length, 3);
  assert.equal(failureLogs()[2].level, 'warn');
  assert.deepEqual(failureLogs()[2].args[1], {
    code: 'MEMORY_PARSE_FAILED',
    trigger: 'auto',
    consecutiveFailures: 3,
  });

  // 第 7 轮：成功，计数清零
  assert.equal((await send(7)).status, 200);
  await waitFor(async () => {
    const latest = await readRaw();
    return latest.memory.facts.length === 1 && latest.memory.consecutiveFailures === 0;
  });
  raw = await readRaw();
  assert.equal(llm.extractionCalls.length, 4);
  assert.equal(raw.memory.summary, '玩家叫小林。');
  assert.equal(raw.memory.turnsSinceExtraction, 0);
  assert.equal(raw.memory.consecutiveFailures, 0);
  assert.ok(raw.memory.lastExtractedAt);
  assert.ok(raw.memory.lastExtractedMessageId);

  // 日志不包含上游错误正文、模型输出或对话内容
  const serialized = JSON.stringify(logger.entries);
  for (const secret of ['sk-test-secret', '机密内容', 'not json', '消息1', '消息7']) {
    assert.ok(!serialized.includes(secret), `log leaked: ${secret}`);
  }
});

test('集成：流式回复完成后同样触发自动抽取', async () => {
  const llm = createFakeLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return extractionJson({
        facts: [
          factPayload({
            category: 'identity',
            key: '称呼',
            value: '小林',
            sourceMessageIds: [ids[0]],
          }),
        ],
        summary: '玩家叫小林。',
      });
    },
    stream: async function* streamReply() {
      yield '流式';
      yield '回复';
    },
  });
  const { app } = createHarness({ llm, config: { memoryExtractEveryTurns: 1 } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  const res = await streamChat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '叫我小林',
    clientMessageId: 'c-1',
  });
  assert.equal(res.status, 200);
  assert.ok(res.text.includes('event: done'));

  await waitFor(() => llm.extractionCalls.length === 1);
  await waitFor(async () => {
    const memory = await getMemory(app, playerId, sessionId);
    return memory.body.facts.length === 1;
  });
  const view = await getMemory(app, playerId, sessionId);
  assert.equal(view.body.summary, '玩家叫小林。');
});

test('归档前尽力抽取：PATCH 归档与新建会话替换旧会话都会触发', async () => {
  const makeExtraction = () => (messages) => {
    const ids = parseWindowIds(messages);
    return extractionJson({
      facts: [
        factPayload({
          category: 'identity',
          key: '称呼',
          value: '小林',
          sourceMessageIds: [ids[0]],
        }),
      ],
      summary: '玩家叫小林。',
    });
  };

  // (a) PATCH 归档
  {
    const llm = createFakeLlm({ extraction: makeExtraction() });
    const { app, store } = createHarness({ llm });
    const playerId = newPlayerId();
    const created = await createSession(app, playerId, { characterId: 'zhixia' });
    const sessionId = created.body.id;
    await chat(app, playerId, {
      characterId: 'zhixia',
      sessionId,
      message: '叫我小林',
      clientMessageId: 'c-1',
    });
    assert.equal(llm.extractionCalls.length, 0); // 未达到自动抽取阈值

    const archived = await patchSession(app, playerId, sessionId, { status: 'archived' });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.status, 'archived');
    assert.equal(llm.extractionCalls.length, 1);
    assert.equal(llm.extractionCalls[0].options.timeoutMs, LIMITS.MEMORY_ARCHIVE_FLUSH_TIMEOUT_MS);

    const raw = await store.readSession(playerId, sessionId);
    assert.equal(raw.memory.facts.length, 1);
    assert.equal(raw.memory.facts[0].status, 'active');
    assert.ok(raw.memory.lastExtractedMessageId);
    const view = await getMemory(app, playerId, sessionId);
    assert.equal(view.status, 200);
    assert.equal(view.body.facts.length, 1);
  }

  // (b) 新建会话替换同角色的 active 会话
  {
    const llm = createFakeLlm({ extraction: makeExtraction() });
    const { app, store } = createHarness({ llm });
    const playerId = newPlayerId();
    const created = await createSession(app, playerId, { characterId: 'zhixia' });
    const sessionId = created.body.id;
    await chat(app, playerId, {
      characterId: 'zhixia',
      sessionId,
      message: '叫我小林',
      clientMessageId: 'c-1',
    });

    const next = await createSession(app, playerId, {
      characterId: 'zhixia',
      reuseActive: false,
    });
    assert.equal(next.status, 201);
    assert.notEqual(next.body.id, sessionId);
    assert.equal(llm.extractionCalls.length, 1);
    const raw = await store.readSession(playerId, sessionId);
    assert.equal(raw.status, 'archived');
    assert.equal(raw.memory.facts.length, 1);
    assert.ok(raw.memory.lastExtractedMessageId);
  }

  // (c) 抽取失败不影响归档
  {
    const llm = createFakeLlm({
      extraction: () => {
        throw Object.assign(new Error('upstream down'), { status: 500 });
      },
    });
    const { app, store } = createHarness({ llm });
    const playerId = newPlayerId();
    const created = await createSession(app, playerId, { characterId: 'zhixia' });
    const sessionId = created.body.id;
    await chat(app, playerId, {
      characterId: 'zhixia',
      sessionId,
      message: '叫我小林',
      clientMessageId: 'c-1',
    });

    const archived = await patchSession(app, playerId, sessionId, { status: 'archived' });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.status, 'archived');
    assert.equal(llm.extractionCalls.length, 1);
    const raw = await store.readSession(playerId, sessionId);
    assert.equal(raw.status, 'archived');
    assert.equal(raw.memory.consecutiveFailures, 1);
    assert.deepEqual(raw.memory.facts, []);
  }
});

test('关闭开关：不触发抽取、不注入记忆段，手动抽取不调用模型', async () => {
  const llm = createFakeLlm();
  const { app, store } = createHarness({ llm, config: { memoryEnabled: false } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId, { characterId: 'zhixia' });
  const sessionId = created.body.id;

  // 预先写入一条记忆，验证关闭开关后不会注入提示
  const raw = await store.readSession(playerId, sessionId);
  raw.memory.summary = '已有摘要。';
  raw.memory.facts = [
    storedFact({
      category: 'identity',
      key: '称呼',
      value: '测试标记甲',
      sourceMessageIds: [],
    }),
  ];
  await store.writeSession(playerId, raw);

  for (let turn = 1; turn <= 4; turn += 1) {
    const res = await chat(app, playerId, {
      characterId: 'zhixia',
      sessionId,
      message: `消息${turn}`,
      clientMessageId: `c-${turn}`,
    });
    assert.equal(res.status, 200);
  }
  await sleep(30);
  assert.equal(llm.extractionCalls.length, 0);
  assert.equal(llm.chatCalls.length, 4);
  const systemPrompt = llm.chatCalls[3][0].content;
  assert.ok(!systemPrompt.includes('【关于玩家的长期记忆】'));
  assert.ok(!systemPrompt.includes('测试标记甲'));
  assert.ok(!systemPrompt.includes('已有摘要'));

  const afterChats = await store.readSession(playerId, sessionId);
  assert.equal(afterChats.memory.turnsSinceExtraction, 4);

  // 手动抽取仍返回当前记忆，但不调用模型
  const view = await getMemory(app, playerId, sessionId);
  assert.equal(view.status, 200);
  assert.equal(view.body.facts.length, 1);
  const extracted = await extractMemory(app, playerId, sessionId);
  assert.equal(extracted.status, 200);
  assert.equal(llm.extractionCalls.length, 0);
  assert.equal(extracted.body.facts.length, 1);
  assert.equal(extracted.body.summary, '已有摘要。');
});
