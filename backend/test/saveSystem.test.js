import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { LIMITS } from '../src/config/limits.js';
import { createFilePlayerStore, createMemoryPlayerStore } from '../src/storage/playerStore.js';

const silentLogger = { info() {}, warn() {}, error() {} };
const PLAYER_HEADER = 'X-Player-Id';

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
    playerStore: 'memory',
    // 本文件聚焦存档系统；长期记忆由 memory.test.js 单独覆盖
    memoryEnabled: false,
    ...overrides,
  };
}

function isStoryJudgeRequest(messages) {
  return (
    Array.isArray(messages) &&
    typeof messages[0]?.content === 'string' &&
    messages[0].content.includes('剧情判定器')
  );
}

function createFakeLlm(handler = (messages, count) => `回复${count}`) {
  const calls = [];
  return {
    calls,
    isConfigured: () => true,
    async generateReply(messages) {
      if (isStoryJudgeRequest(messages)) return JSON.stringify({ events: [] });
      calls.push(structuredClone(messages));
      return handler(messages, calls.length);
    },
  };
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

async function createSession(app, playerId, characterId = 'zhixia') {
  const res = await as(request(app).post('/api/sessions'), playerId).send({ characterId });
  assert.equal(res.status, 201);
  return res.body;
}

async function sendChat(app, playerId, sessionId, message, clientMessageId, characterId = 'zhixia') {
  const res = await as(request(app).post('/api/chat'), playerId).send({
    characterId,
    sessionId,
    message,
    clientMessageId,
  });
  assert.equal(res.status, 200);
  return res.body;
}

function createSave(app, playerId, body) {
  return as(request(app).post('/api/saves'), playerId).send(body);
}

function loadSave(app, playerId, saveId, body = {}) {
  return as(request(app).post(`/api/saves/${saveId}/load`), playerId).send(body);
}

// ---------------------------------------------------------------------------
// 手动存档创建
// ---------------------------------------------------------------------------

test('创建存档：摘要、快照、名称与备注裁剪、参数校验', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const sessionId = session.id;

  // 尚无真实消息时：快照仅含问候语，preview 为空
  const greetingOnly = await createSave(app, playerId, { sessionId, name: '  起点  ' });
  assert.equal(greetingOnly.status, 201);
  assert.equal(greetingOnly.body.name, '起点');
  assert.equal(greetingOnly.body.kind, 'manual');
  assert.equal(greetingOnly.body.sessionId, sessionId);
  assert.equal(greetingOnly.body.characterId, 'zhixia');
  assert.equal(greetingOnly.body.messageCount, 1);
  assert.equal(greetingOnly.body.preview, '');
  assert.equal(greetingOnly.body.chapterId, 'zhixia-ch1');
  assert.equal(greetingOnly.body.endingId, null);
  assert.match(greetingOnly.body.id, /^sav_[0-9a-f-]{36}$/);

  // 进行一轮对话后存档
  const reply = await sendChat(app, playerId, sessionId, '你好', 'c1');
  const beforeSave = await as(request(app).get(`/api/sessions/${sessionId}`), playerId);
  await sleep(5);

  const created = await createSave(app, playerId, {
    sessionId,
    name: '长'.repeat(60),
    note: '备'.repeat(250),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.name.length, LIMITS.SAVE_NAME_MAX_LENGTH);
  assert.equal(created.body.messageCount, 3);
  assert.equal(created.body.preview, reply.reply.slice(0, LIMITS.PREVIEW_MAX_LENGTH));

  // 创建存档不修改会话与 updatedAt
  const afterSave = await as(request(app).get(`/api/sessions/${sessionId}`), playerId);
  assert.equal(afterSave.body.updatedAt, beforeSave.body.updatedAt);
  assert.deepEqual(afterSave.body.messages, beforeSave.body.messages);

  // 完整存档内容
  const saveId = created.body.id;
  const full = await as(request(app).get(`/api/saves/${saveId}`), playerId);
  assert.equal(full.status, 200);
  assert.equal(full.body.schemaVersion, 1);
  assert.equal(full.body.id, saveId);
  assert.equal(full.body.playerId, playerId);
  assert.equal(full.body.sessionId, sessionId);
  assert.equal(full.body.characterId, 'zhixia');
  assert.equal(full.body.kind, 'manual');
  assert.equal(full.body.note.length, LIMITS.SAVE_NOTE_MAX_LENGTH);
  assert.ok(!Number.isNaN(Date.parse(full.body.createdAt)));
  assert.equal(full.body.importedAt, undefined);
  assert.deepEqual(Object.keys(full.body.snapshot).sort(), [
    'characterId',
    'memory',
    'messages',
    'stats',
    'story',
  ]);
  assert.equal(full.body.snapshot.characterId, 'zhixia');
  assert.equal(full.body.snapshot.messages.length, 3);
  assert.equal(full.body.snapshot.messages[1].content, '你好');
  assert.equal(full.body.snapshot.messages[2].content, reply.reply);
  assert.equal(full.body.snapshot.story.totalUserTurns, 1);
  assert.equal(full.body.snapshot.stats.userTurns, 1);
  assert.equal(full.body.snapshot.memory.version, 1);

  // 同名允许、备注默认空串、note 为 null 视为空串
  const sameName = await createSave(app, playerId, { sessionId, name: '长'.repeat(60) });
  assert.equal(sameName.status, 201);
  const sameNameDoc = await as(request(app).get(`/api/saves/${sameName.body.id}`), playerId);
  assert.equal(sameNameDoc.body.note, '');

  const nullNote = await createSave(app, playerId, { sessionId, name: '带 null 备注', note: null });
  assert.equal(nullNote.status, 201);

  // 参数校验
  for (const [badBody, status, code] of [
    [{}, 400, 'INVALID_SESSION_ID'],
    [{ sessionId, name: '   ' }, 400, 'VALIDATION_ERROR'],
    [{ sessionId, name: 123 }, 400, 'VALIDATION_ERROR'],
    [{ sessionId, name: 'ok', note: 123 }, 400, 'VALIDATION_ERROR'],
    [{ sessionId: 'ses_bad', name: 'ok' }, 400, 'INVALID_SESSION_ID'],
    [{ sessionId: 'ses_12345678-1234-4123-8123-123456789012', name: 'ok' }, 404, 'SESSION_NOT_FOUND'],
  ]) {
    const res = await createSave(app, playerId, badBody);
    assert.equal(res.status, status, JSON.stringify(badBody));
    assert.equal(res.body.error.code, code, JSON.stringify(badBody));
  }

  // aft_ 会话不允许存档
  const aft = await createSave(app, playerId, {
    sessionId: 'aft_12345678-1234-4123-8123-123456789012',
    name: '后日谈',
  });
  assert.equal(aft.status, 409);
  assert.equal(aft.body.error.code, 'AFTERSTORY_READONLY');

  // 缺少 X-Player-Id
  const noHeader = await request(app).post('/api/saves').send({ sessionId, name: 'x' });
  assert.equal(noHeader.status, 400);
  assert.equal(noHeader.body.error.code, 'INVALID_PLAYER_ID');

  // 跨玩家：别人的会话不存在
  const other = await createSave(app, newPlayerId(), { sessionId, name: '越权' });
  assert.equal(other.status, 404);
  assert.equal(other.body.error.code, 'SESSION_NOT_FOUND');

  // 已归档 / 已结束的会话也可以存档
  const archivedRes = await as(request(app).patch(`/api/sessions/${sessionId}`), playerId).send({
    status: 'archived',
  });
  assert.equal(archivedRes.status, 200);
  const fromArchived = await createSave(app, playerId, { sessionId, name: '归档时存档' });
  assert.equal(fromArchived.status, 201);

  const endedSession = await createSession(app, playerId, 'baiye');
  const stored = await store.readSession(playerId, endedSession.id);
  stored.status = 'ended';
  stored.story.endingId = 'baiye.ending.first_light';
  await store.writeSession(playerId, stored);
  const fromEnded = await createSave(app, playerId, {
    sessionId: endedSession.id,
    name: '结局存档',
  });
  assert.equal(fromEnded.status, 201);
  assert.equal(fromEnded.body.endingId, 'baiye.ending.first_light');
});

test('存档列表、详情、消息分页、重命名与删除', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const otherPlayer = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  for (let i = 1; i <= 5; i += 1) {
    await sendChat(app, playerId, session.id, `消息${i}`, `c-${i}`);
  }

  const save1 = (await createSave(app, playerId, { sessionId: session.id, name: '存档一' })).body;
  await sleep(5);
  const save2 = (await createSave(app, playerId, { sessionId: session.id, name: '存档二' })).body;

  // 另一个角色的存档
  const baiyeSession = await createSession(app, playerId, 'baiye');
  await sleep(5);
  const save3 = (await createSave(app, playerId, {
    sessionId: baiyeSession.id,
    name: '白夜存档',
  })).body;

  const list = await as(request(app).get('/api/saves'), playerId);
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.saves.map((item) => item.id),
    [save3.id, save2.id, save1.id],
  );
  for (const item of list.body.saves) {
    assert.deepEqual(Object.keys(item).sort(), [
      'chapterId',
      'characterId',
      'createdAt',
      'endingId',
      'id',
      'kind',
      'messageCount',
      'name',
      'preview',
      'sessionId',
    ]);
  }

  const byChar = await as(request(app).get('/api/saves?characterId=zhixia'), playerId);
  assert.deepEqual(byChar.body.saves.map((item) => item.id), [save2.id, save1.id]);
  const byKind = await as(request(app).get('/api/saves?kind=auto'), playerId);
  assert.deepEqual(byKind.body.saves, []);
  const manualOnly = await as(request(app).get('/api/saves?kind=manual'), playerId);
  assert.equal(manualOnly.body.saves.length, 3);

  const badKind = await as(request(app).get('/api/saves?kind=other'), playerId);
  assert.equal(badKind.status, 400);
  assert.equal(badKind.body.error.code, 'VALIDATION_ERROR');

  // 其他玩家看不到
  const otherList = await as(request(app).get('/api/saves'), otherPlayer);
  assert.equal(otherList.status, 200);
  assert.deepEqual(otherList.body.saves, []);

  // 消息分页
  const all = await as(request(app).get(`/api/saves/${save1.id}/messages`), playerId);
  assert.equal(all.status, 200);
  assert.equal(all.body.messages.length, 11);
  assert.equal(all.body.hasMore, false);
  assert.equal(all.body.nextBefore, null);

  const page1 = await as(
    request(app).get(`/api/saves/${save1.id}/messages?limit=4`),
    playerId,
  );
  assert.equal(page1.body.messages.length, 4);
  assert.equal(page1.body.hasMore, true);
  assert.deepEqual(
    page1.body.messages.map((item) => item.content),
    ['消息4', '回复4', '消息5', '回复5'],
  );
  const page2 = await as(
    request(app).get(`/api/saves/${save1.id}/messages?limit=4&before=${page1.body.nextBefore}`),
    playerId,
  );
  assert.equal(page2.body.messages.length, 4);
  assert.equal(page2.body.hasMore, true);
  const page3 = await as(
    request(app).get(`/api/saves/${save1.id}/messages?limit=4&before=${page2.body.nextBefore}`),
    playerId,
  );
  assert.equal(page3.body.messages.length, 3);
  assert.equal(page3.body.hasMore, false);
  assert.equal(page3.body.nextBefore, null);

  const badLimit = await as(
    request(app).get(`/api/saves/${save1.id}/messages?limit=0`),
    playerId,
  );
  assert.equal(badLimit.status, 400);
  assert.equal(badLimit.body.error.code, 'VALIDATION_ERROR');
  const badBefore = await as(
    request(app).get(`/api/saves/${save1.id}/messages?before=msg_doesnotexist`),
    playerId,
  );
  assert.equal(badBefore.status, 400);
  assert.equal(badBefore.body.error.code, 'VALIDATION_ERROR');

  // PATCH：只更新 name / note，其余字段忽略
  const patched = await as(request(app).patch(`/api/saves/${save1.id}`), playerId).send({
    name: '  新名字  ',
    note: '  新备注  ',
    kind: 'auto',
    id: 'sav_00000000-0000-4000-8000-000000000000',
    snapshot: { evil: true },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.name, '新名字');
  assert.equal(patched.body.id, save1.id);
  assert.equal(patched.body.kind, 'manual');

  const patchedFull = await as(request(app).get(`/api/saves/${save1.id}`), playerId);
  assert.equal(patchedFull.body.name, '新名字');
  assert.equal(patchedFull.body.note, '新备注');
  assert.equal(patchedFull.body.kind, 'manual');
  assert.equal(patchedFull.body.snapshot.messages.length, 11);
  assert.equal(patchedFull.body.snapshot.evil, undefined);

  const patchNoteOnly = await as(request(app).patch(`/api/saves/${save1.id}`), playerId).send({
    note: '',
  });
  assert.equal(patchNoteOnly.status, 200);
  assert.equal(patchNoteOnly.body.name, '新名字');

  const listAfterPatch = await as(request(app).get('/api/saves'), playerId);
  assert.equal(
    listAfterPatch.body.saves.find((item) => item.id === save1.id).name,
    '新名字',
  );

  for (const badPatch of [{}, { name: '' }, { name: '   ' }, { name: 5 }, { note: 5 }]) {
    const res = await as(request(app).patch(`/api/saves/${save1.id}`), playerId).send(badPatch);
    assert.equal(res.status, 400, JSON.stringify(badPatch));
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  }

  // 非法 / 不存在的 ID
  for (const method of ['get', 'delete']) {
    const res = await as(request(app)[method]('/api/saves/sav_bad'), playerId);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_SAVE_ID');
  }
  const badPatchId = await as(request(app).patch('/api/saves/sav_bad'), playerId).send({
    name: 'x',
  });
  assert.equal(badPatchId.status, 400);
  assert.equal(badPatchId.body.error.code, 'INVALID_SAVE_ID');
  const missingSave = await as(
    request(app).get('/api/saves/sav_12345678-1234-4123-8123-123456789012'),
    playerId,
  );
  assert.equal(missingSave.status, 404);
  assert.equal(missingSave.body.error.code, 'SAVE_NOT_FOUND');

  const aftRead = await as(
    request(app).get('/api/saves/aft_12345678-1234-4123-8123-123456789012'),
    playerId,
  );
  assert.equal(aftRead.status, 409);
  assert.equal(aftRead.body.error.code, 'AFTERSTORY_READONLY');
  const aftPatch = await as(
    request(app).patch('/api/saves/aft_12345678-1234-4123-8123-123456789012'),
    playerId,
  ).send({ name: 'x' });
  assert.equal(aftPatch.status, 409);
  assert.equal(aftPatch.body.error.code, 'AFTERSTORY_READONLY');

  // 跨玩家访问
  for (const res of [
    await as(request(app).get(`/api/saves/${save1.id}`), otherPlayer),
    await as(request(app).get(`/api/saves/${save1.id}/messages`), otherPlayer),
    await as(request(app).patch(`/api/saves/${save1.id}`), otherPlayer).send({ name: '越权' }),
    await as(request(app).delete(`/api/saves/${save1.id}`), otherPlayer),
  ]) {
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'SAVE_NOT_FOUND');
  }

  // DELETE
  const deleted = await as(request(app).delete(`/api/saves/${save1.id}`), playerId);
  assert.equal(deleted.status, 204);
  assert.equal(deleted.text, '');
  assert.equal(await store.readSave(playerId, save1.id), null);
  const afterDelete = await as(request(app).get(`/api/saves/${save1.id}`), playerId);
  assert.equal(afterDelete.status, 404);
  const secondDelete = await as(request(app).delete(`/api/saves/${save1.id}`), playerId);
  assert.equal(secondDelete.status, 404);
  const listAfterDelete = await as(request(app).get('/api/saves'), playerId);
  assert.deepEqual(
    listAfterDelete.body.saves.map((item) => item.id),
    [save3.id, save2.id],
  );
});

