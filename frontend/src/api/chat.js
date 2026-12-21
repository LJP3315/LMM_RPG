import { ApiError, request, toApiError } from '@/api/http';
import { createSseParser } from '@/api/sse';
import { FALLBACK_ERROR_MESSAGE, REQUEST_TIMEOUT_MS } from '@/config/constants';
import { getPlayerId } from '@/utils/playerId';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

function timeoutError() {
  return new ApiError('等待回应的时间有点久，请稍后重试。', {
    code: 'CLIENT_TIMEOUT',
    retryable: true,
  });
}

function abortError() {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

/**
 * 请求后端与指定角色对话（非流式，保留给普通 JSON 请求使用）。
 * 传入 sessionId 时进入服务端会话模式（会话状态以服务端为准，忽略 history）。
 * @param {{ characterId: string, message: string, history?: Array<{role: 'user'|'assistant', content: string}>, sessionId?: string, clientMessageId?: string }} payload
 * @returns {Promise<string>} 角色回复文本
 */
export async function sendChatMessage({ characterId, message, history = [], sessionId, clientMessageId }) {
  const data = { characterId, message, history };
  if (typeof sessionId === 'string' && sessionId) data.sessionId = sessionId;
  if (typeof clientMessageId === 'string' && clientMessageId) data.clientMessageId = clientMessageId;
  const payload = await request({
    url: '/chat',
    method: 'POST',
    data,
  });

  if (!payload || payload.success !== true) {
    throw new ApiError('回应没能送达，请稍后再试一次。', {
      code: 'INVALID_RESPONSE',
      retryable: true,
    });
  }
  if (typeof payload.reply !== 'string' || !payload.reply.trim()) {
    throw new ApiError('对方似乎走神了，没有说出话来。再试一次吧。', {
      code: 'EMPTY_REPLY',
      retryable: true,
    });
  }
  return payload.reply.trim();
}

/**
 * 以流式方式请求后端对话：使用 fetch + ReadableStream 读取 SSE，
 * 每收到一段模型增量就通过 onDelta 回调交给界面，实现真实的逐段显示。
 *
 * - 传入的 signal 被中止时，会取消 fetch 连接（后端随之取消上游模型请求），
 *   并以 name === 'AbortError' 的错误结束。
 * - 长时间收不到任何数据时按空闲超时处理，抛出 CLIENT_TIMEOUT。
 * - 后端不支持流式而返回普通 JSON 时，退化为一次性回调 onDelta。
 *
 * @param {{
 *   characterId: string,
 *   message: string,
 *   history?: Array<{role: 'user'|'assistant', content: string}>,
 *   sessionId?: string,
 *   clientMessageId?: string,
 *   signal?: AbortSignal,
 *   onDelta?: (text: string) => void,
 *   onStory?: (events: Array<object>) => void,
 *   onDone?: (payload: object) => void,
 * }} params
 * @returns {Promise<string>} 完整回复文本
 */
export async function streamChatMessage({
  characterId,
  message,
  history = [],
  sessionId,
  clientMessageId,
  signal,
  onDelta,
  onStory,
  onDone,
}) {
  const controller = new AbortController();
  let timedOut = false;
  let idleTimer = null;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  };

  const emitDelta = (text) => {
    if (typeof onDelta === 'function' && typeof text === 'string' && text) onDelta(text);
  };

  const emitDone = (payload) => {
    if (typeof onDone !== 'function' || !payload || typeof payload !== 'object') return;
    try {
      onDone(payload);
    } catch {
      // 回调异常不影响回复结果的返回
    }
  };

  const emitStory = (events) => {
    if (typeof onStory !== 'function' || !Array.isArray(events) || events.length === 0) return;
    try {
      onStory(events);
    } catch {
      // 回调异常不影响流式读取
    }
  };

  let reader = null;
  let readerCanceled = false;
  let readerReleased = false;
  let eofReached = false;
  let succeeded = false;

  const cancelReaderOnce = async () => {
    if (!reader || readerCanceled) return;
    readerCanceled = true;
    try {
      await reader.cancel();
    } catch {
      // 连接已断开时取消失败可忽略
    }
  };

  const releaseReaderLock = () => {
    if (!reader || readerReleased) return;
    readerReleased = true;
    try {
      reader.releaseLock();
    } catch {
      // 忽略释放锁失败
    }
  };

  const throwIfTimedOutOrAborted = () => {
    if (timedOut) throw timeoutError();
    if (controller.signal.aborted) throw abortError();
  };

  try {
    resetIdleTimer();

    let response;
    try {
      const body = { characterId, message, history, stream: true };
      if (typeof sessionId === 'string' && sessionId) body.sessionId = sessionId;
      if (typeof clientMessageId === 'string' && clientMessageId) body.clientMessageId = clientMessageId;
      response = await fetch(`${API_BASE_URL}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'X-Player-Id': getPlayerId(),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) throw timeoutError();
      if (controller.signal.aborted || error?.name === 'AbortError') throw abortError();
      throw new ApiError('连接不上服务，请确认后端已启动、网络正常。', {
        code: 'NETWORK_ERROR',
        retryable: true,
      });
    }

    resetIdleTimer();

    if (!response.ok) {
      let data = null;
      try {
        data = await response.json();
      } catch (error) {
        throwIfTimedOutOrAborted();
        if (error?.name === 'AbortError') throw abortError();
        data = null;
      }
      throw toApiError({ response: { status: response.status, data } });
    }

    const contentType = response.headers?.get?.('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      // 兼容旧后端：返回普通 JSON 时一次性显示完整回复
      let payload = null;
      try {
        payload = await response.json();
      } catch (error) {
        throwIfTimedOutOrAborted();
        if (error?.name === 'AbortError') throw abortError();
        payload = null;
      }
      if (!payload || payload.success !== true) {
        throw new ApiError('回应没能送达，请稍后再试一次。', {
          code: 'INVALID_RESPONSE',
          retryable: true,
        });
      }
      if (typeof payload.reply !== 'string' || !payload.reply.trim()) {
        throw new ApiError('对方似乎走神了，没有说出话来。再试一次吧。', {
          code: 'EMPTY_REPLY',
          retryable: true,
        });
      }
      const reply = payload.reply.trim();
      emitDelta(reply);
      emitDone(payload);
      succeeded = true;
      return reply;
    }

    if (!response.body || typeof response.body.getReader !== 'function') {
      throw new ApiError('当前浏览器不支持流式输出，请更换浏览器后再试。', {
        code: 'STREAM_UNSUPPORTED',
        retryable: false,
      });
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let finalReply = null;
    let donePayload = null;
    let doneReceived = false;
    let streamError = null;

    const parser = createSseParser(({ event, data }) => {
      // done / error 是终止事件，其后到达的事件不再处理
      if (doneReceived || streamError) return;

      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        return;
      }
      if (!payload || typeof payload !== 'object') return;

      if (event === 'delta') {
        if (typeof payload.text === 'string') emitDelta(payload.text);
      } else if (event === 'story') {
        // 剧情事件在 done 之前到达；旧前端可直接忽略未知事件
        emitStory(payload.events);
      } else if (event === 'done') {
        finalReply = typeof payload.reply === 'string' ? payload.reply.trim() : '';
        donePayload = payload;
        doneReceived = true;
      } else if (event === 'error') {
        const info = payload.error && typeof payload.error === 'object' ? payload.error : {};
        streamError = new ApiError(
          typeof info.message === 'string' && info.message.trim()
            ? info.message
            : FALLBACK_ERROR_MESSAGE,
          {
            code: typeof info.code === 'string' ? info.code : 'STREAM_ERROR',
            status: 0,
            retryable: info.retryable !== false,
          },
        );
      }
    });

    try {
      while (true) {
        if (!doneReceived) throwIfTimedOutOrAborted();
        const { value, done } = await reader.read();
        if (done) {
          eofReached = true;
          break;
        }
        resetIdleTimer();

        // 收到 done 后继续读取到 EOF，避免遗留未消费的响应体
        if (doneReceived) continue;

        parser.push(decoder.decode(value, { stream: true }));
        if (streamError) break;
      }

      if (!doneReceived) {
        parser.push(decoder.decode());
        parser.end();
      }
    } catch (error) {
      // done 已经到达说明完整回复已收到，排空阶段的中断不丢弃已完成的回复
      if (!doneReceived) {
        if (timedOut) throw timeoutError();
        if (controller.signal.aborted || error?.name === 'AbortError') throw abortError();
        throw new ApiError('回应在传输中断开了，请再试一次。', {
          code: 'STREAM_INTERRUPTED',
          retryable: true,
        });
      }
    }

    if (!doneReceived) {
      if (timedOut) throw timeoutError();
      if (controller.signal.aborted) throw abortError();
    }
    if (streamError) throw streamError;
    if (typeof finalReply !== 'string' || !finalReply) {
      throw new ApiError('回应在传输中断开了，请再试一次。', {
        code: 'STREAM_INTERRUPTED',
        retryable: true,
      });
    }
    emitDone(donePayload);
    succeeded = true;
    return finalReply;

  } finally {
    clearTimeout(idleTimer);
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onExternalAbort);
    }
    if (reader) {
      // 只有正常读到 EOF 且拿到有效 done 回复时才不取消；其余情况（出错、中止、协议不完整）只取消一次
      if (!succeeded || !eofReached) await cancelReaderOnce();
      releaseReaderLock();
    }
  }
}
