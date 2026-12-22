import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { LIMITS } from '../src/config/limits.js';
import { createMemoryPlayerStore } from '../src/storage/playerStore.js';

const silentLogger = { info() {}, warn() {}, error() {} };
const PLAYER_HEADER = 'X-Player-Id';
const OLD_TIME = '2024-01-01T00:00:00.000Z';

function newPlayerId() {
  return crypto.randomUUID();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeConfig(overrides = {}) {
  return {
    ...loadConfig({}),
    rateLimitMaxRequests: 1000,
    rateLimitWindowMs: 60000,
    playerStore: 'memory',
    ...overrides,
  };
}

function createFakeLlm(handler = (messages, count) => `回复${count}`) {
  const calls = [];
  return {
    calls,
    isConfigured: () => true,
    async generateReply(messages) {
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

function exportOne(app, playerId, saveId) {
  return as(request(app).get(`/api/saves/${saveId}/export`), playerId);
}

function exportAll(app, playerId, query = '') {
  return as(request(app).get(`/api/saves/export${query}`), playerId);
}

function importSaves(app, playerId, body) {
  return as(request(app).post('/api/saves/import'), playerId).send(body);
}

function makeValidSnapshot(overrides = {}) {
  return {
    characterId: 'zhixia',
    messages: [
      {
        id: 'msg_aaaaaaaa',
        role: 'user',
        kind: 'normal',
        content: '你好',
        createdAt: OLD_TIME,
      },
      {
        id: 'msg_bbbbbbbb',
        role: 'assistant',
        kind: 'normal',
        content: '你好，我是林知夏。',
        createdAt: OLD_TIME,
      },
    ],
    memory: {
      version: 1,
      facts: [],
      summary: '',
      lastExtractedMessageId: null,
      lastExtractedAt: null,
      turnsSinceExtraction: 0,
      consecutiveFailures: 0,
    },
    story: {
      version: 1,
      chapterId: 'zhixia-ch1',
      affinity: 0,
      flags: {},
      activeQuestId: null,
      completedQuestIds: [],
      triggeredEventIds: [],
      endingId: null,
      userTurnsInChapter: 0,
      totalUserTurns: 0,
      notes: [],
      log: [],
    },
    stats: { userTurns: 1, assistantTurns: 1, totalChars: 11 },
    ...overrides,
  };
}

function makeValidSave(overrides = {}) {
  return {
    characterId: 'zhixia',
    name: '测试存档',
    note: '',
    createdAt: OLD_TIME,
    snapshot: makeValidSnapshot(),
    ...overrides,
  };
}

function makeSingleEnvelope(save = makeValidSave(), overrides = {}) {
  return {
    format: 'echoes.save',
    formatVersion: 1,
    exportedAt: OLD_TIME,
    app: 'echoes-rpg',
    save,
    ...overrides,
  };
}

function makeBatchEnvelope(saves) {
  return {
    format: 'echoes.saves',
    formatVersion: 1,
    exportedAt: OLD_TIME,
    app: 'echoes-rpg',
    saves,
  };
}

// ---------------------------------------------------------------------------
// 导出单个存档
// ---------------------------------------------------------------------------

test('导出单个存档：信封结构、响应头、不泄露内部字段、纯读取', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  await sendChat(app, playerId, session.id, '今天下雨了', 'c1');
  const created = await createSave(app, playerId, {
    sessionId: session.id,
    name: '雨天的存档',
    note: '在咖啡馆',
  });
  assert.equal(created.status, 201);
  const saveId = created.body.id;
  const fullSave = (await as(request(app).get(`/api/saves/${saveId}`), playerId)).body;
  const indexBefore = await store.readIndex(playerId);
  const sessionBefore = (await as(request(app).get(`/api/sessions/${session.id}`), playerId)).body;
  const savesBefore = (await as(request(app).get('/api/saves'), playerId)).body;

  const res = await exportOne(app, playerId, saveId);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/json;\s*charset=utf-8$/i);
  assert.match(
    res.headers['content-disposition'],
    /^attachment; filename="echoes-save-zhixia-\d{8}-\d{4}\.json"$/,
  );
  assert.equal(res.headers['cache-control'], 'no-store');

  const body = res.body;
  assert.equal(body.format, 'echoes.save');
  assert.equal(body.formatVersion, 1);
  assert.equal(body.app, 'echoes-rpg');
  assert.ok(!Number.isNaN(Date.parse(body.exportedAt)));
  assert.deepEqual(Object.keys(body).sort(), [
    'app',
    'exportedAt',
    'format',
    'formatVersion',
    'save',
  ]);
  assert.deepEqual(Object.keys(body.save).sort(), [
    'characterId',
    'createdAt',
    'name',
    'note',
    'snapshot',
  ]);
  assert.equal(body.save.characterId, 'zhixia');
  assert.equal(body.save.name, '雨天的存档');
  assert.equal(body.save.note, '在咖啡馆');
  assert.equal(body.save.createdAt, fullSave.createdAt);
  assert.deepEqual(Object.keys(body.save.snapshot).sort(), [
    'characterId',
    'memory',
    'messages',
    'stats',
    'story',
  ]);
  assert.deepEqual(body.save.snapshot, fullSave.snapshot);

  const raw = res.text ?? JSON.stringify(body);
  for (const forbidden of [playerId, saveId, session.id, 'systemPrompt']) {
    assert.equal(raw.includes(forbidden), false, `导出内容不应包含 ${forbidden}`);
  }

  // 纯读取：索引、会话、存档列表均未变化
  assert.deepEqual(await store.readIndex(playerId), indexBefore);
  assert.deepEqual(
    (await as(request(app).get(`/api/sessions/${session.id}`), playerId)).body,
    sessionBefore,
  );
  assert.deepEqual((await as(request(app).get('/api/saves'), playerId)).body, savesBefore);
});

test('导出单个存档：自动备份、错误处理与文件名清洗', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  await sendChat(app, playerId, session.id, '第一句', 'c1');
  const save = (await createSave(app, playerId, { sessionId: session.id, name: '起点' })).body;
  await sendChat(app, playerId, session.id, '第二句', 'c2');
  const loaded = await loadSave(app, playerId, save.id, { mode: 'overwrite' });
  assert.equal(loaded.status, 200);
  const autoId = loaded.body.checkpointSaveId;
  assert.ok(autoId);

  // 自动备份同样可导出为 echoes.save（不带 kind）
  const autoExport = await exportOne(app, playerId, autoId);
  assert.equal(autoExport.status, 200);
  assert.equal(autoExport.body.format, 'echoes.save');
  assert.equal(autoExport.body.save.name.startsWith('自动备份 · 读档前 · '), true);
  assert.equal(Object.hasOwn(autoExport.body.save, 'kind'), false);
  assert.equal(Object.hasOwn(autoExport.body.save, 'id'), false);
  assert.equal(autoExport.body.save.snapshot.messages.length, 5);

  // 参数与归属错误
  const aft = await exportOne(app, playerId, 'aft_aaaaaaaa');
  assert.equal(aft.status, 409);
  assert.equal(aft.body.error.code, 'AFTERSTORY_READONLY');

  const badId = await exportOne(app, playerId, 'sav_bad');
  assert.equal(badId.status, 400);
  assert.equal(badId.body.error.code, 'INVALID_SAVE_ID');

  const missing = await exportOne(app, playerId, `sav_${crypto.randomUUID()}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'SAVE_NOT_FOUND');

  const otherPlayer = newPlayerId();
  const cross = await exportOne(app, otherPlayer, save.id);
  assert.equal(cross.status, 404);
  assert.equal(cross.body.error.code, 'SAVE_NOT_FOUND');

  const noHeader = await request(app).get(`/api/saves/${save.id}/export`);
  assert.equal(noHeader.status, 400);
  assert.equal(noHeader.body.error.code, 'INVALID_PLAYER_ID');

  // 版本不受支持
  const v2Id = `sav_${crypto.randomUUID()}`;
  await store.writeSave(playerId, {
    schemaVersion: 2,
    id: v2Id,
    playerId,
    sessionId: null,
    characterId: 'zhixia',
    name: '未来版本',
    note: '',
    kind: 'manual',
    createdAt: OLD_TIME,
    snapshot: makeValidSnapshot(),
  });
  const v2 = await exportOne(app, playerId, v2Id);
  assert.equal(v2.status, 409);
  assert.equal(v2.body.error.code, 'SAVE_VERSION_UNSUPPORTED');

  // 文件名清洗：角色标识中的路径/特殊字符被移除
  const evilId = `sav_${crypto.randomUUID()}`;
  await store.writeSave(playerId, {
    schemaVersion: 1,
    id: evilId,
    playerId,
    sessionId: null,
    characterId: '../Evil Char!',
    name: '恶意文件名',
    note: '',
    kind: 'manual',
    createdAt: OLD_TIME,
    snapshot: makeValidSnapshot({ characterId: '../Evil Char!' }),
  });
  const evil = await exportOne(app, playerId, evilId);
  assert.equal(evil.status, 200);
  assert.match(
    evil.headers['content-disposition'],
    /^attachment; filename="echoes-save-evilchar-\d{8}-\d{4}\.json"$/,
  );
});

// ---------------------------------------------------------------------------
// 导出全部
// ---------------------------------------------------------------------------

test('导出全部：仅手动存档、创建时间升序、角色筛选、空列表与错误处理', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();

  const zhixiaSession = await createSession(app, playerId, 'zhixia');
  await sendChat(app, playerId, zhixiaSession.id, '知夏你好', 'z1');
  const saveA = (await createSave(app, playerId, {
    sessionId: zhixiaSession.id,
    name: '甲',
    note: '第一份',
  })).body;
  await sleep(5);

  const baiyeSession = await createSession(app, playerId, 'baiye');
  await sendChat(app, playerId, baiyeSession.id, '白夜你好', 'b1', 'baiye');
  const saveB = (await createSave(app, playerId, {
    sessionId: baiyeSession.id,
    name: '乙',
  })).body;
  await sleep(5);

  const saveC = (await createSave(app, playerId, {
    sessionId: zhixiaSession.id,
    name: '丙',
  })).body;
  await sleep(5);

  // 制造一份自动备份（不应出现在“导出全部”中）
  await sendChat(app, playerId, zhixiaSession.id, '再说一句', 'z2');
  const overwrite = await loadSave(app, playerId, saveA.id, { mode: 'overwrite' });
  assert.equal(overwrite.status, 200);
  assert.ok(overwrite.body.checkpointSaveId);

  const fullSnapshots = {};
  for (const id of [saveA.id, saveB.id, saveC.id]) {
    fullSnapshots[id] = (await as(request(app).get(`/api/saves/${id}`), playerId)).body.snapshot;
  }

  const res = await exportAll(app, playerId);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/json;\s*charset=utf-8$/i);
  assert.match(
    res.headers['content-disposition'],
    /^attachment; filename="echoes-saves-\d{8}-\d{4}\.json"$/,
  );
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.body.format, 'echoes.saves');
  assert.equal(res.body.formatVersion, 1);
  assert.equal(res.body.app, 'echoes-rpg');
  assert.ok(!Number.isNaN(Date.parse(res.body.exportedAt)));
  assert.equal(res.body.saves.length, 3);
  assert.deepEqual(res.body.saves.map((item) => item.name), ['甲', '乙', '丙']);
  assert.deepEqual(res.body.saves.map((item) => item.characterId), ['zhixia', 'baiye', 'zhixia']);
  assert.equal(res.body.saves[0].note, '第一份');
  assert.deepEqual(res.body.saves[0].snapshot, fullSnapshots[saveA.id]);
  for (const item of res.body.saves) {
    assert.deepEqual(Object.keys(item).sort(), [
      'characterId',
      'createdAt',
      'name',
      'note',
      'snapshot',
    ]);
  }
  const raw = res.text ?? JSON.stringify(res.body);
  for (const forbidden of [
    playerId,
    saveA.id,
    saveB.id,
    saveC.id,
    zhixiaSession.id,
    baiyeSession.id,
    '自动备份',
  ]) {
    assert.equal(raw.includes(forbidden), false, `导出内容不应包含 ${forbidden}`);
  }

  // 角色筛选
  const onlyZhixia = await exportAll(app, playerId, '?characterId=zhixia');
  assert.equal(onlyZhixia.status, 200);
  assert.deepEqual(onlyZhixia.body.saves.map((item) => item.name), ['甲', '丙']);
  const onlyBaiye = await exportAll(app, playerId, '?characterId=baiye');
  assert.equal(onlyBaiye.status, 200);
  assert.deepEqual(onlyBaiye.body.saves.map((item) => item.name), ['乙']);
  const nobody = await exportAll(app, playerId, '?characterId=ghost');
  assert.equal(nobody.status, 200);
  assert.deepEqual(nobody.body.saves, []);
  const arrayQuery = await exportAll(app, playerId, '?characterId=zhixia&characterId=baiye');
  assert.equal(arrayQuery.status, 400);
  assert.equal(arrayQuery.body.error.code, 'VALIDATION_ERROR');

  // 空玩家与跨玩家隔离
  const freshPlayer = newPlayerId();
  const empty = await exportAll(app, freshPlayer);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.saves, []);
  const cross = await exportAll(app, freshPlayer, '?characterId=zhixia');
  assert.equal(cross.status, 200);
  assert.deepEqual(cross.body.saves, []);

  const noHeader = await request(app).get('/api/saves/export');
  assert.equal(noHeader.status, 400);
  assert.equal(noHeader.body.error.code, 'INVALID_PLAYER_ID');

  // 索引里指向不存在文件的条目被跳过
  await store.mutateIndex(playerId, (draft) => {
    draft.saves.push({
      id: `sav_${crypto.randomUUID()}`,
      sessionId: null,
      characterId: 'zhixia',
      name: '幽灵存档',
      kind: 'manual',
      createdAt: '2030-01-01T00:00:00.000Z',
      messageCount: 0,
      chapterId: 'zhixia-ch1',
      endingId: null,
      preview: '',
    });
  });
  const afterGhost = await exportAll(app, playerId);
  assert.equal(afterGhost.status, 200);
  assert.deepEqual(afterGhost.body.saves.map((item) => item.name), ['甲', '乙', '丙']);

  // 索引中某份手动存档版本不受支持 → 409
  const futureId = `sav_${crypto.randomUUID()}`;
  await store.writeSave(playerId, {
    schemaVersion: 2,
    id: futureId,
    playerId,
    sessionId: null,
    characterId: 'zhixia',
    name: '未来存档',
    note: '',
    kind: 'manual',
    createdAt: '2031-01-01T00:00:00.000Z',
    snapshot: makeValidSnapshot(),
  });
  await store.mutateIndex(playerId, (draft) => {
    draft.saves.push({
      id: futureId,
      sessionId: null,
      characterId: 'zhixia',
      name: '未来存档',
      kind: 'manual',
      createdAt: '2031-01-01T00:00:00.000Z',
      messageCount: 0,
      chapterId: 'zhixia-ch1',
      endingId: null,
      preview: '',
    });
  });
  const futureExport = await exportAll(app, playerId);
  assert.equal(futureExport.status, 409);
  assert.equal(futureExport.body.error.code, 'SAVE_VERSION_UNSUPPORTED');
});

test('导出超过 2MB 上限返回 413', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  await store.ensurePlayer(playerId);
  const hugeId = `sav_${crypto.randomUUID()}`;
  const bigMessages = [];
  for (let i = 0; i < 1100; i += 1) {
    bigMessages.push({
      id: `msg_${String(i).padStart(8, '0')}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      kind: 'normal',
      content: 'a'.repeat(2000),
      createdAt: OLD_TIME,
    });
  }
  await store.writeSave(playerId, {
    schemaVersion: 1,
    id: hugeId,
    playerId,
    sessionId: null,
    characterId: 'zhixia',
    name: '超大存档',
    note: '',
    kind: 'manual',
    createdAt: OLD_TIME,
    snapshot: makeValidSnapshot({ messages: bigMessages }),
  });
  await store.mutateIndex(playerId, (draft) => {
    draft.saves.push({
      id: hugeId,
      sessionId: null,
      characterId: 'zhixia',
      name: '超大存档',
      kind: 'manual',
      createdAt: OLD_TIME,
      messageCount: bigMessages.length,
      chapterId: 'zhixia-ch1',
      endingId: null,
      preview: '',
    });
  });

  const single = await exportOne(app, playerId, hugeId);
  assert.equal(single.status, 413);
  assert.equal(single.body.error.code, 'PAYLOAD_TOO_LARGE');

  const all = await exportAll(app, playerId);
  assert.equal(all.status, 413);
  assert.equal(all.body.error.code, 'PAYLOAD_TOO_LARGE');
});

