import { AppError } from '../errors.js';
import { LIMITS } from '../config/limits.js';
import { getCharacter } from '../characters/index.js';
import { decorateSession } from './sessionService.js';
import {
  createDefaultMemory,
  ensureSessionShape,
  computeStats,
  buildSaveSummary,
  buildSessionSummary,
  truncateText,
} from './sessionModel.js';
import {
  newSaveId,
  newSessionId,
  nowIso,
  isSessionId,
  hasPrefix,
} from '../utils/ids.js';
import { assertSaveIdParam, afterstoryReadonlyError } from '../utils/saveIds.js';
import { formatMonthDayTime } from '../utils/time.js';

function validationError(message = '请求参数不正确。') {
  return new AppError({ status: 400, code: 'VALIDATION_ERROR', message });
}

function saveNotFoundError() {
  return new AppError({ status: 404, code: 'SAVE_NOT_FOUND', message: '存档不存在。' });
}

function sessionNotFoundError() {
  return new AppError({ status: 404, code: 'SESSION_NOT_FOUND', message: '会话不存在。' });
}

function saveVersionError() {
  return new AppError({
    status: 409,
    code: 'SAVE_VERSION_UNSUPPORTED',
    message: '存档版本不受支持。',
  });
}

function corruptedSaveError() {
  return new AppError({
    status: 500,
    code: 'STORE_CORRUPTED',
    message: '存档数据损坏，无法读取。',
  });
}

function busyError() {
  return new AppError({
    status: 409,
    code: 'SESSION_BUSY',
    message: '会话正在生成回复，请稍后再试。',
    retryable: true,
  });
}

function saveLimitError() {
  return new AppError({
    status: 409,
    code: 'SAVE_LIMIT_REACHED',
    message: '手动存档数量已达上限。',
  });
}

function sessionLimitError() {
  return new AppError({
    status: 409,
    code: 'SESSION_LIMIT_REACHED',
    message: '会话数量已达上限，请先删除不需要的会话。',
  });
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function upsertSessionSummary(index, summary) {
  if (!Array.isArray(index.sessions)) index.sessions = [];
  const position = index.sessions.findIndex((item) => item && item.id === summary.id);
  if (position >= 0) index.sessions[position] = summary;
  else index.sessions.push(summary);
}

function upsertSaveSummary(index, summary) {
  if (!Array.isArray(index.saves)) index.saves = [];
  const position = index.saves.findIndex((item) => item && item.id === summary.id);
  if (position >= 0) index.saves[position] = summary;
  else index.saves.push(summary);
}

function buildSnapshotFromSession(session) {
  return {
    characterId: session.characterId,
    messages: clone(Array.isArray(session.messages) ? session.messages : []),
    memory: clone(session.memory),
    story: clone(session.story),
    stats: clone(session.stats),
  };
}

function paginateMessages(messages, { limit, before } = {}) {
  let pageSize = LIMITS.MESSAGES_PAGE_DEFAULT;
  if (limit !== undefined && limit !== null && limit !== '') {
    const parsed = Number(limit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw validationError('limit 必须是正整数。');
    }
    pageSize = Math.min(LIMITS.MESSAGES_PAGE_MAX, parsed);
  }
  const list = Array.isArray(messages) ? messages : [];
  let end = list.length;
  if (before !== undefined && before !== null && before !== '') {
    if (typeof before !== 'string') throw validationError('before 参数不正确。');
    const cursorIndex = list.findIndex((message) => message && message.id === before);
    if (cursorIndex === -1) throw validationError('before 指定的消息不存在。');
    end = cursorIndex;
  }
  const start = Math.max(0, end - pageSize);
  const page = list.slice(start, end);
  const hasMore = start > 0;
  return {
    messages: clone(page),
    hasMore,
    nextBefore: hasMore && page.length > 0 ? page[0].id : null,
  };
}

function validateSnapshotShape(save) {
  const snapshot = save.snapshot;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw corruptedSaveError();
  }
  if (!Array.isArray(snapshot.messages)) throw corruptedSaveError();
  if (!snapshot.story || typeof snapshot.story !== 'object' || Array.isArray(snapshot.story)) {
    throw corruptedSaveError();
  }
  if (snapshot.characterId !== undefined && snapshot.characterId !== save.characterId) {
    throw corruptedSaveError();
  }
  return snapshot;
}

