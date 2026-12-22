import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { AppError } from '../errors.js';
import {
  isPlayerId,
  isSessionId,
  isSaveId,
  isAfterstoryId,
  shortPlayerId,
  nowIso,
} from '../utils/ids.js';

const INDEX_SCHEMA_VERSION = 1;

function invalidId(code, message) {
  return new AppError({ status: 400, code, message, retryable: false });
}

function assertPlayerId(playerId) {
  if (!isPlayerId(playerId)) throw invalidId('INVALID_PLAYER_ID', '玩家标识不正确。');
}
function assertSessionId(sessionId) {
  if (!isSessionId(sessionId)) throw invalidId('INVALID_SESSION_ID', '会话标识不正确。');
}
function assertSaveId(saveId) {
  if (!isSaveId(saveId)) throw invalidId('INVALID_SAVE_ID', '存档标识不正确。');
}
function assertAfterstoryId(afterstoryId) {
  if (!isAfterstoryId(afterstoryId)) throw invalidId('INVALID_AFTERSTORY_ID', '后日谈标识不正确。');
}

function createBaseIndex(playerId, now = nowIso()) {
  return {
    schemaVersion: INDEX_SCHEMA_VERSION,
    playerId,
    createdAt: now,
    updatedAt: now,
    lastCharacterId: null,
    migration: { localImportedAt: null },
    sessions: [],
    saves: [],
  };
}

/**
 * 进程内每玩家一把串行锁。
 * 通过 AsyncLocalStorage 支持重入：在 withPlayerLock 内调用 mutateIndex / writeSession
 * 不会再次排队导致死锁。
 */
function createLockManager() {
  const locks = new Map();
  const heldContext = new AsyncLocalStorage();

  async function withPlayerLock(playerId, fn) {
    assertPlayerId(playerId);
    const held = heldContext.getStore();
    if (held?.has(playerId)) return fn();

    const previous = locks.get(playerId) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    locks.set(playerId, tail);

    await previous.catch(() => {});
    const nextHeld = new Set(held ?? []);
    nextHeld.add(playerId);
    try {
      return await heldContext.run(nextHeld, fn);
    } finally {
      release();
      if (locks.get(playerId) === tail) locks.delete(playerId);
    }
  }

  return { withPlayerLock };
}

function clone(value) {
  return value === null || value === undefined ? value : structuredClone(value);
}

/**
 * 文件存储实现：`<dataDir>/players/<playerId>/{player.json,sessions,saves,afterstory}`。
 * 每次写入都先写临时文件并 fsync，再 rename 覆盖目标文件。
 */
