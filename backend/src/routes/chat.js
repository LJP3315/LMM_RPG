import { Router } from 'express';
import { validateChatRequest } from '../validation/chat.js';
import { AppError } from '../errors.js';
import { parsePlayerId } from '../middleware/player.js';
import { buildPrompt } from '../services/promptBuilder.js';
import { buildSessionState } from '../services/sessionService.js';
import {
  buildFrozenState,
  afterstoryNotFoundError,
} from '../services/afterstoryService.js';
import { getEnding } from '../story/metadata.js';

const HEARTBEAT_INTERVAL_MS = 15000;
const INTERNAL_ERROR_EVENT = {
  code: 'INTERNAL_ERROR',
  message: '服务暂时开小差了，请稍后再试。',
  retryable: true,
};
const EMPTY_REPLY_EVENT = {
  code: 'EMPTY_REPLY',
  message: '对方似乎走神了，没有说出话来。再试一次吧。',
  retryable: true,
};

/**
 * 以 SSE 帧格式写出一个事件。连接已断开时静默跳过。
 */
function writeSseEvent(res, event, data) {
  if (res.writableEnded || res.destroyed) return false;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  return true;
}

function toErrorEventData(error) {
  if (error instanceof AppError) {
    return {
      success: false,
      error: {
        code: error.code,
        message: error.publicMessage,
        retryable: Boolean(error.retryable),
      },
    };
  }
  return { success: false, error: { ...INTERNAL_ERROR_EVENT } };
}

function startSse(res) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.socket?.setNoDelay?.(true);
  res.flushHeaders?.();
}

/**
 * 建立 SSE 心跳与客户端断开监听。
 */
