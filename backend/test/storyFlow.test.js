import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { LIMITS } from '../src/config/limits.js';
import { createMemoryPlayerStore } from '../src/storage/playerStore.js';

/**
 * 剧情引擎端到端流程测试（docs/02-story-engine.md §11.4）。
 * 通过 HTTP 接口 + 模拟 LLM 覆盖：完整流程、保底结局、结局后拦截、
 * 结局前记忆抽取、后日谈隔离、SSE 顺序、读档回滚与剧情开关。
 */

const silentLogger = { info() {}, warn() {}, error() {} };
const PLAYER_HEADER = 'X-Player-Id';
const DEFAULT_REPLY = '（轻轻点了点头）嗯，我在听。';

function newPlayerId() {
  return crypto.randomUUID();
}

function makeConfig(overrides = {}) {
  return {
    ...loadConfig({}),
    rateLimitMaxRequests: 1000,
    rateLimitWindowMs: 60000,
    playerChatRateLimitMax: 1000,
    playerStore: 'memory',
    memoryEnabled: false,
    ...overrides,
  };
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

function sanitizeOptions(options = {}) {
  return {
    model: options.model,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    timeoutMs: options.timeoutMs,
    hasSignal: options.signal instanceof AbortSignal,
  };
}

/** 从判定 Prompt 的候选项行（`- id｜title`）中提取候选 ID */
function extractCandidateIds(messages) {
  const prompt = messages?.[1]?.content ?? '';
  return [...prompt.matchAll(/^- ([^\s｜]+)｜/gm)].map((match) => match[1]);
}

function defaultJudgeReply(messages) {
  const prompt = messages?.[1]?.content ?? '';
  const ids = extractCandidateIds(messages);
  if (prompt.includes('【候选结局】')) {
    const id = ids[0] ?? null;
    return JSON.stringify({
      ending: { id, triggered: Boolean(id), confidence: id ? 0.95 : 0, reason: '测试' },
    });
  }
  return JSON.stringify({
    events: ids.map((id) => ({ id, triggered: true, confidence: 0.95 })),
  });
}

function createFlowLlm({ reply = DEFAULT_REPLY, judge = null, extraction = null } = {}) {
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
          options: sanitizeOptions(options),
        });
        if (typeof extraction === 'function') {
          const result = extraction(messages, extractionCalls.length);
          if (result !== undefined) return result;
        }
        return JSON.stringify({ facts: [], summary: '' });
      }
      if (isStoryJudgeRequest(messages)) {
        judgeCalls.push({
          messages: structuredClone(messages),
          options: sanitizeOptions(options),
        });
        if (typeof judge === 'function') {
          const result = judge(messages, judgeCalls.length);
          if (result !== undefined) return result;
        }
        return defaultJudgeReply(messages);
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

function createHarness({ llm = createFlowLlm(), config = {}, logger = silentLogger, store } = {}) {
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

function getSession(app, playerId, sessionId) {
  return as(request(app).get(`/api/sessions/${sessionId}`), playerId);
}

function getStory(app, playerId, sessionId) {
  return as(request(app).get(`/api/sessions/${sessionId}/story`), playerId);
}

function getMemory(app, playerId, sessionId) {
  return as(request(app).get(`/api/sessions/${sessionId}/memory`), playerId);
}

function createSave(app, playerId, body) {
  return as(request(app).post('/api/saves'), playerId).send(body);
}

function loadSave(app, playerId, saveId, body = {}) {
  return as(request(app).post(`/api/saves/${saveId}/load`), playerId).send(body);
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

function parseWindowIds(messages) {
  const userPrompt = messages?.[1]?.content ?? '';
  const dialogue = userPrompt.split('【新增对话】')[1] ?? '';
  return [...dialogue.matchAll(/^\[(msg_[^\]]+)\]/gm)].map((match) => match[1]);
}

async function sendTurn(app, playerId, sessionId, index, { message, stream = false } = {}) {
  const payload = {
    characterId: 'zhixia',
    sessionId,
    message: message ?? `第${index}轮对话`,
    clientMessageId: `c-${index}`,
  };
  if (stream) {
    const res = await streamChat(app, playerId, payload);
    assert.equal(res.status, 200);
    return parseSse(res.text);
  }
  const res = await chat(app, playerId, payload);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  return res.body;
}

/** 按默认判定（所有语义候选都触发）推进到「雨停之后」结局 */
async function playRainClearFlow(app, playerId) {
  const created = await createSession(app, playerId);
  assert.equal(created.status, 201);
  const sessionId = created.body.id;
  let last = null;
  for (let index = 1; index <= 9; index += 1) {
    last = await sendTurn(app, playerId, sessionId, index);
  }
  return { sessionId, last };
}

// ---------------------------------------------------------------------------
// 完整流程
// ---------------------------------------------------------------------------

test('知夏完整流程：事件触发、任务完成、章节推进与自动结局', async () => {
  const llm = createFlowLlm();
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId);
  assert.equal(created.status, 201);
  const sessionId = created.body.id;

  // 第 1、2 轮：章节内回合数不足，没有候选事件，也不调用判定模型
  for (let index = 1; index <= 2; index += 1) {
    const body = await sendTurn(app, playerId, sessionId, index);
    assert.deepEqual(body.story, []);
    assert.equal(body.state.chapterId, 'zhixia-ch1');
    assert.equal(body.state.affinity, 0);
    assert.equal(body.state.endingId, null);
  }
  assert.equal(llm.judgeCalls.length, 0);
  assert.equal(llm.chatCalls.length, 2);

  // 对话 Prompt 已注入当前剧情
  const systemPrompt = llm.chatCalls[1][0].content;
  assert.ok(systemPrompt.includes('【当前剧情】'));
  assert.ok(systemPrompt.includes('章节：第一章 · 雨季来信'));
  assert.ok(systemPrompt.includes('关系：陌生'));
  assert.ok(systemPrompt.includes('【剧情规则】'));

  // 第 3 轮：rain_talk 语义事件 → 好感 +8、开启任务「未寄出的信」
  const turn3 = await sendTurn(app, playerId, sessionId, 3);
  assert.equal(llm.judgeCalls.length, 1);
  const judgePrompt3 = llm.judgeCalls[0].messages[1].content;
  assert.ok(judgePrompt3.includes('- zhixia.ch1.rain_talk｜雨声里的沉默'));
  assert.ok(judgePrompt3.includes('触发意图：玩家主动问起知夏为什么喜欢下雨天'));
  assert.ok(!judgePrompt3.includes('知夏望向窗外'));
  assert.ok(!judgePrompt3.includes('未寄出的信'));
  assert.deepEqual(llm.judgeCalls[0].options, {
    model: 'gpt-4o-mini',
    temperature: 0,
    maxTokens: LIMITS.STORY_JUDGE_MAX_TOKENS,
    timeoutMs: LIMITS.STORY_JUDGE_TIMEOUT_MS,
    hasSignal: true,
  });

  assert.equal(turn3.state.chapterId, 'zhixia-ch1');
  assert.equal(turn3.state.chapterTitle, '第一章 · 雨季来信');
  assert.equal(turn3.state.affinity, 8);
  assert.equal(turn3.state.affinityBand, '陌生');
  assert.deepEqual(turn3.state.activeQuest, { id: 'zhixia.quest.letter', title: '未寄出的信' });
  assert.deepEqual(turn3.state.completedQuestIds, []);
  assert.equal(turn3.state.endingId, null);
  assert.equal(turn3.story.length, 2);
  for (const event of turn3.story) {
    assert.match(event.id, /^log_/);
    assert.deepEqual(Object.keys(event).sort(), ['effects', 'id', 'refId', 'text', 'title', 'type']);
  }
  assert.deepEqual(
    turn3.story.map((event) => ({
      type: event.type,
      refId: event.refId,
      title: event.title,
      text: event.text,
      effects: event.effects,
    })),
    [
      {
        type: 'event',
        refId: 'zhixia.ch1.rain_talk',
        title: '雨声里的沉默',
        text: '知夏望向窗外。雨点顺着玻璃慢慢滑下去，她沉默了一会儿，才说起那封一直没有寄出的信。',
        effects: [
          { type: 'affinity', delta: 8 },
          { type: 'quest_start', title: '未寄出的信' },
        ],
      },
      {
        type: 'quest_start',
        refId: 'zhixia.quest.letter',
        title: '未寄出的信',
        text: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
        effects: [],
      },
    ],
  );

  // 第 4 轮：rain_talk 已触发、find_letter 回合数不足 → 无事件、无判定
  const turn4 = await sendTurn(app, playerId, sessionId, 4);
  assert.deepEqual(turn4.story, []);
  assert.equal(turn4.state.affinity, 8);
  assert.equal(llm.judgeCalls.length, 1);

  // 第 5 轮：find_letter 触发 → 任务完成 → 好感 +10 → 进入第二章
  const turn5 = await sendTurn(app, playerId, sessionId, 5);
  assert.equal(llm.judgeCalls.length, 2);
  const judgePrompt5 = llm.judgeCalls[1].messages[1].content;
  assert.ok(judgePrompt5.includes('- zhixia.ch1.find_letter｜一起找信'));
  assert.ok(judgePrompt5.includes('进行中的任务：未寄出的信'));
  assert.ok(
    judgePrompt5.includes('- 知夏向你提起了一封没有寄出的信，那是写给一位很重要的朋友的。'),
  );
  assert.ok(!judgePrompt5.includes('你们把旧诗集一页页翻开'));

  assert.equal(turn5.state.chapterId, 'zhixia-ch2');
  assert.equal(turn5.state.chapterTitle, '第二章 · 雨停之后');
  assert.equal(turn5.state.affinity, 30);
  assert.equal(turn5.state.affinityBand, '有些熟悉');
  assert.equal(turn5.state.activeQuest, null);
  assert.deepEqual(turn5.state.completedQuestIds, ['zhixia.quest.letter']);
  assert.equal(turn5.state.endingId, null);
  assert.deepEqual(
    turn5.story.map((event) => ({
      type: event.type,
      refId: event.refId,
      title: event.title,
      text: event.text,
      effects: event.effects,
    })),
    [
      {
        type: 'event',
        refId: 'zhixia.ch1.find_letter',
        title: '一起找信',
        text: '你们把旧诗集一页页翻开。知夏的手指停在某一页，那里夹着一个已经有些泛黄的信封。',
        effects: [{ type: 'affinity', delta: 12 }],
      },
      {
        type: 'quest_complete',
        refId: 'zhixia.quest.letter',
        title: '未寄出的信',
        text: '信终于被重新装进信封。知夏看着收信人的地址，轻轻说：“也许，这次可以寄出去了。”',
        effects: [
          { type: 'affinity', delta: 10 },
          { type: 'chapter_advance', title: '第二章 · 雨停之后' },
        ],
      },
      {
        type: 'chapter_advance',
        refId: 'zhixia-ch2',
        title: '第二章 · 雨停之后',
        text: '信有了去处，你们之间有些话也到了该说的时候。',
        effects: [],
      },
    ],
  );

  // 第 6 轮：第二章第 1 回合自动事件 waiting（+5 → 35），不调用判定
  const turn6 = await sendTurn(app, playerId, sessionId, 6);
  assert.equal(llm.judgeCalls.length, 2);
  assert.equal(turn6.state.chapterId, 'zhixia-ch2');
  assert.equal(turn6.state.affinity, 35);
  assert.equal(turn6.story.length, 1);
  assert.deepEqual(
    {
      type: turn6.story[0].type,
      refId: turn6.story[0].refId,
      title: turn6.story[0].title,
      effects: turn6.story[0].effects,
    },
    {
      type: 'event',
      refId: 'zhixia.ch2.waiting',
      title: '等待回信',
      effects: [{ type: 'affinity', delta: 5 }],
    },
  );

  // 第 7 轮：bookstore 语义事件（+10 → 45）
  const turn7 = await sendTurn(app, playerId, sessionId, 7);
  assert.equal(llm.judgeCalls.length, 3);
  const judgePrompt7 = llm.judgeCalls[2].messages[1].content;
  assert.ok(judgePrompt7.includes('- zhixia.ch2.bookstore｜旧书店的约定'));
  assert.ok(judgePrompt7.includes('章节：第二章 · 雨停之后'));
  assert.equal(turn7.state.affinity, 45);
  assert.equal(turn7.state.affinityBand, '亲近');
  assert.deepEqual(
    turn7.story.map((event) => ({
      type: event.type,
      refId: event.refId,
      title: event.title,
      effects: event.effects,
    })),
    [
      {
        type: 'event',
        refId: 'zhixia.ch2.bookstore',
        title: '旧书店的约定',
        effects: [{ type: 'affinity', delta: 10 }],
      },
    ],
  );

  // 第 8 轮：promise 需要章节内第 4 回合 → 无事件、无判定
  const turn8 = await sendTurn(app, playerId, sessionId, 8);
  assert.deepEqual(turn8.story, []);
  assert.equal(turn8.state.affinity, 45);
  assert.equal(llm.judgeCalls.length, 3);

  // 第 9 轮：promise 触发（+10 → 55）→ 自动结局 rain_clear
  const turn9 = await sendTurn(app, playerId, sessionId, 9);
  assert.equal(llm.judgeCalls.length, 4);
  const judgePrompt9 = llm.judgeCalls[3].messages[1].content;
  assert.ok(judgePrompt9.includes('- zhixia.ch2.promise｜想继续陪着你'));
  assert.equal(turn9.state.chapterId, 'zhixia-ch2');
  assert.equal(turn9.state.affinity, 55);
  assert.equal(turn9.state.affinityBand, '亲近');
  assert.equal(turn9.state.activeQuest, null);
  assert.deepEqual(turn9.state.completedQuestIds, ['zhixia.quest.letter']);
  assert.equal(turn9.state.endingId, 'zhixia.ending.rain_clear');
  assert.deepEqual(
    turn9.story.map((event) => ({
      type: event.type,
      refId: event.refId,
      title: event.title,
      text: event.text,
      effects: event.effects,
    })),
    [
      {
        type: 'event',
        refId: 'zhixia.ch2.promise',
        title: '想继续陪着你',
        text: '知夏愣了一下，低下头，耳尖慢慢红了。“……嗯。那你要说到做到。”',
        effects: [{ type: 'affinity', delta: 10 }],
      },
      {
        type: 'ending',
        refId: 'zhixia.ending.rain_clear',
        title: '雨停之后',
        text: '你们约好了下一次见面。',
        effects: [],
      },
    ],
  );

  assert.equal(llm.chatCalls.length, 9);
  assert.equal(llm.judgeCalls.length, 4);
  assert.equal(llm.extractionCalls.length, 0);

  // 落库状态与公开结局（不泄露 afterstoryPrompt / systemPrompt）
  const sessionRes = await getSession(app, playerId, sessionId);
  assert.equal(sessionRes.status, 200);
  const session = sessionRes.body;
  assert.equal(session.status, 'ended');
  assert.equal(session.story.endingId, 'zhixia.ending.rain_clear');
  assert.equal(session.story.totalUserTurns, 9);
  assert.equal(session.story.log.length, 9);
  assert.deepEqual(
    session.story.log.map((entry) => [entry.type, entry.refId]),
    [
      ['event', 'zhixia.ch1.rain_talk'],
      ['quest_start', 'zhixia.quest.letter'],
      ['event', 'zhixia.ch1.find_letter'],
      ['quest_complete', 'zhixia.quest.letter'],
      ['chapter_advance', 'zhixia-ch2'],
      ['event', 'zhixia.ch2.waiting'],
      ['event', 'zhixia.ch2.bookstore'],
      ['event', 'zhixia.ch2.promise'],
      ['ending', 'zhixia.ending.rain_clear'],
    ],
  );
  for (const entry of session.story.log) {
    assert.match(entry.id, /^log_/);
    assert.match(entry.messageId, /^msg_/);
    assert.equal(typeof entry.at, 'string');
  }
  assert.equal(session.story.log[8].messageId, turn9.assistantMessageId);

  // 有效注记：6 条，按触发顺序保存，过期回合正确
  assert.deepEqual(
    session.story.notes.map((note) => ({ text: note.text, expiresAtTurn: note.expiresAtTurn })),
    [
      {
        text: '知夏向你提起了一封没有寄出的信，那是写给一位很重要的朋友的。',
        expiresAtTurn: 15,
      },
      { text: '你们在旧诗集里找到了那封没有寄出的信。', expiresAtTurn: 17 },
      { text: '你和知夏找到了那封信，她已经决定把它寄出去。', expiresAtTurn: 20 },
      { text: '知夏已经把信寄了出去，现在能做的只有等回信。', expiresAtTurn: 16 },
      { text: '你和知夏约好以后一起去旧书店。', expiresAtTurn: 19 },
      { text: '你告诉知夏，想继续陪在她身边。', expiresAtTurn: 24 },
    ],
  );
  assert.deepEqual(session.story.flags, {
    heardAboutLetter: true,
    foundLetter: true,
    letterReady: true,
    bookstore: true,
    promised: true,
  });
  assert.deepEqual(session.story.triggeredEventIds, [
    'zhixia.ch1.rain_talk',
    'zhixia.ch1.find_letter',
    'zhixia.ch2.waiting',
    'zhixia.ch2.bookstore',
    'zhixia.ch2.promise',
  ]);
  assert.deepEqual(session.currentChapter, {
    id: 'zhixia-ch2',
    title: '第二章 · 雨停之后',
    summary: '信有了去处，你们之间有些话也到了该说的时候。',
  });
  assert.equal(session.activeQuest, null);
  assert.deepEqual(Object.keys(session.ending).sort(), ['epilogue', 'id', 'title']);
  assert.equal(session.ending.id, 'zhixia.ending.rain_clear');
  assert.equal(session.ending.title, '雨停之后');
  assert.ok(session.ending.epilogue.startsWith('雨是在傍晚停的。'));
  assert.equal('systemPrompt' in session.character, false);
  assert.ok(!JSON.stringify(session).includes('雨停之后，你们约好了下周六一起去旧书店'));
  assert.ok(!JSON.stringify(session).includes('雨是在傍晚停的。\n\n'));

  // 剧情接口
  const storyRes = await getStory(app, playerId, sessionId);
  assert.equal(storyRes.status, 200);
  assert.deepEqual(storyRes.body.state, {
    chapterId: 'zhixia-ch2',
    affinity: 55,
    affinityBand: '亲近',
    activeQuestId: null,
    completedQuestIds: ['zhixia.quest.letter'],
    endingId: 'zhixia.ending.rain_clear',
    totalUserTurns: 9,
  });
  assert.deepEqual(storyRes.body.chapter, {
    id: 'zhixia-ch2',
    title: '第二章 · 雨停之后',
    summary: '信有了去处，你们之间有些话也到了该说的时候。',
  });
  assert.equal(storyRes.body.quest, null);
  assert.deepEqual(storyRes.body.completedQuests, [
    { id: 'zhixia.quest.letter', title: '未寄出的信' },
  ]);
  assert.deepEqual(Object.keys(storyRes.body.ending).sort(), ['epilogue', 'id', 'title']);
  assert.deepEqual(storyRes.body.log, session.story.log);
});

// ---------------------------------------------------------------------------
// 保底结局
// ---------------------------------------------------------------------------

test('保底结局：第二章第 14 轮未达成约定时进入「未寄出的信」', async () => {
  const judge = (messages) => {
    const ids = extractCandidateIds(messages);
    if (
      ids.includes('zhixia.ch1.rain_talk') ||
      ids.includes('zhixia.ch1.find_letter')
    ) {
      return JSON.stringify({
        events: ids.map((id) => ({ id, triggered: true, confidence: 0.95 })),
      });
    }
    return JSON.stringify({ events: [] });
  };
  const llm = createFlowLlm({ judge });
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId);
  const sessionId = created.body.id;

  // 第一章 5 轮：只触发 rain_talk 与 find_letter，进入第二章
  let last = null;
  for (let index = 1; index <= 5; index += 1) {
    last = await sendTurn(app, playerId, sessionId, index);
  }
  assert.equal(last.state.chapterId, 'zhixia-ch2');
  assert.equal(last.state.affinity, 30);

  // 第二章第 1 轮：自动事件 waiting（+5 → 35）
  const ch2Turn1 = await sendTurn(app, playerId, sessionId, 6);
  assert.equal(ch2Turn1.state.affinity, 35);
  assert.equal(ch2Turn1.state.endingId, null);
  assert.deepEqual(ch2Turn1.story.map((event) => event.refId), ['zhixia.ch2.waiting']);

  // 第二章第 2–13 轮：bookstore 候选被判定为不触发，promise 好感不足
  for (let index = 7; index <= 18; index += 1) {
    const body = await sendTurn(app, playerId, sessionId, index);
    assert.equal(body.state.chapterId, 'zhixia-ch2');
    assert.equal(body.state.affinity, 35);
    assert.equal(body.state.endingId, null);
    assert.deepEqual(body.story, []);
  }

  // 第二章第 14 轮（总计第 19 轮）：触发保底结局
  const finalTurn = await sendTurn(app, playerId, sessionId, 19);
  assert.equal(finalTurn.state.chapterId, 'zhixia-ch2');
  assert.equal(finalTurn.state.affinity, 35);
  assert.equal(finalTurn.state.affinityBand, '有些熟悉');
  assert.equal(finalTurn.state.endingId, 'zhixia.ending.unsent_letter');
  assert.equal(finalTurn.story.length, 1);
  assert.deepEqual(
    {
      type: finalTurn.story[0].type,
      refId: finalTurn.story[0].refId,
      title: finalTurn.story[0].title,
      text: finalTurn.story[0].text,
      effects: finalTurn.story[0].effects,
    },
    {
      type: 'ending',
      refId: 'zhixia.ending.unsent_letter',
      title: '未寄出的信',
      text: '信寄出了，人还没走近。',
      effects: [],
    },
  );

  // 判定调用：第一章 2 次 + 第二章 bookstore 候选 13 次
  assert.equal(llm.judgeCalls.length, 15);
  assert.equal(llm.chatCalls.length, 19);

  const session = await getSession(app, playerId, sessionId);
  assert.equal(session.body.status, 'ended');
  assert.equal(session.body.ending.id, 'zhixia.ending.unsent_letter');
  assert.equal(session.body.ending.title, '未寄出的信');
  assert.ok(session.body.ending.epilogue.startsWith('信最终还是寄出去了。'));
  assert.equal(session.body.story.log.length, 7);
  assert.deepEqual(
    session.body.story.log.map((entry) => entry.type),
    ['event', 'quest_start', 'event', 'quest_complete', 'chapter_advance', 'event', 'ending'],
  );
  assert.equal(session.body.story.totalUserTurns, 19);
  assert.deepEqual(session.body.story.flags, {
    heardAboutLetter: true,
    foundLetter: true,
    letterReady: true,
  });
  // 过期注记被清理，只剩未过期的一条
  assert.deepEqual(
    session.body.story.notes.map((note) => note.text),
    ['你和知夏找到了那封信，她已经决定把它寄出去。'],
  );
  assert.equal(session.body.story.notes[0].expiresAtTurn, 20);
});