test('存档：版本不受支持返回 409，损坏的快照返回 500 STORE_CORRUPTED', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const saveId = (await createSave(app, playerId, { sessionId: session.id, name: '正常存档' })).body.id;

  // 版本不受支持
  const future = await store.readSave(playerId, saveId);
  future.schemaVersion = 2;
  await store.writeSave(playerId, future);

  for (const res of [
    await as(request(app).get(`/api/saves/${saveId}`), playerId),
    await as(request(app).get(`/api/saves/${saveId}/messages`), playerId),
    await loadSave(app, playerId, saveId, { mode: 'branch' }),
  ]) {
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'SAVE_VERSION_UNSUPPORTED');
  }

  // 损坏快照
  const corrupted = await store.readSave(playerId, saveId);
  corrupted.schemaVersion = 1;
  corrupted.snapshot.messages = 'not-an-array';
  await store.writeSave(playerId, corrupted);

  const messagesRes = await as(request(app).get(`/api/saves/${saveId}/messages`), playerId);
  assert.equal(messagesRes.status, 500);
  assert.equal(messagesRes.body.error.code, 'STORE_CORRUPTED');
  const loadRes = await loadSave(app, playerId, saveId, { mode: 'branch' });
  assert.equal(loadRes.status, 500);
  assert.equal(loadRes.body.error.code, 'STORE_CORRUPTED');
});

