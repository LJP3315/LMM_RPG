import { AppError } from '../errors.js';
import { LIMITS } from '../config/limits.js';
import { getCharacter } from '../characters/index.js';
import {
  createDefaultMemory,
  createDefaultStory,
  computeStats,
  truncateText,
  buildSaveSummary,
} from './sessionModel.js';
import { getInitialChapterId } from '../story/metadata.js';
import {
  newSaveId,
  newMessageId,
  newMemoryFactId,
  newStoryNoteId,
  newStoryLogId,
  nowIso,
  isMessageId,
  isMemoryFactId,
  isStoryNoteId,
  isStoryLogId,
} from '../utils/ids.js';
import { assertSaveIdParam } from '../utils/saveIds.js';
import { formatFileTimestamp, formatMonthDayTime } from '../utils/time.js';

const EXPORT_APP = 'echoes-rpg';
const EXPORT_FORMAT_SAVE = 'echoes.save';
const EXPORT_FORMAT_SAVES = 'echoes.saves';
const EXPORT_FORMAT_VERSION = 1;

const FACT_CATEGORIES = new Set([
  'identity',
  'preference',
  'relationship',
  'goal',
  'event',
  'boundary',
]);
const FACT_STATUSES = new Set(['active', 'superseded', 'forgotten']);

/** 01-long-term-memory.md §7.1 敏感信息兜底正则 */
const SENSITIVE_PATTERNS = [
  /\b\d{17}[\dXx]\b/,
  /\b\d{16,19}\b/,
  /(密码|口令|验证码)\s*[:：是]\s*\S+/,
  /(住在|地址)\s*[:：]?\s*.{6,}/,
];

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function validationError(message = '请求参数不正确。') {
  return new AppError({ status: 400, code: 'VALIDATION_ERROR', message });
}

function invalidExportFormatError(message = '不是有效的存档导出文件。') {
  return new AppError({ status: 400, code: 'INVALID_EXPORT_FORMAT', message });
}

function importValidationError(message = '导入的存档校验失败。') {
  return new AppError({ status: 400, code: 'IMPORT_VALIDATION_FAILED', message });
}

function exportVersionError() {
  return new AppError({
    status: 409,
    code: 'EXPORT_VERSION_UNSUPPORTED',
    message: '导出文件版本不受支持。',
  });
}

function saveVersionError() {
  return new AppError({
    status: 409,
    code: 'SAVE_VERSION_UNSUPPORTED',
    message: '存档版本不受支持。',
  });
}

function saveNotFoundError() {
  return new AppError({ status: 404, code: 'SAVE_NOT_FOUND', message: '存档不存在。' });
}

function saveLimitError() {
  return new AppError({
    status: 409,
    code: 'SAVE_LIMIT_REACHED',
    message: '手动存档数量已达上限。',
  });
}

function payloadTooLargeError() {
  return new AppError({
    status: 413,
    code: 'PAYLOAD_TOO_LARGE',
    message: '导出或导入内容超过 2 MB 上限。',
  });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function cleanInline(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function isSensitive(...texts) {
  const joined = texts.filter((text) => typeof text === 'string' && text).join(' ');
  if (!joined) return false;
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(joined));
}

function normalizeImportTime(value, fallback) {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return fallback;
}

function clampNonNegativeInt(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(1_000_000_000, Math.max(0, Math.floor(value)));
  }
  return fallback;
}

function sanitizeFilenameToken(value) {
  const cleaned = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 32);
  return cleaned || 'unknown';
}