// ---------------------------------------------------------------------------
// 导入
// ---------------------------------------------------------------------------

test('导入单个导出文件：重写身份字段、可出现在列表、可读档继续游戏', async () => {
  const { app } = createHarness();
  const playerA = newPlayerId();
  const session = await createSession(app, playerA, 'zhixia');
  await sendChat(app, playerA, session.id, '今天下雨了', 'c1');
  const created = await createSave(app, playerA, {
    sessionId: session.id,
    name: '雨天的存档',
    note: '在咖啡馆',
  });
  const fullA = (await as(request(app).get(`/api/saves/${created.body.id}`), playerA)).body;
  const exported = await exportOne(app, playerA, created.body.id);
  assert.equal(exported.status, 200);

  const playerB = newPlayerId();
  const imported = await importSaves(app, playerB, exported.body);
  assert.equal(imported.status, 201);
  assert.equal(imported.body.imported, 1);
  assert.equal(imported.body.saves.length, 1);
  const summary = imported.body.saves[0];
  assert.match(summary.id, /^sav_[0-9a-f-]{36}$/);
  assert.notEqual(summary.id, created.body.id);
  assert.equal(summary.characterId, 'zhixia');
  assert.equal(summary.name, '雨天的存档');
  assert.equal(summary.kind, 'manual');
  assert.equal(summary.messageCount, fullA.snapshot.messages.length);
  assert.equal(summary.endingId, null);
  assert.ok(!Number.isNaN(Date.parse(summary.createdAt)));
  assert.equal(summary.createdAt, summary.importedAt);

  const fullB = (await as(request(app).get(`/api/saves/${summary.id}`), playerB)).body;
  assert.equal(fullB.schemaVersion, 1);
  assert.equal(fullB.id, summary.id);
  assert.equal(fullB.playerId, playerB);
  assert.equal(fullB.sessionId, null);
  assert.equal(fullB.characterId, 'zhixia');
  assert.equal(fullB.name, '雨天的存档');
  assert.equal(fullB.note, '在咖啡馆');
  assert.equal(fullB.kind, 'manual');
  assert.equal(fullB.createdAt, summary.createdAt);
  assert.equal(fullB.importedAt, summary.importedAt);
  // 导入会规范化消息（丢弃 clientMessageId / interrupted:false），其余快照内容保持一致
  assert.equal(fullB.snapshot.characterId, fullA.snapshot.characterId);
  assert.deepEqual(fullB.snapshot.memory, fullA.snapshot.memory);
  assert.deepEqual(fullB.snapshot.story, fullA.snapshot.story);
  assert.deepEqual(fullB.snapshot.stats, fullA.snapshot.stats);
  const coreFields = ({ id, role, kind, content, createdAt }) => ({
    id,
    role,
    kind,
    content,
    createdAt,
  });
  assert.deepEqual(
    fullB.snapshot.messages.map(coreFields),
    fullA.snapshot.messages.map(coreFields),
  );

  const listB = await as(request(app).get('/api/saves'), playerB);
  assert.deepEqual(listB.body.saves.map((item) => item.id), [summary.id]);

  // 导入的存档可以读档并继续聊天
  const loaded = await loadSave(app, playerB, summary.id, { mode: 'branch' });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.mode, 'branch');
  assert.equal(loaded.body.session.source, 'save-load');
  assert.equal(loaded.body.session.parentSaveId, summary.id);
  assert.equal(loaded.body.session.title, '雨天的存档');
  assert.deepEqual(
    loaded.body.session.messages.map((m) => m.id),
    fullA.snapshot.messages.map((m) => m.id),
  );
  const reply = await sendChat(app, playerB, loaded.body.session.id, '继续聊', 'n1');
  assert.equal(reply.sessionId, loaded.body.session.id);

  // A 的存档未受影响
  const listA = await as(request(app).get('/api/saves'), playerA);
  assert.equal(listA.body.saves.length, 1);
  assert.equal(listA.body.saves[0].id, created.body.id);
  const fullAAfter = (await as(request(app).get(`/api/saves/${created.body.id}`), playerA)).body;
  assert.deepEqual(fullAAfter, fullA);
});