// ---------------------------------------------------------------------------
// 读档
// ---------------------------------------------------------------------------

test('读档 branch：归档当前 active 会话并基于快照创建新会话', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const sessionId = session.id;
  await sendChat(app, playerId, sessionId, '第一句', 'c1');
  const save = (await createSave(app, playerId, {
    sessionId,
    name: '关键节点',
    note: '备注',
  })).body;

  // 在存档之后继续对话，使当前会话与快照不同
  await sendChat(app, playerId, sessionId, '存档之后的话', 'c2');
  // 给快照写入一些记忆与剧情状态，验证深拷贝
  const saveDoc = await store.readSave(playerId, save.id);
  saveDoc.snapshot.story.affinity = 33;
  saveDoc.snapshot.story.flags = { met: true };
  saveDoc.snapshot.memory.summary = '较早的经过：一起躲雨。';
  saveDoc.snapshot.memory.facts = [
    {
      id: 'mem_00000001',
      category: 'preference',
      key: '饮品',
      value: '喜欢热可可',
      detail: '',
      confidence: 0.9,
      status: 'active',
      sourceMessageIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      supersededBy: null,
    },
  ];
  await store.writeSave(playerId, saveDoc);

  await sleep(5);
  const before = await as(request(app).get(`/api/sessions/${sessionId}`), playerId);

  const loaded = await loadSave(app, playerId, save.id, { mode: 'branch' });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.mode, 'branch');
  assert.equal(loaded.body.archivedSessionId, sessionId);

  const newSession = loaded.body.session;
  assert.notEqual(newSession.id, sessionId);
  assert.match(newSession.id, /^ses_/);
  assert.equal(newSession.characterId, 'zhixia');
  assert.equal(newSession.title, '关键节点');
  assert.equal(newSession.status, 'active');
  assert.equal(newSession.source, 'save-load');
  assert.equal(newSession.parentSaveId, save.id);
  assert.ok(newSession.createdAt >= before.body.createdAt);
  assert.equal(newSession.updatedAt, newSession.createdAt);
  assert.deepEqual(newSession.messages, saveDoc.snapshot.messages);
  assert.deepEqual(newSession.memory, saveDoc.snapshot.memory);
  assert.deepEqual(newSession.story, saveDoc.snapshot.story);
  assert.deepEqual(newSession.stats, saveDoc.snapshot.stats);
  assert.equal(newSession.character.name, '林知夏');
  assert.equal(newSession.character.systemPrompt, undefined);
  assert.equal(newSession.currentChapter.id, 'zhixia-ch1');

  // 旧会话已归档
  const archived = await as(request(app).get(`/api/sessions/${sessionId}`), playerId);
  assert.equal(archived.body.status, 'archived');
  assert.equal(archived.body.messages.length, 5);

  // 索引同步：两个会话，新会话 active
  const list = await as(request(app).get('/api/sessions'), playerId);
  assert.equal(list.body.sessions.length, 2);
  assert.equal(list.body.sessions[0].id, newSession.id);
  assert.equal(list.body.sessions[0].source, 'save-load');
  assert.equal(list.body.sessions[0].status, 'active');
  assert.equal(list.body.sessions[1].id, sessionId);
  assert.equal(list.body.sessions[1].status, 'archived');

  // 新会话可以继续聊天，且不影响存档快照
  const reply = await sendChat(app, playerId, newSession.id, '读档后第一句', 'after-load');
  assert.equal(reply.sessionId, newSession.id);
  const detailAfterChat = await as(
    request(app).get(`/api/sessions/${newSession.id}`),
    playerId,
  );
  assert.equal(detailAfterChat.body.messages.length, saveDoc.snapshot.messages.length + 2);
  assert.equal(detailAfterChat.body.story.affinity, 33);
  const saveAfterChat = await as(request(app).get(`/api/saves/${save.id}`), playerId);
  assert.equal(saveAfterChat.body.snapshot.messages.length, 3);
  assert.equal(saveAfterChat.body.snapshot.story.affinity, 33);
  assert.equal(saveAfterChat.body.snapshot.memory.facts.length, 1);

  // 没有 active 会话时：archivedSessionId 为 null；默认 mode 为 branch
  await as(request(app).patch(`/api/sessions/${newSession.id}`), playerId).send({
    status: 'archived',
  });
  const loadedNoActive = await loadSave(app, playerId, save.id);
  assert.equal(loadedNoActive.status, 200);
  assert.equal(loadedNoActive.body.mode, 'branch');
  assert.equal(loadedNoActive.body.archivedSessionId, null);
  assert.equal(loadedNoActive.body.session.status, 'active');

  // 非法 mode
  const badMode = await loadSave(app, playerId, save.id, { mode: 'merge' });
  assert.equal(badMode.status, 400);
  assert.equal(badMode.body.error.code, 'VALIDATION_ERROR');

  // 非法 / 不存在 / 跨玩家 / aft_
  const badId = await loadSave(app, playerId, 'sav_bad', { mode: 'branch' });
  assert.equal(badId.status, 400);
  assert.equal(badId.body.error.code, 'INVALID_SAVE_ID');
  const aftLoad = await loadSave(
    app,
    playerId,
    'aft_12345678-1234-4123-8123-123456789012',
    { mode: 'branch' },
  );
  assert.equal(aftLoad.status, 409);
  assert.equal(aftLoad.body.error.code, 'AFTERSTORY_READONLY');
  const missing = await loadSave(
    app,
    playerId,
    'sav_12345678-1234-4123-8123-123456789012',
    { mode: 'branch' },
  );
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'SAVE_NOT_FOUND');
  const cross = await loadSave(app, newPlayerId(), save.id, { mode: 'branch' });
  assert.equal(cross.status, 404);
  assert.equal(cross.body.error.code, 'SAVE_NOT_FOUND');
});

