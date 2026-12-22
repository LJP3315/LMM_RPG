import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { LIMITS } from '../src/config/limits.js';
import { AppError } from '../src/errors.js';
import { getCharacter } from '../src/characters/index.js';
import { getEnding, getAffinityBand } from '../src/story/metadata.js';
import {
  createDefaultMemory,
  createDefaultStats,
  createDefaultStory,
  createSession,
  computeStats,
} from '../src/services/sessionModel.js';
import { createAfterstoryService } from '../src/services/afterstoryService.js';
import {
  AFTERSTORY_RULES,
  AFTERSTORY_OUTPUT_RULES,
} from '../src/services/promptBuilder.js';
import { createMemoryPlayerStore } from '../src/storage/playerStore.js';
import {
  newMemoryFactId,
  newMessageId,
  shortPlayerId,
} from '../src/utils/ids.js';

/**
 * 后日谈端到端/服务测试（docs/04-afterstory.md §13）。
 * 覆盖：进入/读取/删除、对话流式与非流式、幂等重试、上限、并发与退出中止、
 * 记忆隔离、提示词隔离、TTL 清理与源会话级联删除。
 */

const silentLogger = { info() {}, warn() {}, error() {} };
const PLAYER_HEADER = 'X-Player-Id';
const DEFAULT_REPLY = '雨停之后，街角的风很轻。';
const RAIN_CLEAR = 'zhixia.ending.rain_clear';
const SEED_TIME = '2026-01-01T00:00:00.000Z';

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
    memoryEnabled: false,
    memoryExtractEveryTurns: 100,
    memoryManualRateLimitMax: 1000,
    memoryManualRateLimitWindowMs: 60000,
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
    typeof messages[0]?.content === 'string' &&
    messages[0].content.includes('剧情判定器')
  );
}

function parseWindowIds(messages) {
  const userPrompt = messages?.[1]?.content ?? '';
  const dialogue = userPrompt.split('【新增对话】')[1] ?? '';
  return [...dialogue.matchAll(/^\[(msg_[^\]]+)\]/gm)].map((match) => match[1]);
}

function extractionJson({ facts = [], summary = '' } = {}) {
  return JSON.stringify({ facts, summary });
}

function factPayload(overrides = {}) {
  return {
    op: 'add',
    targetId: null,
    category: 'preference',
    key: '下周六计划',
    value: '一起去旧书店',
    detail: '',
    confidence: 0.9,
    sourceMessageIds: [],
    ...overrides,
  };
}

function createFakeLlm({ reply = DEFAULT_REPLY, extraction = null } = {}) {
  const chatCalls = [];
  const judgeCalls = [];
  const extractionCalls = [];
  const llm = {
    chatCalls,
    judgeCalls,
    extractionCalls,
    isConfigured: () => true,
    async generateReply(messages, options = {}) {
      if (isExtractionRequest(messages)) {
        extractionCalls.push({
          messages: structuredClone(messages),
          options: { hasSignal: options.signal instanceof AbortSignal },
        });
        if (typeof extraction === 'function') {
          const result = extraction(messages, extractionCalls.length);
          if (result !== undefined) return result;
        }
        return extractionJson({ facts: [], summary: '' });
      }
      if (isStoryJudgeRequest(messages)) {
        judgeCalls.push(structuredClone(messages));
        return JSON.stringify({ events: [] });
      }
      chatCalls.push(structuredClone(messages));
      if (typeof reply === 'function') return reply(messages, chatCalls.length);
      return reply;
    },
    async *streamReply(messages, options = {}) {
      yield await llm.generateReply(messages, options);
    },
  };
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

function createSessionReq(app, playerId, body = { characterId: 'zhixia' }) {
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

function parseSse(text) {
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block && !block.startsWith(':'))
    .map((block) => {
      let event = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      }
      return { event, data: JSON.parse(dataLines.join('\n')) };
    });
}

function enterAfterstory(app, playerId, sessionId) {
  return as(request(app).post(`/api/sessions/${sessionId}/afterstory`), playerId).send({});
}

function getAfterstory(app, playerId, afterstoryId) {
  return as(request(app).get(`/api/afterstory/${afterstoryId}`), playerId);
}

function getAfterstoryMessages(app, playerId, afterstoryId, query = '') {
  return as(request(app).get(`/api/afterstory/${afterstoryId}/messages${query}`), playerId);
}

function deleteAfterstory(app, playerId, afterstoryId) {
  return as(request(app).delete(`/api/afterstory/${afterstoryId}`), playerId);
}

function getAfterstoryMemory(app, playerId, afterstoryId) {
  return as(request(app).get(`/api/afterstory/${afterstoryId}/memory`), playerId);
}

function deleteAfterstoryFact(app, playerId, afterstoryId, factId) {
  return as(
    request(app).delete(`/api/afterstory/${afterstoryId}/memory/facts/${factId}`),
    playerId,
  );
}

function clearAfterstoryMemory(app, playerId, afterstoryId) {
  return as(request(app).delete(`/api/afterstory/${afterstoryId}/memory`), playerId);
}

function extractAfterstoryMemory(app, playerId, afterstoryId) {
  return as(request(app).post(`/api/afterstory/${afterstoryId}/memory/extract`), playerId).send({});
}

function makeMessage(role, content, extra = {}) {
  return {
    id: newMessageId(),
    role,
    kind: 'normal',
    content,
    createdAt: SEED_TIME,
    ...extra,
  };
}

function buildSeedMemory({ facts = [], summary = '' } = {}) {
  return {
    ...createDefaultMemory(),
    facts,
    summary,
  };
}

function buildSeedStory(overrides = {}) {
  return {
    ...createDefaultStory('zhixia'),
    chapterId: 'zhixia-ch2',
    affinity: 62,
    flags: { promised: true },
    activeQuestId: 'zhixia.quest.letter',
    completedQuestIds: ['zhixia.quest.letter'],
    triggeredEventIds: ['zhixia.ch1.rain_talk', 'zhixia.ch1.find_letter'],
    endingId: RAIN_CLEAR,
    userTurnsInChapter: 4,
    totalUserTurns: 9,
    notes: [
      {
        id: 'note_11111111-1111-4111-8111-111111111111',
        text: '你们约好下周一起去旧书店。',
        createdAt: SEED_TIME,
        expiresAtTurn: null,
      },
    ],
    log: [
      {
        id: 'log_11111111-1111-4111-8111-111111111111',
        type: 'event',
        refId: 'zhixia.ch1.rain_talk',
        title: '雨声里的沉默',
        text: '知夏望向窗外，说起了那封没有寄出的信。',
        effects: [{ type: 'affinity', delta: 8 }],
        createdAt: SEED_TIME,
      },
    ],
    ...overrides,
  };
}

function buildSeedFact(overrides = {}) {
  return {
    id: newMemoryFactId(),
    category: 'preference',
    key: '喜欢的花',
    value: '向日葵',
    detail: '',
    confidence: 0.9,
    status: 'active',
    sourceMessageIds: [],
    createdAt: SEED_TIME,
    updatedAt: SEED_TIME,
    supersededBy: null,
    ...overrides,
  };
}

function buildSeedMessages() {
  return [
    makeMessage('user', '我明天还会来图书馆。'),
    makeMessage('assistant', '嗯，我会在靠窗的位置等你。'),
  ];
}