test('导入批量导出文件：保持顺序、自动备份导入后转为手动存档', async () => {
  const { app } = createHarness();
  const playerA = newPlayerId();
  const zhixiaSession = await createSession(app, playerA, 'zhixia');
  await sendChat(app, playerA, zhixiaSession.id, '知夏你好', 'z1');
  const saveA = (await createSave(app, playerA, { sessionId: zhixiaSession.id, name: '甲' })).body;
  await sleep(5);
  const baiyeSession = await createSession(app, playerA, 'baiye');
  await sendChat(app, playerA, baiyeSession.id, '白夜你好', 'b1', 'baiye');
  const saveB = (await createSave(app, playerA, { sessionId: baiyeSession.id, name: '乙' })).body;

  // 自动备份
  await sendChat(app, playerA, zhixiaSession.id, '第二句', 'z2');
  const overwrite = await loadSave(app, playerA, saveA.id, { mode: 'overwrite' });
  const autoId = overwrite.body.checkpointSaveId;
  assert.ok(autoId);

  const batch = await exportAll(app, playerA);
  assert.equal(batch.status, 200);
  assert.equal(batch.body.saves.length, 2);

  const playerB = newPlayerId();
  const imported = await importSaves(app, playerB, batch.body);
  assert.equal(imported.status, 201);
  assert.equal(imported.body.imported, 2);
  assert.deepEqual(imported.body.saves.map((s) => s.name), ['甲', '乙']);
  assert.deepEqual(imported.body.saves.map((s) => s.characterId), ['zhixia', 'baiye']);
  assert.ok(imported.body.saves.every((s) => s.kind === 'manual'));
  assert.notEqual(imported.body.saves[0].id, saveA.id);
  assert.notEqual(imported.body.saves[1].id, saveB.id);
  assert.ok(imported.body.saves.every((s) => s.createdAt === s.importedAt));

  // 自动备份的单文件导出导入后是手动存档
  const autoExported = await exportOne(app, playerA, autoId);
  assert.equal(autoExported.status, 200);
  const playerC = newPlayerId();
  const autoImported = await importSaves(app, playerC, autoExported.body);
  assert.equal(autoImported.status, 201);
  assert.equal(autoImported.body.saves[0].kind, 'manual');
  assert.equal(autoImported.body.saves[0].name.startsWith('自动备份 · 读档前 · '), true);
  const autoFull = (await as(
    request(app).get(`/api/saves/${autoImported.body.saves[0].id}`),
    playerC,
  )).body;
  assert.equal(autoFull.sessionId, null);
  assert.equal(autoFull.snapshot.messages.length, 5);
});