function validateImportMessages(rawMessages, now) {
  if (!Array.isArray(rawMessages)) {
    throw importValidationError('快照中的 messages 必须是数组。');
  }
  if (rawMessages.length > LIMITS.MAX_IMPORT_MESSAGES) {
    throw importValidationError('快照中的消息数量超过上限。');
  }
  const usedIds = new Set();
  const messages = [];
  for (const raw of rawMessages) {
    if (!isPlainObject(raw)) {
      throw importValidationError('消息格式不正确。');
    }
    if (raw.role !== 'user' && raw.role !== 'assistant') {
      throw importValidationError('消息角色不合法。');
    }
    if (typeof raw.content !== 'string') {
      throw importValidationError('消息内容格式不正确。');
    }
    if (raw.content.length > LIMITS.MAX_IMPORT_MESSAGE_CONTENT) {
      throw importValidationError('消息内容超过长度上限。');
    }
    let kind = raw.kind;
    if (kind === undefined || kind === null) kind = 'normal';
    if (kind !== 'greeting' && kind !== 'normal') {
      throw importValidationError('消息类型不合法。');
    }

    let id;
    if (isMessageId(raw.id) && !usedIds.has(raw.id)) {
      id = raw.id;
    } else {
      do {
        id = newMessageId();
      } while (usedIds.has(id));
    }
    usedIds.add(id);

    const message = {
      id,
      role: raw.role,
      kind,
      content: raw.content,
      createdAt: normalizeImportTime(raw.createdAt, now),
    };
    if (raw.interrupted === true) message.interrupted = true;
    messages.push(message);
  }
  return { messages, messageIds: usedIds };
}

function validateImportFact(raw, { messageIds, usedFactIds, now }) {
  if (!isPlainObject(raw)) return null;
  if (!FACT_CATEGORIES.has(raw.category)) return null;

  let status = raw.status;
  if (status === undefined || status === null) status = 'active';
  if (!FACT_STATUSES.has(status)) return null;

  if (typeof raw.key !== 'string' || typeof raw.value !== 'string') return null;
  const key = truncateText(cleanInline(raw.key), LIMITS.MAX_FACT_KEY_LENGTH);
  const value = cleanInline(raw.value);
  if (!key) return null;
  if (!value || value.length > LIMITS.MAX_FACT_VALUE_LENGTH) return null;

  let detail = '';
  if (raw.detail !== undefined && raw.detail !== null) {
    if (typeof raw.detail !== 'string') return null;
    detail = truncateText(cleanInline(raw.detail), LIMITS.MAX_FACT_DETAIL_LENGTH);
  }

  if (isSensitive(key, value, detail)) return null;

  let confidence = 0.5;
  if (typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)) {
    confidence = Math.min(1, Math.max(0, raw.confidence));
  }

  const sourceMessageIds = [];
  if (Array.isArray(raw.sourceMessageIds)) {
    const seen = new Set();
    for (const sourceId of raw.sourceMessageIds) {
      if (typeof sourceId !== 'string' || !messageIds.has(sourceId) || seen.has(sourceId)) {
        continue;
      }
      seen.add(sourceId);
      sourceMessageIds.push(sourceId);
      if (sourceMessageIds.length >= LIMITS.MAX_FACT_SOURCE_IDS) break;
    }
  }

  let id;
  if (isMemoryFactId(raw.id) && !usedFactIds.has(raw.id)) {
    id = raw.id;
  } else {
    do {
      id = newMemoryFactId();
    } while (usedFactIds.has(id));
  }
  usedFactIds.add(id);

  const createdAt = normalizeImportTime(raw.createdAt, now);
  const updatedAt = normalizeImportTime(raw.updatedAt, createdAt);
  const supersededBy = typeof raw.supersededBy === 'string' ? raw.supersededBy : null;

  return {
    id,
    category: raw.category,
    key,
    value,
    detail,
    confidence,
    status,
    sourceMessageIds,
    createdAt,
    updatedAt,
    supersededBy,
  };
}