test('读档 branch：带结局的存档创建为 ended 会话；只影响同角色会话；达到会话上限返回 409', async () => {
  const { app, store } = createHarness({ config: { maxSessionsPerPlayer: 2 } });
  const playerId = newPlayerId();
  const zhixia = await createSession(app, playerId, 'zhixia');
  const baiye = await createSession(app, playerId, 'baiye');
  await sendChat(app, playerId, zhixia.id, '知夏线', 'z1');
  await sendChat(app, playerId, baiye.id, '白夜线', 'b1', 'baiye');

  // 给知夏存档写入结局
  const save = (await createSave(app, playerId, { sessionId: zhixia.id, name: '知夏结局' })).body;
  const saveDoc = await store.readSave(playerId, save.id);
  saveDoc.snapshot.story.endingId = 'zhixia.ending.rain_clear';
  saveDoc.snapshot.story.chapterId = 'zhixia-ch2';
  await store.writeSave(playerId, saveDoc);

  // 已有 2 个会话，达到上限（maxSessionsPerPlayer: 2）
  const limited = await loadSave(app, playerId, save.id, { mode: 'branch' });
  assert.equal(limited.status, 409);
  assert.equal(limited.body.error.code, 'SESSION_LIMIT_REACHED');
  // 失败时没有改动任何会话
  const zhixiaStill = await as(request(app).get(`/api/sessions/${zhixia.id}`), playerId);
  assert.equal(zhixiaStill.body.status, 'active');

  // 删除白夜会话后可以读档
  const del = await as(request(app).delete(`/api/sessions/${baiye.id}`), playerId);
  assert.equal(del.status, 204);

  const loaded = await loadSave(app, playerId, save.id, { mode: 'branch' });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.archivedSessionId, zhixia.id);
  assert.equal(loaded.body.session.status, 'ended');
  assert.equal(loaded.body.session.story.endingId, 'zhixia.ending.rain_clear');
  assert.equal(loaded.body.session.story.chapterId, 'zhixia-ch2');
  assert.equal(loaded.body.session.currentChapter.title, '第二章 · 雨停之后');
  assert.equal(loaded.body.session.ending.title, '雨停之后');

  const list = await as(request(app).get('/api/sessions'), playerId);
  assert.equal(list.body.sessions.length, 2);
  assert.equal(list.body.sessions[0].status, 'ended');
  assert.equal(list.body.sessions[0].endingId, 'zhixia.ending.rain_clear');
  assert.equal(list.body.sessions[1].status, 'archived');

  // ended 会话不能继续聊天
  const chatRes = await as(request(app).post('/api/chat'), playerId).send({
    characterId: 'zhixia',
    sessionId: loaded.body.session.id,
    message: '还能说话吗',
    clientMessageId: 'ended-1',
  });
  assert.equal(chatRes.status, 409);
  assert.equal(chatRes.body.error.code, 'SESSION_ENDED');
});