async function seedSession(store, playerId, overrides = {}) {
  const character = getCharacter('zhixia');
  const base = createSession({
    playerId,
    character,
    title: '与林知夏的故事',
    now: SEED_TIME,
  });
  const dialogue = overrides.messages ?? buildSeedMessages();
  const messages = overrides.replaceMessages
    ? overrides.replaceMessages
    : [base.messages[0], ...dialogue];
  const session = {
    ...base,
    status: overrides.status ?? 'ended',
    updatedAt: SEED_TIME,
    messages,
    memory: overrides.memory ?? buildSeedMemory(),
    story: overrides.story ?? buildSeedStory(),
    stats: computeStats(messages),
    ...(overrides.sessionExtras ?? {}),
  };
  await store.ensurePlayer(playerId);
  await store.writeSession(playerId, session);
  return session;
}

function makeAfterstoryDoc(playerId, overrides = {}) {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: `aft_${crypto.randomUUID()}`,
    kind: 'afterstory',
    playerId,
    characterId: 'zhixia',
    sourceSessionId: `ses_${crypto.randomUUID()}`,
    baselineEndingId: RAIN_CLEAR,
    baselineMessageCount: 0,
    title: '后日谈 · 雨停之后',
    status: 'active',
    createdAt: now,
    updatedAt: now,
    messages: [],
    memory: createDefaultMemory(),
    story: buildSeedStory(),
    stats: createDefaultStats(),
    ...overrides,
  };
}

function expectedFrozenState(story = buildSeedStory()) {
  return {
    chapterId: story.chapterId,
    chapterTitle: '第二章 · 雨停之后',
    affinity: story.affinity,
    affinityBand: getAffinityBand(story.affinity),
    activeQuest: null,
    completedQuestIds: [...story.completedQuestIds],
    endingId: story.endingId,
  };
}

// ---------------------------------------------------------------------------
// 进入与读取
// ---------------------------------------------------------------------------

test('进入后日谈：深拷贝源会话、过滤内部字段、重复进入替换旧临时文件', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const sourceSnapshot = structuredClone(session);
  const ending = getEnding('zhixia', RAIN_CLEAR);
  const enteredAt = Date.now();
  const enteredAtIso = new Date(enteredAt).toISOString();

  const res = await enterAfterstory(app, playerId, session.id);
  assert.equal(res.status, 201);
  assert.ok(res.body.afterstory);
  const { afterstory, character, ending: publicEnding, state, limits } = res.body;

  assert.deepEqual(Object.keys(afterstory).sort(), [
    'baselineEndingId',
    'baselineMessageCount',
    'characterId',
    'createdAt',
    'id',
    'kind',
    'memory',
    'messages',
    'playerId',
    'schemaVersion',
    'sourceSessionId',
    'stats',
    'status',
    'story',
    'title',
    'updatedAt',
  ]);
  assert.match(afterstory.id, /^aft_[a-z0-9-]{8,64}$/);
  assert.equal(afterstory.schemaVersion, 1);
  assert.equal(afterstory.kind, 'afterstory');
  assert.equal(afterstory.playerId, playerId);
  assert.equal(afterstory.characterId, 'zhixia');
  assert.equal(afterstory.sourceSessionId, session.id);
  assert.equal(afterstory.baselineEndingId, RAIN_CLEAR);
  assert.equal(afterstory.baselineMessageCount, session.messages.length);
  assert.equal(afterstory.title, '后日谈 · 雨停之后');
  assert.equal(afterstory.status, 'active');
  assert.ok(!Number.isNaN(Date.parse(afterstory.createdAt)));
  assert.equal(afterstory.createdAt, afterstory.updatedAt);
  assert.ok(Date.parse(afterstory.createdAt) >= enteredAt - 5000);
  assert.ok(afterstory.createdAt <= new Date(Date.now() + 5000).toISOString());
  assert.ok(enteredAtIso.length > 0);

  // 深拷贝：内容一致但与源会话对象不共享引用
  assert.deepEqual(afterstory.messages, sourceSnapshot.messages);
  assert.deepEqual(afterstory.memory, sourceSnapshot.memory);
  assert.deepEqual(afterstory.story, sourceSnapshot.story);
  assert.deepEqual(afterstory.stats, sourceSnapshot.stats);
  assert.notEqual(afterstory.messages, sourceSnapshot.messages);
  afterstory.messages[1].content = '本地修改不应影响源会话';
  assert.equal(sourceSnapshot.messages[1].content, '我明天还会来图书馆。');
  const sourceAfter = await store.readSession(playerId, session.id);
  assert.deepEqual(sourceAfter, sourceSnapshot);

  // 角色与结局只暴露公共字段，不泄露 systemPrompt / afterstoryPrompt
  assert.equal(character.id, 'zhixia');
  assert.equal(character.name, '林知夏');
  assert.equal(character.systemPrompt, undefined);
  assert.deepEqual(Object.keys(publicEnding).sort(), ['epilogue', 'id', 'title']);
  assert.equal(publicEnding.id, RAIN_CLEAR);
  assert.equal(publicEnding.title, '雨停之后');
  assert.equal(publicEnding.epilogue, ending.epilogue);
  assert.ok(!('afterstoryPrompt' in publicEnding));
  assert.ok(!JSON.stringify(res.body).includes(ending.afterstoryPrompt));

  // 冻结状态：保留好感/章节/已完成任务/结局，不展示当前任务
  assert.deepEqual(state, expectedFrozenState(sourceSnapshot.story));
  assert.deepEqual(limits, {
    maxMessages: LIMITS.MAX_AFTERSTORY_MESSAGES,
    usedMessages: 0,
  });

  const stored = await store.readAfterstory(playerId, afterstory.id);
  assert.deepEqual(stored.messages, sourceSnapshot.messages);
  assert.equal((await store.listAfterstory(playerId)).length, 1);

  // 重复进入：删除旧临时文件，生成新的后日谈 ID
  const second = await enterAfterstory(app, playerId, session.id);
  assert.equal(second.status, 201);
  const secondId = second.body.afterstory.id;
  assert.notEqual(secondId, afterstory.id);
  assert.equal(second.body.afterstory.sourceSessionId, session.id);
  const oldGet = await getAfterstory(app, playerId, afterstory.id);
  assert.equal(oldGet.status, 404);
  assert.equal(oldGet.body.error.code, 'AFTERSTORY_NOT_FOUND');
  assert.equal((await store.readAfterstory(playerId, afterstory.id)), null);
  assert.deepEqual(await store.listAfterstory(playerId), [
    {
      id: secondId,
      sourceSessionId: session.id,
      updatedAt: second.body.afterstory.updatedAt,
    },
  ]);
  assert.deepEqual(await store.readSession(playerId, session.id), sourceSnapshot);
});