function validateImportMemory(rawMemory, messageIds, now) {
  const memory = createDefaultMemory();
  if (!isPlainObject(rawMemory)) return memory;

  memory.summary = typeof rawMemory.summary === 'string'
    ? truncateText(rawMemory.summary.trim(), LIMITS.MAX_MEMORY_SUMMARY_LENGTH)
    : '';

  const rawFacts = Array.isArray(rawMemory.facts) ? rawMemory.facts : [];
  const usedFactIds = new Set();
  const kept = [];
  let activeCount = 0;
  for (const rawFact of rawFacts) {
    if (kept.length >= LIMITS.MAX_MEMORY_FACTS) break;
    const fact = validateImportFact(rawFact, { messageIds, usedFactIds, now });
    if (!fact) continue;
    if (fact.status === 'active') {
      if (activeCount >= LIMITS.MAX_MEMORY_ACTIVE_FACTS) continue;
      activeCount += 1;
    }
    kept.push(fact);
  }

  const keptIds = new Set(kept.map((fact) => fact.id));
  for (const fact of kept) {
    if (fact.supersededBy && (fact.supersededBy === fact.id || !keptIds.has(fact.supersededBy))) {
      fact.supersededBy = null;
    }
  }
  memory.facts = kept;

  memory.lastExtractedMessageId = typeof rawMemory.lastExtractedMessageId === 'string'
    && messageIds.has(rawMemory.lastExtractedMessageId)
    ? rawMemory.lastExtractedMessageId
    : null;
  memory.lastExtractedAt = typeof rawMemory.lastExtractedAt === 'string'
    ? normalizeImportTime(rawMemory.lastExtractedAt, null)
    : null;
  memory.turnsSinceExtraction = clampNonNegativeInt(rawMemory.turnsSinceExtraction, 0);
  memory.consecutiveFailures = clampNonNegativeInt(rawMemory.consecutiveFailures, 0);
  return memory;
}