export function createFilePlayerStore({ dataDir, logger = console, fs: fsModule = fs } = {}) {
  if (typeof dataDir !== 'string' || !dataDir.trim()) {
    throw new Error('createFilePlayerStore requires a dataDir');
  }
  const rootDir = path.resolve(dataDir);
  const fsp = fsModule.promises;
  const { withPlayerLock } = createLockManager();

  const playerDir = (playerId) => path.join(rootDir, 'players', playerId);
  const indexPath = (playerId) => path.join(playerDir(playerId), 'player.json');
  const sessionPath = (playerId, sessionId) =>
    path.join(playerDir(playerId), 'sessions', `${sessionId}.json`);
  const savePath = (playerId, saveId) =>
    path.join(playerDir(playerId), 'saves', `${saveId}.json`);
  const afterstoryPath = (playerId, afterstoryId) =>
    path.join(playerDir(playerId), 'afterstory', `${afterstoryId}.json`);
  const sessionsDir = (playerId) => path.join(playerDir(playerId), 'sessions');
  const savesDir = (playerId) => path.join(playerDir(playerId), 'saves');
  const afterstoryDir = (playerId) => path.join(playerDir(playerId), 'afterstory');

  /** 日志中脱敏文件路径：保留目录结构，playerId 只显示前 8 位 */
  function redactPath(filePath, playerId) {
    const relative = path.relative(rootDir, filePath).split(path.sep).join('/');
    return relative.replace(playerId, `${shortPlayerId(playerId)}…`);
  }

  function toReadError(error, filePath, playerId) {
    return new AppError({
      status: 500,
      code: 'STORE_ERROR',
      message: '读取存档数据失败，请稍后重试。',
      retryable: true,
      cause: error,
      logDetail: `${redactPath(filePath, playerId)} ${error?.code ?? ''}`.trim(),
    });
  }

  function toCorruptedError(error, filePath, playerId) {
    const redacted = redactPath(filePath, playerId);
    logger.error?.('[store] corrupted data file', { file: redacted });
    return new AppError({
      status: 500,
      code: 'STORE_CORRUPTED',
      message: '存档数据损坏，暂时无法读取。',
      retryable: false,
      cause: error,
      logDetail: redacted,
    });
  }

  function toWriteError(error) {
    return new AppError({
      status: 500,
      code: 'STORE_ERROR',
      message: '保存数据失败，请稍后重试。',
      retryable: true,
      cause: error,
      logDetail: error?.code ?? 'WRITE_FAILED',
    });
  }

  async function readJson(filePath, playerId) {
    let raw;
    try {
      raw = await fsp.readFile(filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw toReadError(error, filePath, playerId);
    }
    try {
      return JSON.parse(raw);
    } catch (error) {
      throw toCorruptedError(error, filePath, playerId);
    }
  }

  async function writeJsonAtomic(filePath, data, playerId) {
    const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    let handle = null;
    try {
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      const json = JSON.stringify(data, null, 2);
      handle = await fsp.open(tmpPath, 'w');
      await handle.writeFile(json, 'utf8');
      try {
        await handle.sync();
      } catch (syncError) {
        logger.warn?.('[store] fsync failed, continuing', {
          file: redactPath(filePath, playerId),
          code: syncError?.code ?? 'UNKNOWN',
        });
      }
      await handle.close();
      handle = null;
      await fsp.rename(tmpPath, filePath);
    } catch (error) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* ignore */
        }
      }
      try {
        await fsp.unlink(tmpPath);
      } catch {
        /* ignore */
      }
      throw toWriteError(error);
    }
  }

  async function readIndexRaw(playerId) {
    const index = await readJson(indexPath(playerId), playerId);
    if (index === null) return null;
    if (typeof index !== 'object' || Array.isArray(index)) {
      throw toCorruptedError(new SyntaxError('index is not an object'), indexPath(playerId), playerId);
    }
    return index;
  }

  async function listJsonIds(dirPath, playerId) {
    let entries;
    try {
      entries = await fsp.readdir(dirPath, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw toReadError(error, dirPath, playerId);
    }
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name.slice(0, -'.json'.length));
  }

  async function deleteAfterstoryBySourceUnlocked(playerId, sourceSessionId) {
    const ids = await listJsonIds(afterstoryDir(playerId), playerId);
    let removed = 0;
    for (const id of ids) {
      const filePath = afterstoryPath(playerId, id);
      let doc;
      try {
        doc = await readJson(filePath, playerId);
      } catch (error) {
        // 清理流程不因单个损坏的后日谈文件中断
        logger.warn?.('[store] skip unreadable afterstory during cleanup', {
          file: redactPath(filePath, playerId),
          code: error?.code ?? 'UNKNOWN',
        });
        continue;
      }
      if (doc && doc.sourceSessionId === sourceSessionId) {
        try {
          await fsp.unlink(filePath);
          removed += 1;
        } catch (error) {
          if (error?.code !== 'ENOENT') throw toWriteError(error);
        }
      }
    }
    return removed;
  }

  async function unlinkFile(filePath) {
    try {
      await fsp.unlink(filePath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toWriteError(error);
    }
  }

  return {
    withPlayerLock,

    async ensurePlayer(playerId) {
      assertPlayerId(playerId);
      return withPlayerLock(playerId, async () => {
        const existing = await readIndexRaw(playerId);
        if (existing) return existing;
        const index = createBaseIndex(playerId);
        await writeJsonAtomic(indexPath(playerId), index, playerId);
        return clone(index);
      });
    },

    async readIndex(playerId) {
      assertPlayerId(playerId);
      return readIndexRaw(playerId);
    },

    async mutateIndex(playerId, mutator) {
      assertPlayerId(playerId);
      if (typeof mutator !== 'function') {
        throw new AppError({ status: 500, code: 'STORE_ERROR', message: '索引变更函数无效。' });
      }
      return withPlayerLock(playerId, async () => {
        const existing = await readIndexRaw(playerId);
        const base = existing ?? createBaseIndex(playerId);
        const result = await mutator(base);
        const next = result && typeof result === 'object' ? result : base;
        next.updatedAt = nowIso();
        await writeJsonAtomic(indexPath(playerId), next, playerId);
        return clone(next);
      });
    },

    async readSession(playerId, sessionId) {
      assertPlayerId(playerId);
      assertSessionId(sessionId);
      return readJson(sessionPath(playerId, sessionId), playerId);
    },

    async writeSession(playerId, session) {
      assertPlayerId(playerId);
      const sessionId = session?.id;
      assertSessionId(sessionId);
      if (session.playerId !== playerId) {
        throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: '会话归属不正确。' });
      }
      return withPlayerLock(playerId, async () => {
        await writeJsonAtomic(sessionPath(playerId, sessionId), session, playerId);
      });
    },

    async deleteSession(playerId, sessionId) {
      assertPlayerId(playerId);
      assertSessionId(sessionId);
      return withPlayerLock(playerId, async () => {
        await unlinkFile(sessionPath(playerId, sessionId));
        await deleteAfterstoryBySourceUnlocked(playerId, sessionId);
      });
    },

    async readSave(playerId, saveId) {
      assertPlayerId(playerId);
      assertSaveId(saveId);
      return readJson(savePath(playerId, saveId), playerId);
    },

    async writeSave(playerId, save) {
      assertPlayerId(playerId);
      const saveId = save?.id;
      assertSaveId(saveId);
      if (save.playerId !== playerId) {
        throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: '存档归属不正确。' });
      }
      return withPlayerLock(playerId, async () => {
        await writeJsonAtomic(savePath(playerId, saveId), save, playerId);
      });
    },

    async deleteSave(playerId, saveId) {
      assertPlayerId(playerId);
      assertSaveId(saveId);
      return withPlayerLock(playerId, async () => {
        await unlinkFile(savePath(playerId, saveId));
      });
    },

    async readAfterstory(playerId, afterstoryId) {
      assertPlayerId(playerId);
      assertAfterstoryId(afterstoryId);
      return readJson(afterstoryPath(playerId, afterstoryId), playerId);
    },

    async writeAfterstory(playerId, afterstory) {
      assertPlayerId(playerId);
      const afterstoryId = afterstory?.id;
      assertAfterstoryId(afterstoryId);
      if (afterstory.playerId !== playerId) {
        throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: '后日谈归属不正确。' });
      }
      return withPlayerLock(playerId, async () => {
        await writeJsonAtomic(afterstoryPath(playerId, afterstoryId), afterstory, playerId);
      });
    },

    async deleteAfterstory(playerId, afterstoryId) {
      assertPlayerId(playerId);
      assertAfterstoryId(afterstoryId);
      return withPlayerLock(playerId, async () => {
        await unlinkFile(afterstoryPath(playerId, afterstoryId));
      });
    },

    async deleteAfterstoryBySource(playerId, sourceSessionId) {
      assertPlayerId(playerId);
      assertSessionId(sourceSessionId);
      return withPlayerLock(playerId, () =>
        deleteAfterstoryBySourceUnlocked(playerId, sourceSessionId),
      );
    },

    async listAfterstory(playerId) {
      assertPlayerId(playerId);
      const ids = await listJsonIds(afterstoryDir(playerId), playerId);
      const summaries = [];
      for (const id of ids) {
        const filePath = afterstoryPath(playerId, id);
        let doc;
        try {
          doc = await readJson(filePath, playerId);
        } catch (error) {
          logger.warn?.('[store] skip unreadable afterstory', {
            file: redactPath(filePath, playerId),
            code: error?.code ?? 'UNKNOWN',
          });
          continue;
        }
        if (!doc) continue;
        summaries.push({
          id: doc.id ?? id,
          sourceSessionId: doc.sourceSessionId ?? null,
          updatedAt: doc.updatedAt ?? doc.createdAt ?? null,
        });
      }
      summaries.sort((a, b) => String(a.updatedAt ?? '').localeCompare(String(b.updatedAt ?? '')));
      return summaries;
    },

    /**
     * 列出所有玩家目录下的后日谈文件（不解析内容，包含损坏文件）。
     * 供 TTL 清理任务使用；listAfterstory 会跳过损坏文件，不适用于清理。
     */
    async listAllAfterstory() {
      const playersDir = path.join(rootDir, 'players');
      let entries;
      try {
        entries = await fsp.readdir(playersDir, { withFileTypes: true });
      } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw toReadError(error, playersDir, 'unknown');
      }
      const results = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !isPlayerId(entry.name)) continue;
        const playerId = entry.name;
        let ids;
        try {
          ids = await listJsonIds(afterstoryDir(playerId), playerId);
        } catch (error) {
          logger.warn?.('[store] skip unreadable afterstory directory during cleanup', {
            file: redactPath(afterstoryDir(playerId), playerId),
            code: error?.code ?? 'UNKNOWN',
          });
          continue;
        }
        for (const id of ids) {
          if (isAfterstoryId(id)) results.push({ playerId, id });
        }
      }
      return results;
    },

    async deletePlayer(playerId) {
      assertPlayerId(playerId);
      return withPlayerLock(playerId, async () => {
        try {
          await fsp.rm(playerDir(playerId), { recursive: true, force: true });
        } catch (error) {
          throw toWriteError(error);
        }
      });
    },
  };
}

