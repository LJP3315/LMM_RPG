import { AppError } from '../errors.js';
import { LIMITS } from '../config/limits.js';
import { getCharacter, toPublicCharacter } from '../characters/index.js';
import {
  SESSION_STATUSES,
  createSession,
  ensureSessionShape,
  computeStats,
  buildSessionSummary,
  truncateText,
} from './sessionModel.js';
import {
  getAffinityBand,
  getChapter,
  getChapterTitle,
  getQuest,
  getEnding,
} from '../story/metadata.js';
import {
  newMessageId,
  nowIso,
  isSessionId,
  hasPrefix,
} from '../utils/ids.js';

function validationError(message = '请求参数不正确。') {
  return new AppError({ status: 400, code: 'VALIDATION_ERROR', message });
}

function notFoundError() {
  return new AppError({ status: 404, code: 'SESSION_NOT_FOUND', message: '会话不存在。' });
}

function assertSessionIdFormat(sessionId) {
  if (!isSessionId(sessionId)) {
    throw new AppError({ status: 400, code: 'INVALID_SESSION_ID', message: '会话标识不正确。' });
  }
}

export function publicChapter(characterId, chapterId) {
  const chapter = getChapter(characterId, chapterId);
  if (!chapter) return null;
  return { id: chapter.id, title: chapter.title, summary: chapter.summary ?? '' };
}

export function publicQuest(characterId, questId) {
  const quest = getQuest(characterId, questId);
  if (!quest) return null;
  return { id: quest.id, title: quest.title, description: quest.description ?? '' };
}

export function publicEnding(characterId, endingId) {
  const ending = getEnding(characterId, endingId);
  if (!ending) return null;
  return { id: ending.id, title: ending.title, epilogue: ending.epilogue ?? '' };
}

/** done.state 与剧情面板使用的精简状态 */
export function buildSessionState(session) {
  const story = session.story ?? {};
  const characterId = session.characterId;
  const quest = getQuest(characterId, story.activeQuestId);
  return {
    chapterId: story.chapterId,
    chapterTitle: getChapterTitle(characterId, story.chapterId),
    affinity: story.affinity ?? 0,
    affinityBand: getAffinityBand(story.affinity ?? 0),
    activeQuest: quest ? { id: quest.id, title: quest.title } : null,
    completedQuestIds: Array.isArray(story.completedQuestIds)
      ? [...story.completedQuestIds]
      : [],
    endingId: story.endingId ?? null,
  };
}

/** 给会话附加角色公开信息与剧情展示对象 */
export function decorateSession(session) {
  ensureSessionShape(session);
  const character = getCharacter(session.characterId);
  const story = session.story;
  return {
    ...session,
    character: character ? toPublicCharacter(character) : { id: session.characterId },
    currentChapter: publicChapter(session.characterId, story.chapterId),
    activeQuest: publicQuest(session.characterId, story.activeQuestId),
    ending: publicEnding(session.characterId, story.endingId),
  };
}

function upsertSummary(index, summary) {
  if (!Array.isArray(index.sessions)) index.sessions = [];
  const position = index.sessions.findIndex((item) => item.id === summary.id);
  if (position >= 0) index.sessions[position] = summary;
  else index.sessions.push(summary);
}

function statusError(status) {
  if (status === 'archived') {
    return new AppError({
      status: 409,
      code: 'SESSION_ARCHIVED',
      message: '该会话已归档，只能回顾，不能继续对话。',
    });
  }
  return new AppError({
    status: 409,
    code: 'SESSION_ENDED',
    message: '故事已经结束，不能继续对话。',
  });
}