test('导入忽略文件中的内部字段并重写 ID 与时间', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();
  const otherPlayer = newPlayerId();
  const envelope = makeSingleEnvelope({
    id: 'sav_aaaaaaaa',
    playerId: otherPlayer,
    sessionId: 'ses_aaaaaaaa',
    kind: 'auto',
    importedAt: '2020-01-01T00:00:00.000Z',
    createdAt: '2020-01-01T00:00:00.000Z',
    characterId: 'zhixia',
    name: '带内部字段的存档',
    note: '备注',
    snapshot: {
      ...makeValidSnapshot(),
      extra: 'should-be-dropped',
      messages: [
        {
          id: 'msg_aaaaaaaa',
          role: 'user',
          kind: 'normal',
          content: '保留 ID',
          createdAt: OLD_TIME,
        },
        {
          id: 'bad-id',
          role: 'assistant',
          content: '非法 ID',
          createdAt: 'not-a-date',
          interrupted: true,
        },
        { id: 'msg_aaaaaaaa', role: 'user', kind: 'greeting', content: '重复 ID' },
      ],
    },
  });
  envelope.playerId = otherPlayer;
  envelope.exportedAt = '2019-01-01T00:00:00.000Z';

  const before = Date.now();
  const imported = await importSaves(app, playerId, envelope);
  const after = Date.now();
  assert.equal(imported.status, 201);
  const summary = imported.body.saves[0];
  assert.match(summary.id, /^sav_[0-9a-f-]{36}$/);
  assert.notEqual(summary.id, 'sav_aaaaaaaa');
  assert.equal(summary.kind, 'manual');
  assert.equal(summary.messageCount, 3);
  const createdMs = Date.parse(summary.createdAt);
  assert.ok(createdMs >= before - 1000 && createdMs <= after + 1000);
  assert.notEqual(summary.createdAt, '2020-01-01T00:00:00.000Z');
  assert.equal(summary.createdAt, summary.importedAt);

  const full = (await as(request(app).get(`/api/saves/${summary.id}`), playerId)).body;
  assert.equal(full.playerId, playerId);
  assert.equal(full.sessionId, null);
  assert.equal(full.kind, 'manual');
  assert.equal(full.importedAt, summary.importedAt);
  assert.deepEqual(Object.keys(full.snapshot).sort(), [
    'characterId',
    'memory',
    'messages',
    'stats',
    'story',
  ]);
  assert.equal(Object.hasOwn(full.snapshot, 'extra'), false);

  const [m1, m2, m3] = full.snapshot.messages;
  assert.equal(m1.id, 'msg_aaaaaaaa');
  assert.equal(m1.createdAt, OLD_TIME);
  assert.equal(m2.interrupted, true);
  assert.match(m2.id, /^msg_[0-9a-f-]{36}$/);
  assert.equal(m2.kind, 'normal');
  assert.ok(!Number.isNaN(Date.parse(m2.createdAt)));
  assert.notEqual(m2.createdAt, 'not-a-date');
  assert.equal(m3.kind, 'greeting');
  assert.match(m3.id, /^msg_[0-9a-f-]{36}$/);
  assert.notEqual(m3.id, m1.id);
  assert.ok(!Number.isNaN(Date.parse(m3.createdAt)));
  assert.equal(new Set(full.snapshot.messages.map((m) => m.id)).size, 3);
});

test('导入格式校验：INVALID_EXPORT_FORMAT、版本不受支持与数量限制', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const validSave = makeValidSave();

  // 畸形 JSON
  const malformed = await as(request(app).post('/api/saves/import'), playerId)
    .set('Content-Type', 'application/json')
    .send('{bad');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'INVALID_EXPORT_FORMAT');

  // 无请求体
  const noBody = await as(request(app).post('/api/saves/import'), playerId);
  assert.equal(noBody.status, 400);
  assert.equal(noBody.body.error.code, 'INVALID_EXPORT_FORMAT');

  const invalidFormatCases = [
    [],
    {},
    { format: 'other', formatVersion: 1 },
    { format: 'echoes.save', formatVersion: 1 },
    { format: 'echoes.save', formatVersion: 1, save: 'x' },
    { format: 'echoes.save', formatVersion: 1, save: [] },
    { format: 'echoes.saves', formatVersion: 1 },
    { format: 'echoes.saves', formatVersion: 1, saves: 'x' },
  ];
  for (const body of invalidFormatCases) {
    const res = await importSaves(app, playerId, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'INVALID_EXPORT_FORMAT');
  }

  const versionCases = [
    { ...makeSingleEnvelope(validSave), formatVersion: 2 },
    { format: 'echoes.save', save: validSave },
    { ...makeBatchEnvelope([validSave]), formatVersion: 0 },
    { format: 'echoes.saves', saves: [validSave] },
  ];
  for (const body of versionCases) {
    const res = await importSaves(app, playerId, body);
    assert.equal(res.status, 409, JSON.stringify(body));
    assert.equal(res.body.error.code, 'EXPORT_VERSION_UNSUPPORTED');
  }

  const emptyBatch = await importSaves(app, playerId, makeBatchEnvelope([]));
  assert.equal(emptyBatch.status, 400);
  assert.equal(emptyBatch.body.error.code, 'IMPORT_VALIDATION_FAILED');

  const tooMany = await importSaves(
    app,
    playerId,
    makeBatchEnvelope(Array.from({ length: 21 }, () => validSave)),
  );
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error.code, 'IMPORT_VALIDATION_FAILED');

  const noHeader = await request(app)
    .post('/api/saves/import')
    .send(makeSingleEnvelope(validSave));
  assert.equal(noHeader.status, 400);
  assert.equal(noHeader.body.error.code, 'INVALID_PLAYER_ID');

  // 以上全部失败，没有产生玩家索引或存档
  assert.equal(await store.readIndex(playerId), null);
});