// ---------------------------------------------------------------------------
// 结局后与后日谈隔离
// ---------------------------------------------------------------------------

test('结局后继续发送消息返回 409 SESSION_ENDED，不调用模型也不修改剧情', async () => {
  const llm = createFlowLlm();
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const { sessionId } = await playRainClearFlow(app, playerId);
  const before = await getSession(app, playerId, sessionId);
  assert.equal(before.body.status, 'ended');
  const chatCallsBefore = llm.chatCalls.length;
  const judgeCallsBefore = llm.judgeCalls.length;

  const res = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '还在吗？',
    clientMessageId: 'c-after',
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, 'SESSION_ENDED');

  // 流式请求同样被拦截
  const streamRes = await streamChat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '还在吗？',
    clientMessageId: 'c-after-stream',
  });
  assert.equal(streamRes.status, 409);
  assert.equal(streamRes.body.error.code, 'SESSION_ENDED');

  assert.equal(llm.chatCalls.length, chatCallsBefore);
  assert.equal(llm.judgeCalls.length, judgeCallsBefore);
  assert.equal(llm.extractionCalls.length, 0);

  const after = await getSession(app, playerId, sessionId);
  assert.deepEqual(after.body.story, before.body.story);
  assert.equal(after.body.messages.length, before.body.messages.length);
});

