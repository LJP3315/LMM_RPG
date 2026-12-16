import { describe, expect, it, vi } from 'vitest';
import { createSseParser } from '@/api/sse';

describe('createSseParser', () => {
  it('parses named events incrementally across arbitrary chunk boundaries', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push('event: delta\ndata: {"text":"你');
    expect(onEvent).not.toHaveBeenCalled();

    parser.push('好"}\n\nevent: delta\ndata: {"text":"呀"}\n\n');
    expect(onEvent.mock.calls).toEqual([
      [{ event: 'delta', data: '{"text":"你好"}' }],
      [{ event: 'delta', data: '{"text":"呀"}' }],
    ]);
  });

  it('defaults the event name to message and splits across chunks', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push('data: hello');
    parser.push(' world\n\n');
    expect(onEvent).toHaveBeenCalledWith({ event: 'message', data: 'hello world' });
  });

  it('ignores comment lines used as heartbeats', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push(': ping\n\n: ping\n\nevent: done\ndata: {"reply":"好"}\n\n');
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith({ event: 'done', data: '{"reply":"好"}' });
  });

  it('supports CRLF line endings and strips at most one leading space after the colon', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push('event: delta\r\ndata:  two spaces\r\n\r\n');
    expect(onEvent).toHaveBeenCalledWith({ event: 'delta', data: ' two spaces' });
  });

  it('joins multiple data lines with newlines and resets the event name after dispatch', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push('event: delta\ndata: line1\ndata: line2\n\ndata: plain\n\n');
    expect(onEvent.mock.calls).toEqual([
      [{ event: 'delta', data: 'line1\nline2' }],
      [{ event: 'message', data: 'plain' }],
    ]);
  });

  it('does not dispatch events without data and ignores unknown fields', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push('event: delta\n\nid: 1\nretry: 1000\n\n');
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('flushes a trailing line and pending event on end()', () => {
    const onEvent = vi.fn();
    const parser = createSseParser(onEvent);

    parser.push('event: delta\ndata: {"text":"尾"}\n\n');
    expect(onEvent).toHaveBeenCalledTimes(1);

    parser.push('event: done\ndata: {"reply":"好"}');
    expect(onEvent).toHaveBeenCalledTimes(1);

    parser.end();
    expect(onEvent.mock.calls).toEqual([
      [{ event: 'delta', data: '{"text":"尾"}' }],
      [{ event: 'done', data: '{"reply":"好"}' }],
    ]);
  });
});