test('进入后日谈的校验与错误码', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const otherPlayer = newPlayerId();

  // 未结束会话
  const created = await createSessionReq(app, playerId);
  assert.equal(created.status, 201);
  const activeId = created.body.id;
  const notEnded = await enterAfterstory(app, playerId, activeId);
  assert.equal(notEnded.status, 409);
  assert.equal(notEnded.body.error.code, 'SESSION_NOT_ENDED');

  // 已归档会话同样不允许
  const archived = await seedSession(store, playerId, { status: 'archived' });
  const archivedRes = await enterAfterstory(app, playerId, archived.id);
  assert.equal(archivedRes.status, 409);
  assert.equal(archivedRes.body.error.code, 'SESSION_NOT_ENDED');

  // 不存在 / 跨玩家 / 非法 ID
  const unknownId = `ses_${crypto.randomUUID()}`;
  const missing = await enterAfterstory(app, playerId, unknownId);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'SESSION_NOT_FOUND');

  const malformed = await enterAfterstory(app, playerId, 'ses_bad');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'INVALID_SESSION_ID');

  const ended = await seedSession(store, playerId);
  const foreign = await enterAfterstory(app, otherPlayer, ended.id);
  assert.equal(foreign.status, 404);
  assert.equal(foreign.body.error.code, 'SESSION_NOT_FOUND');

  const noHeader = await request(app)
    .post(`/api/sessions/${ended.id}/afterstory`)
    .send({});
  assert.equal(noHeader.status, 400);
  assert.equal(noHeader.body.error.code, 'INVALID_PLAYER_ID');

  // 结局缺失或未知 → AFTERSTORY_UNAVAILABLE
  const noEnding = await seedSession(store, playerId, {
    story: buildSeedStory({ endingId: null }),
  });
  const noEndingRes = await enterAfterstory(app, playerId, noEnding.id);
  assert.equal(noEndingRes.status, 409);
  assert.equal(noEndingRes.body.error.code, 'AFTERSTORY_UNAVAILABLE');

  const unknownEnding = await seedSession(store, playerId, {
    story: buildSeedStory({ endingId: 'zhixia.ending.unknown' }),
  });
  const unknownEndingRes = await enterAfterstory(app, playerId, unknownEnding.id);
  assert.equal(unknownEndingRes.status, 409);
  assert.equal(unknownEndingRes.body.error.code, 'AFTERSTORY_UNAVAILABLE');

  // 非法后日谈 ID
  const badAfterstory = await getAfterstory(app, playerId, 'aft_bad');
  assert.equal(badAfterstory.status, 400);
  assert.equal(badAfterstory.body.error.code, 'INVALID_AFTERSTORY_ID');
});

test('读取后日谈、消息分页、幂等删除、跨玩家隔离与损坏文档', async () => {
  const logger = createCaptureLogger();
  const { app, store } = createHarness({ logger });
  const playerId = newPlayerId();
  const otherPlayer = newPlayerId();
  const session = await seedSession(store, playerId);
  const entered = await enterAfterstory(app, playerId, session.id);
  assert.equal(entered.status, 201);
  const afterstoryId = entered.body.afterstory.id;

  // GET 详情
  const got = await getAfterstory(app, playerId, afterstoryId);
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.afterstory, entered.body.afterstory);
  assert.deepEqual(got.body.state, entered.body.state);
  assert.deepEqual(got.body.ending, entered.body.ending);
  assert.deepEqual(got.body.limits, entered.body.limits);
  assert.ok(!JSON.stringify(got.body).includes(getEnding('zhixia', RAIN_CLEAR).afterstoryPrompt));

  // 消息分页：greeting + user + assistant
  const all = await getAfterstoryMessages(app, playerId, afterstoryId);
  assert.equal(all.status, 200);
  assert.equal(all.body.messages.length, 3);
  assert.equal(all.body.hasMore, false);
  assert.equal(all.body.nextBefore, null);

  const page1 = await getAfterstoryMessages(app, playerId, afterstoryId, '?limit=1');
  assert.equal(page1.status, 200);
  assert.equal(page1.body.messages.length, 1);
  assert.equal(page1.body.messages[0].content, '嗯，我会在靠窗的位置等你。');
  assert.equal(page1.body.hasMore, true);
  assert.equal(page1.body.nextBefore, page1.body.messages[0].id);

  const page2 = await getAfterstoryMessages(
    app,
    playerId,
    afterstoryId,
    `?limit=1&before=${encodeURIComponent(page1.body.nextBefore)}`,
  );
  assert.equal(page2.body.messages[0].content, '我明天还会来图书馆。');
  assert.equal(page2.body.hasMore, true);

  const page3 = await getAfterstoryMessages(
    app,
    playerId,
    afterstoryId,
    `?limit=1&before=${encodeURIComponent(page2.body.nextBefore)}`,
  );
  assert.equal(page3.body.messages[0].kind, 'greeting');
  assert.equal(page3.body.hasMore, false);
  assert.equal(page3.body.nextBefore, null);

  for (const query of ['?limit=0', '?limit=abc', '?before=msg_00000000-0000-4000-8000-000000000000']) {
    const bad = await getAfterstoryMessages(app, playerId, afterstoryId, query);
    assert.equal(bad.status, 400, query);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR', query);
  }

  // 跨玩家：读/消息/记忆/抽取接口都不可见，删除他人后日谈不产生副作用
  for (const res of [
    await getAfterstory(app, otherPlayer, afterstoryId),
    await getAfterstoryMessages(app, otherPlayer, afterstoryId),
    await getAfterstoryMemory(app, otherPlayer, afterstoryId),
    await extractAfterstoryMemory(app, otherPlayer, afterstoryId),
    await deleteAfterstoryFact(
      app,
      otherPlayer,
      afterstoryId,
      'mem_00000000-0000-4000-8000-000000000000',
    ),
    await clearAfterstoryMemory(app, otherPlayer, afterstoryId),
  ]) {
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'AFTERSTORY_NOT_FOUND');
  }
  const foreignDelete = await deleteAfterstory(app, otherPlayer, afterstoryId);
  assert.equal(foreignDelete.status, 204);
  assert.equal((await getAfterstory(app, playerId, afterstoryId)).status, 200);

  // 跨玩家聊天与角色不匹配
  const foreignChat = await chat(app, otherPlayer, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '你好',
    clientMessageId: 'foreign-1',
  });
  assert.equal(foreignChat.status, 404);
  assert.equal(foreignChat.body.error.code, 'AFTERSTORY_NOT_FOUND');

  const mismatch = await chat(app, playerId, {
    characterId: 'baiye',
    sessionId: afterstoryId,
    message: '你好',
    clientMessageId: 'mismatch-1',
  });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, 'VALIDATION_ERROR');
  const rawBefore = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(rawBefore.messages.length, session.messages.length);

  // 损坏/结构非法的临时文件按不存在处理，并记录脱敏日志
  const corruptedId = `aft_${crypto.randomUUID()}`;
  await store.writeAfterstory(playerId, {
    id: corruptedId,
    playerId,
    kind: 'afterstory',
    messages: [{ content: 'SECRET_CORRUPT_CONTENT' }],
  });
  const corrupted = await getAfterstory(app, playerId, corruptedId);
  assert.equal(corrupted.status, 404);
  assert.equal(corrupted.body.error.code, 'AFTERSTORY_NOT_FOUND');
  const warnLogs = logger.entries.filter((entry) => entry.level === 'warn');
  const corruptedLog = warnLogs.find((entry) => entry.args[0] === '[afterstory] invalid afterstory data');
  assert.ok(corruptedLog);
  assert.deepEqual(corruptedLog.args[1], {
    code: 'AFTERSTORY_CORRUPTED',
    playerId: shortPlayerId(playerId),
    afterstoryId: corruptedId,
  });
  const serializedLogs = JSON.stringify(logger.entries);
  assert.ok(!serializedLogs.includes(playerId));
  assert.ok(!serializedLogs.includes('SECRET_CORRUPT_CONTENT'));

  // 删除幂等
  const deleted = await deleteAfterstory(app, playerId, afterstoryId);
  assert.equal(deleted.status, 204);
  const gone = await getAfterstory(app, playerId, afterstoryId);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error.code, 'AFTERSTORY_NOT_FOUND');
  const deletedAgain = await deleteAfterstory(app, playerId, afterstoryId);
  assert.equal(deletedAgain.status, 204);
});