function sanitizeEffects(rawEffects) {
  if (!Array.isArray(rawEffects)) return [];
  const effects = [];
  for (const raw of rawEffects) {
    if (!isPlainObject(raw)) continue;
    const effect = {};
    let keys = 0;
    for (const [key, value] of Object.entries(raw)) {
      if (keys >= 20) break;
      if (DANGEROUS_KEYS.has(key)) continue;
      if (typeof value === 'string') {
        effect[key] = truncateText(cleanInline(value), 100);
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        effect[key] = value;
      } else if (typeof value === 'boolean' || value === null) {
        effect[key] = value;
      } else if (
        Array.isArray(value)
        && value.length <= 20
        && value.every((item) => typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')
      ) {
        effect[key] = value.slice();
      } else {
        continue;
      }
      keys += 1;
    }
    effects.push(effect);
    if (effects.length >= LIMITS.MAX_STORY_LOG_EFFECTS) break;
  }
  return effects;
}

function validateImportStory(rawStory, { characterId, messageIds, now }) {
  if (!isPlainObject(rawStory)) {
    throw importValidationError('快照中的 story 必须是对象。');
  }
  const story = createDefaultStory(characterId);

  if (rawStory.affinity !== undefined) {
    if (
      typeof rawStory.affinity !== 'number'
      || !Number.isInteger(rawStory.affinity)
      || rawStory.affinity < 0
      || rawStory.affinity > 100
    ) {
      throw importValidationError('affinity 必须是 0–100 的整数。');
    }
    story.affinity = rawStory.affinity;
  }

  if (rawStory.flags !== undefined) {
    if (!isPlainObject(rawStory.flags)) {
      throw importValidationError('flags 必须是对象。');
    }
    const flags = {};
    let count = 0;
    for (const [key, value] of Object.entries(rawStory.flags)) {
      if (count >= LIMITS.MAX_STORY_FLAGS) break;
      if (DANGEROUS_KEYS.has(key)) continue;
      if (typeof key !== 'string' || !key || key.length > LIMITS.MAX_STORY_FLAG_KEY_LENGTH) {
        throw importValidationError('flags 的键名不合法。');
      }
      const validValue =
        typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value))
        || (typeof value === 'string' && value.length <= LIMITS.MAX_STORY_FLAG_STRING_LENGTH);
      if (!validValue) {
        throw importValidationError(
          `flags 的值必须是布尔值、有限数字或不超过 ${LIMITS.MAX_STORY_FLAG_STRING_LENGTH} 字符的字符串。`,
        );
      }
      flags[key] = value;
      count += 1;
    }
    story.flags = flags;
  }

  if (rawStory.chapterId !== undefined) {
    if (typeof rawStory.chapterId !== 'string') {
      throw importValidationError('chapterId 必须是字符串。');
    }
    story.chapterId = rawStory.chapterId || getInitialChapterId(characterId);
  }

  for (const field of ['completedQuestIds', 'triggeredEventIds']) {
    if (rawStory[field] === undefined) continue;
    if (!Array.isArray(rawStory[field])) {
      throw importValidationError(`${field} 必须是数组。`);
    }
    const seen = new Set();
    const list = [];
    for (const item of rawStory[field]) {
      if (typeof item !== 'string') {
        throw importValidationError(`${field} 只能包含字符串。`);
      }
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      list.push(trimmed);
      if (list.length >= LIMITS.MAX_STORY_ARRAY_ITEMS) break;
    }
    story[field] = list;
  }

  if (rawStory.activeQuestId !== undefined) {
    if (rawStory.activeQuestId !== null && typeof rawStory.activeQuestId !== 'string') {
      throw importValidationError('activeQuestId 必须是字符串或 null。');
    }
    story.activeQuestId = rawStory.activeQuestId || null;
  }

  if (rawStory.endingId !== undefined) {
    if (rawStory.endingId !== null && typeof rawStory.endingId !== 'string') {
      throw importValidationError('endingId 必须是字符串或 null。');
    }
    story.endingId = rawStory.endingId || null;
  }

  story.userTurnsInChapter = clampNonNegativeInt(rawStory.userTurnsInChapter, 0);
  story.totalUserTurns = clampNonNegativeInt(rawStory.totalUserTurns, 0);

  if (rawStory.notes !== undefined) {
    if (!Array.isArray(rawStory.notes)) {
      throw importValidationError('notes 必须是数组。');
    }
    const usedNoteIds = new Set();
    const notes = [];
    for (const rawNote of rawStory.notes) {
      if (!isPlainObject(rawNote) || typeof rawNote.text !== 'string') continue;
      const text = truncateText(cleanInline(rawNote.text), LIMITS.MAX_STORY_NOTE_TEXT_LENGTH);
      if (!text) continue;
      let id;
      if (isStoryNoteId(rawNote.id) && !usedNoteIds.has(rawNote.id)) {
        id = rawNote.id;
      } else {
        do {
          id = newStoryNoteId();
        } while (usedNoteIds.has(id));
      }
      usedNoteIds.add(id);
      notes.push({
        id,
        text,
        createdAt: normalizeImportTime(rawNote.createdAt, now),
        expiresAtTurn: typeof rawNote.expiresAtTurn === 'number' && Number.isFinite(rawNote.expiresAtTurn)
          ? Math.trunc(rawNote.expiresAtTurn)
          : null,
      });
    }
    story.notes = notes.slice(-LIMITS.MAX_STORY_NOTES);
  }

  if (rawStory.log !== undefined) {
    if (!Array.isArray(rawStory.log)) {
      throw importValidationError('log 必须是数组。');
    }
    if (rawStory.log.length > LIMITS.MAX_IMPORT_STORY_LOG) {
      throw importValidationError('log 数量超过上限。');
    }
    const usedLogIds = new Set();
    const log = [];
    for (const rawEntry of rawStory.log) {
      if (!isPlainObject(rawEntry)) {
        throw importValidationError('log 条目格式不正确。');
      }
      let id;
      if (isStoryLogId(rawEntry.id) && !usedLogIds.has(rawEntry.id)) {
        id = rawEntry.id;
      } else {
        do {
          id = newStoryLogId();
        } while (usedLogIds.has(id));
      }
      usedLogIds.add(id);
      log.push({
        id,
        at: normalizeImportTime(rawEntry.at, now),
        messageId: typeof rawEntry.messageId === 'string' && messageIds.has(rawEntry.messageId)
          ? rawEntry.messageId
          : null,
        type: typeof rawEntry.type === 'string'
          ? truncateText(cleanInline(rawEntry.type), 40) || 'event'
          : 'event',
        refId: typeof rawEntry.refId === 'string' ? truncateText(rawEntry.refId, 100) : null,
        title: typeof rawEntry.title === 'string'
          ? truncateText(cleanInline(rawEntry.title), LIMITS.MAX_STORY_LOG_TITLE_LENGTH)
          : '',
        text: typeof rawEntry.text === 'string'
          ? truncateText(cleanInline(rawEntry.text), LIMITS.MAX_STORY_LOG_TEXT_LENGTH)
          : '',
        effects: sanitizeEffects(rawEntry.effects),
      });
    }
    story.log = log;
  }

  return story;
}

