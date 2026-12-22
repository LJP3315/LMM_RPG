import { AppError } from '../errors.js';
import { LIMITS } from '../config/limits.js';
import { getCharacter, toPublicCharacter } from '../characters/index.js';
import { getEnding } from '../story/metadata.js';
import {
  ensureSessionShape,
  ensureAfterstoryShape,
  computeStats,
} from './sessionModel.js';
import { publicEnding, buildSessionState } from './sessionService.js';
import {
  isAfterstoryId,
  isSessionId,
  newAfterstoryId,
  newMessageId,
  nowIso,
  shortPlayerId,
} from '../utils/ids.js';

const CLEANUP_CORRUPTED_CODE = 'AFTERSTORY_CLEANUP_CORRUPTED';
const CLEANUP_FAILED_CODE = 'AFTERSTORY_CLEANUP_FAILED';

function validationError(message = '请求参数不正确。') {
  return new AppError({ status: 400, code: 'VALIDATION_ERROR', message });
}

export function invalidAfterstoryIdError() {
  return new AppError({
    status: 400,
    code: 'INVALID_AFTERSTORY_ID',
    message: '后日谈标识不正确。',
  });
}

export function afterstoryNotFoundError() {
  return new AppError({
    status: 404,
    code: 'AFTERSTORY_NOT_FOUND',
    message: '后日谈不存在或已结束。',
  });
}

export function afterstoryDisabledError() {
  return new AppError({
    status: 404,
    code: 'AFTERSTORY_DISABLED',
    message: '后日谈功能暂未开启。',
  });
}

function invalidSessionIdError() {
  return new AppError({
    status: 400,
    code: 'INVALID_SESSION_ID',
    message: '会话标识不正确。',
  });
}

function sessionNotFoundError() {
  return new AppError({ status: 404, code: 'SESSION_NOT_FOUND', message: '会话不存在。' });
}

function assertAfterstoryIdFormat(afterstoryId) {
  if (!isAfterstoryId(afterstoryId)) throw invalidAfterstoryIdError();
}

function assertSessionIdFormat(sessionId) {
  if (!isSessionId(sessionId)) throw invalidSessionIdError();
}

/**
 * 校验后日谈文档的基本结构与归属。
 * 任何不满足的文档都视为“不存在/损坏”，由调用方决定返回 404 还是清理删除。
 */
export function isValidAfterstoryDoc(doc, afterstoryId, playerId) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  if (doc.kind !== 'afterstory') return false;
  if (typeof doc.id !== 'string' || doc.id !== afterstoryId) return false;
  if (typeof doc.playerId !== 'string' || doc.playerId !== playerId) return false;
  if (typeof doc.characterId !== 'string' || !doc.characterId) return false;
  if (typeof doc.sourceSessionId !== 'string' || !doc.sourceSessionId) return false;
  if (doc.status !== 'active') return false;
  if (!Array.isArray(doc.messages)) return false;
  if (!doc.memory || typeof doc.memory !== 'object' || Array.isArray(doc.memory)) return false;
  if (!doc.story || typeof doc.story !== 'object' || Array.isArray(doc.story)) return false;
  if (!Number.isInteger(doc.baselineMessageCount) || doc.baselineMessageCount < 0) return false;
  return true;
}

function isCorruptedStoreError(error) {
  return error && error.code === 'STORE_CORRUPTED';
}

/** 后日谈冻结状态：与源会话结束时一致，且不展示当前任务 */
export function buildFrozenState(afterstory) {
  return {
    ...buildSessionState(afterstory),
    activeQuest: null,
  };
}