test('结局触发时完成最后一次记忆抽取，结局后记忆保留', async () => {
  const llm = createFlowLlm({
    extraction: (messages) => {
      const ids = parseWindowIds(messages);
      return JSON.stringify({
        facts: [
          {
            op: 'add',
            targetId: null,
            category: 'event',
            key: '约定',
            value: '约好周六见',
            detail: '',
            confidence: 0.9,
            sourceMessageIds: [ids[ids.length - 1]],
          },
        ],
        summary: '结局前最后一次抽取。',
      });
    },
  });
  const { app } = createHarness({
    llm,
    config: {
      memoryEnabled: true,
      memoryExtractEveryTurns: 1000,
      memoryExtractWindowMessages: 30,
      playerChatRateLimitMax: 1000,
    },
  });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId);
  const sessionId = created.body.id;

  for (let index = 1; index <= 8; index += 1) {
    await sendTurn(app, playerId, sessionId, index);
  }
  // 未达到自动抽取阈值，普通回合不触发抽取
  assert.equal(llm.extractionCalls.length, 0);

  const ending = await sendTurn(app, playerId, sessionId, 9);
  assert.equal(ending.state.endingId, 'zhixia.ending.rain_clear');
  assert.equal(llm.extractionCalls.length, 1);

  // 抽取请求包含结局轮的最新对话
  const extractionPrompt = llm.extractionCalls[0].messages[1].content;
  assert.ok(extractionPrompt.includes('第9轮对话'));
  assert.ok(parseWindowIds(llm.extractionCalls[0].messages).length > 0);

  const memory = await getMemory(app, playerId, sessionId);
  assert.equal(memory.status, 200);
  assert.equal(memory.body.summary, '结局前最后一次抽取。');
  assert.equal(memory.body.facts.length, 1);
  assert.equal(memory.body.facts[0].key, '约定');
  assert.equal(memory.body.facts[0].value, '约好周六见');
  assert.ok(memory.body.lastExtractedAt);
  assert.equal(memory.body.turnsSinceExtraction, 0);

  const session = await getSession(app, playerId, sessionId);
  assert.equal(session.body.status, 'ended');
  assert.equal(session.body.memory.summary, '结局前最后一次抽取。');
  assert.equal(session.body.memory.facts.length, 1);

  // 结局后发消息被拦截，不再触发抽取，记忆保持不变
  const blocked = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId,
    message: '还在吗？',
    clientMessageId: 'c-after',
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'SESSION_ENDED');
  assert.equal(llm.extractionCalls.length, 1);
  const memoryAfter = await getMemory(app, playerId, sessionId);
  assert.deepEqual(memoryAfter.body, memory.body);
});