/**
 * 内存存储实现：接口与文件实现一致，用于测试与无持久化演示。
 * 读写都做深拷贝，模拟序列化边界，避免调用方与存储共享引用。
 */
export function createMemoryPlayerStore() {
  const players = new Map();
  const { withPlayerLock } = createLockManager();

  function getOrCreate(playerId) {
    let state = players.get(playerId);
    if (!state) {
      state = { index: null, sessions: new Map(), saves: new Map(), afterstory: new Map() };
      players.set(playerId, state);
    }
    return state;
  }

  function deleteAfterstoryBySourceUnlocked(state, sourceSessionId) {
    let removed = 0;
    for (const [id, doc] of state.afterstory.entries()) {
      if (doc && doc.sourceSessionId === sourceSessionId) {
        state.afterstory.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  return {
    withPlayerLock,

    async ensurePlayer(playerId) {
      assertPlayerId(playerId);
      return withPlayerLock(playerId, async () => {
        const state = getOrCreate(playerId);
        if (!state.index) state.index = createBaseIndex(playerId);
        return clone(state.index);
      });
    },

    async readIndex(playerId) {
      assertPlayerId(playerId);
      const state = players.get(playerId);
      return state?.index ? clone(state.index) : null;
    },

    async mutateIndex(playerId, mutator) {
      assertPlayerId(playerId);
      if (typeof mutator !== 'function') {
        throw new AppError({ status: 500, code: 'STORE_ERROR', message: '索引变更函数无效。' });
      }
      return withPlayerLock(playerId, async () => {
        const state = getOrCreate(playerId);
        const base = state.index ? clone(state.index) : createBaseIndex(playerId);
        const result = await mutator(base);
        const next = result && typeof result === 'object' ? result : base;
        next.updatedAt = nowIso();
        state.index = clone(next);
        return clone(next);
      });
    },

    async readSession(playerId, sessionId) {
      assertPlayerId(playerId);
      assertSessionId(sessionId);
      const doc = players.get(playerId)?.sessions.get(sessionId);
      return doc ? clone(doc) : null;
    },

    async writeSession(playerId, session) {
      assertPlayerId(playerId);
      assertSessionId(session?.id);
      if (session.playerId !== playerId) {
        throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: '会话归属不正确。' });
      }
      return withPlayerLock(playerId, async () => {
        getOrCreate(playerId).sessions.set(session.id, clone(session));
      });
    },

    async deleteSession(playerId, sessionId) {
      assertPlayerId(playerId);
      assertSessionId(sessionId);
      return withPlayerLock(playerId, async () => {
        const state = players.get(playerId);
        if (!state) return;
        state.sessions.delete(sessionId);
        deleteAfterstoryBySourceUnlocked(state, sessionId);
      });
    },

    async readSave(playerId, saveId) {
      assertPlayerId(playerId);
      assertSaveId(saveId);
      const doc = players.get(playerId)?.saves.get(saveId);
      return doc ? clone(doc) : null;
    },

    async writeSave(playerId, save) {
      assertPlayerId(playerId);
      assertSaveId(save?.id);
      if (save.playerId !== playerId) {
        throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: '存档归属不正确。' });
      }
      return withPlayerLock(playerId, async () => {
        getOrCreate(playerId).saves.set(save.id, clone(save));
      });
    },

    async deleteSave(playerId, saveId) {
      assertPlayerId(playerId);
      assertSaveId(saveId);
      return withPlayerLock(playerId, async () => {
        players.get(playerId)?.saves.delete(saveId);
      });
    },

    async readAfterstory(playerId, afterstoryId) {
      assertPlayerId(playerId);
      assertAfterstoryId(afterstoryId);
      const doc = players.get(playerId)?.afterstory.get(afterstoryId);
      return doc ? clone(doc) : null;
    },

    async writeAfterstory(playerId, afterstory) {
      assertPlayerId(playerId);
      assertAfterstoryId(afterstory?.id);
      if (afterstory.playerId !== playerId) {
        throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: '后日谈归属不正确。' });
      }
      return withPlayerLock(playerId, async () => {
        getOrCreate(playerId).afterstory.set(afterstory.id, clone(afterstory));
      });
    },

    async deleteAfterstory(playerId, afterstoryId) {
      assertPlayerId(playerId);
      assertAfterstoryId(afterstoryId);
      return withPlayerLock(playerId, async () => {
        players.get(playerId)?.afterstory.delete(afterstoryId);
      });
    },

    async deleteAfterstoryBySource(playerId, sourceSessionId) {
      assertPlayerId(playerId);
      assertSessionId(sourceSessionId);
      return withPlayerLock(playerId, async () => {
        const state = players.get(playerId);
        if (!state) return 0;
        return deleteAfterstoryBySourceUnlocked(state, sourceSessionId);
      });
    },

    async listAfterstory(playerId) {
      assertPlayerId(playerId);
      const state = players.get(playerId);
      if (!state) return [];
      const summaries = [];
      for (const doc of state.afterstory.values()) {
        summaries.push({
          id: doc.id,
          sourceSessionId: doc.sourceSessionId ?? null,
          updatedAt: doc.updatedAt ?? doc.createdAt ?? null,
        });
      }
      summaries.sort((a, b) => String(a.updatedAt ?? '').localeCompare(String(b.updatedAt ?? '')));
      return summaries;
    },

    async listAllAfterstory() {
      const results = [];
      for (const [playerId, state] of players) {
        for (const id of state.afterstory.keys()) {
          if (isAfterstoryId(id)) results.push({ playerId, id });
        }
      }
      return results;
    },

    async deletePlayer(playerId) {
      assertPlayerId(playerId);
      return withPlayerLock(playerId, async () => {
        players.delete(playerId);
      });
    },
  };
}
