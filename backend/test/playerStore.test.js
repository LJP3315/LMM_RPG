import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createFilePlayerStore, createMemoryPlayerStore } from '../src/storage/playerStore.js';
import { newSessionId, newSaveId, newAfterstoryId } from '../src/utils/ids.js';

const PLAYER_A = '11111111-1111-4111-8111-111111111111';
const PLAYER_B = '22222222-2222-4222-8222-222222222222';

const silentLogger = { info() {}, warn() {}, error() {} };

function makeSession(playerId, id = newSessionId()) {
  return {
    schemaVersion: 1,
    id,
    playerId,
    characterId: 'zhixia',
    title: '测试会话',
    status: 'active',
  };
}

function makeSave(playerId, id = newSaveId()) {
  return {
    schemaVersion: 1,
    id,
    playerId,
    sessionId: null,
    characterId: 'zhixia',
    name: '测试存档',
    kind: 'manual',
  };
}

function makeAfterstory(playerId, id = newAfterstoryId(), sourceSessionId) {
  return {
    schemaVersion: 1,
    id,
    playerId,
    sourceSessionId,
    updatedAt: '2026-12-21T10:00:00.000Z',
    messages: [],
  };
}

async function withTempStore(fn, logger = silentLogger) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'echoes-store-'));
  try {
    const store = createFilePlayerStore({ dataDir: dir, logger });
    return await fn(store, dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

test('内存存储：ensurePlayer / readIndex / mutateIndex 基础行为与深拷贝隔离', async () => {
  const store = createMemoryPlayerStore();

  assert.equal(await store.readIndex(PLAYER_A), null);

  const created = await store.ensurePlayer(PLAYER_A);
  assert.equal(created.schemaVersion, 1);
  assert.equal(created.playerId, PLAYER_A);
  assert.deepEqual(created.sessions, []);
  assert.deepEqual(created.saves, []);
  assert.equal(created.lastCharacterId, null);
  assert.deepEqual(created.migration, { localImportedAt: null });

  // 返回值是副本，修改不影响存储
  created.sessions.push({ id: 'ses_should-not-persist' });
  assert.deepEqual((await store.readIndex(PLAYER_A)).sessions, []);

  // mutateIndex 自动读取最新数据并写回
  await store.mutateIndex(PLAYER_A, (draft) => {
    draft.sessions.push({ id: newSessionId() });
    draft.lastCharacterId = 'zhixia';
  });
  const updated = await store.readIndex(PLAYER_A);
  assert.equal(updated.sessions.length, 1);
  assert.equal(updated.lastCharacterId, 'zhixia');

  // 不存在的玩家直接 mutateIndex 会创建基础索引
  await store.mutateIndex(PLAYER_B, (draft) => {
    draft.saves.push({ id: newSaveId() });
  });
  const indexB = await store.readIndex(PLAYER_B);
  assert.equal(indexB.playerId, PLAYER_B);
  assert.equal(indexB.saves.length, 1);
});

test('内存存储：会话 / 存档 / 后日谈读写均为深拷贝，删除会话级联清理后日谈', async () => {
  const store = createMemoryPlayerStore();
  const session = makeSession(PLAYER_A);
  await store.writeSession(PLAYER_A, session);
  session.title = '外部修改';
  const readSession = await store.readSession(PLAYER_A, session.id);
  assert.equal(readSession.title, '测试会话');

  readSession.title = '读后修改';
  assert.equal((await store.readSession(PLAYER_A, session.id)).title, '测试会话');

  const save = makeSave(PLAYER_A);
  await store.writeSave(PLAYER_A, save);
  assert.equal((await store.readSave(PLAYER_A, save.id)).name, '测试存档');

  const otherSessionId = newSessionId();
  const aft1 = makeAfterstory(PLAYER_A, newAfterstoryId(), session.id);
  const aft2 = makeAfterstory(PLAYER_A, newAfterstoryId(), otherSessionId);
  const aft3 = makeAfterstory(PLAYER_A, newAfterstoryId(), session.id);
  await store.writeAfterstory(PLAYER_A, aft1);
  await store.writeAfterstory(PLAYER_A, aft2);
  await store.writeAfterstory(PLAYER_A, aft3);

  const summaries = await store.listAfterstory(PLAYER_A);
  assert.equal(summaries.length, 3);
  for (const summary of summaries) {
    assert.deepEqual(Object.keys(summary).sort(), ['id', 'sourceSessionId', 'updatedAt']);
  }

  await store.deleteSession(PLAYER_A, session.id);
  assert.equal(await store.readSession(PLAYER_A, session.id), null);
  assert.equal(await store.readAfterstory(PLAYER_A, aft1.id), null);
  assert.equal(await store.readAfterstory(PLAYER_A, aft3.id), null);
  assert.ok(await store.readAfterstory(PLAYER_A, aft2.id));

  const removed = await store.deleteAfterstoryBySource(PLAYER_A, otherSessionId);
  assert.equal(removed, 1);
  assert.equal(await store.readAfterstory(PLAYER_A, aft2.id), null);

  await store.deletePlayer(PLAYER_A);
  assert.equal(await store.readIndex(PLAYER_A), null);
  assert.equal(await store.readSave(PLAYER_A, save.id), null);
});

test('内存存储：withPlayerLock 串行化并发写，且支持重入', async () => {
  const store = createMemoryPlayerStore();

  await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      store.mutateIndex(PLAYER_A, async (draft) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        draft.sessions.push({ id: `ses_concurrent-${index}` });
      }),
    ),
  );
  assert.equal((await store.readIndex(PLAYER_A)).sessions.length, 20);

  // 在锁内再次调用 mutateIndex / writeSession 不应死锁
  const session = makeSession(PLAYER_A);
  await store.withPlayerLock(PLAYER_A, async () => {
    await store.writeSession(PLAYER_A, session);
    await store.mutateIndex(PLAYER_A, (draft) => {
      draft.sessions.push({ id: session.id });
    });
  });
  assert.equal(await store.readSession(PLAYER_A, session.id) !== null, true);
  assert.equal((await store.readIndex(PLAYER_A)).sessions.length, 21);
});