export function createSaveService({
  store,
  config,
  logger = console,
  busyTracker = null,
  memoryService = null,
}) {
  const maxSaves = config?.maxSavesPerPlayer ?? LIMITS.MAX_SAVES_PER_PLAYER;
  const maxAutoBackups = LIMITS.MAX_AUTO_BACKUPS;
  const maxSessions = config?.maxSessionsPerPlayer ?? LIMITS.MAX_SESSIONS_PER_PLAYER;
  const titleMaxLength = config?.sessionTitleMaxLength ?? LIMITS.SESSION_TITLE_MAX_LENGTH;
  const saveNameMaxLength = LIMITS.SAVE_NAME_MAX_LENGTH;
  const saveNoteMaxLength = LIMITS.SAVE_NOTE_MAX_LENGTH;

  function assertNotBusy(sessionId) {
    if (busyTracker && busyTracker.isBusy(sessionId)) throw busyError();
  }

  function assertSaveVersion(save) {
    if (!save || save.schemaVersion !== 1) throw saveVersionError();
  }

  async function loadSaveOrThrow(playerId, saveId) {
    assertSaveIdParam(saveId);
    const save = await store.readSave(playerId, saveId);
    if (!save) throw saveNotFoundError();
    assertSaveVersion(save);
    return save;
  }

  function normalizeName(rawName) {
    if (typeof rawName !== 'string') throw validationError('存档名称格式不正确。');
    const trimmed = rawName.trim();
    if (!trimmed) throw validationError('存档名称不能为空。');
    return truncateText(trimmed, saveNameMaxLength);
  }

  function normalizeNote(rawNote) {
    if (typeof rawNote !== 'string') throw validationError('存档备注格式不正确。');
    return truncateText(rawNote.trim(), saveNoteMaxLength);
  }

  function createSessionFromSnapshot({ playerId, save, snapshot, now }) {
    const story = clone(snapshot.story);
    const messages = clone(Array.isArray(snapshot.messages) ? snapshot.messages : []);
    const memory = snapshot.memory && typeof snapshot.memory === 'object'
      ? clone(snapshot.memory)
      : createDefaultMemory();
    const stats = snapshot.stats && typeof snapshot.stats === 'object'
      ? clone(snapshot.stats)
      : computeStats(messages);
    const session = {
      schemaVersion: 1,
      id: newSessionId(),
      playerId,
      characterId: save.characterId,
      title: truncateText(save.name, titleMaxLength),
      status: 'active',
      source: 'save-load',
      parentSaveId: save.id,
      createdAt: now,
      updatedAt: now,
      messages,
      memory,
      story,
      stats,
    };
    ensureSessionShape(session);
    session.status = session.story.endingId ? 'ended' : 'active';
    return session;
  }

  return {
    async createSave(playerId, body = {}) {
      const payload = asObject(body);
      const { sessionId } = payload;
      if (hasPrefix(sessionId, 'aft_')) throw afterstoryReadonlyError();
      if (!isSessionId(sessionId)) {
        throw new AppError({ status: 400, code: 'INVALID_SESSION_ID', message: '会话标识不正确。' });
      }
      const name = normalizeName(payload.name);
      const note = payload.note === undefined || payload.note === null
        ? ''
        : normalizeNote(payload.note);

      assertNotBusy(sessionId);

      return store.withPlayerLock(playerId, async () => {
        const session = await store.readSession(playerId, sessionId);
        if (!session) throw sessionNotFoundError();
        ensureSessionShape(session);
        assertNotBusy(sessionId);

        const index = (await store.readIndex(playerId)) ?? (await store.ensurePlayer(playerId));
        const manualCount = (Array.isArray(index.saves) ? index.saves : [])
          .filter((item) => item && item.kind === 'manual').length;
        if (manualCount >= maxSaves) throw saveLimitError();

        const now = nowIso();
        const save = {
          schemaVersion: 1,
          id: newSaveId(),
          playerId,
          sessionId,
          characterId: session.characterId,
          name,
          note,
          kind: 'manual',
          createdAt: now,
          snapshot: buildSnapshotFromSession(session),
        };
        await store.writeSave(playerId, save);
        const summary = buildSaveSummary(save);
        await store.mutateIndex(playerId, (draft) => {
          upsertSaveSummary(draft, summary);
        });
        return summary;
      });
    },

    async listSaves(playerId, { characterId, kind } = {}) {
      let characterFilter = null;
      if (characterId !== undefined && characterId !== null && characterId !== '') {
        if (typeof characterId !== 'string') {
          throw validationError('characterId 参数不正确。');
        }
        characterFilter = characterId;
      }
      let kindFilter = null;
      if (kind !== undefined && kind !== null && kind !== '') {
        if (kind !== 'manual' && kind !== 'auto') {
          throw validationError('kind 参数只能是 manual 或 auto。');
        }
        kindFilter = kind;
      }
      const index = await store.readIndex(playerId);
      if (!index || !Array.isArray(index.saves)) return [];
      const saves = index.saves
        .filter((item) => item && typeof item === 'object')
        .filter((item) => !characterFilter || item.characterId === characterFilter)
        .filter((item) => !kindFilter || item.kind === kindFilter)
        .map((item) => ({ ...item }));
      saves.sort((a, b) => {
        const byCreated = String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
        if (byCreated !== 0) return byCreated;
        return String(b.id ?? '').localeCompare(String(a.id ?? ''));
      });
      return saves;
    },

    async getSave(playerId, saveId) {
      const save = await loadSaveOrThrow(playerId, saveId);
      return save;
    },

    async getSaveMessages(playerId, saveId, { limit, before } = {}) {
      const save = await loadSaveOrThrow(playerId, saveId);
      const snapshot = validateSnapshotShape(save);
      return paginateMessages(snapshot.messages, { limit, before });
    },

    async updateSave(playerId, saveId, body = {}) {
      assertSaveIdParam(saveId);
      const payload = asObject(body);
      const nextName = payload.name === undefined ? undefined : normalizeName(payload.name);
      const nextNote = payload.note === undefined ? undefined : normalizeNote(payload.note);
      if (nextName === undefined && nextNote === undefined) {
        throw validationError('没有可更新的字段。');
      }
      return store.withPlayerLock(playerId, async () => {
        const save = await loadSaveOrThrow(playerId, saveId);
        if (nextName !== undefined) save.name = nextName;
        if (nextNote !== undefined) save.note = nextNote;
        await store.writeSave(playerId, save);
        const summary = buildSaveSummary(save);
        await store.mutateIndex(playerId, (draft) => {
          upsertSaveSummary(draft, summary);
        });
        return summary;
      });
    },

    async deleteSave(playerId, saveId) {
      assertSaveIdParam(saveId);
      return store.withPlayerLock(playerId, async () => {
        const save = await store.readSave(playerId, saveId);
        if (!save) throw saveNotFoundError();
        await store.deleteSave(playerId, saveId);
        await store.mutateIndex(playerId, (draft) => {
          if (Array.isArray(draft.saves)) {
            draft.saves = draft.saves.filter((item) => item && item.id !== saveId);
          }
        });
      });
    },

    async loadSave(playerId, saveId, body = {}) {
      assertSaveIdParam(saveId);
      const payload = asObject(body);
      let mode = payload.mode;
      if (mode === undefined || mode === null || mode === '') mode = 'branch';
      if (mode !== 'branch' && mode !== 'overwrite') {
        throw validationError('读档模式只能是 branch 或 overwrite。');
      }

      return store.withPlayerLock(playerId, async () => {
        const save = await store.readSave(playerId, saveId);
        if (!save) throw saveNotFoundError();
        assertSaveVersion(save);
        const snapshot = validateSnapshotShape(save);
        const character = getCharacter(save.characterId);
        if (!character) throw validationError('存档中的角色不存在。');

        let index = await store.readIndex(playerId);
        if (!index) index = await store.ensurePlayer(playerId);
        const sessions = Array.isArray(index.sessions) ? index.sessions : [];
        const activeSummary = sessions.find(
          (item) => item && item.characterId === save.characterId && item.status === 'active'
        ) ?? null;

        let activeSession = null;
        let staleActiveSummary = null;
        if (activeSummary) {
          activeSession = await store.readSession(playerId, activeSummary.id);
          if (activeSession) {
            ensureSessionShape(activeSession);
            assertNotBusy(activeSession.id);
          } else {
            staleActiveSummary = activeSummary;
          }
        }

        const now = nowIso();

        if (mode === 'branch' || !activeSession) {
          const effectiveCount = sessions.length - (staleActiveSummary ? 1 : 0);
          if (effectiveCount >= maxSessions) throw sessionLimitError();

          let archivedSessionId = null;
          if (activeSession) {
            // 归档旧会话前尽力抽取一次记忆；随后重新读取，避免旧对象覆盖抽取结果
            try {
              await memoryService?.flushBeforeArchive(playerId, activeSession.id);
            } catch {
              // 记忆抽取失败不影响读档
            }
            const refreshed = await store.readSession(playerId, activeSession.id);
            if (refreshed) {
              activeSession = refreshed;
              ensureSessionShape(activeSession);
            }
            activeSession.status = 'archived';
            activeSession.updatedAt = now;
            await store.writeSession(playerId, activeSession);
            archivedSessionId = activeSession.id;
          }

          const newSession = createSessionFromSnapshot({ playerId, save, snapshot, now });
          await store.writeSession(playerId, newSession);

          await store.mutateIndex(playerId, (draft) => {
            if (!Array.isArray(draft.sessions)) draft.sessions = [];
            if (staleActiveSummary) {
              draft.sessions = draft.sessions.filter(
                (item) => item && item.id !== staleActiveSummary.id
              );
            }
            if (activeSession) upsertSessionSummary(draft, buildSessionSummary(activeSession));
            upsertSessionSummary(draft, buildSessionSummary(newSession));
          });

          if (mode === 'branch') {
            return {
              session: decorateSession(newSession),
              archivedSessionId,
              mode: 'branch',
            };
          }
          return {
            session: decorateSession(newSession),
            checkpointSaveId: null,
            mode: 'overwrite',
          };
        }

        // overwrite：覆盖该角色当前 active 会话
        const autoBackups = (Array.isArray(index.saves) ? index.saves : [])
          .filter((item) => item && item.kind === 'auto')
          .sort((a, b) => {
            const byCreated = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
            if (byCreated !== 0) return byCreated;
            return String(a.id ?? '').localeCompare(String(b.id ?? ''));
          });
        const hasRealMessages = (Array.isArray(activeSession.messages) ? activeSession.messages : [])
          .some((message) => message && message.kind !== 'greeting');

        let backupSave = null;
        let backupsToRemove = [];
        if (hasRealMessages) {
          backupsToRemove = autoBackups.slice(
            0,
            Math.max(0, autoBackups.length - (maxAutoBackups - 1))
          );
          backupSave = {
            schemaVersion: 1,
            id: newSaveId(),
            playerId,
            sessionId: activeSession.id,
            characterId: activeSession.characterId,
            name: truncateText(
              `自动备份 · 读档前 · ${formatMonthDayTime(new Date())}`,
              saveNameMaxLength
            ),
            note: '',
            kind: 'auto',
            createdAt: now,
            snapshot: buildSnapshotFromSession(activeSession),
          };
        }

        for (const old of backupsToRemove) {
          await store.deleteSave(playerId, old.id);
        }
        if (backupSave) await store.writeSave(playerId, backupSave);

        activeSession.messages = clone(snapshot.messages);
        activeSession.memory = snapshot.memory && typeof snapshot.memory === 'object'
          ? clone(snapshot.memory)
          : createDefaultMemory();
        activeSession.story = clone(snapshot.story);
        activeSession.stats = snapshot.stats && typeof snapshot.stats === 'object'
          ? clone(snapshot.stats)
          : computeStats(activeSession.messages);
        ensureSessionShape(activeSession);
        activeSession.status = activeSession.story.endingId ? 'ended' : 'active';
        activeSession.updatedAt = now;

        await store.writeSession(playerId, activeSession);

        const sessionSummary = buildSessionSummary(activeSession);
        const backupSummary = backupSave ? buildSaveSummary(backupSave) : null;
        await store.mutateIndex(playerId, (draft) => {
          upsertSessionSummary(draft, sessionSummary);
          if (!Array.isArray(draft.saves)) draft.saves = [];
          const removedIds = new Set(backupsToRemove.map((item) => item.id));
          if (removedIds.size > 0) {
            draft.saves = draft.saves.filter((item) => item && !removedIds.has(item.id));
          }
          if (backupSummary) draft.saves.push(backupSummary);
        });

        return {
          session: decorateSession(activeSession),
          checkpointSaveId: backupSave ? backupSave.id : null,
          mode: 'overwrite',
        };
      });
    },
  };
}