test('读档 overwrite：原地覆盖当前 active 会话并生成自动备份', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const sessionId = session.id;
  await sendChat(app, playerId, sessionId, '第一句', 'c1');
  const save = (await createSave(app, playerId, { sessionId, name: '早期存档' })).body;
  await sendChat(app, playerId, sessionId, '后来的话', 'c2');

  // 修改会话标题，验证覆盖后保留会话身份信息
  const renamed = await as(request(app).patch(`/api/sessions/${sessionId}`), playerId).send({
    title: '我的会话',
  });
  assert.equal(renamed.status, 200);
  const before = renamed.body;
  const fullSave = await as(request(app).get(`/api/saves/${save.id}`), playerId);
  await sleep(5);

  const loaded = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.mode, 'overwrite');
  assert.ok(loaded.body.checkpointSaveId);
  assert.match(loaded.body.checkpointSaveId, /^sav_/);

  const updated = loaded.body.session;
  assert.equal(updated.id, sessionId);
  assert.equal(updated.createdAt, before.createdAt);
  assert.equal(updated.title, '我的会话');
  assert.equal(updated.source, 'new');
  assert.equal(updated.parentSaveId, null);
  assert.equal(updated.status, 'active');
  assert.ok(updated.updatedAt > before.updatedAt);
  assert.deepEqual(updated.messages, fullSave.body.snapshot.messages);
  assert.equal(updated.messages.length, 3);
  assert.equal(updated.messages[1].content, '第一句');
  assert.ok(!updated.messages.some((item) => item.content === '后来的话'));

  // 会话文件与索引一致
  const stored = await store.readSession(playerId, sessionId);
  assert.equal(stored.messages.length, 3);
  const sessionList = await as(request(app).get('/api/sessions'), playerId);
  assert.equal(sessionList.body.sessions.length, 1);
  assert.equal(sessionList.body.sessions[0].title, '我的会话');
  assert.equal(sessionList.body.sessions[0].messageCount, 3);

  // 自动备份内容为覆盖前的会话
  const backup = await as(
    request(app).get(`/api/saves/${loaded.body.checkpointSaveId}`),
    playerId,
  );
  assert.equal(backup.status, 200);
  assert.equal(backup.body.kind, 'auto');
  assert.equal(backup.body.sessionId, sessionId);
  assert.equal(backup.body.characterId, 'zhixia');
  assert.match(backup.body.name, /^自动备份 · 读档前 · \d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(backup.body.note, '');
  assert.equal(backup.body.snapshot.messages.length, 5);
  assert.ok(backup.body.snapshot.messages.some((item) => item.content === '后来的话'));

  const saveList = await as(request(app).get('/api/saves?kind=auto'), playerId);
  assert.deepEqual(saveList.body.saves.map((item) => item.id), [loaded.body.checkpointSaveId]);

  // 没有 active 会话时 overwrite 等同于 branch：checkpointSaveId 为 null
  await as(request(app).patch(`/api/sessions/${sessionId}`), playerId).send({
    status: 'archived',
  });
  const loadedNoActive = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
  assert.equal(loadedNoActive.status, 200);
  assert.equal(loadedNoActive.body.mode, 'overwrite');
  assert.equal(loadedNoActive.body.checkpointSaveId, null);
  assert.notEqual(loadedNoActive.body.session.id, sessionId);
  assert.equal(loadedNoActive.body.session.source, 'save-load');
  assert.equal(loadedNoActive.body.session.parentSaveId, save.id);

  // 覆盖后 active 会话状态按快照 endingId 推导
  const branchedSessionId = loadedNoActive.body.session.id;
  const endSave = (await createSave(app, playerId, { sessionId: branchedSessionId, name: '结局快照' })).body;
  const endDoc = await store.readSave(playerId, endSave.id);
  endDoc.snapshot.story.endingId = 'zhixia.ending.unsent_letter';
  await store.writeSave(playerId, endDoc);
  const overwrittenWithEnding = await loadSave(app, playerId, endSave.id, { mode: 'overwrite' });
  assert.equal(overwrittenWithEnding.status, 200);
  assert.equal(overwrittenWithEnding.body.session.status, 'ended');
  assert.equal(overwrittenWithEnding.body.session.id, branchedSessionId);
});