test('导入存档校验：角色、名称、备注、快照与消息结构错误整份拒绝', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();

  const badSaves = [
    [
      '未知角色',
      makeValidSave({ characterId: 'ghost', snapshot: makeValidSnapshot({ characterId: 'ghost' }) }),
    ],
    ['快照角色不一致', makeValidSave({ snapshot: makeValidSnapshot({ characterId: 'baiye' }) })],
    ['名称为非字符串', makeValidSave({ name: 123 })],
    ['名称为 null', makeValidSave({ name: null })],
    ['备注为非字符串', makeValidSave({ note: 123 })],
    ['快照非对象', makeValidSave({ snapshot: null })],
    ['快照为数组', makeValidSave({ snapshot: [] })],
    [
      '缺少 messages',
      makeValidSave({ snapshot: { ...makeValidSnapshot(), messages: undefined } }),
    ],
    ['messages 非数组', makeValidSave({ snapshot: makeValidSnapshot({ messages: 'x' }) })],
    [
      'messages 超长',
      makeValidSave({
        snapshot: makeValidSnapshot({
          messages: Array.from({ length: 1001 }, (_, i) => ({
            id: `msg_${String(i).padStart(8, '0')}`,
            role: 'user',
            content: 'a',
          })),
        }),
      }),
    ],
    ['消息非对象', makeValidSave({ snapshot: makeValidSnapshot({ messages: ['x'] }) })],
    [
      'system 角色',
      makeValidSave({
        snapshot: makeValidSnapshot({ messages: [{ role: 'system', content: 'x' }] }),
      }),
    ],
    [
      'tool 角色',
      makeValidSave({
        snapshot: makeValidSnapshot({ messages: [{ role: 'tool', content: 'x' }] }),
      }),
    ],
    [
      '内容非字符串',
      makeValidSave({
        snapshot: makeValidSnapshot({ messages: [{ role: 'user', content: 123 }] }),
      }),
    ],
    [
      '内容超长',
      makeValidSave({
        snapshot: makeValidSnapshot({
          messages: [{ role: 'user', content: 'a'.repeat(2001) }],
        }),
      }),
    ],
    [
      'kind 非法',
      makeValidSave({
        snapshot: makeValidSnapshot({
          messages: [{ role: 'user', kind: 'other', content: 'x' }],
        }),
      }),
    ],
    ['story 缺失', makeValidSave({ snapshot: { ...makeValidSnapshot(), story: undefined } })],
    ['story 非对象', makeValidSave({ snapshot: makeValidSnapshot({ story: [] }) })],
  ];

  for (const [label, save] of badSaves) {
    const res = await importSaves(app, playerId, makeSingleEnvelope(save));
    assert.equal(res.status, 400, label);
    assert.equal(res.body.error.code, 'IMPORT_VALIDATION_FAILED', label);
  }
  assert.equal(await store.readIndex(playerId), null);
});

test('导入剧情结构校验：非法字段整份拒绝', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const baseStory = makeValidSnapshot().story;
  const storyCases = [
    ['affinity 负数', { ...baseStory, affinity: -1 }],
    ['affinity 超过 100', { ...baseStory, affinity: 101 }],
    ['affinity 小数', { ...baseStory, affinity: 1.5 }],
    ['affinity 字符串', { ...baseStory, affinity: '5' }],
    ['flags 非对象', { ...baseStory, flags: [] }],
    ['flags 值为对象', { ...baseStory, flags: { a: { nested: true } } }],
    ['flags 字符串过长', { ...baseStory, flags: { a: 'x'.repeat(33) } }],
    ['chapterId 非字符串', { ...baseStory, chapterId: 123 }],
    ['completedQuestIds 非数组', { ...baseStory, completedQuestIds: 'q1' }],
    ['completedQuestIds 含非字符串', { ...baseStory, completedQuestIds: ['q1', 2] }],
    ['triggeredEventIds 非数组', { ...baseStory, triggeredEventIds: {} }],
    ['triggeredEventIds 含非字符串', { ...baseStory, triggeredEventIds: [null] }],
    ['activeQuestId 非字符串', { ...baseStory, activeQuestId: 5 }],
    ['endingId 非字符串', { ...baseStory, endingId: 5 }],
    ['notes 非数组', { ...baseStory, notes: 'x' }],
    ['log 非数组', { ...baseStory, log: {} }],
    [
      'log 超过 200 条',
      {
        ...baseStory,
        log: Array.from({ length: 201 }, (_, i) => ({
          id: `log_${String(i).padStart(8, '0')}`,
          type: 'event',
          title: 't',
          text: 'x',
        })),
      },
    ],
    ['log 条目非对象', { ...baseStory, log: ['x'] }],
  ];
  for (const [label, story] of storyCases) {
    const res = await importSaves(
      app,
      playerId,
      makeSingleEnvelope(makeValidSave({ snapshot: makeValidSnapshot({ story }) })),
    );
    assert.equal(res.status, 400, label);
    assert.equal(res.body.error.code, 'IMPORT_VALIDATION_FAILED', label);
  }
  assert.equal(await store.readIndex(playerId), null);
});

test('导入清洗：消息 ID、时间与记忆条目', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();

  const factBase = {
    id: 'mem_aaaaaaaa',
    category: 'identity',
    key: '名字',
    value: '小明',
    detail: '',
    confidence: 0.9,
    status: 'active',
    sourceMessageIds: [],
    createdAt: OLD_TIME,
    updatedAt: OLD_TIME,
    supersededBy: null,
  };

  const facts = [
    factBase,
    { ...factBase, id: 'mem_aaaaaaaa', key: '重复ID' },
    { ...factBase, id: 'bad', key: '非法ID' },
    { ...factBase, id: 'mem_bbbbbbbb', category: 'unknown' },
    { ...factBase, id: 'mem_cccccccc', status: 'deleted' },
    {
      ...factBase,
      id: 'mem_dddddddd',
      key: 'k'.repeat(30),
      value: 'v'.repeat(60),
      detail: 'd'.repeat(200),
    },
    { ...factBase, id: 'mem_eeeeeeee', key: '超长值', value: 'v'.repeat(61) },
    { ...factBase, id: 'mem_ffffffff', key: '空值', value: '   ' },
    { ...factBase, id: 'mem_gggggggg', key: '银行卡', value: '6222021234567890123' },
    { ...factBase, id: 'mem_hhhhhhhh', key: '密码', value: '我的密码是 abc123' },
    { ...factBase, id: 'mem_iiiiiiii', key: '住址', value: '我住在幸福路一百号小区' },
    { ...factBase, id: 'mem_jjjjjjjj', key: '证件', value: '11010519491231002X' },
    {
      ...factBase,
      id: 'mem_kkkkkkkk',
      key: '高置信',
      confidence: 1.5,
      status: 'superseded',
      supersededBy: 'mem_aaaaaaaa',
    },
    { ...factBase, id: 'mem_llllllll', key: '低置信', confidence: -0.2, status: 'forgotten' },
    {
      ...factBase,
      id: 'mem_mmmmmmmm',
      key: '默认置信',
      confidence: 'high',
      status: 'superseded',
    },
    {
      ...factBase,
      id: 'mem_nnnnnnnn',
      key: '来源',
      status: 'superseded',
      sourceMessageIds: [
        'msg_aaaaaaaa',
        'msg_aaaaaaaa',
        'ghost',
        123,
        'msg_bbbbbbbb',
        'msg_cccccccc',
        'msg_dddddddd',
        'msg_eeeeeeee',
      ],
    },
    {
      ...factBase,
      id: 'mem_oooooooo',
      key: '悬空替代',
      status: 'superseded',
      supersededBy: 'mem_zzzzzzzz',
    },
    {
      ...factBase,
      id: 'mem_pppppppp',
      key: '自我替代',
      status: 'superseded',
      supersededBy: 'mem_pppppppp',
    },
    { ...factBase, id: 'mem_qqqqqqqq', key: '非字符串详情', detail: 123 },
    null,
  ];

  const messages = [
    { id: 'msg_aaaaaaaa', role: 'user', kind: 'normal', content: '你好', createdAt: OLD_TIME },
    {
      id: 'bad',
      role: 'assistant',
      content: '嗯',
      createdAt: 'not-a-date',
      interrupted: true,
    },
    { id: 'msg_aaaaaaaa', role: 'user', kind: 'greeting', content: '早' },
    { id: 'msg_bbbbbbbb', role: 'user', kind: 'normal', content: '在吗', createdAt: OLD_TIME },
  ];

  const envelope = makeSingleEnvelope(
    makeValidSave({
      snapshot: makeValidSnapshot({
        messages,
        memory: {
          version: 1,
          facts,
          summary: 's'.repeat(600),
          lastExtractedMessageId: 'ghost',
          lastExtractedAt: '2024-02-01T00:00:00.000Z',
          turnsSinceExtraction: -3,
          consecutiveFailures: 2.9,
        },
      }),
    }),
  );

  const imported = await importSaves(app, playerId, envelope);
  assert.equal(imported.status, 201);
  const full = (await as(
    request(app).get(`/api/saves/${imported.body.saves[0].id}`),
    playerId,
  )).body;
  const memory = full.snapshot.memory;

  // 消息
  assert.equal(full.snapshot.messages.length, 4);
  assert.equal(full.snapshot.messages[0].id, 'msg_aaaaaaaa');
  assert.equal(full.snapshot.messages[1].interrupted, true);
  assert.equal(full.snapshot.messages[1].kind, 'normal');
  assert.ok(!Number.isNaN(Date.parse(full.snapshot.messages[1].createdAt)));
  assert.match(full.snapshot.messages[2].id, /^msg_[0-9a-f-]{36}$/);
  assert.equal(full.snapshot.messages[2].kind, 'greeting');
  assert.equal(full.snapshot.messages[3].id, 'msg_bbbbbbbb');

  // 记忆
  assert.equal(memory.summary.length, 500);
  assert.equal(memory.lastExtractedMessageId, null);
  assert.equal(memory.lastExtractedAt, '2024-02-01T00:00:00.000Z');
  assert.equal(memory.turnsSinceExtraction, 0);
  assert.equal(memory.consecutiveFailures, 2);
  assert.equal(memory.facts.length, 10);
  const keptIds = memory.facts.map((f) => f.id);
  assert.equal(new Set(keptIds).size, keptIds.length);

  const byKey = (key) => memory.facts.find((f) => f.key === key);
  const dupFact = memory.facts[1];
  assert.equal(dupFact.key, '重复ID');
  assert.match(dupFact.id, /^mem_[0-9a-f-]{36}$/);
  const badIdFact = memory.facts[2];
  assert.equal(badIdFact.key, '非法ID');
  assert.match(badIdFact.id, /^mem_[0-9a-f-]{36}$/);

  // 被丢弃的条目
  assert.equal(byKey('超长值'), undefined);
  assert.equal(byKey('空值'), undefined);
  assert.equal(byKey('银行卡'), undefined);
  assert.equal(byKey('密码'), undefined);
  assert.equal(byKey('住址'), undefined);
  assert.equal(byKey('证件'), undefined);
  assert.equal(byKey('非字符串详情'), undefined);
  assert.equal(memory.facts.some((f) => f.category === 'unknown'), false);
  assert.equal(memory.facts.some((f) => f.status === 'deleted'), false);

  const truncated = byKey('k'.repeat(20));
  assert.ok(truncated);
  assert.equal(truncated.value.length, 60);
  assert.equal(truncated.detail.length, 120);

  const high = byKey('高置信');
  assert.equal(high.confidence, 1);
  assert.equal(high.supersededBy, 'mem_aaaaaaaa');
  assert.equal(byKey('低置信').confidence, 0);
  assert.equal(byKey('默认置信').confidence, 0.5);
  assert.equal(byKey('悬空替代').supersededBy, null);
  assert.equal(byKey('自我替代').supersededBy, null);
  assert.deepEqual(byKey('来源').sourceMessageIds, ['msg_aaaaaaaa', 'msg_bbbbbbbb']);
});