export function createAfterstoryService({
  store,
  config,
  logger = console,
  busyTracker = null,
  memoryService = null,
  clearExtractRateLimit = null,
}) {
  const enabled = config?.afterstoryEnabled !== false;
  const maxMessages = config?.maxAfterstoryMessages ?? LIMITS.MAX_AFTERSTORY_MESSAGES;
  const ttlHours = config?.afterstoryTtlHours ?? LIMITS.AFTERSTORY_TTL_HOURS;
  const cleanupIntervalMinutes =
    config?.afterstoryCleanupIntervalMinutes ?? LIMITS.AFTERSTORY_CLEANUP_INTERVAL_MINUTES;
  const promptBudgetChars =
    config?.afterstoryPromptBudgetChars ?? LIMITS.AFTERSTORY_PROMPT_BUDGET;
  const memoryExtractTimeoutMs =
    config?.memoryExtractTimeoutMs ?? LIMITS.MEMORY_EXTRACT_TIMEOUT_MS;
  const ttlMs = ttlHours * 60 * 60 * 1000;

  let cleanupTimer = null;

  function assertEnabled() {
    if (!enabled) throw afterstoryDisabledError();
  }

  /**
   * 读取后日谈文档（不持锁）。不存在、损坏或结构不合法返回 null。
   * 其他存储错误（如读盘失败）原样抛出。
   */
  async function readAfterstoryOrNull(playerId, afterstoryId) {
    let doc;
    try {
      doc = await store.readAfterstory(playerId, afterstoryId);
    } catch (error) {
      if (isCorruptedStoreError(error)) {
        logger.warn?.('[afterstory] corrupted afterstory file', {
          code: 'AFTERSTORY_CORRUPTED',
          playerId: shortPlayerId(playerId),
          afterstoryId,
        });
        return null;
      }
      throw error;
    }
    if (!doc) return null;
    if (!isValidAfterstoryDoc(doc, afterstoryId, playerId)) {
      logger.warn?.('[afterstory] invalid afterstory data', {
        code: 'AFTERSTORY_CORRUPTED',
        playerId: shortPlayerId(playerId),
        afterstoryId,
      });
      return null;
    }
    ensureAfterstoryShape(doc);
    return doc;
  }

  async function loadAfterstoryOrThrow(playerId, afterstoryId) {
    assertAfterstoryIdFormat(afterstoryId);
    const doc = await readAfterstoryOrNull(playerId, afterstoryId);
    if (!doc) throw afterstoryNotFoundError();
    return doc;
  }

  function usedMessagesOf(doc) {
    const baseline = Number.isInteger(doc.baselineMessageCount)
      ? doc.baselineMessageCount
      : 0;
    return Math.max(0, doc.messages.length - baseline);
  }

  function buildPayload(doc) {
    const character = getCharacter(doc.characterId);
    const endingId = doc.story?.endingId ?? doc.baselineEndingId ?? null;
    let ending = null;
    if (endingId) {
      ending = publicEnding(doc.characterId, endingId) ?? {
        id: endingId,
        title: '',
        epilogue: '',
      };
    }
    return {
      afterstory: doc,
      character: character ? toPublicCharacter(character) : { id: doc.characterId },
      ending,
      state: buildFrozenState(doc),
      limits: {
        maxMessages,
        usedMessages: usedMessagesOf(doc),
      },
    };
  }

  async function enter(playerId, sessionId) {
    assertEnabled();
    assertSessionIdFormat(sessionId);

    // 等待源会话最后一次在途记忆抽取结束，保证每次进入复制到的结局记忆一致
    try {
      await memoryService?.waitForInflight?.(playerId, sessionId, {
        timeoutMs: memoryExtractTimeoutMs,
      });
    } catch {
      // 等待超时或失败不阻止进入；源会话已 ended，之后不会再有新的抽取
    }

    return store.withPlayerLock(playerId, async () => {
      const rawSession = await store.readSession(playerId, sessionId);
      if (!rawSession) throw sessionNotFoundError();
      const session = ensureSessionShape(rawSession);

      if (session.status !== 'ended') {
        throw new AppError({
          status: 409,
          code: 'SESSION_NOT_ENDED',
          message: '只有已经结束的故事才能进入后日谈。',
        });
      }

      const endingId = session.story.endingId;
      const ending = endingId ? getEnding(session.characterId, endingId) : null;
      if (
        !ending ||
        typeof ending.title !== 'string' ||
        !ending.title.trim() ||
        typeof ending.afterstoryPrompt !== 'string' ||
        !ending.afterstoryPrompt.trim()
      ) {
        throw new AppError({
          status: 409,
          code: 'AFTERSTORY_UNAVAILABLE',
          message: '该结局暂时无法进入后日谈。',
        });
      }

      // 一个源会话最多保留一个后日谈临时文件
      let existingSummary = [];
      try {
        existingSummary = await store.listAfterstory(playerId);
      } catch (error) {
        if (!isCorruptedStoreError(error)) throw error;
        existingSummary = [];
      }
      const oldBranches = existingSummary.filter(
        (item) => item.sourceSessionId === sessionId && isAfterstoryId(item.id),
      );
      for (const old of oldBranches) {
        if (busyTracker?.isBusy(old.id)) {
          throw new AppError({
            status: 409,
            code: 'SESSION_BUSY',
            message: '上一次的后日谈还在生成回复，请稍后再试。',
            retryable: true,
          });
        }
      }
      for (const old of oldBranches) {
        await store.deleteAfterstory(playerId, old.id);
        memoryService?.clearInflight?.(playerId, old.id);
        try {
          clearExtractRateLimit?.(playerId, old.id);
        } catch {
          /* ignore */
        }
      }

      const now = nowIso();
      const doc = {
        schemaVersion: 1,
        id: newAfterstoryId(),
        kind: 'afterstory',
        playerId,
        characterId: session.characterId,
        sourceSessionId: sessionId,
        baselineEndingId: ending.id,
        baselineMessageCount: session.messages.length,
        title: `后日谈 · ${ending.title}`,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        messages: structuredClone(session.messages),
        memory: structuredClone(session.memory),
        story: structuredClone(session.story),
        stats: structuredClone(session.stats),
      };
      ensureAfterstoryShape(doc);
      await store.writeAfterstory(playerId, doc);

      return buildPayload(doc);
    });
  }

  async function getAfterstory(playerId, afterstoryId) {
    assertEnabled();
    const doc = await loadAfterstoryOrThrow(playerId, afterstoryId);
    return buildPayload(doc);
  }

  async function getAfterstoryMessages(playerId, afterstoryId, { limit, before } = {}) {
    assertEnabled();
    assertAfterstoryIdFormat(afterstoryId);
    const messages = await (async () => {
      const doc = await loadAfterstoryOrThrow(playerId, afterstoryId);
      return doc.messages;
    })();

    let pageSize = LIMITS.MESSAGES_PAGE_DEFAULT;
    if (limit !== undefined && limit !== null && limit !== '') {
      const parsed = Number(limit);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw validationError('limit 必须是正整数。');
      }
      pageSize = Math.min(LIMITS.MESSAGES_PAGE_MAX, parsed);
    }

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
  }

  async function deleteAfterstory(playerId, afterstoryId) {
    assertEnabled();
    assertAfterstoryIdFormat(afterstoryId);

    // 获取玩家锁前先中止在途聊天生成
    busyTracker?.abort?.(afterstoryId);
    await store.withPlayerLock(playerId, async () => {
      await store.deleteAfterstory(playerId, afterstoryId);
    });
    // 清理内存中的 busy 标记、在途抽取标记与限流计数
    busyTracker?.release?.(afterstoryId);
    memoryService?.clearInflight?.(playerId, afterstoryId);
    try {
      clearExtractRateLimit?.(playerId, afterstoryId);
    } catch {
      /* ignore */
    }
  }

  /**
   * 幂等写入用户消息（仅写临时文件）。
   * 返回结构与 sessionService.appendUserMessage 一致，便于聊天路由复用。
   */
  async function appendUserMessage(
    playerId,
    afterstoryId,
    { content, clientMessageId, characterId } = {},
  ) {
    assertAfterstoryIdFormat(afterstoryId);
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
      const doc = await loadAfterstoryOrThrow(playerId, afterstoryId);
      if (characterId !== undefined && doc.characterId !== characterId) {
        throw validationError('角色与会话不匹配。');
      }

      const existingIndex = doc.messages.findIndex(
        (message) => message.role === 'user' && message.clientMessageId === clientMessageId,
      );
      if (existingIndex >= 0) {
        const userMessage = doc.messages[existingIndex];
        const next = doc.messages[existingIndex + 1];
        const isFollowingAssistant =
          next && next.role === 'assistant' && next.kind !== 'greeting';
        const existingAssistant = isFollowingAssistant && !next.interrupted ? next : null;
        const interruptedAssistant =
          isFollowingAssistant && next.interrupted === true ? next : null;
        return {
          session: doc,
          afterstory: doc,
          userMessage,
          duplicate: true,
          existingAssistant,
          interruptedAssistant,
        };
      }

      if (usedMessagesOf(doc) + 2 > maxMessages) {
        throw new AppError({
          status: 409,
          code: 'AFTERSTORY_FULL',
          message: '本次后日谈已达上限，请返回结局。',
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
      doc.messages.push(userMessage);
      // 冻结 story：不推进 totalUserTurns / userTurnsInChapter，仅推进抽取游标
      doc.memory.turnsSinceExtraction =
        (Number.isFinite(doc.memory.turnsSinceExtraction)
          ? doc.memory.turnsSinceExtraction
          : 0) + 1;
      doc.stats = computeStats(doc.messages);
      doc.updatedAt = now;
      await store.writeAfterstory(playerId, doc);

      return {
        session: doc,
        afterstory: doc,
        userMessage,
        duplicate: false,
        existingAssistant: null,
        interruptedAssistant: null,
      };
    });
  }

  /**
   * 写入助手消息（仅写临时文件）。
   * 写入前在玩家锁内重新读取：文件已删除/损坏时丢弃本次写入且不重建文件。
   */
  async function appendAssistantMessage(
    playerId,
    afterstoryId,
    { content, interrupted = false, replaceMessageId = null } = {},
  ) {
    assertAfterstoryIdFormat(afterstoryId);
    if (typeof content !== 'string') throw validationError('回复内容格式不正确。');

    return store.withPlayerLock(playerId, async () => {
      const doc = await readAfterstoryOrNull(playerId, afterstoryId);
      if (!doc) {
        return { afterstory: null, session: null, message: null, discarded: true };
      }

      const now = nowIso();
      const replaceIndex = replaceMessageId
        ? doc.messages.findIndex((item) => item.id === replaceMessageId)
        : -1;
      const replaceTarget =
        replaceIndex >= 0 &&
        doc.messages[replaceIndex].role === 'assistant' &&
        doc.messages[replaceIndex].interrupted === true
          ? doc.messages[replaceIndex]
          : null;

      let message;
      if (replaceTarget) {
        replaceTarget.content = content;
        replaceTarget.createdAt = now;
        replaceTarget.interrupted = Boolean(interrupted);
        message = replaceTarget;
      } else {
        if (usedMessagesOf(doc) + 1 > maxMessages) {
          throw new AppError({
            status: 409,
            code: 'AFTERSTORY_FULL',
            message: '本次后日谈已达上限，请返回结局。',
          });
        }
        message = {
          id: newMessageId(),
          role: 'assistant',
          kind: 'normal',
          content,
          createdAt: now,
          interrupted: Boolean(interrupted),
        };
        doc.messages.push(message);
      }
      doc.stats = computeStats(doc.messages);
      doc.updatedAt = now;
      await store.writeAfterstory(playerId, doc);
      return { afterstory: doc, session: doc, message, discarded: false };
    });
  }

  /**
   * 扫描并清理过期/损坏的后日谈临时文件。
   * - 只删除 updatedAt 早于 TTL 的文件；
   * - 跳过 busyTracker 标记为正在生成的后日谈；
   * - 单个文件失败只记录日志，不中断其余清理。
   */
  async function cleanupExpired({ now = Date.now() } = {}) {
    const result = {
      scanned: 0,
      removedExpired: 0,
      removedCorrupted: 0,
      skippedBusy: 0,
      failed: 0,
    };

    let entries;
    try {
      entries = await store.listAllAfterstory();
    } catch (error) {
      result.failed += 1;
      logger.warn?.('[afterstory] cleanup scan failed', {
        code: CLEANUP_FAILED_CODE,
        error: error?.code ?? 'UNKNOWN',
      });
      return result;
    }
    result.scanned = entries.length;

    for (const entry of entries) {
      const { playerId, id } = entry;
      if (busyTracker?.isBusy(id)) {
        result.skippedBusy += 1;
        continue;
      }
      try {
        await store.withPlayerLock(playerId, async () => {
          if (busyTracker?.isBusy(id)) {
            result.skippedBusy += 1;
            return;
          }

          let doc;
          try {
            doc = await store.readAfterstory(playerId, id);
          } catch (error) {
            if (isCorruptedStoreError(error)) {
              await store.deleteAfterstory(playerId, id);
              result.removedCorrupted += 1;
              logger.warn?.('[afterstory] removed corrupted afterstory', {
                code: CLEANUP_CORRUPTED_CODE,
                playerId: shortPlayerId(playerId),
                afterstoryId: id,
              });
              return;
            }
            throw error;
          }
          if (!doc) return;

          if (!isValidAfterstoryDoc(doc, id, playerId)) {
            await store.deleteAfterstory(playerId, id);
            result.removedCorrupted += 1;
            logger.warn?.('[afterstory] removed corrupted afterstory', {
              code: CLEANUP_CORRUPTED_CODE,
              playerId: shortPlayerId(playerId),
              afterstoryId: id,
            });
            return;
          }

          const updatedMs = Date.parse(doc.updatedAt ?? doc.createdAt ?? '');
          if (!Number.isFinite(updatedMs)) {
            await store.deleteAfterstory(playerId, id);
            result.removedCorrupted += 1;
            logger.warn?.('[afterstory] removed corrupted afterstory', {
              code: CLEANUP_CORRUPTED_CODE,
              playerId: shortPlayerId(playerId),
              afterstoryId: id,
            });
            return;
          }
          if (now - updatedMs > ttlMs) {
            await store.deleteAfterstory(playerId, id);
            result.removedExpired += 1;
          }
        });
      } catch (error) {
        result.failed += 1;
        logger.warn?.('[afterstory] cleanup failed', {
          code: CLEANUP_FAILED_CODE,
          playerId: shortPlayerId(playerId),
          afterstoryId: id,
          error: error?.code ?? 'UNKNOWN',
        });
      }
    }

    return result;
  }

  function startCleanupScheduler() {
    if (cleanupTimer) return cleanupTimer;
    const run = () => {
      cleanupExpired().catch((error) => {
        logger.warn?.('[afterstory] cleanup run failed', {
          code: CLEANUP_FAILED_CODE,
          error: error?.code ?? 'UNKNOWN',
        });
      });
    };
    run();
    cleanupTimer = setInterval(run, Math.max(1, cleanupIntervalMinutes) * 60 * 1000);
    cleanupTimer.unref?.();
    return cleanupTimer;
  }

  function stopCleanupScheduler() {
    if (cleanupTimer) {
      clearInterval(cleanupTimer);
      cleanupTimer = null;
    }
  }

  return {
    isEnabled: () => enabled,
    assertEnabled,
    getPromptBudget: () => promptBudgetChars,
    getLimits: () => ({ maxMessages, usedMessages: 0 }),
    enter,
    getAfterstory,
    getAfterstoryMessages,
    deleteAfterstory,
    appendUserMessage,
    appendAssistantMessage,
    cleanupExpired,
    startCleanupScheduler,
    stopCleanupScheduler,
    usedMessages: usedMessagesOf,
  };
}