test('读档 overwrite：自动备份最多保留 3 份；仅问候语时不创建备份也不轮转', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const sessionId = session.id;
  await sendChat(app, playerId, sessionId, '第一句', 'c1');
  const save = (await createSave(app, playerId, { sessionId, name: '基点' })).body;

  async function setActiveMessages(extra) {
    const stored = await store.readSession(playerId, sessionId);
    const greeting = stored.messages[0];
    stored.messages = [
      greeting,
      {
        id: `msg_00000000-0000-4000-8000-00000000000${extra}`,
        role: 'user',
        kind: 'normal',
        content: `第${extra}轮的话`,
        createdAt: new Date().toISOString(),
      },
    ];
    await store.writeSession(playerId, stored);
  }

  const backupIds = [];
  // 4 次覆盖读档，每次覆盖前会话都含真实消息
  for (let i = 1; i <= 4; i += 1) {
    await setActiveMessages(i);
    const res = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
    assert.equal(res.status, 200);
    assert.ok(res.body.checkpointSaveId);
    backupIds.push(res.body.checkpointSaveId);
    await sleep(2);
  }

  // 最多保留 3 份自动备份，最早的一份被删除
  let autoList = await as(request(app).get('/api/saves?kind=auto'), playerId);
  assert.equal(autoList.body.saves.length, LIMITS.MAX_AUTO_BACKUPS);
  const remainingIds = autoList.body.saves.map((item) => item.id).sort();
  assert.deepEqual(remainingIds, backupIds.slice(1).sort());
  assert.equal((await store.readSave(playerId, backupIds[0])), null);
  assert.equal((await as(request(app).get(`/api/saves/${backupIds[0]}`), playerId)).status, 404);

  const latestBackup = await as(
    request(app).get(`/api/saves/${backupIds[3]}`),
    playerId,
  );
  assert.ok(latestBackup.body.snapshot.messages.some((item) => item.content === '第4轮的话'));

  // 手动存档不受自动备份轮转影响
  const manualList = await as(request(app).get('/api/saves?kind=manual'), playerId);
  assert.deepEqual(manualList.body.saves.map((item) => item.id), [save.id]);

  // 回归：active 会话只有问候语时，不创建新备份，也不删除旧的自动备份
  const stored = await store.readSession(playerId, sessionId);
  stored.messages = [stored.messages[0]];
  await store.writeSession(playerId, stored);

  const res = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
  assert.equal(res.status, 200);
  assert.equal(res.body.checkpointSaveId, null);
  autoList = await as(request(app).get('/api/saves?kind=auto'), playerId);
  assert.equal(autoList.body.saves.length, LIMITS.MAX_AUTO_BACKUPS);
  assert.deepEqual(autoList.body.saves.map((item) => item.id).sort(), remainingIds);
  const allSaves = await as(request(app).get('/api/saves'), playerId);
  assert.equal(allSaves.body.saves.length, LIMITS.MAX_AUTO_BACKUPS + 1);
});