export function createSessionService({
  store,
  config,
  logger = console,
  memoryService = null,
}) {
  const maxSessions = config?.maxSessionsPerPlayer ?? LIMITS.MAX_SESSIONS_PER_PLAYER;
  const maxMessages = config?.maxSessionMessages ?? LIMITS.MAX_SESSION_MESSAGES;
  const titleMaxLength = config?.sessionTitleMaxLength ?? LIMITS.SESSION_TITLE_MAX_LENGTH;

  function resolveTitle(rawTitle, character) {
    if (rawTitle === undefined || rawTitle === null) {
      return truncateText(`与${character.name}的故事`, titleMaxLength);
    }
    if (typeof rawTitle !== 'string') throw validationError('会话标题格式不正确。');
    const trimmed = rawTitle.trim();
    if (!trimmed) throw validationError('会话标题不能为空。');
    return truncateText(trimmed, titleMaxLength);
  }

  async function loadSessionOrThrow(playerId, sessionId) {
    assertSessionIdFormat(sessionId);
    const session = await store.readSession(playerId, sessionId);
    if (!session) throw notFoundError();
    ensureSessionShape(session);
    return session;
  }

  return {
    async createOrReuseSession(playerId, body = {}) {
      const { characterId, reuseActive = true, title } = body ?? {};
      if (typeof characterId !== 'string' || !characterId) {
        throw validationError('缺少角色标识。');
      }
      const character = getCharacter(characterId);
      if (!character) throw validationError('角色不存在。');
      if (reuseActive !== undefined && typeof reuseActive !== 'boolean') {
        throw validationError('reuseActive 必须是布尔值。');
      }
      const normalizedTitle = resolveTitle(title, character);

      return store.withPlayerLock(playerId, async () => {
        let index = await store.readIndex(playerId);
        if (!index) index = await store.ensurePlayer(playerId);
        if (!Array.isArray(index.sessions)) index.sessions = [];

        const activeSummary = index.sessions.find(
          (item) => item.characterId === characterId && item.status === 'active',
        );

        if (activeSummary && reuseActive !== false) {
          const existing = await store.readSession(playerId, activeSummary.id);
          if (existing) {
            ensureSessionShape(existing);
            if (index.lastCharacterId !== characterId) {
              await store.mutateIndex(playerId, (draft) => {
                draft.lastCharacterId = characterId;
              });
            }
            return { session: decorateSession(existing), created: false };
          }
          // 索引里有摘要但文件丢失：移除脏摘要后按无 active 会话处理
          await store.mutateIndex(playerId, (draft) => {
            draft.sessions = draft.sessions.filter((item) => item.id !== activeSummary.id);
          });
          index = await store.readIndex(playerId);
          if (!index) index = await store.ensurePlayer(playerId);
        }

        if (index.sessions.length >= maxSessions) {
          throw new AppError({
            status: 409,
            code: 'SESSION_LIMIT_REACHED',
            message: `会话数量已达上限（${maxSessions}），请先删除不需要的会话。`,
          });
        }

        const now = nowIso();
        // 归档旧会话前尽力抽取一次记忆；随后重新读取，避免旧对象覆盖抽取结果
        if (activeSummary) {
          try {
            await memoryService?.flushBeforeArchive(playerId, activeSummary.id);
          } catch {
            // 记忆抽取失败不影响新建会话
          }
        }
        const oldActive = activeSummary
          ? await store.readSession(playerId, activeSummary.id)
          : null;
        if (oldActive) {
          ensureSessionShape(oldActive);
          oldActive.status = 'archived';
          oldActive.updatedAt = now;
          await store.writeSession(playerId, oldActive);
        }

        const session = createSession({
          playerId,
          character,
          title: normalizedTitle,
          source: 'new',
          parentSaveId: null,
          now,
        });
        await store.writeSession(playerId, session);

        await store.mutateIndex(playerId, (draft) => {
          if (!Array.isArray(draft.sessions)) draft.sessions = [];
          if (activeSummary) {
            const summary = draft.sessions.find((item) => item.id === activeSummary.id);
            if (summary) {
              summary.status = 'archived';
              summary.updatedAt = now;
              if (oldActive) Object.assign(summary, buildSessionSummary(oldActive));
            }
          }
          upsertSummary(draft, buildSessionSummary(session));
          draft.lastCharacterId = characterId;
        });

        return { session: decorateSession(session), created: true };
      });
    },

    async listSessions(playerId, { characterId, status } = {}) {
      if (status !== undefined && status !== null && status !== '') {
        if (!SESSION_STATUSES.includes(status)) {
          throw validationError('会话状态筛选不正确。');
        }
      }
      if (characterId !== undefined && characterId !== null && typeof characterId !== 'string') {
        throw validationError('角色筛选不正确。');
      }
      const index = await store.readIndex(playerId);
      if (!index || !Array.isArray(index.sessions)) return [];

      const filtered = index.sessions.filter((summary) => {
        if (characterId && summary.characterId !== characterId) return false;
        if (status && summary.status !== status) return false;
        return true;
      });

      const docs = await Promise.all(
        filtered.map(async (summary) => {
          const session = await store.readSession(playerId, summary.id);
          return session ? { summary, session } : null;
        }),
      );

      const sessions = docs
        .filter(Boolean)
        .map(({ summary, session }) => {
          const chapterId = summary.chapterId ?? session.story?.chapterId ?? null;
          return {
            ...summary,
            source: session.source ?? 'new',
            chapterTitle: chapterId
              ? getChapterTitle(session.characterId, chapterId)
              : '',
          };
        });

      sessions.sort((a, b) => {
        const byUpdated = String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
        if (byUpdated !== 0) return byUpdated;
        return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
      });
      return sessions;
    },

    async getSession(playerId, sessionId) {
      const session = await loadSessionOrThrow(playerId, sessionId);
      return decorateSession(session);
    },

    async getSessionMessages(playerId, sessionId, { limit, before } = {}) {
      const session = await loadSessionOrThrow(playerId, sessionId);
      let pageSize = LIMITS.MESSAGES_PAGE_DEFAULT;
      if (limit !== undefined && limit !== null && limit !== '') {
        const parsed = Number(limit);
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw validationError('limit 必须是正整数。');
        }
        pageSize = Math.min(LIMITS.MESSAGES_PAGE_MAX, parsed);
      }

      const messages = session.messages;
      let end = messages.length;
      if (before !== undefined && before !== null && before !== '') {
        if (typeof before !== 'string') throw validationError('before 参数不正确。');
        const cursorIndex = messages.findIndex((message) => message.id === before);
        if (cursorIndex === -1) throw validationError('before 指定的消息不存在。');
        end = cursorIndex;
      }
      const start = Math.max(0, end - pageSize);
      const page = messages.slice(start, end);
      const hasMore = start > 0;
      return {
        messages: page,
        hasMore,
        nextBefore: hasMore && page.length > 0 ? page[0].id : null,
      };
    },

    async getSessionStory(playerId, sessionId) {
      const session = await loadSessionOrThrow(playerId, sessionId);
      const story = session.story;
      const characterId = session.characterId;
      const completedQuests = (story.completedQuestIds ?? []).map((questId) => {
        const quest = getQuest(characterId, questId);
        return { id: questId, title: quest?.title ?? '未知任务' };
      });
      return {
        state: {
          chapterId: story.chapterId,
          affinity: story.affinity ?? 0,
          affinityBand: getAffinityBand(story.affinity ?? 0),
          activeQuestId: story.activeQuestId ?? null,
          completedQuestIds: [...(story.completedQuestIds ?? [])],
          endingId: story.endingId ?? null,
          totalUserTurns: story.totalUserTurns ?? 0,
        },
        chapter: publicChapter(characterId, story.chapterId),
        quest: publicQuest(characterId, story.activeQuestId),
        completedQuests,
        ending: publicEnding(characterId, story.endingId),
        log: Array.isArray(story.log) ? story.log.slice(-LIMITS.MAX_STORY_LOG) : [],
      };
    },

    async updateSession(playerId, sessionId, body = {}) {
      assertSessionIdFormat(sessionId);
      const { title, status } = body ?? {};
      let nextTitle;
      if (title !== undefined) {
        if (typeof title !== 'string') throw validationError('会话标题格式不正确。');
        const trimmed = title.trim();
        if (!trimmed) throw validationError('会话标题不能为空。');
        nextTitle = truncateText(trimmed, titleMaxLength);
      }
      if (status !== undefined && status !== 'archived') {
        throw validationError('会话状态只能修改为 archived。');
      }
      if (nextTitle === undefined && status === undefined) {
        throw validationError('没有可更新的字段。');
      }

      return store.withPlayerLock(playerId, async () => {
        if (status === 'archived') {
          const current = await store.readSession(playerId, sessionId);
          if (current && current.status === 'active') {
            try {
              await memoryService?.flushBeforeArchive(playerId, sessionId);
            } catch {
              // 记忆抽取失败不影响归档
            }
          }
        }
        const session = await loadSessionOrThrow(playerId, sessionId);
        const now = nowIso();
        if (nextTitle !== undefined) session.title = nextTitle;
        if (status === 'archived') session.status = 'archived';
        session.updatedAt = now;
        await store.writeSession(playerId, session);
        const summary = buildSessionSummary(session);
        await store.mutateIndex(playerId, (draft) => {
          upsertSummary(draft, summary);
        });
        return decorateSession(session);
      });
    },

    async deleteSession(playerId, sessionId) {
      assertSessionIdFormat(sessionId);
      return store.withPlayerLock(playerId, async () => {
        const session = await store.readSession(playerId, sessionId);
        if (!session) throw notFoundError();
        await store.deleteSession(playerId, sessionId);
        await store.mutateIndex(playerId, (draft) => {
          draft.sessions = (draft.sessions ?? []).filter((item) => item.id !== sessionId);
        });
      });
    },

    /**
     * 幂等写入用户消息并推进回合计数。
     * 返回 { session, userMessage, duplicate, existingAssistant, interruptedAssistant }。
     * existingAssistant：紧随该用户消息之后的完整助手回复（重试时可直接复用）；
     * interruptedAssistant：紧随其后的半截回复（重试时重新生成并替换）。
     */
    async appendUserMessage(playerId, sessionId, { content, clientMessageId, characterId } = {}) {
      assertSessionIdFormat(sessionId);
      if (typeof content !== 'string' || !content.trim()) {
        throw validationError('消息内容不能为空。');
      }
      if (
        typeof clientMessageId !== 'string' ||
        clientMessageId.length < 1 ||
        clientMessageId.length > LIMITS.CLIENT_MESSAGE_ID_MAX_LENGTH
      ) {
        throw validationError('clientMessageId 不正确。');
      }

      return store.withPlayerLock(playerId, async () => {
        const session = await loadSessionOrThrow(playerId, sessionId);
        if (characterId !== undefined && session.characterId !== characterId) {
          throw validationError('角色与会话不匹配。');
        }
        if (session.status !== 'active') throw statusError(session.status);

        const existingIndex = session.messages.findIndex(
          (message) =>
            message.role === 'user' && message.clientMessageId === clientMessageId,
        );
        if (existingIndex >= 0) {
          const userMessage = session.messages[existingIndex];
          const next = session.messages[existingIndex + 1];
          const isFollowingAssistant =
            next && next.role === 'assistant' && next.kind !== 'greeting';
          const existingAssistant = isFollowingAssistant && !next.interrupted ? next : null;
          const interruptedAssistant =
            isFollowingAssistant && next.interrupted === true ? next : null;
          return {
            session,
            userMessage,
            duplicate: true,
            existingAssistant,
            interruptedAssistant,
          };
        }

        if (session.messages.length + 2 > maxMessages) {
          throw new AppError({
            status: 409,
            code: 'SESSION_FULL',
            message: '这段故事的对话已经很长了，请开始新的故事或读档继续。',
          });
        }

        const now = nowIso();
        const userMessage = {
          id: newMessageId(),
          role: 'user',
          kind: 'normal',
          content: content.trim(),
          createdAt: now,
          clientMessageId,
        };
        session.messages.push(userMessage);
        session.story.totalUserTurns = (session.story.totalUserTurns ?? 0) + 1;
        session.story.userTurnsInChapter = (session.story.userTurnsInChapter ?? 0) + 1;
        session.memory.turnsSinceExtraction = (Number.isFinite(
          session.memory.turnsSinceExtraction,
        )
          ? session.memory.turnsSinceExtraction
          : 0) + 1;
        session.stats = computeStats(session.messages);
        session.updatedAt = now;

        await store.writeSession(playerId, session);
        const summary = buildSessionSummary(session);
        await store.mutateIndex(playerId, (draft) => {
          upsertSummary(draft, summary);
        });
        return {
          session,
          userMessage,
          duplicate: false,
          existingAssistant: null,
          interruptedAssistant: null,
        };
      });
    },

    async appendAssistantMessage(
      playerId,
      sessionId,
      { content, interrupted = false, replaceMessageId = null } = {},
    ) {
      assertSessionIdFormat(sessionId);
      if (typeof content !== 'string') throw validationError('回复内容格式不正确。');
      return store.withPlayerLock(playerId, async () => {
        const session = await loadSessionOrThrow(playerId, sessionId);
        const now = nowIso();
        const replaceIndex = replaceMessageId
          ? session.messages.findIndex((item) => item.id === replaceMessageId)
          : -1;
        const replaceTarget =
          replaceIndex >= 0 &&
          session.messages[replaceIndex].role === 'assistant' &&
          session.messages[replaceIndex].interrupted === true
            ? session.messages[replaceIndex]
            : null;

        let message;
        if (replaceTarget) {
          replaceTarget.content = content;
          replaceTarget.createdAt = now;
          replaceTarget.interrupted = Boolean(interrupted);
          message = replaceTarget;
        } else {
          message = {
            id: newMessageId(),
            role: 'assistant',
            kind: 'normal',
            content,
            createdAt: now,
            interrupted: Boolean(interrupted),
          };
          session.messages.push(message);
        }
        session.stats = computeStats(session.messages);
        session.updatedAt = now;
        await store.writeSession(playerId, session);
        const summary = buildSessionSummary(session);
        await store.mutateIndex(playerId, (draft) => {
          upsertSummary(draft, summary);
        });
        return { session, message };
      });
    },
  };
}

/** 判断是否后日谈 ID（供存档 / 聊天路由提前返回 AFTERSTORY_READONLY 等） */
export function isAfterstoryPrefixed(value) {
  return hasPrefix(value, 'aft_');
}