function validateImportStats(rawStats, messages) {
  const computed = computeStats(messages);
  if (!isPlainObject(rawStats)) return computed;
  const stats = { ...computed };
  for (const key of ['userTurns', 'assistantTurns', 'totalChars']) {
    const value = rawStats[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      stats[key] = Math.min(1_000_000_000, Math.max(0, Math.floor(value)));
    }
  }
  return stats;
}

function validateImportSave(rawSave, { now }) {
  if (!isPlainObject(rawSave)) {
    throw importValidationError('存档格式不正确。');
  }
  const { characterId } = rawSave;
  if (typeof characterId !== 'string' || !getCharacter(characterId)) {
    throw importValidationError('存档中的角色不存在。');
  }
  if (typeof rawSave.name !== 'string') {
    throw importValidationError('存档名称格式不正确。');
  }
  let name = truncateText(rawSave.name.trim(), LIMITS.SAVE_NAME_MAX_LENGTH);
  if (!name) {
    name = truncateText(
      `导入的存档 · ${formatMonthDayTime(new Date(now))}`,
      LIMITS.SAVE_NAME_MAX_LENGTH
    );
  }
  let note = '';
  if (rawSave.note !== undefined && rawSave.note !== null) {
    if (typeof rawSave.note !== 'string') {
      throw importValidationError('存档备注格式不正确。');
    }
    note = truncateText(rawSave.note.trim(), LIMITS.SAVE_NOTE_MAX_LENGTH);
  }

  if (!isPlainObject(rawSave.snapshot)) {
    throw importValidationError('快照格式不正确。');
  }
  const rawSnapshot = rawSave.snapshot;
  if (rawSnapshot.characterId !== characterId) {
    throw importValidationError('快照中的角色与存档角色不一致。');
  }

  const { messages, messageIds } = validateImportMessages(rawSnapshot.messages, now);
  const memory = validateImportMemory(rawSnapshot.memory, messageIds, now);
  const story = validateImportStory(rawSnapshot.story, { characterId, messageIds, now });
  const stats = validateImportStats(rawSnapshot.stats, messages);

  return {
    characterId,
    name,
    note,
    snapshot: { characterId, messages, memory, story, stats },
  };
}

function buildExportSaveItem(save) {
  const snapshot = isPlainObject(save.snapshot) ? save.snapshot : {};
  return {
    characterId: save.characterId,
    name: save.name,
    note: typeof save.note === 'string' ? save.note : '',
    createdAt: save.createdAt,
    snapshot: {
      characterId: snapshot.characterId,
      messages: clone(Array.isArray(snapshot.messages) ? snapshot.messages : []),
      memory: clone(isPlainObject(snapshot.memory) ? snapshot.memory : {}),
      story: clone(isPlainObject(snapshot.story) ? snapshot.story : {}),
      stats: clone(isPlainObject(snapshot.stats) ? snapshot.stats : {}),
    },
  };
}

function finalizeExport(envelope, filename) {
  const body = JSON.stringify(envelope, null, 2);
  if (Buffer.byteLength(body, 'utf8') > LIMITS.MAX_EXPORT_BYTES) {
    throw payloadTooLargeError();
  }
  return {
    body,
    filename,
    contentType: 'application/json; charset=utf-8',
  };
}