test('存档上限：手动存档达到上限返回 409 SAVE_LIMIT_REACHED，自动备份不占名额', async () => {
  const { app } = createHarness({ config: { maxSavesPerPlayer: 2 } });
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const s1 = await createSave(app, playerId, { sessionId: session.id, name: '一' });
  assert.equal(s1.status, 201);
  const s2 = await createSave(app, playerId, { sessionId: session.id, name: '二' });
  assert.equal(s2.status, 201);
  const s3 = await createSave(app, playerId, { sessionId: session.id, name: '三' });
  assert.equal(s3.status, 409);
  assert.equal(s3.body.error.code, 'SAVE_LIMIT_REACHED');

  // 自动备份不计入手动存档上限
  await sendChat(app, playerId, session.id, '一句话', 'c1');
  const overwrite = await loadSave(app, playerId, s1.body.id, { mode: 'overwrite' });
  assert.equal(overwrite.status, 200);
  assert.ok(overwrite.body.checkpointSaveId);

  // 删除一份后可以继续创建
  const del = await as(request(app).delete(`/api/saves/${s2.body.id}`), playerId);
  assert.equal(del.status, 204);
  const s4 = await createSave(app, playerId, { sessionId: session.id, name: '四' });
  assert.equal(s4.status, 201);
});

