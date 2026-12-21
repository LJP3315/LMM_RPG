import { AppError } from '../errors.js';
import { LIMITS } from '../config/limits.js';
import { getCharacter } from '../characters/index.js';
import {
  createSession,
  computeStats,
  buildSessionSummary,
  truncateText,
} from './sessionModel.js';
import { newMessageId, nowIso } from '../utils/ids.js';

const MAX_DATE_MS = 8.64e15 - 1;

function validationError(message) {
  return new AppError({ status: 400, code: 'VALIDATION_ERROR', message });
}

function toIsoTime(value, fallbackMs) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return { iso: new Date(fallbackMs).toISOString(), ms: fallbackMs };
  const clamped = Math.min(Math.trunc(ms), MAX_DATE_MS);
  return { iso: new Date(clamped).toISOString(), ms: clamped };
}

function sanitizeLocalMessages(rawMessages, nowMs) {
  const cleaned = [];
  let fallbackMs = nowMs;
  for (const raw of rawMessages) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.role !== 'user' && raw.role !== 'assistant') continue;
    if (typeof raw.content !== 'string') continue;
    const content = raw.content.trim().slice(0, LIMITS.MAX_IMPORT_MESSAGE_CONTENT);
    if (!content) continue;

    const { iso, ms } = toIsoTime(raw.createdAt, fallbackMs);
    fallbackMs = ms;

    const isGreeting = raw.role === 'assistant' && raw.isGreeting === true;
    const kind = isGreeting ? 'greeting' : 'normal';
    const message = {
      id: newMessageId(),
      role: raw.role,
      kind,
      content,
      createdAt: iso,
    };
    if (raw.role === 'assistant' && kind !== 'greeting') {
      message.interrupted = raw.stopped === true;
    }
    cleaned.push(message);
  }
  return cleaned;
}

export function createMigrationService({ store, config }) {
  const maxSessions = config?.maxSessionsPerPlayer ?? LIMITS.MAX_SESSIONS_PER_PLAYER;
  const maxMessages = config?.maxSessionMessages ?? LIMITS.MAX_SESSION_MESSAGES;
  const titleMaxLength = config?.sessionTitleMaxLength ?? LIMITS.SESSION_TITLE_MAX_LENGTH;

  return {
    async migrateLocal(playerId, body) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw validationError('迁移数据格式不正确。');
      }
      if (body.version !== 1) {
        throw validationError('不支持的本地数据版本。');
      }
      const conversations = body.conversations;
      if (!conversations || typeof conversations !== 'object' || Array.isArray(conversations)) {
        throw validationError('迁移数据格式不正确。');
      }

      return store.withPlayerLock(playerId, async () => {
        let index = await store.readIndex(playerId);
        if (!index) index = await store.ensurePlayer(playerId);

        const importedAt = index.migration?.localImportedAt ?? null;
        if (importedAt) {
          return { alreadyImported: true, importedAt };
        }

        const nowMs = Date.now();
        const now = new Date(nowMs).toISOString();
        const existingActive = new Set(
          (index.sessions ?? [])
            .filter((summary) => summary.status === 'active')
            .map((summary) => summary.characterId),
        );
        let sessionCount = Array.isArray(index.sessions) ? index.sessions.length : 0;

        let imported = 0;
        let skipped = 0;
        const summaries = [];
        let lastCharacter = null;
        let lastActiveMs = -1;

        for (const [characterId, rawSlot] of Object.entries(conversations)) {
          const character = getCharacter(characterId);
          if (!character) {
            skipped += 1;
            continue;
          }
          if (!rawSlot || typeof rawSlot !== 'object' || !Array.isArray(rawSlot.messages)) {
            skipped += 1;
            continue;
          }
          const cleaned = sanitizeLocalMessages(rawSlot.messages, nowMs);
          if (!cleaned.some((message) => message.kind !== 'greeting')) {
            skipped += 1;
            continue;
          }
          if (existingActive.has(characterId) || sessionCount >= maxSessions) {
            skipped += 1;
            continue;
          }

          const messages =
            cleaned.length > maxMessages ? cleaned.slice(-maxMessages) : cleaned;

          const slotLastActive = toIsoTime(rawSlot.lastActiveTime, nowMs);
          const hasValidLastActive =
            Number.isFinite(Number(rawSlot.lastActiveTime)) && Number(rawSlot.lastActiveTime) > 0;
          const createdAt = messages[0]?.createdAt ?? now;
          const updatedAt = hasValidLastActive
            ? slotLastActive.iso
            : messages[messages.length - 1]?.createdAt ?? now;

          const session = createSession({
            playerId,
            character,
            title: truncateText(`与${character.name}的故事`, titleMaxLength),
            source: 'local-import',
            parentSaveId: null,
            now: createdAt,
          });
          session.messages = messages;
          session.createdAt = createdAt;
          session.updatedAt = updatedAt;
          session.stats = computeStats(messages);
          session.story.totalUserTurns = session.stats.userTurns;
          session.story.userTurnsInChapter = session.stats.userTurns;

          await store.writeSession(playerId, session);
          const summary = buildSessionSummary(session);
          summaries.push(summary);
          existingActive.add(characterId);
          sessionCount += 1;
          imported += 1;

          if (hasValidLastActive && slotLastActive.ms > lastActiveMs) {
            lastActiveMs = slotLastActive.ms;
            lastCharacter = characterId;
          } else if (lastCharacter === null && !hasValidLastActive) {
            lastCharacter = characterId;
          }
        }

        await store.mutateIndex(playerId, (draft) => {
          if (!Array.isArray(draft.sessions)) draft.sessions = [];
          for (const summary of summaries) {
            const position = draft.sessions.findIndex((item) => item.id === summary.id);
            if (position >= 0) draft.sessions[position] = summary;
            else draft.sessions.push(summary);
          }
          if (lastCharacter) draft.lastCharacterId = lastCharacter;
          draft.migration = { ...(draft.migration ?? {}), localImportedAt: now };
        });

        return { imported, skipped, sessions: summaries };
      });
    },
  };
}
