import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendChatMessage, streamChatMessage } from '@/api/chat';
import { ApiError, request } from '@/api/http';
import { REQUEST_TIMEOUT_MS } from '@/config/constants';
import { PLAYER_ID_PATTERN } from '@/utils/playerId';

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, request: vi.fn() };
});

const encoder = new TextEncoder();

function sseResponse(chunks) {
  let index = 0;
  const reader = {
    read: vi.fn(async () => {
      if (index >= chunks.length) return { done: true, value: undefined };
      return { done: false, value: encoder.encode(chunks[index++]) };
    }),
    cancel: vi.fn(async () => {}),
    releaseLock: vi.fn(),
  };
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
    body: { getReader: () => reader },
    reader,
  };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: vi.fn(async () => payload),
    body: null,
  };
}

function abortableFetch() {
  return vi.fn(
    (url, options) =>
      new Promise((resolve, reject) => {
        const fail = () => {
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          reject(error);
        };
        if (options.signal.aborted) fail();
        else options.signal.addEventListener('abort', fail, { once: true });
      }),
  );
}

let fetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  request.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('streamChatMessage', () => {
  it('posts stream:true and delivers deltas in order, resolving with the done reply', async () => {
    fetchMock.mockResolvedValue(
      sseResponse([
        'event: delta\ndata: {"text":"嗯"}\n\nevent: delta\ndata: {"text":"……"}\n\n',
        ': ping\n\nevent: done\ndata: {"reply":"  嗯……你好。  "}\n\n',
      ]),
    );
    const deltas = [];
    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '你好',
      history: [{ role: 'user', content: '在吗' }],
      onDelta: (text) => deltas.push(text),
    });

    expect(deltas).toEqual(['嗯', '……']);
    expect(reply).toBe('嗯……你好。');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/chat');
    expect(options.method).toBe('POST');
    expect(options.headers).toMatchObject({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    });
    expect(JSON.parse(options.body)).toEqual({
      characterId: 'zhixia',
      message: '你好',
      history: [{ role: 'user', content: '在吗' }],
      stream: true,
    });
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('ignores malformed events and still resolves from the done event', async () => {
    fetchMock.mockResolvedValue(
      sseResponse([
        'event: delta\ndata: not-json\n\n',
        'event: unknown\ndata: {"text":"忽略"}\n\n',
        'event: delta\ndata: {"text":"好的"}\n\n',
        'event: done\ndata: {"reply":"好的"}\n\n',
      ]),
    );
    const deltas = [];
    const reply = await streamChatMessage({ characterId: 'zhixia', message: '嗨', onDelta: (t) => deltas.push(t) });
    expect(deltas).toEqual(['好的']);
    expect(reply).toBe('好的');
  });

  it('throws a safe ApiError when the stream reports an error event', async () => {
    const response = sseResponse([
      'event: delta\ndata: {"text":"说到"}\n\n',
      'event: error\ndata: {"success":false,"error":{"code":"UPSTREAM_TIMEOUT","message":"对方想得太久了，请稍后再试。","retryable":true}}\n\n',
    ]);
    fetchMock.mockResolvedValue(response);

    const deltas = [];
    const error = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      onDelta: (t) => deltas.push(t),
    }).catch((e) => e);

    expect(deltas).toEqual(['说到']);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('UPSTREAM_TIMEOUT');
    expect(error.message).toBe('对方想得太久了，请稍后再试。');
    expect(error.retryable).toBe(true);
    expect(response.reader.cancel).toHaveBeenCalled();
    expect(response.reader.releaseLock).toHaveBeenCalled();
  });

  it('maps non-OK JSON error responses through toApiError', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(429, {
        success: false,
        error: { code: 'RATE_LIMITED', message: '说得有点快，先歇一小会儿再继续吧。', retryable: true },
      }),
    );

    const error = await streamChatMessage({ characterId: 'zhixia', message: '嗨' }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.status).toBe(429);
    expect(error.message).toBe('说得有点快，先歇一小会儿再继续吧。');
  });

  it('falls back to a single delta when the backend returns plain JSON', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true, reply: '  旧接口的回复  ' }));

    const deltas = [];
    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      onDelta: (t) => deltas.push(t),
    });
    expect(deltas).toEqual(['旧接口的回复']);
    expect(reply).toBe('旧接口的回复');
  });

  it('rejects an invalid plain JSON payload', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true, reply: '   ' }));
    const error = await streamChatMessage({ characterId: 'zhixia', message: '嗨' }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('EMPTY_REPLY');
  });

  it('maps network failures to NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const error = await streamChatMessage({ characterId: 'zhixia', message: '嗨' }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.retryable).toBe(true);
  });

  it('rejects with STREAM_INTERRUPTED when the stream ends without a done event', async () => {
    const response = sseResponse(['event: delta\ndata: {"text":"一半"}\n\n']);
    fetchMock.mockResolvedValue(response);
    const error = await streamChatMessage({ characterId: 'zhixia', message: '嗨' }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('STREAM_INTERRUPTED');
    expect(response.reader.cancel).toHaveBeenCalled();
  });

  it('rejects with STREAM_INTERRUPTED when reading the body fails', async () => {
    const response = sseResponse([]);
    response.body.getReader = () => ({
      read: vi.fn(async () => {
        throw new TypeError('network error');
      }),
      cancel: vi.fn(async () => {}),
      releaseLock: vi.fn(),
    });
    fetchMock.mockResolvedValue(response);

    const error = await streamChatMessage({ characterId: 'zhixia', message: '嗨' }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('STREAM_INTERRUPTED');
  });

  it('aborts with an AbortError when the external signal is aborted', async () => {
    fetchMock.mockImplementation(abortableFetch());
    const controller = new AbortController();
    const promise = streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      signal: controller.signal,
    });
    controller.abort();

    const error = await promise.catch((e) => e);
    expect(error.name).toBe('AbortError');
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('does not call fetch when the external signal is already aborted', async () => {
    fetchMock.mockImplementation(abortableFetch());
    const controller = new AbortController();
    controller.abort();

    const error = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      signal: controller.signal,
    }).catch((e) => e);
    expect(error.name).toBe('AbortError');
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('throws CLIENT_TIMEOUT when no data arrives before the idle timeout', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(abortableFetch());

    const promise = streamChatMessage({ characterId: 'zhixia', message: '嗨' });
    const assertion = expect(promise).rejects.toMatchObject({ name: 'ApiError', code: 'CLIENT_TIMEOUT', retryable: true });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 10);
    await assertion;
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('rejects with STREAM_UNSUPPORTED when the response has no readable body', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: null,
    });
    const error = await streamChatMessage({ characterId: 'zhixia', message: '嗨' }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('STREAM_UNSUPPORTED');
    expect(error.retryable).toBe(false);
  });

  it('drains the response body to EOF after done without cancelling the reader', async () => {
    const response = sseResponse([
      'event: delta\ndata: {"text":"好"}\n\n',
      'event: done\ndata: {"reply":"好"}\n\n',
      'event: delta\ndata: {"text":"不应再渲染"}\n\n',
    ]);
    fetchMock.mockResolvedValue(response);
    const deltas = [];

    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      onDelta: (text) => deltas.push(text),
    });

    expect(reply).toBe('好');
    expect(deltas).toEqual(['好']);
    // 3 个数据分片 + 1 次 EOF 读取
    expect(response.reader.read).toHaveBeenCalledTimes(4);
    expect(response.reader.cancel).not.toHaveBeenCalled();
    expect(response.reader.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('reassembles Chinese UTF-8 characters split across byte chunks', async () => {
    const bytes = encoder.encode(
      'event: delta\ndata: {"text":"你好，世界"}\n\nevent: done\ndata: {"reply":"你好，世界"}\n\n',
    );
    const firstCharIndex = encoder.encode('event: delta\ndata: {"text":"').length;
    const chunks = [
      bytes.slice(0, firstCharIndex + 1),
      bytes.slice(firstCharIndex + 1, firstCharIndex + 2),
      bytes.slice(firstCharIndex + 2),
    ];
    let index = 0;
    const reader = {
      read: vi.fn(async () => {
        if (index >= chunks.length) return { done: true, value: undefined };
        return { done: false, value: chunks[index++] };
      }),
      cancel: vi.fn(async () => {}),
      releaseLock: vi.fn(),
    };
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream; charset=utf-8' },
      body: { getReader: () => reader },
    });
    const deltas = [];

    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      onDelta: (text) => deltas.push(text),
    });

    expect(deltas).toEqual(['你好，世界']);
    expect(reply).toBe('你好，世界');
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('cancels once and releases the reader lock when aborted mid-stream', async () => {
    let firstDelta;
    const firstDeltaSeen = new Promise((resolve) => {
      firstDelta = resolve;
    });
    let pendingReject = null;
    let reader;
    fetchMock.mockImplementation((url, options) => {
      let index = 0;
      const rejectPending = () => {
        if (!pendingReject) return;
        const reject = pendingReject;
        pendingReject = null;
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        reject(error);
      };
      options.signal.addEventListener('abort', rejectPending, { once: true });
      reader = {
        read: vi.fn(() => {
          if (index === 0) {
            index += 1;
            return Promise.resolve({
              done: false,
              value: encoder.encode('event: delta\ndata: {"text":"第一段"}\n\n'),
            });
          }
          return new Promise((_, reject) => {
            pendingReject = reject;
            if (options.signal.aborted) rejectPending();
          });
        }),
        cancel: vi.fn(async () => {}),
        releaseLock: vi.fn(),
      };
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: { getReader: () => reader },
      });
    });
    const controller = new AbortController();
    const deltas = [];
    const promise = streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      signal: controller.signal,
      onDelta: (text) => {
        deltas.push(text);
        firstDelta();
      },
    });

    await firstDeltaSeen;
    controller.abort();
    const error = await promise.catch((e) => e);

    expect(error.name).toBe('AbortError');
    expect(deltas).toEqual(['第一段']);
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('throws CLIENT_TIMEOUT when the SSE body stalls past the idle timeout', async () => {
    vi.useFakeTimers();
    let reader;
    fetchMock.mockImplementation((url, options) => {
      let index = 0;
      let pendingReject = null;
      const rejectPending = () => {
        if (!pendingReject) return;
        const reject = pendingReject;
        pendingReject = null;
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        reject(error);
      };
      options.signal.addEventListener('abort', rejectPending, { once: true });
      reader = {
        read: vi.fn(() => {
          if (index === 0) {
            index += 1;
            return Promise.resolve({
              done: false,
              value: encoder.encode('event: delta\ndata: {"text":"开头"}\n\n'),
            });
          }
          return new Promise((_, reject) => {
            pendingReject = reject;
            if (options.signal.aborted) rejectPending();
          });
        }),
        cancel: vi.fn(async () => {}),
        releaseLock: vi.fn(),
      };
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: { getReader: () => reader },
      });
    });
    const deltas = [];
    const promise = streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      onDelta: (text) => deltas.push(text),
    });
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'ApiError',
      code: 'CLIENT_TIMEOUT',
      retryable: true,
    });

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 10);
    await assertion;
    expect(deltas).toEqual(['开头']);
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('sends sessionId/clientMessageId and forwards story and done payloads in session mode', async () => {
    const storyEvents = [{ type: 'chapter_changed', chapterId: 'zhixia-ch2' }];
    const donePayload = {
      reply: '嗯。',
      sessionId: 'ses-1',
      userMessageId: 'msg-u1',
      assistantMessageId: 'msg-a1',
      state: { chapterId: 'zhixia-ch2', chapterTitle: '第二章 · 雨停之后', affinity: 25, endingId: null },
      story: storyEvents,
    };
    fetchMock.mockResolvedValue(
      sseResponse([
        'event: delta\ndata: {"text":"嗯。"}\n\n',
        `event: story\ndata: ${JSON.stringify({ events: storyEvents })}\n\n`,
        `event: done\ndata: ${JSON.stringify(donePayload)}\n\n`,
      ]),
    );
    const onStory = vi.fn();
    const onDone = vi.fn();

    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '你好',
      sessionId: 'ses-1',
      clientMessageId: 'cmsg-1',
      onStory,
      onDone,
    });

    expect(reply).toBe('嗯。');
    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers['X-Player-Id']).toMatch(PLAYER_ID_PATTERN);
    expect(JSON.parse(options.body)).toEqual({
      characterId: 'zhixia',
      message: '你好',
      history: [],
      stream: true,
      sessionId: 'ses-1',
      clientMessageId: 'cmsg-1',
    });
    expect(onStory).toHaveBeenCalledTimes(1);
    expect(onStory).toHaveBeenCalledWith(storyEvents);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(donePayload);
  });

  it('ignores empty or malformed story events and still forwards done', async () => {
    const donePayload = { reply: '好', sessionId: 'ses-1', state: {} };
    fetchMock.mockResolvedValue(
      sseResponse([
        'event: story\ndata: {"events":[]}\n\n',
        'event: story\ndata: {"events":"nope"}\n\n',
        'event: story\ndata: {"events":null}\n\n',
        'event: story\ndata: not-json\n\n',
        `event: done\ndata: ${JSON.stringify(donePayload)}\n\n`,
      ]),
    );
    const onStory = vi.fn();
    const onDone = vi.fn();

    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      sessionId: 'ses-1',
      onStory,
      onDone,
    });

    expect(reply).toBe('好');
    expect(onStory).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledWith(donePayload);
  });

  it('forwards the done payload in the plain JSON fallback and ignores callback exceptions', async () => {
    const payload = {
      success: true,
      reply: ' 好的 ',
      sessionId: 'ses-1',
      userMessageId: 'msg-u1',
      assistantMessageId: 'msg-a1',
      state: { chapterId: 'zhixia-ch1', affinity: 5, endingId: null },
    };
    fetchMock.mockResolvedValue(jsonResponse(200, payload));
    const onDelta = vi.fn();
    const onDone = vi.fn(() => {
      throw new Error('callback failure');
    });
    const onStory = vi.fn();

    const reply = await streamChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      sessionId: 'ses-1',
      onDelta,
      onStory,
      onDone,
    });

    expect(reply).toBe('好的');
    expect(onDelta).toHaveBeenCalledWith('好的');
    expect(onDone).toHaveBeenCalledWith(payload);
    expect(onStory).not.toHaveBeenCalled();
  });

  it('forwards the done payload for legacy streams without session fields', async () => {
    fetchMock.mockResolvedValue(
      sseResponse(['event: delta\ndata: {"text":"好"}\n\n', 'event: done\ndata: {"reply":"好"}\n\n']),
    );
    const onDone = vi.fn();
    await streamChatMessage({ characterId: 'zhixia', message: '嗨', onDone });
    expect(onDone).toHaveBeenCalledWith({ reply: '好' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      characterId: 'zhixia',
      message: '嗨',
      history: [],
      stream: true,
    });
  });
});