test('导入清洗：剧情字段、危险键、便签日志与统计', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();

  const normalFlags = {};
  for (let i = 0; i < 105; i += 1) normalFlags[`flag${i}`] = i % 2 === 0;
  const rawFlags = JSON.parse(
    `{"__proto__":true,"constructor":true,"prototype":true,${JSON.stringify(normalFlags).slice(1)}`,
  );
  const rawEffect = JSON.parse(
    `{"__proto__":"x","constructor":"y","prototype":"z","note":"${'n'.repeat(150)}","n":3,"ok":true,"nil":null,"list":["a",1,true],"nested":{"a":1}}`,
  );
  const effects = [rawEffect, ...Array.from({ length: 24 }, (_, i) => ({ index: i }))];

  const completedQuestIds = [
    'q0',
    'q0',
    ' q1 ',
    '',
    ...Array.from({ length: 103 }, (_, i) => `q${i + 2}`),
  ];

  const notes = [
    null,
    { text: '' },
    { text: '   ' },
    'str',
    ...Array.from({ length: 10 }, (_, i) => ({
      id: i === 0 ? 'note_aaaaaaaa' : i === 1 ? 'note_aaaaaaaa' : i === 2 ? 'bad' : undefined,
      text: i === 7 ? 'x'.repeat(200) : `便签${i}`,
      expiresAtTurn: i === 8 ? 5.9 : undefined,
      createdAt: i === 9 ? 'not-a-date' : OLD_TIME,
    })),
  ];

  const log = [
    {
      id: 'log_aaaaaaaa',
      at: OLD_TIME,
      messageId: 'msg_aaaaaaaa',
      type: 'chapter',
      refId: 'ref',
      title: '标题',
      text: '内容',
      effects,
    },
    {
      id: 'log_aaaaaaaa',
      messageId: 'ghost',
      type: 't'.repeat(60),
      refId: 'r'.repeat(150),
      title: '标'.repeat(100),
      text: '文'.repeat(600),
    },
    { id: 'bad', type: 123 },
  ];

  const story = {
    ...makeValidSnapshot().story,
    chapterId: 'custom-ch',
    affinity: 45,
    flags: rawFlags,
    activeQuestId: 'zhixia.quest.letter',
    completedQuestIds,
    triggeredEventIds: ['e1', 'e1', 'e2'],
    endingId: 'zhixia.ending.custom',
    userTurnsInChapter: 3.7,
    totalUserTurns: 1e12,
    notes,
    log,
  };

  const envelope = makeSingleEnvelope(
    makeValidSave({
      snapshot: makeValidSnapshot({
        messages: [
          { id: 'msg_aaaaaaaa', role: 'user', kind: 'normal', content: '你好', createdAt: OLD_TIME },
          {
            id: 'msg_bbbbbbbb',
            role: 'assistant',
            kind: 'normal',
            content: '在的',
            createdAt: OLD_TIME,
          },
        ],
        story,
        stats: { userTurns: -5, assistantTurns: 2.8, totalChars: 'x' },
      }),
    }),
  );

  const imported = await importSaves(app, playerId, envelope);
  assert.equal(imported.status, 201);
  const full = (await as(
    request(app).get(`/api/saves/${imported.body.saves[0].id}`),
    playerId,
  )).body;
  const storedStory = full.snapshot.story;

  // 基础剧情字段
  assert.equal(storedStory.chapterId, 'custom-ch');
  assert.equal(storedStory.affinity, 45);
  assert.equal(storedStory.activeQuestId, 'zhixia.quest.letter');
  assert.equal(storedStory.endingId, 'zhixia.ending.custom');
  assert.equal(storedStory.userTurnsInChapter, 3);
  assert.equal(storedStory.totalUserTurns, 1_000_000_000);
  assert.deepEqual(storedStory.triggeredEventIds, ['e1', 'e2']);
  assert.equal(storedStory.completedQuestIds.length, 100);
  assert.equal(storedStory.completedQuestIds[0], 'q0');
  assert.equal(storedStory.completedQuestIds[1], 'q1');
  assert.equal(storedStory.completedQuestIds[99], 'q99');

  // 危险键被跳过，flags 截断到 100 个
  assert.equal(Object.hasOwn(storedStory.flags, '__proto__'), false);
  assert.equal(Object.hasOwn(storedStory.flags, 'constructor'), false);
  assert.equal(Object.hasOwn(storedStory.flags, 'prototype'), false);
  assert.equal(Object.getPrototypeOf(storedStory.flags), Object.prototype);
  assert.equal(Object.keys(storedStory.flags).length, 100);
  assert.equal(storedStory.flags.flag0, true);
  assert.equal(storedStory.flags.flag1, false);
  assert.equal(storedStory.flags.flag100, undefined);
  assert.equal(({}).flag0, undefined);

  // 便签：跳过坏条目，只保留最后 8 条
  assert.equal(storedStory.notes.length, 8);
  assert.deepEqual(
    storedStory.notes.map((note) => note.text),
    ['便签2', '便签3', '便签4', '便签5', '便签6', 'x'.repeat(120), '便签8', '便签9'],
  );
  assert.equal(new Set(storedStory.notes.map((note) => note.id)).size, 8);
  for (const note of storedStory.notes) {
    assert.match(note.id, /^note_[a-z0-9-]{8,64}$/);
    assert.ok(!Number.isNaN(Date.parse(note.createdAt)));
  }
  assert.equal(storedStory.notes[0].text, '便签2');
  assert.equal(storedStory.notes[5].text.length, 120);
  assert.equal(storedStory.notes[6].expiresAtTurn, 5);
  assert.equal(storedStory.notes[7].expiresAtTurn, null);
  assert.notEqual(storedStory.notes[7].createdAt, 'not-a-date');

  // 日志
  assert.equal(storedStory.log.length, 3);
  const [entry1, entry2, entry3] = storedStory.log;
  assert.equal(entry1.id, 'log_aaaaaaaa');
  assert.equal(entry1.messageId, 'msg_aaaaaaaa');
  assert.equal(entry1.type, 'chapter');
  assert.equal(entry1.refId, 'ref');
  assert.equal(entry1.title, '标题');
  assert.equal(entry1.text, '内容');
  assert.equal(entry1.at, OLD_TIME);
  assert.equal(entry1.effects.length, 20);
  assert.deepEqual(Object.keys(entry1.effects[0]).sort(), ['list', 'n', 'nil', 'note', 'ok']);
  assert.equal(entry1.effects[0].note.length, 100);
  assert.equal(entry1.effects[0].n, 3);
  assert.equal(entry1.effects[0].ok, true);
  assert.equal(entry1.effects[0].nil, null);
  assert.deepEqual(entry1.effects[0].list, ['a', 1, true]);
  assert.equal(Object.hasOwn(entry1.effects[0], '__proto__'), false);
  assert.deepEqual(entry1.effects[19], { index: 18 });

  assert.match(entry2.id, /^log_[0-9a-f-]{36}$/);
  assert.equal(entry2.messageId, null);
  assert.equal(entry2.type.length, 40);
  assert.equal(entry2.refId.length, 100);
  assert.equal(entry2.title.length, 80);
  assert.equal(entry2.text.length, 500);
  assert.deepEqual(entry2.effects, []);
  assert.ok(!Number.isNaN(Date.parse(entry2.at)));

  assert.match(entry3.id, /^log_[0-9a-f-]{36}$/);
  assert.equal(entry3.type, 'event');
  assert.equal(entry3.refId, null);
  assert.equal(entry3.title, '');
  assert.equal(entry3.text, '');
  assert.ok(!Number.isNaN(Date.parse(entry3.at)));

  // 统计
  assert.deepEqual(full.snapshot.stats, { userTurns: 0, assistantTurns: 2, totalChars: 4 });

  // 未知结局与未知章节保留；读档后会话为已结束且不能继续聊天
  const loaded = await loadSave(app, playerId, imported.body.saves[0].id, { mode: 'branch' });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.session.status, 'ended');
  assert.equal(loaded.body.session.story.endingId, 'zhixia.ending.custom');
  assert.equal(loaded.body.session.story.chapterId, 'custom-ch');
  const blocked = await as(request(app).post('/api/chat'), playerId).send({
    characterId: 'zhixia',
    sessionId: loaded.body.session.id,
    message: '还能聊吗',
    clientMessageId: 'ended-1',
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'SESSION_ENDED');

  // 空字段回退到默认值；缺失的 memory / stats 使用默认值
  const second = await importSaves(
    app,
    playerId,
    makeSingleEnvelope(
      makeValidSave({
        name: '空字段',
        snapshot: {
          ...makeValidSnapshot(),
          memory: undefined,
          stats: undefined,
          story: {
            ...makeValidSnapshot().story,
            chapterId: '',
            activeQuestId: '',
            endingId: '',
          },
        },
      }),
    ),
  );
  assert.equal(second.status, 201);
  const secondFull = (await as(
    request(app).get(`/api/saves/${second.body.saves[0].id}`),
    playerId,
  )).body;
  assert.equal(secondFull.snapshot.story.chapterId, 'zhixia-ch1');
  assert.equal(secondFull.snapshot.story.activeQuestId, null);
  assert.equal(secondFull.snapshot.story.endingId, null);
  assert.deepEqual(secondFull.snapshot.memory.facts, []);
  assert.equal(secondFull.snapshot.memory.summary, '');
  assert.deepEqual(secondFull.snapshot.stats, { userTurns: 1, assistantTurns: 1, totalChars: 11 });
});