test('存储接口：非法 ID 与跨玩家写入被拒绝', async () => {
  const store = createMemoryPlayerStore();

  const expectCode = async (fn, code) => {
    await assert.rejects(fn, (error) => {
      assert.equal(error.code, code);
      return true;
    });
  };

  await expectCode(() => store.ensurePlayer('not-a-player'), 'INVALID_PLAYER_ID');
  await expectCode(() => store.readSession(PLAYER_A, 'ses_../../evil'), 'INVALID_SESSION_ID');
  await expectCode(() => store.readSession(PLAYER_A, '../player'), 'INVALID_SESSION_ID');
  await expectCode(() => store.readSave(PLAYER_A, 'sav_../../evil'), 'INVALID_SAVE_ID');
  await expectCode(() => store.readSave(PLAYER_A, 'ses_abcdefgh'), 'INVALID_SAVE_ID');
  await expectCode(() => store.readAfterstory(PLAYER_A, 'aft_../../evil'), 'INVALID_AFTERSTORY_ID');
  await expectCode(() => store.writeSession(PLAYER_A, makeSession(PLAYER_B)), 'VALIDATION_ERROR');
  await expectCode(() => store.writeSave(PLAYER_A, makeSave(PLAYER_B)), 'VALIDATION_ERROR');
  await expectCode(
    () => store.writeAfterstory(PLAYER_A, makeAfterstory(PLAYER_B, newAfterstoryId(), newSessionId())),
    'VALIDATION_ERROR',
  );
  await expectCode(() => store.mutateIndex(PLAYER_A, 'not-a-function'), 'STORE_ERROR');

  // 玩家之间互相隔离
  const sessionB = makeSession(PLAYER_B);
  await store.writeSession(PLAYER_B, sessionB);
  assert.equal(await store.readSession(PLAYER_A, sessionB.id), null);
});