test('后日谈会话（aft_）在剧情接口中直接 404，不调用模型也不写入会话', async () => {
  const aftSessionId = `aft_${crypto.randomUUID()}`;

  // 默认开启后日谈，但后日谈运行时尚未接入（Phase 3.5）
  const llm = createFlowLlm();
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const res = await chat(app, playerId, {
    characterId: 'zhixia',
    sessionId: aftSessionId,
    message: '好久不见',
    clientMessageId: 'c-aft',
  });
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, 'AFTERSTORY_NOT_FOUND');
  assert.equal(llm.chatCalls.length, 0);
  assert.equal(llm.judgeCalls.length, 0);
  assert.equal(llm.extractionCalls.length, 0);
  const list = await as(request(app).get('/api/sessions'), playerId);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.sessions, []);

  // 关闭后日谈开关
  const llm2 = createFlowLlm();
  const { app: disabledApp } = createHarness({
    llm: llm2,
    config: { afterstoryEnabled: false },
  });
  const player2 = newPlayerId();
  const res2 = await chat(disabledApp, player2, {
    characterId: 'zhixia',
    sessionId: aftSessionId,
    message: '好久不见',
    clientMessageId: 'c-aft',
  });
  assert.equal(res2.status, 404);
  assert.equal(res2.body.error.code, 'AFTERSTORY_DISABLED');
  assert.equal(
    llm2.chatCalls.length + llm2.judgeCalls.length + llm2.extractionCalls.length,
    0,
  );
  const list2 = await as(request(disabledApp).get('/api/sessions'), player2);
  assert.deepEqual(list2.body.sessions, []);
});