test('导入清洗：记忆条目数量上限（active 40、总数 100）', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();
  const makeFact = (i, status) => ({
    id: `mem_${String(i).padStart(8, '0')}`,
    category: 'event',
    key: `k${i}`,
    value: `v${i}`,
    detail: '',
    confidence: 0.8,
    status,
    sourceMessageIds: [],
    createdAt: OLD_TIME,
    updatedAt: OLD_TIME,
    supersededBy: null,
  });
  const facts = [];
  for (let i = 0; i < 45; i += 1) facts.push(makeFact(i, 'active'));
  for (let i = 0; i < 70; i += 1) facts.push(makeFact(1000 + i, 'superseded'));
  const imported = await importSaves(
    app,
    playerId,
    makeSingleEnvelope(
      makeValidSave({
        snapshot: makeValidSnapshot({
          memory: { ...makeValidSnapshot().memory, facts },
        }),
      }),
    ),
  );
  assert.equal(imported.status, 201);
  const full = (await as(
    request(app).get(`/api/saves/${imported.body.saves[0].id}`),
    playerId,
  )).body;
  const kept = full.snapshot.memory.facts;
  assert.equal(kept.length, 100);
  assert.equal(kept.filter((f) => f.status === 'active').length, 40);
  assert.equal(kept.filter((f) => f.status === 'superseded').length, 60);
  assert.equal(kept[0].key, 'k0');
  assert.equal(kept[39].key, 'k39');
  assert.equal(kept[40].key, 'k1000');
  assert.equal(kept[99].key, 'k1059');
});

test('导入名称与备注清洗：默认名称、长度截断与 null 备注', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();
  const blank = await importSaves(
    app,
    playerId,
    makeSingleEnvelope(makeValidSave({ name: '   ', note: null })),
  );
  assert.equal(blank.status, 201);
  const blankSummary = blank.body.saves[0];
  assert.match(blankSummary.name, /^导入的存档 · \d{2}-\d{2} \d{2}:\d{2}$/);
  const blankFull = (await as(
    request(app).get(`/api/saves/${blankSummary.id}`),
    playerId,
  )).body;
  assert.equal(blankFull.note, '');

  const long = await importSaves(
    app,
    playerId,
    makeSingleEnvelope(makeValidSave({ name: '名'.repeat(60), note: '注'.repeat(250) })),
  );
  assert.equal(long.status, 201);
  assert.equal(long.body.saves[0].name.length, LIMITS.SAVE_NAME_MAX_LENGTH);
  const longFull = (await as(
    request(app).get(`/api/saves/${long.body.saves[0].id}`),
    playerId,
  )).body;
  assert.equal(longFull.name.length, LIMITS.SAVE_NAME_MAX_LENGTH);
  assert.equal(longFull.note.length, LIMITS.SAVE_NOTE_MAX_LENGTH);
});