// ---------------------------------------------------------------------------
// 对话
// ---------------------------------------------------------------------------

test('后日谈对话：非流式/流式、提示词隔离、幂等重试与源会话不变', async () => {
  const streamReplyText = '下周六我会早点到旧书店。';
  const llm = createFakeLlm({ reply: '下周六我会早点到旧书店。' });
  llm.streamReply = async function* streamReply(messages) {
    llm.chatCalls.push(structuredClone(messages));
    yield '下周六';
    yield '我会早点到旧书店。';
  };
  const { app, store } = createHarness({
    llm,
    config: { memoryEnabled: true, memoryExtractEveryTurns: 100 },
  });
  const playerId = newPlayerId();
  const seedFact = buildSeedFact();
  const session = await seedSession(store, playerId, {
    memory: buildSeedMemory({
      facts: [seedFact],
      summary: '玩家喜欢向日葵。',
    }),
  });
  const sessionSnapshot = structuredClone(session);
  const entered = await enterAfterstory(app, playerId, session.id);
  assert.equal(entered.status, 201);
  const afterstoryId = entered.body.afterstory.id;
  const baseline = session.messages.length;
  const ending = getEnding('zhixia', RAIN_CLEAR);
  const greeting = getCharacter('zhixia').greeting;

  // 第一轮：非流式
  const first = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '下周六几点见？',
    clientMessageId: 'c-1',
    stream: false,
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.success, true);
  assert.equal(first.body.afterstory, true);
  assert.equal(first.body.reply, '下周六我会早点到旧书店。');
  assert.equal(first.body.sessionId, afterstoryId);
  assert.match(first.body.userMessageId, /^msg_[a-z0-9-]{8,64}$/);
  assert.match(first.body.assistantMessageId, /^msg_[a-z0-9-]{8,64}$/);
  assert.deepEqual(first.body.story, []);
  assert.deepEqual(first.body.state, expectedFrozenState(sessionSnapshot.story));
  assert.ok(!('endingId' in first.body.story));

  // 只写临时文件：故事字段冻结，统计只反映对话本身
  const rawAfterTurn1 = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(rawAfterTurn1.messages.length, baseline + 2);
  assert.equal(rawAfterTurn1.messages[rawAfterTurn1.messages.length - 2].role, 'user');
  assert.equal(rawAfterTurn1.messages[rawAfterTurn1.messages.length - 2].content, '下周六几点见？');
  assert.equal(
    rawAfterTurn1.messages[rawAfterTurn1.messages.length - 2].clientMessageId,
    'c-1',
  );
  assert.equal(
    rawAfterTurn1.messages[rawAfterTurn1.messages.length - 1].content,
    '下周六我会早点到旧书店。',
  );
  assert.deepEqual(rawAfterTurn1.story, sessionSnapshot.story);
  assert.equal(rawAfterTurn1.memory.turnsSinceExtraction, 1);
  assert.equal(rawAfterTurn1.stats.userTurns, sessionSnapshot.stats.userTurns + 1);
  assert.deepEqual(await store.readSession(playerId, session.id), sessionSnapshot);

  // Prompt 隔离：后日谈段替换当前剧情段，不泄露内部字段与原文
  assert.equal(llm.chatCalls.length, 1);
  const firstMessages = llm.chatCalls[0];
  const systemPrompt = firstMessages[0].content;
  assert.ok(systemPrompt.includes('【后日谈】'));
  assert.ok(systemPrompt.includes('故事已经结束。结局：雨停之后'));
  assert.ok(systemPrompt.includes(ending.afterstoryPrompt));
  assert.ok(systemPrompt.includes(`关系：${getAffinityBand(62)}`));
  assert.ok(systemPrompt.includes('结局时的近况：'));
  assert.ok(systemPrompt.includes('你们约好下周一起去旧书店。'));
  assert.ok(systemPrompt.includes('【后日谈规则】'));
  assert.ok(systemPrompt.includes(AFTERSTORY_RULES));
  assert.ok(systemPrompt.includes(AFTERSTORY_OUTPUT_RULES));
  assert.ok(systemPrompt.includes('【关于玩家的长期记忆】'));
  assert.ok(systemPrompt.includes('向日葵'));
  assert.ok(!systemPrompt.includes('【当前剧情】'));
  assert.ok(!systemPrompt.includes('【剧情规则】'));
  assert.ok(!systemPrompt.includes('章节：'));
  assert.ok(!systemPrompt.includes('当前任务'));
  assert.ok(!systemPrompt.includes('已完成的任务'));
  assert.ok(!systemPrompt.includes('未寄出的信'));
  assert.ok(!systemPrompt.includes('街角的邮筒'));
  assert.ok(!systemPrompt.includes('知夏望向窗外'));
  assert.ok(!systemPrompt.includes('promised'));
  assert.ok(!systemPrompt.includes('好感度：62'));
  assert.ok(!systemPrompt.includes('好感度：'));

  const history = firstMessages.slice(1);
  assert.ok(!JSON.stringify(history).includes(greeting));
  assert.ok(JSON.stringify(history).includes('我明天还会来图书馆。'));
  assert.ok(JSON.stringify(history).includes('嗯，我会在靠窗的位置等你。'));
  assert.equal(history[history.length - 1].role, 'user');
  assert.equal(history[history.length - 1].content, '下周六几点见？');

  const gotAfterFirst = await getAfterstory(app, playerId, afterstoryId);
  assert.deepEqual(gotAfterFirst.body.limits, {
    maxMessages: LIMITS.MAX_AFTERSTORY_MESSAGES,
    usedMessages: 2,
  });
  assert.equal(gotAfterFirst.body.state.activeQuest, null);

  // 幂等重试（非流式）：复用已有回复，不新增消息，不再调用模型
  const duplicate = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '被篡改的内容',
    clientMessageId: 'c-1',
    stream: false,
  });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.reply, '下周六我会早点到旧书店。');
  assert.equal(duplicate.body.userMessageId, first.body.userMessageId);
  assert.equal(duplicate.body.assistantMessageId, first.body.assistantMessageId);
  assert.equal(duplicate.body.afterstory, true);
  assert.equal(llm.chatCalls.length, 1);
  const rawAfterDuplicate = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(rawAfterDuplicate.messages.length, baseline + 2);
  assert.equal(rawAfterDuplicate.messages[baseline].content, '下周六几点见？');
  assert.deepEqual(rawAfterDuplicate.story, sessionSnapshot.story);

  // 第二轮：流式
  const streamed = await streamChat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '你会带伞吗？',
    clientMessageId: 'c-2',
  });
  assert.equal(streamed.status, 200);
  assert.ok(String(streamed.headers['content-type']).includes('text/event-stream'));
  const events = parseSse(streamed.text);
  assert.ok(events.length >= 3);
  assert.equal(events[events.length - 1].event, 'done');
  assert.ok(events.every((event) => event.event === 'delta' || event.event === 'done'));
  const deltaText = events
    .filter((event) => event.event === 'delta')
    .map((event) => event.data.text)
    .join('');
  assert.equal(deltaText, streamReplyText);
  const firstDone = events[events.length - 1].data;
  assert.equal(firstDone.reply, streamReplyText);
  assert.equal(firstDone.sessionId, afterstoryId);
  assert.equal(firstDone.afterstory, true);
  assert.deepEqual(firstDone.story, []);
  assert.deepEqual(firstDone.state, expectedFrozenState(sessionSnapshot.story));
  assert.equal(llm.chatCalls.length, 2);
  const secondHistory = JSON.stringify(llm.chatCalls[1].slice(1));
  assert.ok(secondHistory.includes('下周六我会早点到旧书店。'));
  assert.ok(secondHistory.includes('你会带伞吗？'));

  const rawAfterTurn2 = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(rawAfterTurn2.messages.length, baseline + 4);
  assert.equal(rawAfterTurn2.messages[baseline + 2].content, '你会带伞吗？');
  assert.equal(rawAfterTurn2.messages[baseline + 3].content, streamReplyText);
  assert.deepEqual(rawAfterTurn2.story, sessionSnapshot.story);
  assert.equal(rawAfterTurn2.memory.turnsSinceExtraction, 2);

  // 流式幂等重试：直接推送已有回复，不调用模型
  const duplicateStream = await streamChat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '重复请求',
    clientMessageId: 'c-2',
  });
  assert.equal(duplicateStream.status, 200);
  const duplicateEvents = parseSse(duplicateStream.text);
  assert.equal(duplicateEvents[duplicateEvents.length - 1].event, 'done');
  assert.equal(duplicateEvents[duplicateEvents.length - 1].data.reply, streamReplyText);
  assert.equal(llm.chatCalls.length, 2);
  assert.equal(
    (await store.readAfterstory(playerId, afterstoryId)).messages.length,
    baseline + 4,
  );

  // 源会话始终没有被后日谈写入
  assert.deepEqual(await store.readSession(playerId, session.id), sessionSnapshot);
});