test('会话忙碌时创建存档、读档均返回 409 SESSION_BUSY，结束后恢复', async () => {
  let releaseStream;
  const streamGate = new Promise((resolve) => {
    releaseStream = resolve;
  });
  let streamStarted = false;
  const llm = {
    isConfigured: () => true,
    async generateReply() {
      return '非流式回复';
    },
    async *streamReply() {
      streamStarted = true;
      yield '第一段';
      await streamGate;
      yield '第二段';
    },
  };
  const { app } = createHarness({ llm });
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  const sessionId = session.id;
  await sendChat(app, playerId, sessionId, '先有一句话', 'c0');
  const save = (await createSave(app, playerId, { sessionId, name: '忙碌测试' })).body;

  const streamPromise = as(request(app).post('/api/chat'), playerId)
    .set('Accept', 'text/event-stream')
    .send({
      characterId: 'zhixia',
      sessionId,
      message: '流式消息',
      clientMessageId: 'c-stream',
      stream: true,
    })
    .then((res) => res);
  try {
    await waitFor(() => streamStarted);

    const busySave = await createSave(app, playerId, { sessionId, name: '忙碌时存档' });
    assert.equal(busySave.status, 409);
    assert.equal(busySave.body.error.code, 'SESSION_BUSY');
    assert.equal(busySave.body.error.retryable, true);

    const busyOverwrite = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
    assert.equal(busyOverwrite.status, 409);
    assert.equal(busyOverwrite.body.error.code, 'SESSION_BUSY');
    const busyBranch = await loadSave(app, playerId, save.id, { mode: 'branch' });
    assert.equal(busyBranch.status, 409);
    assert.equal(busyBranch.body.error.code, 'SESSION_BUSY');

    // 失败的读档没有改动会话；用户消息在生成前已写入（问候语 + 1 轮 + 进行中的用户消息）
    const stillActive = await as(request(app).get(`/api/sessions/${sessionId}`), playerId);
    assert.equal(stillActive.body.status, 'active');
    assert.equal(stillActive.body.messages.length, 4);
  } finally {
    releaseStream();
  }
  const streamRes = await streamPromise;
  assert.equal(streamRes.status, 200);

  const afterSave = await createSave(app, playerId, { sessionId, name: '忙碌结束后存档' });
  assert.equal(afterSave.status, 201);
  const afterLoad = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
  assert.equal(afterLoad.status, 200);
});

test('文件存储集成：存档与读档在新进程实例间保持持久化', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'echoes-saves-'));
  try {
    const playerId = newPlayerId();
    const llm = createFakeLlm(() => '持久化回复');
    const firstStore = createFilePlayerStore({ dataDir, logger: silentLogger });
    const first = createHarness({ llm, store: firstStore });
    const session = await createSession(first.app, playerId, 'zhixia');
    await sendChat(first.app, playerId, session.id, '你好', 'c1');
    const save = (await createSave(first.app, playerId, {
      sessionId: session.id,
      name: '文件存档',
      note: '文件备注',
    })).body;

    // 重新创建 store 与应用实例，模拟重启
    const secondStore = createFilePlayerStore({ dataDir, logger: silentLogger });
    const second = createHarness({ llm, store: secondStore });
    const list = await as(request(second.app).get('/api/saves'), playerId);
    assert.equal(list.status, 200);
    assert.equal(list.body.saves.length, 1);
    assert.equal(list.body.saves[0].id, save.id);

    const loaded = await loadSave(second.app, playerId, save.id, { mode: 'branch' });
    assert.equal(loaded.status, 200);
    assert.equal(loaded.body.session.source, 'save-load');
    assert.equal(loaded.body.session.messages[2].content, '持久化回复');

    const sessions = await as(request(second.app).get('/api/sessions'), playerId);
    assert.equal(sessions.body.sessions.length, 2);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