// ---------------------------------------------------------------------------
// 批量原子性、上限、回滚、大小限制与隔离
// ---------------------------------------------------------------------------

test('导入批量原子性、数量上限与写入失败回滚', async () => {
  // 批量中含一份非法存档 → 整批拒绝，不写入任何存档
  {
    const { app, store } = createHarness();
    const playerId = newPlayerId();
    const good = makeValidSave({ name: '合法' });
    const bad = makeValidSave({
      name: '非法',
      snapshot: makeValidSnapshot({
        story: { ...makeValidSnapshot().story, affinity: 101 },
      }),
    });
    const res = await importSaves(app, playerId, makeBatchEnvelope([good, bad]));
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'IMPORT_VALIDATION_FAILED');
    assert.equal(await store.readIndex(playerId), null);
  }

  // 手动存档上限：自动备份不占名额
  {
    const { app, store } = createHarness({ config: { maxSavesPerPlayer: 3 } });
    const playerId = newPlayerId();
    const session = await createSession(app, playerId, 'zhixia');
    await sendChat(app, playerId, session.id, '第一句', 'c1');
    const manual = (await createSave(app, playerId, {
      sessionId: session.id,
      name: '已有手动',
    })).body;
    await sendChat(app, playerId, session.id, '第二句', 'c2');
    const overwrite = await loadSave(app, playerId, manual.id, { mode: 'overwrite' });
    assert.ok(overwrite.body.checkpointSaveId);

    const two = await importSaves(
      app,
      playerId,
      makeBatchEnvelope([
        makeValidSave({ name: '导入一' }),
        makeValidSave({ name: '导入二' }),
      ]),
    );
    assert.equal(two.status, 201);
    assert.equal(two.body.imported, 2);

    const one = await importSaves(
      app,
      playerId,
      makeSingleEnvelope(makeValidSave({ name: '导入三' })),
    );
    assert.equal(one.status, 409);
    assert.equal(one.body.error.code, 'SAVE_LIMIT_REACHED');

    const listBefore = (await as(request(app).get('/api/saves'), playerId)).body.saves;
    assert.equal(listBefore.filter((s) => s.kind === 'manual').length, 3);
    assert.equal(listBefore.filter((s) => s.kind === 'auto').length, 1);

    // 删除一份手动存档后可继续导入
    const deleteRes = await as(request(app).delete(`/api/saves/${manual.id}`), playerId);
    assert.equal(deleteRes.status, 204);
    const retry = await importSaves(
      app,
      playerId,
      makeSingleEnvelope(makeValidSave({ name: '导入三' })),
    );
    assert.equal(retry.status, 201);
    const index = await store.readIndex(playerId);
    assert.equal(index.saves.filter((s) => s.kind === 'manual').length, 3);
  }

  // 写入失败 → 回滚已写入文件并返回 500 STORE_ERROR
  {
    const baseStore = createMemoryPlayerStore();
    const writtenIds = [];
    let writeCount = 0;
    const logs = [];
    const logger = {
      info() {},
      warn(...args) {
        logs.push(['warn', ...args]);
      },
      error(...args) {
        logs.push(['error', ...args]);
      },
    };
    const failingStore = {
      ...baseStore,
      async writeSave(playerId, save) {
        writeCount += 1;
        if (writeCount === 2) throw new Error('disk full');
        writtenIds.push(save.id);
        return baseStore.writeSave(playerId, save);
      },
    };
    const { app } = createHarness({ store: failingStore, logger });
    const playerId = newPlayerId();
    const res = await importSaves(
      app,
      playerId,
      makeBatchEnvelope([makeValidSave({ name: '第一份' }), makeValidSave({ name: '第二份' })]),
    );
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, 'STORE_ERROR');
    assert.equal(writtenIds.length, 1);
    assert.equal(await baseStore.readSave(playerId, writtenIds[0]), null);
    assert.equal(await baseStore.readIndex(playerId), null);
    assert.equal(
      logs.some(([level, msg]) => level === 'error' && msg === '[saves] import failed'),
      true,
    );
  }
});

test('导入请求体限制：超过 128kb 但低于 2MB 可导入，超过 2MB 返回 413', async () => {
  const { app } = createHarness();
  const playerId = newPlayerId();
  const messages = Array.from({ length: 200 }, (_, i) => ({
    id: `msg_${String(i).padStart(8, '0')}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    kind: 'normal',
    content: 'a'.repeat(2000),
    createdAt: OLD_TIME,
  }));
  const envelope = makeSingleEnvelope(
    makeValidSave({ name: '大文件', snapshot: makeValidSnapshot({ messages }) }),
  );
  const serialized = JSON.stringify(envelope);
  assert.ok(Buffer.byteLength(serialized, 'utf8') > 128 * 1024);
  assert.ok(Buffer.byteLength(serialized, 'utf8') < 2 * 1024 * 1024);

  const ok = await importSaves(app, playerId, envelope);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.saves[0].messageCount, 200);

  const huge = {
    format: 'echoes.save',
    formatVersion: 1,
    app: 'echoes-rpg',
    exportedAt: OLD_TIME,
    save: makeValidSave({ note: 'x'.repeat(2 * 1024 * 1024 + 1024) }),
  };
  const tooLarge = await importSaves(app, newPlayerId(), huge);
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.body.error.code, 'PAYLOAD_TOO_LARGE');
});

test('导入不修改已有会话、存档与后日谈', async () => {
  const { app, store } = createHarness();
  const playerId = newPlayerId();
  const session = await createSession(app, playerId, 'zhixia');
  await sendChat(app, playerId, session.id, '原有消息', 'c1');
  const existingSave = (await createSave(app, playerId, {
    sessionId: session.id,
    name: '原有存档',
  })).body;
  const afterstory = {
    schemaVersion: 1,
    id: `aft_${crypto.randomUUID()}`,
    playerId,
    sourceSessionId: session.id,
    updatedAt: OLD_TIME,
  };
  await store.writeAfterstory(playerId, afterstory);

  const sessionBefore = (await as(request(app).get(`/api/sessions/${session.id}`), playerId)).body;
  const saveBefore = (await as(
    request(app).get(`/api/saves/${existingSave.id}`),
    playerId,
  )).body;
  const indexBefore = await store.readIndex(playerId);

  const imported = await importSaves(
    app,
    playerId,
    makeSingleEnvelope(makeValidSave({ name: '新导入' })),
  );
  assert.equal(imported.status, 201);

  const sessionAfter = (await as(request(app).get(`/api/sessions/${session.id}`), playerId)).body;
  const saveAfter = (await as(
    request(app).get(`/api/saves/${existingSave.id}`),
    playerId,
  )).body;
  assert.deepEqual(sessionAfter, sessionBefore);
  assert.deepEqual(saveAfter, saveBefore);

  const indexAfter = await store.readIndex(playerId);
  assert.deepEqual(indexAfter.sessions, indexBefore.sessions);
  assert.equal(indexAfter.saves.length, indexBefore.saves.length + 1);
  for (const summary of indexBefore.saves) {
    assert.deepEqual(indexAfter.saves.find((s) => s.id === summary.id), summary);
  }
  assert.deepEqual(await store.readAfterstory(playerId, afterstory.id), afterstory);
  assert.deepEqual(await store.listAfterstory(playerId), [
    { id: afterstory.id, sourceSessionId: session.id, updatedAt: OLD_TIME },
  ]);
});