test('重试半截回复：替换 interrupted 助手消息，旧的半截内容不进入提示词', async () => {
  const llm = createFakeLlm({ reply: '完整的回复。' });
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const entered = await enterAfterstory(app, playerId, session.id);
  const afterstoryId = entered.body.afterstory.id;
  const baseline = session.messages.length;

  const raw = await store.readAfterstory(playerId, afterstoryId);
  const userId = newMessageId();
  const assistantId = newMessageId();
  raw.messages.push(
    makeMessage('user', '你会来吗？', { clientMessageId: 'c-half' }),
    makeMessage('assistant', '旧的半截回复', { interrupted: true }),
  );
  raw.messages[raw.messages.length - 2].id = userId;
  raw.messages[raw.messages.length - 1].id = assistantId;
  raw.stats = computeStats(raw.messages);
  await store.writeAfterstory(playerId, raw);

  const res = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '客户端篡改的消息',
    clientMessageId: 'c-half',
    stream: false,
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.userMessageId, userId);
  assert.equal(res.body.assistantMessageId, assistantId);
  assert.equal(res.body.reply, '完整的回复。');

  assert.equal(llm.chatCalls.length, 1);
  const historyJson = JSON.stringify(llm.chatCalls[0].slice(1));
  assert.ok(!historyJson.includes('旧的半截回复'));
  assert.ok(!historyJson.includes('客户端篡改的消息'));
  assert.ok(historyJson.includes('你会来吗？'));

  const updated = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(updated.messages.length, baseline + 2);
  assert.equal(updated.messages[baseline].id, userId);
  assert.equal(updated.messages[baseline].content, '你会来吗？');
  assert.equal(updated.messages[baseline + 1].id, assistantId);
  assert.equal(updated.messages[baseline + 1].content, '完整的回复。');
  assert.equal(updated.messages[baseline + 1].interrupted, false);
  assert.equal(updated.stats.userTurns, raw.stats.userTurns);
  assert.equal(updated.stats.assistantTurns, raw.stats.assistantTurns);
});

test('后日谈消息上限：新消息达到 maxAfterstoryMessages 后返回 AFTERSTORY_FULL', async () => {
  const llm = createFakeLlm({ reply: '第一轮回复。' });
  const { app, store } = createHarness({ llm, config: { maxAfterstoryMessages: 2 } });
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const entered = await enterAfterstory(app, playerId, session.id);
  assert.equal(entered.status, 201);
  const afterstoryId = entered.body.afterstory.id;

  const first = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '第一轮',
    clientMessageId: 'c-1',
  });
  assert.equal(first.status, 200);
  assert.equal(llm.chatCalls.length, 1);
  assert.equal((await store.readAfterstory(playerId, afterstoryId)).messages.length, session.messages.length + 2);

  const full = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '第二轮',
    clientMessageId: 'c-2',
  });
  assert.equal(full.status, 409);
  assert.equal(full.body.success, false);
  assert.equal(full.body.error.code, 'AFTERSTORY_FULL');
  assert.equal(full.body.error.message, '本次后日谈已达上限，请返回结局。');
  assert.equal(llm.chatCalls.length, 1);
  const raw = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(raw.messages.length, session.messages.length + 2);
  assert.equal(raw.messages[raw.messages.length - 1].role, 'assistant');

  // 已完成的旧请求仍可幂等重放
  const duplicate = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '第一轮',
    clientMessageId: 'c-1',
  });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.reply, '第一轮回复。');
  assert.equal(llm.chatCalls.length, 1);

  const got = await getAfterstory(app, playerId, afterstoryId);
  assert.deepEqual(got.body.limits, { maxMessages: 2, usedMessages: 2 });
});

test('并发生成阻塞、重复进入 SESSION_BUSY、DELETE 中止生成并清理', async () => {
  const llm = createFakeLlm();
  let startedResolve;
  const started = new Promise((resolve) => {
    startedResolve = resolve;
  });
  llm.streamReply = async function* streamReply(messages, options = {}) {
    llm.chatCalls.push(structuredClone(messages));
    yield '半截';
    startedResolve();
    await new Promise((resolve) => {
      if (options.signal?.aborted) {
        resolve();
        return;
      }
      options.signal?.addEventListener('abort', resolve, { once: true });
    });
  };
  const { app, store } = createHarness({ llm });
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const entered = await enterAfterstory(app, playerId, session.id);
  const afterstoryId = entered.body.afterstory.id;

  const streamPromise = streamChat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '讲个故事？',
    clientMessageId: 'c-1',
  }).then((res) => res);
  await started;
  assert.equal(llm.chatCalls.length, 1);

  // 生成中：同一后日谈再次发送 → SESSION_BUSY，不改动临时文件
  const busyChat = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: afterstoryId,
    message: '插队消息',
    clientMessageId: 'c-2',
  });
  assert.equal(busyChat.status, 409);
  assert.equal(busyChat.body.error.code, 'SESSION_BUSY');
  assert.equal(busyChat.body.error.retryable, true);
  const rawDuring = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(rawDuring.messages.length, session.messages.length + 1);
  assert.equal(rawDuring.messages[rawDuring.messages.length - 1].content, '讲个故事？');
  assert.equal(llm.chatCalls.length, 1);

  // 生成中再次进入同一源会话 → SESSION_BUSY，不删除进行中的后日谈
  const busyEnter = await enterAfterstory(app, playerId, session.id);
  assert.equal(busyEnter.status, 409);
  assert.equal(busyEnter.body.error.code, 'SESSION_BUSY');
  assert.equal(busyEnter.body.error.retryable, true);
  assert.ok(await store.readAfterstory(playerId, afterstoryId));

  // 退出：DELETE 中止在途生成并删除临时文件
  const deleted = await deleteAfterstory(app, playerId, afterstoryId);
  assert.equal(deleted.status, 204);
  const streamRes = await streamPromise;
  assert.equal(streamRes.status, 200);
  assert.ok(streamRes.text.includes('半截'));
  await sleep(10);
  assert.equal(await store.readAfterstory(playerId, afterstoryId), null);
  const gone = await getAfterstory(app, playerId, afterstoryId);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error.code, 'AFTERSTORY_NOT_FOUND');

  // busy 已释放：可以重新进入
  const reentered = await enterAfterstory(app, playerId, session.id);
  assert.equal(reentered.status, 201);
  assert.notEqual(reentered.body.afterstory.id, afterstoryId);
  assert.equal((await store.listAfterstory(playerId)).length, 1);
});