// ---------------------------------------------------------------------------
// SSE 顺序与载荷
// ---------------------------------------------------------------------------

test('SSE 流式：story 事件先于 done，done 载荷与落库状态一致', async () => {
  const llm = createFlowLlm();
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId);
  const sessionId = created.body.id;

  await sendTurn(app, playerId, sessionId, 1);
  await sendTurn(app, playerId, sessionId, 2);

  // 第 3 轮（rain_talk + quest_start）使用流式
  const sse3 = await sendTurn(app, playerId, sessionId, 3, { stream: true });
  assert.deepEqual(
    sse3.map((item) => item.event),
    ['delta', 'story', 'done'],
  );
  assert.equal(sse3[0].data.text, DEFAULT_REPLY);
  assert.deepEqual(sse3[1].data.events, sse3[2].data.story);
  assert.deepEqual(
    sse3[1].data.events.map((event) => event.refId),
    ['zhixia.ch1.rain_talk', 'zhixia.quest.letter'],
  );
  const done3 = sse3[2].data;
  assert.equal(done3.reply, DEFAULT_REPLY);
  assert.equal(done3.sessionId, sessionId);
  assert.match(done3.userMessageId, /^msg_/);
  assert.match(done3.assistantMessageId, /^msg_/);
  assert.equal(done3.state.affinity, 8);
  assert.deepEqual(done3.state.activeQuest, {
    id: 'zhixia.quest.letter',
    title: '未寄出的信',
  });

  for (let index = 4; index <= 8; index += 1) {
    await sendTurn(app, playerId, sessionId, index);
  }

  // 第 9 轮（promise + ending）使用流式
  const sse9 = await sendTurn(app, playerId, sessionId, 9, { stream: true });
  assert.deepEqual(
    sse9.map((item) => item.event),
    ['delta', 'story', 'done'],
  );
  const storyIndex = sse9.findIndex((item) => item.event === 'story');
  const doneIndex = sse9.findIndex((item) => item.event === 'done');
  assert.ok(storyIndex >= 0 && storyIndex < doneIndex);

  const done9 = sse9[doneIndex].data;
  assert.deepEqual(sse9[storyIndex].data.events, done9.story);
  assert.deepEqual(
    done9.story.map((event) => [event.type, event.refId]),
    [
      ['event', 'zhixia.ch2.promise'],
      ['ending', 'zhixia.ending.rain_clear'],
    ],
  );
  assert.deepEqual(done9.story[1].effects, []);
  assert.equal(done9.state.endingId, 'zhixia.ending.rain_clear');
  assert.equal(done9.state.chapterId, 'zhixia-ch2');
  assert.equal(done9.state.affinity, 55);
  assert.equal(done9.state.affinityBand, '亲近');
  assert.equal(done9.state.activeQuest, null);
  assert.deepEqual(done9.state.completedQuestIds, ['zhixia.quest.letter']);

  const session = await getSession(app, playerId, sessionId);
  assert.equal(session.body.status, 'ended');
  const story = await getStory(app, playerId, sessionId);
  assert.equal(story.body.state.totalUserTurns, 9);
  assert.deepEqual(done9.state, {
    chapterId: story.body.state.chapterId,
    chapterTitle: story.body.chapter.title,
    affinity: story.body.state.affinity,
    affinityBand: story.body.state.affinityBand,
    activeQuest: story.body.quest
      ? { id: story.body.quest.id, title: story.body.quest.title }
      : null,
    completedQuestIds: story.body.state.completedQuestIds,
    endingId: story.body.state.endingId,
  });
  assert.deepEqual(
    story.body.log.map((entry) => entry.id),
    session.body.story.log.map((entry) => entry.id),
  );
});