test('文件存储：基础读写、原子写入不残留临时文件', async () => {
  await withTempStore(async (store, dir) => {
    assert.equal(await store.readIndex(PLAYER_A), null);

    const index = await store.ensurePlayer(PLAYER_A);
    assert.equal(index.playerId, PLAYER_A);
    const indexFile = path.join(dir, 'players', PLAYER_A, 'player.json');
    assert.equal(await exists(indexFile), true);

    const parsed = JSON.parse(await fs.readFile(indexFile, 'utf8'));
    assert.equal(parsed.schemaVersion, 1);
    assert.deepEqual(parsed.sessions, []);

    await store.mutateIndex(PLAYER_A, (draft) => {
      draft.lastCharacterId = 'baiye';
    });
    assert.equal((await store.readIndex(PLAYER_A)).lastCharacterId, 'baiye');

    const session = makeSession(PLAYER_A);
    await store.writeSession(PLAYER_A, session);
    const readBack = await store.readSession(PLAYER_A, session.id);
    assert.equal(readBack.title, '测试会话');
    assert.equal(readBack.playerId, PLAYER_A);

    const save = makeSave(PLAYER_A);
    await store.writeSave(PLAYER_A, save);
    assert.equal((await store.readSave(PLAYER_A, save.id)).name, '测试存档');

    // 不应残留 .tmp 文件
    const sessionsDir = path.join(dir, 'players', PLAYER_A, 'sessions');
    const entries = await fs.readdir(sessionsDir);
    assert.deepEqual(entries, [`${session.id}.json`]);

    await store.deletePlayer(PLAYER_A);
    assert.equal(await exists(path.join(dir, 'players', PLAYER_A)), false);
  });
});

test('文件存储：并发 mutateIndex 串行执行，不丢失更新', async () => {
  await withTempStore(async (store) => {
    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        store.mutateIndex(PLAYER_A, async (draft) => {
          await new Promise((resolve) => setTimeout(resolve, 2));
          draft.sessions.push({ id: `ses_item-${index}` });
        }),
      ),
    );
    const index = await store.readIndex(PLAYER_A);
    assert.equal(index.sessions.length, 10);
  });
});

test('文件存储：损坏的 JSON 抛出 STORE_CORRUPTED，日志脱敏且不含完整 playerId', async () => {
  const logs = [];
  const logger = {
    info() {},
    warn(...args) {
      logs.push(JSON.stringify(args));
    },
    error(...args) {
      logs.push(JSON.stringify(args));
    },
  };

  await withTempStore(async (store, dir) => {
    const session = makeSession(PLAYER_A);
    const sessionFile = path.join(dir, 'players', PLAYER_A, 'sessions', `${session.id}.json`);
    await fs.mkdir(path.dirname(sessionFile), { recursive: true });
    await fs.writeFile(sessionFile, '{"id": "ses_broken", ', 'utf8');

    await assert.rejects(
      () => store.readSession(PLAYER_A, session.id),
      (error) => {
        assert.equal(error.code, 'STORE_CORRUPTED');
        assert.equal(error.status, 500);
        assert.ok(!String(error.message).includes(PLAYER_A));
        return true;
      },
    );

    const indexFile = path.join(dir, 'players', PLAYER_A, 'player.json');
    await fs.writeFile(indexFile, 'not-json', 'utf8');
    await assert.rejects(
      () => store.readIndex(PLAYER_A),
      (error) => error.code === 'STORE_CORRUPTED',
    );
    await assert.rejects(
      () => store.mutateIndex(PLAYER_A, () => {}),
      (error) => error.code === 'STORE_CORRUPTED',
    );

    const logText = logs.join('\n');
    assert.ok(logText.includes('corrupted data file'));
    assert.ok(logText.includes(PLAYER_A.slice(0, 8)));
    assert.ok(!logText.includes(PLAYER_A), '日志不应包含完整 playerId');
  }, logger);
});