test('后日谈关闭与不存在资源：不调用模型、不产生文件', async () => {
  // 功能关闭
  const disabled = createHarness({ config: { afterstoryEnabled: false } });
  const playerId = newPlayerId();
  const session = await seedSession(disabled.store, playerId);
  const validAftId = `aft_${crypto.randomUUID()}`;
  const enterRes = await enterAfterstory(disabled.app, playerId, session.id);
  assert.equal(enterRes.status, 404);
  assert.equal(enterRes.body.error.code, 'AFTERSTORY_DISABLED');
  for (const res of [
    await getAfterstory(disabled.app, playerId, validAftId),
    await getAfterstoryMessages(disabled.app, playerId, validAftId),
    await deleteAfterstory(disabled.app, playerId, validAftId),
    await getAfterstoryMemory(disabled.app, playerId, validAftId),
    await deleteAfterstoryFact(
      disabled.app,
      playerId,
      validAftId,
      'mem_00000000-0000-4000-8000-000000000000',
    ),
    await clearAfterstoryMemory(disabled.app, playerId, validAftId),
    await extractAfterstoryMemory(disabled.app, playerId, validAftId),
  ]) {
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'AFTERSTORY_DISABLED');
  }
  const disabledChat = await chat(disabled.app, playerId, {
    characterId: 'zhixia',
    sessionId: validAftId,
    message: '你好',
    clientMessageId: 'c-1',
  });
  assert.equal(disabledChat.status, 404);
  assert.equal(disabledChat.body.error.code, 'AFTERSTORY_DISABLED');
  assert.equal(disabled.llm.chatCalls.length, 0);
  assert.equal(disabled.llm.judgeCalls.length, 0);
  assert.equal(disabled.llm.extractionCalls.length, 0);
  assert.deepEqual(await disabled.store.listAfterstory(playerId), []);

  // 开启但不存在：聊天直接 404，不调用模型、不写入任何存储
  const enabled = createHarness();
  const unknownAftId = `aft_${crypto.randomUUID()}`;
  const missing = await chat(enabled.app, playerId, {
    characterId: 'zhixia',
    sessionId: unknownAftId,
    message: '你好',
    clientMessageId: 'c-1',
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'AFTERSTORY_NOT_FOUND');
  assert.equal(enabled.llm.chatCalls.length, 0);
  assert.equal(enabled.llm.judgeCalls.length, 0);
  assert.equal(enabled.llm.extractionCalls.length, 0);
  assert.deepEqual(await enabled.store.listAfterstory(playerId), []);
  assert.equal(await enabled.store.readAfterstory(playerId, unknownAftId), null);
});

// ---------------------------------------------------------------------------
// 记忆隔离
// ---------------------------------------------------------------------------

test('记忆隔离：查看、遗忘、清空与手动抽取只作用于后日谈临时文件', async () => {
  const llm = createFakeLlm({
    reply: '好，那我们下周六见。',
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      assert.ok(ids.length > 0);
      return extractionJson({
        facts: [factPayload({ sourceMessageIds: [ids[ids.length - 1]] })],
        summary: '玩家和知夏约好下周六一起去旧书店。',
      });
    },
  });
  const { app, store } = createHarness({
    llm,
    config: { memoryEnabled: true, memoryExtractEveryTurns: 100 },
  });
  const playerId = newPlayerId();
  const seedFact = buildSeedFact();
  const sourceMemory = buildSeedMemory({
    facts: [seedFact],
    summary: '玩家喜欢向日葵。',
  });
  const session = await seedSession(store, playerId, { memory: sourceMemory });
  const sourceSnapshot = structuredClone(session);
  const entered = await enterAfterstory(app, playerId, session.id);
  assert.equal(entered.status, 201);
  const afterstoryId = entered.body.afterstory.id;

  const initialMemory = await getAfterstoryMemory(app, playerId, afterstoryId);
  assert.equal(initialMemory.status, 200);
  assert.equal(initialMemory.body.summary, '玩家喜欢向日葵。');
  assert.equal(initialMemory.body.facts.length, 1);
  assert.equal(initialMemory.body.facts[0].id, seedFact.id);
  assert.equal(initialMemory.body.limits.maxFacts, LIMITS.MAX_MEMORY_ACTIVE_FACTS);

  // 遗忘事实：只改临时文件
  const forgotten = await deleteAfterstoryFact(app, playerId, afterstoryId, seedFact.id);
  assert.equal(forgotten.status, 204);
  const afterForget = await getAfterstoryMemory(app, playerId, afterstoryId);
  assert.deepEqual(afterForget.body.facts, []);
  assert.deepEqual(
    (await as(request(app).get(`/api/sessions/${session.id}/memory`), playerId)).body.facts.map(
      (fact) => fact.id,
    ),
    [seedFact.id],
  );
  assert.deepEqual(await store.readSession(playerId, session.id), sourceSnapshot);

  const missingFact = await deleteAfterstoryFact(
    app,
    playerId,
    afterstoryId,
    'mem_00000000-0000-4000-8000-000000000000',
  );
  assert.equal(missingFact.status, 404);
  assert.equal(missingFact.body.error.code, 'MEMORY_FACT_NOT_FOUND');

  // 手动抽取：只更新临时文件记忆，提示词包含后日谈抽取规则
  const extracted = await extractAfterstoryMemory(app, playerId, afterstoryId);
  assert.equal(extracted.status, 200);
  assert.equal(llm.extractionCalls.length, 1);
  const extractionSystem = llm.extractionCalls[0].messages[0].content;
  const extractionUser = llm.extractionCalls[0].messages[1].content;
  assert.ok(extractionSystem.includes('结局之后的闲聊'));
  assert.ok(extractionUser.includes('我明天还会来图书馆。'));
  assert.equal(extracted.body.summary, '玩家和知夏约好下周六一起去旧书店。');
  assert.equal(extracted.body.facts.length, 1);
  assert.equal(extracted.body.facts[0].key, '下周六计划');
  assert.equal(extracted.body.facts[0].value, '一起去旧书店');
  assert.ok(extracted.body.lastExtractedAt);

  const storedAfterstory = await store.readAfterstory(playerId, afterstoryId);
  assert.equal(storedAfterstory.memory.summary, '玩家和知夏约好下周六一起去旧书店。');
  assert.equal(storedAfterstory.memory.facts.length, 2);
  assert.equal(
    storedAfterstory.memory.facts.filter((fact) => fact.status === 'active').length,
    1,
  );
  assert.deepEqual(await store.readSession(playerId, session.id), sourceSnapshot);

  // 清空记忆：只清临时文件
  const cleared = await clearAfterstoryMemory(app, playerId, afterstoryId);
  assert.equal(cleared.status, 204);
  const afterClear = await getAfterstoryMemory(app, playerId, afterstoryId);
  assert.equal(afterClear.body.summary, '');
  assert.deepEqual(afterClear.body.facts, []);
  const storedAfterClear = await store.readAfterstory(playerId, afterstoryId);
  assert.deepEqual(storedAfterClear.memory.facts, []);
  assert.equal(storedAfterClear.memory.summary, '');
  assert.equal(storedAfterClear.memory.lastExtractedMessageId, null);
  assert.deepEqual(await store.readSession(playerId, session.id), sourceSnapshot);
  assert.deepEqual((await store.readSession(playerId, session.id)).memory, sourceMemory);
});