// ---------------------------------------------------------------------------
// 存档 / 读档回滚
// ---------------------------------------------------------------------------

test('读档到第二章开头：剧情状态随存档快照回滚，后续事件正常触发', async () => {
  const llm = createFlowLlm();
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId);
  const sessionId = created.body.id;

  for (let index = 1; index <= 5; index += 1) {
    await sendTurn(app, playerId, sessionId, index);
  }
  const atCh2 = await getStory(app, playerId, sessionId);
  assert.equal(atCh2.body.state.chapterId, 'zhixia-ch2');
  assert.equal(atCh2.body.state.affinity, 30);
  assert.equal(atCh2.body.log.length, 5);

  const save = await createSave(app, playerId, { sessionId, name: '第二章开头' });
  assert.equal(save.status, 201);
  assert.equal(save.body.chapterId, 'zhixia-ch2');
  assert.equal(save.body.endingId, null);
  assert.equal(save.body.messageCount, 11);
  const full = await as(request(app).get(`/api/saves/${save.body.id}`), playerId);
  assert.equal(full.status, 200);
  const snapshotStory = full.body.snapshot.story;
  assert.equal(snapshotStory.chapterId, 'zhixia-ch2');
  assert.equal(snapshotStory.affinity, 30);
  assert.equal(snapshotStory.log.length, 5);

  // 原会话继续推进到好感 45
  const turn6 = await sendTurn(app, playerId, sessionId, 6);
  assert.equal(turn6.state.affinity, 35);
  const turn7 = await sendTurn(app, playerId, sessionId, 7);
  assert.equal(turn7.state.affinity, 45);
  const judgeCallsBeforeLoad = llm.judgeCalls.length;

  // 分支读档：旧会话归档，新会话从快照继续
  const loaded = await loadSave(app, playerId, save.body.id, { mode: 'branch' });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.mode, 'branch');
  assert.equal(loaded.body.archivedSessionId, sessionId);
  const loadedSession = loaded.body.session;
  assert.notEqual(loadedSession.id, sessionId);
  assert.equal(loadedSession.status, 'active');
  assert.equal(loadedSession.source, 'save-load');
  assert.deepEqual(loadedSession.story, snapshotStory);

  const old = await getSession(app, playerId, sessionId);
  assert.equal(old.body.status, 'archived');

  const loadedStory = await getStory(app, playerId, loadedSession.id);
  assert.equal(loadedStory.status, 200);
  assert.equal(loadedStory.body.state.chapterId, 'zhixia-ch2');
  assert.equal(loadedStory.body.state.affinity, 30);
  assert.equal(loadedStory.body.state.affinityBand, '有些熟悉');
  assert.equal(loadedStory.body.state.totalUserTurns, 5);
  assert.equal(loadedStory.body.state.endingId, null);
  assert.deepEqual(loadedStory.body.state.completedQuestIds, ['zhixia.quest.letter']);
  assert.equal(loadedStory.body.chapter.title, '第二章 · 雨停之后');
  assert.equal(loadedStory.body.quest, null);
  assert.deepEqual(loadedStory.body.completedQuests, [
    { id: 'zhixia.quest.letter', title: '未寄出的信' },
  ]);
  assert.equal(loadedStory.body.ending, null);
  assert.equal(loadedStory.body.log.length, 5);
  assert.deepEqual(loadedStory.body.log, snapshotStory.log);

  // 读档后的新会话：下一轮触发第二章自动事件 waiting（+5 → 35）
  const next = await sendTurn(app, playerId, loadedSession.id, 6);
  assert.equal(next.state.chapterId, 'zhixia-ch2');
  assert.equal(next.state.affinity, 35);
  assert.equal(next.state.affinityBand, '有些熟悉');
  assert.deepEqual(next.story.map((event) => event.refId), ['zhixia.ch2.waiting']);
  assert.equal(llm.judgeCalls.length, judgeCallsBeforeLoad);
});