test('文件存储：路径穿越 ID 在拼接路径前被拒绝', async () => {
  await withTempStore(async (store, dir) => {
    await assert.rejects(
      () => store.readSession(PLAYER_A, 'ses_../../player'),
      (error) => error.code === 'INVALID_SESSION_ID',
    );
    await assert.rejects(
      () => store.readSave(PLAYER_A, 'sav_..\\..\\evil'),
      (error) => error.code === 'INVALID_SAVE_ID',
    );
    await assert.rejects(
      () => store.writeAfterstory(PLAYER_A, {
        id: 'aft_../../evil',
        playerId: PLAYER_A,
      }),
      (error) => error.code === 'INVALID_AFTERSTORY_ID',
    );
    // 目录内不应产生任何文件（也没有越出根目录的写入）
    const rootEntries = await fs.readdir(dir);
    assert.deepEqual(rootEntries, []);
  });
});

test('文件存储：删除会话级联删除后日谈，listAfterstory 跳过损坏文件', async () => {
  const logs = [];
  const logger = {
    info() {},
    warn(...args) {
      logs.push(JSON.stringify(args));
    },
    error(...args) {
      logs.push(JSON.stringify(args));
    },
  };

  await withTempStore(async (store, dir) => {
    const sessionId = newSessionId();
    const otherSessionId = newSessionId();
    await store.writeSession(PLAYER_A, makeSession(PLAYER_A, sessionId));
    const aftKeep = makeAfterstory(PLAYER_A, newAfterstoryId(), otherSessionId);
    const aftDrop = makeAfterstory(PLAYER_A, newAfterstoryId(), sessionId);
    await store.writeAfterstory(PLAYER_A, aftKeep);
    await store.writeAfterstory(PLAYER_A, aftDrop);

    const afterstoryDir = path.join(dir, 'players', PLAYER_A, 'afterstory');
    await fs.writeFile(path.join(afterstoryDir, `${newAfterstoryId()}.json`), '{bad', 'utf8');

    const summaries = await store.listAfterstory(PLAYER_A);
    assert.equal(summaries.length, 2);
    assert.ok(summaries.every((item) => Object.keys(item).sort().join(',') === 'id,sourceSessionId,updatedAt'));
    assert.ok(logs.join('\n').includes('skip unreadable afterstory'));

    await store.deleteSession(PLAYER_A, sessionId);
    assert.equal(await exists(path.join(afterstoryDir, `${aftDrop.id}.json`)), false);
    assert.equal(await exists(path.join(afterstoryDir, `${aftKeep.id}.json`)), true);

    const removed = await store.deleteAfterstoryBySource(PLAYER_A, otherSessionId);
    assert.equal(removed, 1);
    assert.equal(await exists(path.join(afterstoryDir, `${aftKeep.id}.json`)), false);
  }, logger);
});

test('文件存储：跨玩家隔离与归属校验', async () => {
  await withTempStore(async (store) => {
    const sessionB = makeSession(PLAYER_B);
    await store.writeSession(PLAYER_B, sessionB);

    assert.equal(await store.readSession(PLAYER_A, sessionB.id), null);
    assert.equal(await store.readIndex(PLAYER_A), null);

    await assert.rejects(
      () => store.writeSession(PLAYER_A, makeSession(PLAYER_B)),
      (error) => error.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      () => store.writeSave(PLAYER_A, makeSave(PLAYER_B)),
      (error) => error.code === 'VALIDATION_ERROR',
    );
  });
});

test('文件存储：缺少 dataDir 时构造失败', () => {
  assert.throws(() => createFilePlayerStore({}));
  assert.throws(() => createFilePlayerStore({ dataDir: '   ' }));
});