export function createSaveExportService({ store, config, logger = console }) {
  const maxSaves = config?.maxSavesPerPlayer ?? LIMITS.MAX_SAVES_PER_PLAYER;

  async function loadSaveForExport(playerId, saveId) {
    assertSaveIdParam(saveId);
    const save = await store.readSave(playerId, saveId);
    if (!save) throw saveNotFoundError();
    if (save.schemaVersion !== 1) throw saveVersionError();
    return save;
  }

  return {
    async exportSave(playerId, saveId) {
      const save = await loadSaveForExport(playerId, saveId);
      const envelope = {
        format: EXPORT_FORMAT_SAVE,
        formatVersion: EXPORT_FORMAT_VERSION,
        exportedAt: nowIso(),
        app: EXPORT_APP,
        save: buildExportSaveItem(save),
      };
      const filename = `echoes-save-${sanitizeFilenameToken(save.characterId)}-${formatFileTimestamp(new Date())}.json`;
      return finalizeExport(envelope, filename);
    },

    async exportAllSaves(playerId, { characterId } = {}) {
      let characterFilter = null;
      if (characterId !== undefined && characterId !== null && characterId !== '') {
        if (typeof characterId !== 'string') {
          throw validationError('characterId 参数不正确。');
        }
        characterFilter = characterId;
      }

      const index = await store.readIndex(playerId);
      const summaries = (Array.isArray(index?.saves) ? index.saves : [])
        .filter((item) => item && item.kind === 'manual')
        .filter((item) => !characterFilter || item.characterId === characterFilter)
        .slice()
        .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));

      const saves = [];
      for (const summary of summaries) {
        const save = await store.readSave(playerId, summary.id);
        if (!save) continue;
        if (save.schemaVersion !== 1) throw saveVersionError();
        if (save.kind !== 'manual') continue;
        if (characterFilter && save.characterId !== characterFilter) continue;
        saves.push(buildExportSaveItem(save));
      }

      const envelope = {
        format: EXPORT_FORMAT_SAVES,
        formatVersion: EXPORT_FORMAT_VERSION,
        exportedAt: nowIso(),
        app: EXPORT_APP,
        saves,
      };
      const filename = `echoes-saves-${formatFileTimestamp(new Date())}.json`;
      return finalizeExport(envelope, filename);
    },

    async importSaves(playerId, body) {
      return store.withPlayerLock(playerId, async () => {
        if (!isPlainObject(body)) {
          throw invalidExportFormatError();
        }
        const { format, formatVersion } = body;
        if (format !== EXPORT_FORMAT_SAVE && format !== EXPORT_FORMAT_SAVES) {
          throw invalidExportFormatError();
        }
        if (formatVersion !== EXPORT_FORMAT_VERSION) {
          throw exportVersionError();
        }

        let rawList;
        if (format === EXPORT_FORMAT_SAVE) {
          if (!isPlainObject(body.save)) throw invalidExportFormatError('导出文件缺少 save。');
          rawList = [body.save];
        } else {
          if (!Array.isArray(body.saves)) throw invalidExportFormatError('导出文件缺少 saves。');
          rawList = body.saves;
        }
        if (rawList.length < 1 || rawList.length > LIMITS.MAX_IMPORT_SAVES) {
          throw importValidationError('导入的存档数量必须在 1 到 20 之间。');
        }

        const now = nowIso();
        const validated = rawList.map((rawSave) => validateImportSave(rawSave, { now }));

        const index = await store.readIndex(playerId);
        const manualCount = (Array.isArray(index?.saves) ? index.saves : [])
          .filter((item) => item && item.kind === 'manual').length;
        if (manualCount + validated.length > maxSaves) throw saveLimitError();

        const docs = validated.map((item) => ({
          schemaVersion: 1,
          id: newSaveId(),
          playerId,
          sessionId: null,
          characterId: item.characterId,
          name: item.name,
          note: item.note,
          kind: 'manual',
          createdAt: now,
          importedAt: now,
          snapshot: item.snapshot,
        }));

        const writtenIds = [];
        try {
          for (const doc of docs) {
            await store.writeSave(playerId, doc);
            writtenIds.push(doc.id);
          }
          const summaries = docs.map((doc) => buildSaveSummary(doc));
          await store.mutateIndex(playerId, (draft) => {
            if (!Array.isArray(draft.saves)) draft.saves = [];
            draft.saves.push(...summaries);
          });
        } catch (error) {
          for (const id of writtenIds) {
            try {
              await store.deleteSave(playerId, id);
            } catch (cleanupError) {
              logger.warn?.('[saves] failed to rollback imported save', {
                code: cleanupError?.code,
              });
            }
          }
          if (error instanceof AppError) throw error;
          logger.error?.('[saves] import failed', { code: error?.code });
          throw new AppError({
            status: 500,
            code: 'STORE_ERROR',
            message: '存档写入失败。',
            cause: error,
          });
        }

        return {
          imported: docs.length,
          saves: docs.map((doc) => ({
            id: doc.id,
            characterId: doc.characterId,
            name: doc.name,
            kind: doc.kind,
            messageCount: doc.snapshot.messages.length,
            endingId: doc.snapshot.story.endingId ?? null,
            createdAt: doc.createdAt,
            importedAt: doc.importedAt,
          })),
        };
      });
    },
  };
}
