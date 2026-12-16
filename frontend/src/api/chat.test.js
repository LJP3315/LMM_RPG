import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { streamChatMessage } from '@/api/chat';
import { ApiError } from '@/api/http';
import { REQUEST_TIMEOUT_MS } from '@/config/constants';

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
});