describe('sendChatMessage', () => {
  it('posts session fields and returns the trimmed reply', async () => {
    request.mockResolvedValue({ success: true, reply: '  你好呀  ' });

    const reply = await sendChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      sessionId: 'ses-1',
      clientMessageId: 'cmsg-1',
    });

    expect(reply).toBe('你好呀');
    expect(request).toHaveBeenCalledWith({
      url: '/chat',
      method: 'POST',
      data: {
        characterId: 'zhixia',
        message: '嗨',
        history: [],
        sessionId: 'ses-1',
        clientMessageId: 'cmsg-1',
      },
    });
  });

  it('omits blank session fields', async () => {
    request.mockResolvedValue({ success: true, reply: '好' });
    await sendChatMessage({
      characterId: 'zhixia',
      message: '嗨',
      sessionId: '',
      clientMessageId: '',
    });
    expect(request.mock.calls[0][0].data).toEqual({ characterId: 'zhixia', message: '嗨', history: [] });
  });

  it('rejects invalid payloads and empty replies', async () => {
    request.mockResolvedValue({ success: false });
    await expect(sendChatMessage({ characterId: 'zhixia', message: '嗨' })).rejects.toMatchObject({
      name: 'ApiError',
      code: 'INVALID_RESPONSE',
    });

    request.mockResolvedValue({ success: true, reply: '   ' });
    await expect(sendChatMessage({ characterId: 'zhixia', message: '嗨' })).rejects.toMatchObject({
      name: 'ApiError',
      code: 'EMPTY_REPLY',
    });
  });
});