function createSseSession(res) {
  const controller = new AbortController();
  let clientClosed = false;

  // 只在连接未正常结束时才视为客户端断开，避免误伤正常收尾
  const onClose = () => {
    if (res.writableEnded) return;
    clientClosed = true;
    controller.abort();
  };
  res.on('close', onClose);

  // 定期发送 SSE 注释行，防止代理或浏览器因长时间无数据而断开连接
  const heartbeat = setInterval(() => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    res.write(': ping\n\n');
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref?.();

  return {
    controller,
    isClientClosed: () => clientClosed,
    stop() {
      clearInterval(heartbeat);
      res.off('close', onClose);
    },
  };
}

/**
 * 流式响应（旧版无会话模式）：请求体带 stream: true 时，以 SSE 推送模型增量。
 * 事件：delta（{ text }）、done（{ reply }）、error（{ success: false, error }）。
 * 校验与限流发生在发送响应头之前，出错时仍由统一错误中间件返回 JSON。
 */
async function handleStream({ res, chatService, logger, character, message, history }) {
  startSse(res);
  const sse = createSseSession(res);
  const { controller } = sse;

  let raw = '';
  let streamError = null;

  try {
    for await (const delta of chatService.streamReply({
      character,
      message,
      history,
      signal: controller.signal,
    })) {
      if (sse.isClientClosed() || controller.signal.aborted) break;
      raw += delta;
      writeSseEvent(res, 'delta', { text: delta });
    }
  } catch (error) {
    streamError = error;
  } finally {
    sse.stop();
  }

  // 客户端已断开：上游请求已随 signal 取消，这里不再写任何内容
  if (sse.isClientClosed() || controller.signal.aborted || res.writableEnded || res.destroyed) return;

  if (streamError) {
    if (!(streamError instanceof AppError)) {
      logger.error?.('[chat] streaming failed unexpectedly', {
        name: streamError?.name ?? 'Error',
        characterId: character.id,
      });
    }
    writeSseEvent(res, 'error', toErrorEventData(streamError));
    return;
  }

  const reply = raw.trim();
  if (!reply) {
    writeSseEvent(res, 'error', { success: false, error: { ...EMPTY_REPLY_EVENT } });
    return;
  }

  writeSseEvent(res, 'done', { reply });
}

/**
 * 回复落盘后触发异步记忆抽取（不阻塞响应，失败不影响对话）。
 */
function triggerMemoryExtraction({ memoryService, logger, playerId, sessionId, character }) {
  if (!memoryService || typeof memoryService.maybeAutoExtract !== 'function') return;
  const logFailure = (error) => {
    logger.error?.('[chat] memory auto extract failed', {
      code: error?.code ?? null,
      characterId: character?.id ?? null,
      sessionId,
    });
  };
  try {
    const task = memoryService.maybeAutoExtract({
      playerId,
      sessionId,
      characterId: character?.id,
      characterName: character?.name,
    });
    if (task && typeof task.catch === 'function') task.catch(logFailure);
  } catch (error) {
    logFailure(error);
  }
}

function buildSessionDonePayload({
  session,
  reply,
  userMessageId,
  assistantMessageId,
  storyEvents = [],
  afterstory = false,
  state = null,
}) {
  return {
    reply,
    sessionId: session.id,
    ...(afterstory ? { afterstory: true } : {}),
    userMessageId,
    assistantMessageId,
    state: state ?? buildSessionState(session),
    story: storyEvents,
  };
}

/**
 * 在助手回复落盘后执行剧情判定。永不抛出异常，失败时返回空事件。
 */
async function runStoryTurn({
  storyEngine,
  logger,
  playerId,
  sessionId,
  messageId,
  playerMessage,
  character,
}) {
  if (!storyEngine || typeof storyEngine.processTurn !== 'function') {
    return { session: null, storyEvents: [], ended: false };
  }
  try {
    const result = await storyEngine.processTurn({
      playerId,
      sessionId,
      messageId,
      playerMessage,
    });
    return {
      session: result?.session ?? null,
      storyEvents: Array.isArray(result?.storyEvents) ? result.storyEvents : [],
      ended: Boolean(result?.ended),
    };
  } catch (error) {
    logger.warn?.('[chat] story turn failed', {
      name: error?.name ?? 'Error',
      code: error?.code ?? null,
      characterId: character?.id ?? null,
      sessionId,
    });
    return { session: null, storyEvents: [], ended: false };
  }
}

/**
 * 会话模式下的流式回复：生成完成后写入助手消息；客户端中断时保存半截回复。
 * 心跳在剧情判定期间保持，确保 done 之前连接不会因无数据被代理断开。
 */
async function handleSessionStream({
  res,
  chatService,
  sessionService,
  storyEngine = null,
  memoryService = null,
  logger,
  playerId,
  character,
  sessionId,
  prompt,
  userMessageId,
  interruptedAssistant,
}) {
  startSse(res);
  const sse = createSseSession(res);
  const { controller } = sse;

  try {
    let raw = '';
    let streamError = null;

    try {
      for await (const delta of chatService.streamReply({
        character,
        message: prompt.message,
        history: prompt.history,
        systemPrompt: prompt.systemPrompt,
        signal: controller.signal,
      })) {
        if (sse.isClientClosed() || controller.signal.aborted) break;
        raw += delta;
        writeSseEvent(res, 'delta', { text: delta });
      }
    } catch (error) {
      streamError = error;
    }

    const aborted = sse.isClientClosed() || controller.signal.aborted;
    const unwritable = res.writableEnded || res.destroyed;

    // 用户停止 / 客户端断开：保存已生成的部分回复并标记 interrupted
    if (aborted || (unwritable && !streamError)) {
      const partial = raw.trim();
      if (partial) {
        try {
          await sessionService.appendAssistantMessage(playerId, sessionId, {
            content: partial,
            interrupted: true,
            replaceMessageId: interruptedAssistant?.id ?? null,
          });
        } catch (error) {
          logger.error?.('[chat] failed to persist interrupted reply', {
            name: error?.name ?? 'Error',
            code: error?.code ?? null,
            characterId: character.id,
            sessionId,
          });
        }
      }
      return;
    }

    if (streamError) {
      if (!(streamError instanceof AppError)) {
        logger.error?.('[chat] streaming failed unexpectedly', {
          name: streamError?.name ?? 'Error',
          characterId: character.id,
        });
      }
      writeSseEvent(res, 'error', toErrorEventData(streamError));
      return;
    }

    const reply = raw.trim();
    if (!reply) {
      writeSseEvent(res, 'error', { success: false, error: { ...EMPTY_REPLY_EVENT } });
      return;
    }

    let saved;
    try {
      saved = await sessionService.appendAssistantMessage(playerId, sessionId, {
        content: reply,
        interrupted: false,
        replaceMessageId: interruptedAssistant?.id ?? null,
      });
    } catch (error) {
      logger.error?.('[chat] failed to persist reply', {
        name: error?.name ?? 'Error',
        code: error?.code ?? null,
        characterId: character.id,
        sessionId,
      });
      const publicError =
        error instanceof AppError
          ? error
          : new AppError({
              status: 500,
              code: 'STORE_ERROR',
              message: '回复保存失败，请稍后重试。',
              retryable: true,
            });
      writeSseEvent(res, 'error', toErrorEventData(publicError));
      return;
    }

    // 剧情判定：心跳仍在运行；判定完成后先发 story，再发扩展后的 done
    const storyResult = await runStoryTurn({
      storyEngine,
      logger,
      playerId,
      sessionId,
      messageId: saved.message.id,
      playerMessage: prompt.message,
      character,
    });
    const finalSession = storyResult.session ?? saved.session;
    const ended = storyResult.ended || finalSession.status === 'ended';

    if (!sse.isClientClosed() && !res.writableEnded && !res.destroyed) {
      if (storyResult.storyEvents.length > 0) {
        writeSseEvent(res, 'story', { events: storyResult.storyEvents });
      }
      writeSseEvent(
        res,
        'done',
        buildSessionDonePayload({
          session: finalSession,
          reply,
          userMessageId,
          assistantMessageId: saved.message.id,
          storyEvents: storyResult.storyEvents,
        }),
      );
    }

    if (!ended) {
      triggerMemoryExtraction({
        memoryService,
        logger,
        playerId,
        sessionId,
        character,
      });
    }
  } finally {
    sse.stop();
  }
}

/**
 * 后日谈模式下的流式回复：只写入临时文件，不触发剧情引擎、不发送 story 事件。
 */
async function handleAfterstoryStream({
  res,
  chatService,
  afterstoryService,
  memoryService = null,
  busyTracker,
  logger,
  playerId,
  character,
  afterstoryId,
  prompt,
  userMessageId,
  interruptedAssistant,
}) {
  startSse(res);
  const sse = createSseSession(res);
  const { controller } = sse;
  busyTracker.attachController?.(afterstoryId, controller);

  try {
    let raw = '';
    let streamError = null;

    try {
      for await (const delta of chatService.streamReply({
        character,
        message: prompt.message,
        history: prompt.history,
        systemPrompt: prompt.systemPrompt,
        signal: controller.signal,
      })) {
        if (sse.isClientClosed() || controller.signal.aborted) break;
        raw += delta;
        writeSseEvent(res, 'delta', { text: delta });
      }
    } catch (error) {
      streamError = error;
    }

    const aborted = sse.isClientClosed() || controller.signal.aborted;
    const unwritable = res.writableEnded || res.destroyed;

    // 用户停止 / 客户端断开 / 后日谈被退出：保存已生成的部分回复（文件已删除时自动丢弃）
    if (aborted || (unwritable && !streamError)) {
      const partial = raw.trim();
      if (partial) {
        try {
          await afterstoryService.appendAssistantMessage(playerId, afterstoryId, {
            content: partial,
            interrupted: true,
            replaceMessageId: interruptedAssistant?.id ?? null,
          });
        } catch (error) {
          logger.error?.('[chat] failed to persist interrupted reply', {
            name: error?.name ?? 'Error',
            code: error?.code ?? null,
            characterId: character.id,
            sessionId: afterstoryId,
          });
        }
      }
      return;
    }

    if (streamError) {
      if (!(streamError instanceof AppError)) {
        logger.error?.('[chat] streaming failed unexpectedly', {
          name: streamError?.name ?? 'Error',
          characterId: character.id,
        });
      }
      writeSseEvent(res, 'error', toErrorEventData(streamError));
      return;
    }

    const reply = raw.trim();
    if (!reply) {
      writeSseEvent(res, 'error', { success: false, error: { ...EMPTY_REPLY_EVENT } });
      return;
    }

    let saved;
    try {
      saved = await afterstoryService.appendAssistantMessage(playerId, afterstoryId, {
        content: reply,
        interrupted: false,
        replaceMessageId: interruptedAssistant?.id ?? null,
      });
    } catch (error) {
      logger.error?.('[chat] failed to persist reply', {
        name: error?.name ?? 'Error',
        code: error?.code ?? null,
        characterId: character.id,
        sessionId: afterstoryId,
      });
      const publicError =
        error instanceof AppError
          ? error
          : new AppError({
              status: 500,
              code: 'STORE_ERROR',
              message: '回复保存失败，请稍后重试。',
              retryable: true,
            });
      writeSseEvent(res, 'error', toErrorEventData(publicError));
      return;
    }

    if (saved.discarded) {
      writeSseEvent(res, 'error', toErrorEventData(afterstoryNotFoundError()));
      return;
    }

    if (!sse.isClientClosed() && !res.writableEnded && !res.destroyed) {
      writeSseEvent(
        res,
        'done',
        buildSessionDonePayload({
          session: saved.afterstory,
          reply,
          userMessageId,
          assistantMessageId: saved.message.id,
          storyEvents: [],
          afterstory: true,
          state: buildFrozenState(saved.afterstory),
        }),
      );
    }

    triggerMemoryExtraction({
      memoryService,
      logger,
      playerId,
      sessionId: afterstoryId,
      character,
    });
  } finally {
    busyTracker.detachController?.(afterstoryId, controller);
    sse.stop();
  }
}

/**
 * 后日谈聊天：读写仅作用于临时文件，不推进剧情、不写入源会话与存档。
 */
async function handleAfterstoryChat({
  req,
  res,
  validated,
  chatService,
  afterstoryService,
  memoryService = null,
  memoryOptions = null,
  afterstoryOptions = null,
  busyTracker,
  logger,
}) {
  const { character, sessionId, clientMessageId, stream } = validated;
  const playerId = parsePlayerId(req);

  if (!afterstoryService) {
    throw new AppError({
      status: 404,
      code: 'AFTERSTORY_NOT_FOUND',
      message: '后日谈不存在或尚未开启。',
    });
  }

  if (!busyTracker.tryAcquire(sessionId)) {
    throw new AppError({
      status: 409,
      code: 'SESSION_BUSY',
      message: '上一条回复还在生成中，请稍候再试。',
      retryable: true,
    });
  }

  try {
    const appended = await afterstoryService.appendUserMessage(playerId, sessionId, {
      content: validated.message,
      clientMessageId,
      characterId: character.id,
    });
    const { afterstory, userMessage, existingAssistant, interruptedAssistant } = appended;

    if (existingAssistant) {
      const payload = buildSessionDonePayload({
        session: afterstory,
        reply: existingAssistant.content,
        userMessageId: userMessage.id,
        assistantMessageId: existingAssistant.id,
        storyEvents: [],
        afterstory: true,
        state: buildFrozenState(afterstory),
      });
      if (stream) {
        startSse(res);
        writeSseEvent(res, 'delta', { text: existingAssistant.content });
        writeSseEvent(res, 'done', payload);
        res.end();
      } else {
        res.json({ success: true, ...payload });
      }
      return;
    }

    const endingId = afterstory.story?.endingId ?? afterstory.baselineEndingId ?? null;
    const ending = endingId ? getEnding(character.id, endingId) : null;
    const prompt = buildPrompt({
      character,
      session: afterstory,
      currentMessageId: userMessage.id,
      excludeMessageIds: interruptedAssistant ? [interruptedAssistant.id] : [],
      mode: 'afterstory',
      ending,
      memoryOptions,
      afterstoryOptions,
    });
    prompt.message = userMessage.content;

    if (stream) {
      await handleAfterstoryStream({
        res,
        chatService,
        afterstoryService,
        memoryService,
        busyTracker,
        logger,
        playerId,
        character,
        afterstoryId: sessionId,
        prompt,
        userMessageId: userMessage.id,
        interruptedAssistant,
      });
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }

    const reply = await chatService.generateReply({
      character,
      message: prompt.message,
      history: prompt.history,
      systemPrompt: prompt.systemPrompt,
    });

    const saved = await afterstoryService.appendAssistantMessage(playerId, sessionId, {
      content: reply,
      interrupted: false,
      replaceMessageId: interruptedAssistant?.id ?? null,
    });
    if (saved.discarded) throw afterstoryNotFoundError();

    res.json({
      success: true,
      ...buildSessionDonePayload({
        session: saved.afterstory,
        reply,
        userMessageId: userMessage.id,
        assistantMessageId: saved.message.id,
        storyEvents: [],
        afterstory: true,
        state: buildFrozenState(saved.afterstory),
      }),
    });
    triggerMemoryExtraction({
      memoryService,
      logger,
      playerId,
      sessionId,
      character,
    });
  } finally {
    busyTracker.release(sessionId);
  }
}

/**
 * 会话模式（带 sessionId）：服务端会话是唯一事实来源，忽略客户端 history。
 */
async function handleSessionChat({
  req,
  res,
  validated,
  chatService,
  sessionService,
  storyEngine = null,
  memoryService = null,
  memoryOptions = null,
  storyOptions = null,
  busyTracker,
  logger,
  afterstoryEnabled = true,
  afterstoryService = null,
  afterstoryOptions = null,
}) {
  const { character, sessionId, clientMessageId, stream, isAfterstory } = validated;
  const playerId = parsePlayerId(req);

  if (isAfterstory) {
    if (!afterstoryEnabled) {
      throw new AppError({
        status: 404,
        code: 'AFTERSTORY_DISABLED',
        message: '后日谈功能暂未开启。',
      });
    }
    await handleAfterstoryChat({
      req,
      res,
      validated,
      chatService,
      afterstoryService,
      memoryService,
      memoryOptions,
      afterstoryOptions,
      busyTracker,
      logger,
    });
    return;
  }

  if (!busyTracker.tryAcquire(sessionId)) {
    throw new AppError({
      status: 409,
      code: 'SESSION_BUSY',
      message: '上一条回复还在生成中，请稍候再试。',
      retryable: true,
    });
  }

  try {
    const appended = await sessionService.appendUserMessage(playerId, sessionId, {
      content: validated.message,
      clientMessageId,
      characterId: character.id,
    });
    const { session, userMessage, existingAssistant, interruptedAssistant } = appended;

    // 幂等重试：该 clientMessageId 已有完整回复，直接复用，不再调用模型
    if (existingAssistant) {
      const payload = buildSessionDonePayload({
        session,
        reply: existingAssistant.content,
        userMessageId: userMessage.id,
        assistantMessageId: existingAssistant.id,
      });
      if (stream) {
        startSse(res);
        writeSseEvent(res, 'delta', { text: existingAssistant.content });
        writeSseEvent(res, 'done', payload);
        res.end();
      } else {
        res.json({ success: true, ...payload });
      }
      return;
    }

    const prompt = buildPrompt({
      character,
      session,
      currentMessageId: userMessage.id,
      excludeMessageIds: interruptedAssistant ? [interruptedAssistant.id] : [],
      memoryOptions,
      storyOptions,
    });
    // 当前用户消息内容以服务端落盘的为准（重试时避免客户端篡改上下文）
    prompt.message = userMessage.content;

    if (stream) {
      await handleSessionStream({
        res,
        chatService,
        sessionService,
        storyEngine,
        memoryService,
        logger,
        playerId,
        character,
        sessionId,
        prompt,
        userMessageId: userMessage.id,
        interruptedAssistant,
      });
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }

    let reply;
    try {
      reply = await chatService.generateReply({
        character,
        message: prompt.message,
        history: prompt.history,
        systemPrompt: prompt.systemPrompt,
      });
    } catch (error) {
      // 模型失败：保留用户消息，不写入助手消息，由统一错误中间件返回 JSON 错误
      throw error;
    }

    const saved = await sessionService.appendAssistantMessage(playerId, sessionId, {
      content: reply,
      interrupted: false,
      replaceMessageId: interruptedAssistant?.id ?? null,
    });

    const storyResult = await runStoryTurn({
      storyEngine,
      logger,
      playerId,
      sessionId,
      messageId: saved.message.id,
      playerMessage: prompt.message,
      character,
    });
    const finalSession = storyResult.session ?? saved.session;
    const ended = storyResult.ended || finalSession.status === 'ended';

    res.json({
      success: true,
      ...buildSessionDonePayload({
        session: finalSession,
        reply,
        userMessageId: userMessage.id,
        assistantMessageId: saved.message.id,
        storyEvents: storyResult.storyEvents,
      }),
    });
    if (!ended) {
      triggerMemoryExtraction({
        memoryService,
        logger,
        playerId,
        sessionId,
        character,
      });
    }
  } finally {
    busyTracker.release(sessionId);
  }
}

export function createChatRouter({
  chatService,
  rateLimiter,
  logger = console,
  sessionService = null,
  storyEngine = null,
  memoryService = null,
  memoryOptions = null,
  storyOptions = null,
  busyTracker = null,
  afterstoryEnabled = true,
  afterstoryService = null,
  afterstoryOptions = null,
}) {
  const router = Router();

  router.post('/', rateLimiter, async (req, res) => {
    const validated = validateChatRequest(req.body);
    const { character, message, history, stream, sessionId } = validated;

    if (sessionId) {
      if (!sessionService || !busyTracker) {
        throw new AppError({
          status: 500,
          code: 'STORE_ERROR',
          message: '会话服务尚未准备好，请稍后再试。',
          retryable: true,
        });
      }
      await handleSessionChat({
        req,
        res,
        validated,
        chatService,
        sessionService,
        storyEngine,
        memoryService,
        memoryOptions,
        storyOptions,
        busyTracker,
        logger,
        afterstoryEnabled,
        afterstoryService,
        afterstoryOptions,
      });
      return;
    }

    if (stream) {
      await handleStream({ res, chatService, logger, character, message, history });
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }

    const reply = await chatService.generateReply({ character, message, history });

    res.json({
      success: true,
      reply,
    });
  });

  return router;
}