test('后日谈手动记忆抽取限流：按后日谈独立计数', async () => {
  const llm = createFakeLlm({
    extraction: () => extractionJson({ facts: [], summary: '' }),
  });
  const { app, store } = createHarness({
    llm,
    config: {
      memoryEnabled: true,
      memoryExtractEveryTurns: 100,
      memoryManualRateLimitMax: 1,
      memoryManualRateLimitWindowMs: 60000,
    },
  });
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const entered = await enterAfterstory(app, playerId, session.id);
  const afterstoryId = entered.body.afterstory.id;

  const first = await extractAfterstoryMemory(app, playerId, afterstoryId);
  assert.equal(first.status, 200);
  const limited = await extractAfterstoryMemory(app, playerId, afterstoryId);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.success, false);
  assert.equal(limited.body.error.code, 'MEMORY_EXTRACT_RATE_LIMITED');
  assert.equal(limited.body.error.retryable, true);
  assert.ok(limited.body.error.message.includes('频繁'));
  assert.ok(limited.headers['retry-after']);

  // 删除后日谈后再进入的新后日谈使用独立的限流计数
  assert.equal((await deleteAfterstory(app, playerId, afterstoryId)).status, 204);
  const reentered = await enterAfterstory(app, playerId, session.id);
  assert.equal(reentered.status, 201);
  const newExtract = await extractAfterstoryMemory(
    app,
    playerId,
    reentered.body.afterstory.id,
  );
  assert.equal(newExtract.status, 200);
});

test('在途记忆抽取期间删除后日谈：结果被丢弃、不重建文件、返回 404', async () => {
  let startedResolve;
  const started = new Promise((resolve) => {
    startedResolve = resolve;
  });
  let resolveExtraction;
  const llm = createFakeLlm({
    reply: '好的。',
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      startedResolve();
      return new Promise((resolve) => {
        resolveExtraction = () =>
          resolve(
            extractionJson({
              facts: [factPayload({ sourceMessageIds: [ids[ids.length - 1]] })],
              summary: '不应该被写入的摘要。',
            }),
          );
      });
    },
  });
  const { app, store } = createHarness({
    llm,
    config: { memoryEnabled: true, memoryExtractEveryTurns: 100 },
  });
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const sourceSnapshot = structuredClone(session);
  const entered = await enterAfterstory(app, playerId, session.id);
  const afterstoryId = entered.body.afterstory.id;

  const extractPromise = extractAfterstoryMemory(app, playerId, afterstoryId).then((res) => res);
  await started;
  assert.equal(llm.extractionCalls.length, 1);

  const deleted = await deleteAfterstory(app, playerId, afterstoryId);
  assert.equal(deleted.status, 204);
  resolveExtraction();
  const extractRes = await extractPromise;
  assert.equal(extractRes.status, 404);
  assert.equal(extractRes.body.error.code, 'AFTERSTORY_NOT_FOUND');
  assert.equal(await store.readAfterstory(playerId, afterstoryId), null);
  assert.deepEqual(await store.listAfterstory(playerId), []);
  assert.deepEqual(await store.readSession(playerId, session.id), sourceSnapshot);
});

// ---------------------------------------------------------------------------
// 服务级：进入等待、清理与级联删除
// ---------------------------------------------------------------------------

async function seedSessionWithStore(store, playerId) {
  const character = getCharacter('zhixia');
  const base = createSession({
    playerId,
    character,
    title: '与林知夏的故事',
    now: SEED_TIME,
  });
  const messages = [base.messages[0], ...buildSeedMessages()];
  const session = {
    ...base,
    status: 'ended',
    updatedAt: SEED_TIME,
    messages,
    memory: buildSeedMemory(),
    story: buildSeedStory(),
    stats: computeStats(messages),
  };
  await store.ensurePlayer(playerId);
  await store.writeSession(playerId, session);
  return session;
}

test('进入后日谈前等待源会话在途记忆抽取，重复进入清理旧状态', async () => {
  const store = createMemoryPlayerStore();
  const playerId = newPlayerId();
  const session = await seedSessionWithoutApp(store, playerId);
  const config = makeConfig();
  const waitCalls = [];
  const clearInflightCalls = [];
  const clearRateLimitCalls = [];
  let waitImpl = async () => true;
  const memoryService = {
    async waitForInflight(pid, sid, options) {
      waitCalls.push({ playerId: pid, sessionId: sid, options });
      return waitImpl(pid, sid, options);
    },
    clearInflight(...args) {
      clearInflightCalls.push(args);
    },
  };
  const service = createAfterstoryService({
    store,
    config,
    logger: silentLogger,
    memoryService,
    clearExtractRateLimit: (...args) => clearRateLimitCalls.push(args),
  });

  const first = await service.enter(playerId, session.id);
  assert.equal(waitCalls.length, 1);
  assert.deepEqual(waitCalls[0], {
    playerId,
    sessionId: session.id,
    options: { timeoutMs: config.memoryExtractTimeoutMs },
  });
  assert.match(first.afterstory.id, /^aft_/);

  // 再次进入：清理旧后日谈的在途标记与限流计数
  const second = await service.enter(playerId, session.id);
  assert.notEqual(second.afterstory.id, first.afterstory.id);
  assert.deepEqual(clearInflightCalls, [[playerId, first.afterstory.id]]);
  assert.deepEqual(clearRateLimitCalls, [[playerId, first.afterstory.id]]);
  assert.equal(await store.readAfterstory(playerId, first.afterstory.id), null);
  assert.equal((await store.listAfterstory(playerId)).length, 1);
  assert.equal(waitCalls.length, 2);

  // 等待抛错/超时不阻止进入
  waitImpl = async () => {
    throw new Error('wait failed');
  };
  const third = await service.enter(playerId, session.id);
  assert.equal(third.afterstory.sourceSessionId, session.id);
  assert.equal(waitCalls.length, 3);
});

async function seedSessionWithoutApp(store, playerId) {
  return seedSessionWithStore(store, playerId);
}