// ---------------------------------------------------------------------------
// 剧情开关
// ---------------------------------------------------------------------------

test('STORY_ENABLED=false：不判定、不执行效果，SSE 无 story 事件且不注入剧情 Prompt', async () => {
  const llm = createFlowLlm();
  const { app } = createHarness({ llm, config: { storyEnabled: false } });
  const playerId = newPlayerId();
  const created = await createSession(app, playerId);
  const sessionId = created.body.id;

  const sse = await sendTurn(app, playerId, sessionId, 1, { stream: true });
  assert.deepEqual(
    sse.map((item) => item.event),
    ['delta', 'done'],
  );
  const done = sse[1].data;
  assert.equal(done.reply, DEFAULT_REPLY);
  assert.deepEqual(done.story, []);
  assert.deepEqual(done.state, {
    chapterId: 'zhixia-ch1',
    chapterTitle: '第一章 · 雨季来信',
    affinity: 0,
    affinityBand: '陌生',
    activeQuest: null,
    completedQuestIds: [],
    endingId: null,
  });
  assert.equal(llm.chatCalls.length, 1);
  assert.equal(llm.judgeCalls.length, 0);
  assert.equal(llm.extractionCalls.length, 0);
  const systemPrompt = llm.chatCalls[0][0].content;
  assert.ok(!systemPrompt.includes('【当前剧情】'));
  assert.ok(!systemPrompt.includes('【剧情规则】'));

  // 非流式请求同样不触发剧情
  const second = await sendTurn(app, playerId, sessionId, 2);
  assert.deepEqual(second.story, []);
  assert.equal(second.state.affinity, 0);
  assert.equal(llm.judgeCalls.length, 0);

  const session = await getSession(app, playerId, sessionId);
  assert.equal(session.status, 200);
  assert.equal(session.body.status, 'active');
  assert.equal(session.body.story.affinity, 0);
  assert.equal(session.body.story.endingId, null);
  assert.deepEqual(session.body.story.log, []);
  assert.deepEqual(session.body.story.triggeredEventIds, []);
  assert.deepEqual(session.body.story.flags, {});
  assert.deepEqual(session.body.story.notes, []);
  assert.equal(session.body.story.totalUserTurns, 2);
  assert.equal(session.body.story.userTurnsInChapter, 2);
});
