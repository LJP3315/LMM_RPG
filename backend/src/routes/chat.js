import { Router } from 'express';
import { validateChatRequest } from '../validation/chat.js';
import { AppError } from '../errors.js';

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

/**
 * 流式响应：请求体带 stream: true 时，以 SSE 推送模型增量。
 * 事件：delta（{ text }）、done（{ reply }）、error（{ success: false, error }）。
 * 校验与限流发生在发送响应头之前，出错时仍由统一错误中间件返回 JSON。
 */
async function handleStream({ res, chatService, logger, character, message, history }) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.socket?.setNoDelay?.(true);
  res.flushHeaders?.();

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

  let raw = '';
  let streamError = null;

  try {
    for await (const delta of chatService.streamReply({
      character,
      message,
      history,
      signal: controller.signal,
    })) {
      if (clientClosed || controller.signal.aborted) break;
      raw += delta;
      writeSseEvent(res, 'delta', { text: delta });
    }
  } catch (error) {
    streamError = error;
  } finally {
    clearInterval(heartbeat);
    res.off('close', onClose);
  }

  // 客户端已断开：上游请求已随 signal 取消，这里不再写任何内容
  if (clientClosed || controller.signal.aborted || res.writableEnded || res.destroyed) return;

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

export function createChatRouter({ chatService, rateLimiter, logger = console }) {
  const router = Router();

  router.post('/', rateLimiter, async (req, res) => {
    const { character, message, history, stream } = validateChatRequest(req.body);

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