test('TTL 清理：过期与损坏文件删除、busy 跳过、失败隔离并脱敏日志', async () => {
  const store = createMemoryPlayerStore();
  const logger = createCaptureLogger();
  const playerId = newPlayerId();
  const now = Date.parse('2026-06-01T12:00:00.000Z');
  const expiredAt = new Date(now - 25 * 60 * 60 * 1000).toISOString();
  const freshAt = new Date(now - 1 * 60 * 60 * 1000).toISOString();

  const expired = makeAfterstoryDoc(playerId, { updatedAt: expiredAt, createdAt: expiredAt });
  const fresh = makeAfterstoryDoc(playerId, { updatedAt: freshAt, createdAt: freshAt });
  const busyExpired = makeAfterstoryDoc(playerId, {
    updatedAt: expiredAt,
    createdAt: expiredAt,
  });
  const corrupted = makeAfterstoryDoc(playerId, {
    kind: 'broken',
    updatedAt: expiredAt,
    messages: [{ content: 'SECRET_AFTERSTORY_CONTENT' }],
  });
  const badDate = makeAfterstoryDoc(playerId, { updatedAt: 'not-a-date' });
  const storeCorrupted = makeAfterstoryDoc(playerId, { updatedAt: expiredAt });
  const readFailed = makeAfterstoryDoc(playerId, { updatedAt: expiredAt });

  await store.ensurePlayer(playerId);
  for (const doc of [expired, fresh, busyExpired, corrupted, badDate, storeCorrupted, readFailed]) {
    await store.writeAfterstory(playerId, doc);
  }

  const originalRead = store.readAfterstory.bind(store);
  store.readAfterstory = async (pid, id) => {
    if (id === storeCorrupted.id) {
      throw new AppError({ status: 500, code: 'STORE_CORRUPTED', message: '损坏' });
    }
    if (id === readFailed.id) {
      throw new AppError({ status: 500, code: 'STORE_ERROR', message: '读取失败' });
    }
    return originalRead(pid, id);
  };

  const busyTracker = { isBusy: (id) => id === busyExpired.id };
  const service = createAfterstoryService({
    store,
    config: makeConfig({
      afterstoryTtlHours: 24,
      afterstoryCleanupIntervalMinutes: 60,
    }),
    logger,
    busyTracker,
  });

  const result = await service.cleanupExpired({ now });
  assert.deepEqual(result, {
    scanned: 7,
    removedExpired: 1,
    removedCorrupted: 3,
    skippedBusy: 1,
    failed: 1,
  });

  store.readAfterstory = originalRead;
  assert.equal(await store.readAfterstory(playerId, expired.id), null);
  assert.equal(await store.readAfterstory(playerId, corrupted.id), null);
  assert.equal(await store.readAfterstory(playerId, badDate.id), null);
  assert.equal(await store.readAfterstory(playerId, storeCorrupted.id), null);
  assert.ok(await store.readAfterstory(playerId, fresh.id));
  assert.ok(await store.readAfterstory(playerId, busyExpired.id));
  assert.ok(await store.readAfterstory(playerId, readFailed.id));

  const corruptedLogs = logger.entries.filter(
    (entry) => entry.args[0] === '[afterstory] removed corrupted afterstory',
  );
  assert.equal(corruptedLogs.length, 3);
  const corruptedIds = corruptedLogs.map((entry) => entry.args[1].afterstoryId).sort();
  assert.deepEqual(corruptedIds, [badDate.id, corrupted.id, storeCorrupted.id].sort());
  for (const entry of corruptedLogs) {
    assert.deepEqual(entry.args[1], {
      code: 'AFTERSTORY_CLEANUP_CORRUPTED',
      playerId: shortPlayerId(playerId),
      afterstoryId: entry.args[1].afterstoryId,
    });
  }

  const failedLogs = logger.entries.filter(
    (entry) => entry.args[0] === '[afterstory] cleanup failed',
  );
  assert.equal(failedLogs.length, 1);
  assert.deepEqual(failedLogs[0].args[1], {
    code: 'AFTERSTORY_CLEANUP_FAILED',
    playerId: shortPlayerId(playerId),
    afterstoryId: readFailed.id,
    error: 'STORE_ERROR',
  });

  // 日志只包含短 playerId 与 afterstoryId，不包含完整 playerId 或消息内容
  const serializedLogs = JSON.stringify(logger.entries);
  assert.ok(!serializedLogs.includes(playerId));
  assert.ok(!serializedLogs.includes('SECRET_AFTERSTORY_CONTENT'));
});

test('TTL 清理调度器：启动立即扫描、幂等启动、停止；应用启动时执行清理', async () => {
  const store = createMemoryPlayerStore();
  const playerId = newPlayerId();
  const now = Date.now();
  const expiredAt = new Date(now - 26 * 60 * 60 * 1000).toISOString();
  const freshAt = new Date(now - 60 * 60 * 1000).toISOString();
  const expired = makeAfterstoryDoc(playerId, { updatedAt: expiredAt, createdAt: expiredAt });
  const fresh = makeAfterstoryDoc(playerId, { updatedAt: freshAt, createdAt: freshAt });
  await store.ensurePlayer(playerId);
  await store.writeAfterstory(playerId, expired);
  await store.writeAfterstory(playerId, fresh);

  const service = createAfterstoryService({
    store,
    config: makeConfig({
      afterstoryTtlHours: 24,
      afterstoryCleanupIntervalMinutes: 60,
    }),
    logger: silentLogger,
  });
  const timer = service.startCleanupScheduler();
  assert.ok(timer);
  assert.equal(service.startCleanupScheduler(), timer);
  if (typeof timer.hasRef === 'function') assert.equal(timer.hasRef(), false);
  await waitFor(async () => (await store.readAfterstory(playerId, expired.id)) === null);
  assert.ok(await store.readAfterstory(playerId, fresh.id));
  service.stopCleanupScheduler();
  service.stopCleanupScheduler();

  // createApp 启动时会立即扫描并清理已过期文件
  const startupStore = createMemoryPlayerStore();
  const startupPlayer = newPlayerId();
  const oldDoc = makeAfterstoryDoc(startupPlayer, { updatedAt: expiredAt, createdAt: expiredAt });
  const keepDoc = makeAfterstoryDoc(startupPlayer);
  await startupStore.ensurePlayer(startupPlayer);
  await startupStore.writeAfterstory(startupPlayer, oldDoc);
  await startupStore.writeAfterstory(startupPlayer, keepDoc);
  createApp({
    config: makeConfig({
      afterstoryTtlHours: 24,
      afterstoryCleanupIntervalMinutes: 60,
    }),
    llmClient: createFakeLlm(),
    logger: silentLogger,
    store: startupStore,
  });
  await waitFor(async () => (await startupStore.readAfterstory(startupPlayer, oldDoc.id)) === null);
  assert.ok(await startupStore.readAfterstory(startupPlayer, keepDoc.id));
});

test('删除源会话会级联删除后日谈临时文件', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await seedSession(store, playerId);
  const entered = await enterAfterstory(app, playerId, session.id);
  assert.equal(entered.status, 201);
  const afterstoryId = entered.body.afterstory.id;

  const deleted = await as(
    request(app).delete(`/api/sessions/${session.id}`),
    playerId,
  );
  assert.equal(deleted.status, 204);
  assert.equal(await store.readAfterstory(playerId, afterstoryId), null);
  assert.deepEqual(await store.listAfterstory(playerId), []);
  const gone = await getAfterstory(app, playerId, afterstoryId);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error.code, 'AFTERSTORY_NOT_FOUND');
});
