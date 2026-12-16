import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  STREAM_DISPLAY_DEFAULTS,
  StreamDisplayQueue,
  splitGraphemes,
} from '@/utils/streamDisplayQueue';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

afterEach(() => {
  vi.useRealTimers();
});

function createQueue(options = {}) {
  const chunks = [];
  const queue = new StreamDisplayQueue({
    ...options,
    onDisplay: (displayedText, chunk) => {
      chunks.push({ displayedText, chunk });
      if (options.onDisplay) options.onDisplay(displayedText, chunk);
    },
  });
  return { queue, chunks };
}

describe('splitGraphemes', () => {
  it('returns an empty list for empty or non-string input', () => {
    expect(splitGraphemes('')).toEqual([]);
    expect(splitGraphemes(null)).toEqual([]);
    expect(splitGraphemes(undefined)).toEqual([]);
  });

  it('keeps Chinese, line breaks, emoji, flags and combining marks intact', () => {
    expect(splitGraphemes('你好\n😀👨‍👩‍👧‍👦\n🇨🇳👍🏽é')).toEqual([
      '你',
      '好',
      '\n',
      '😀',
      '👨‍👩‍👧‍👦',
      '\n',
      '🇨🇳',
      '👍🏽',
      'é',
    ]);
  });
});

describe('StreamDisplayQueue', () => {
  it('reveals one grapheme cluster every 30ms by default', async () => {
    expect(STREAM_DISPLAY_DEFAULTS.intervalMs).toBe(30);
    expect(STREAM_DISPLAY_DEFAULTS.initialMinStep).toBe(1);
    expect(STREAM_DISPLAY_DEFAULTS.initialMaxStep).toBe(1);

    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    const delta = '一二三四五六七八九十';
    queue.append(delta);

    expect(queue.receivedText).toBe(delta);
    expect(queue.displayedText).toBe('');
    expect(queue.pendingText).toBe(delta);
    expect(queue.pendingCount).toBe(10);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一');
    expect(chunks.at(-1)).toEqual({ displayedText: '一', chunk: '一' });

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一二');
    expect(chunks.at(-1).chunk).toBe('二');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一二三');
    expect(chunks.at(-1).chunk).toBe('三');
    expect(queue.pendingText).toBe('四五六七八九十');

    const finishPromise = queue.finish();
    expect(queue.isActive).toBe(false);
    expect(queue.displayedText).toBe('一二三');
    expect(queue.pendingText).toBe('四五六七八九十');
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(30);
    expect(queue.displayedText).toBe('一二三四');
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(30 * 6);
    await expect(finishPromise).resolves.toBe(delta);
    expect(queue.displayedText).toBe(delta);
    expect(queue.pendingText).toBe('');
    expect(queue.pendingCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await expect(queue.finish()).resolves.toBe(delta);
  });

  it('handles multiple deltas arriving at uneven intervals without dropping content', () => {
    vi.useFakeTimers();
    const { queue } = createQueue();

    queue.append('第一句。');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('第');

    vi.advanceTimersByTime(100);
    expect(queue.displayedText).toBe('第一句。');
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);

    queue.append('第二');
    vi.advanceTimersByTime(29);
    expect(queue.displayedText).toBe('第一句。');
    vi.advanceTimersByTime(1);
    expect(queue.displayedText).toBe('第一句。第');
    expect(queue.pendingText).toBe('二');

    queue.append('句');
    expect(queue.receivedText).toBe('第一句。第二句');
    expect(queue.displayedText).toBe('第一句。第');
    expect(queue.pendingText).toBe('二句');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('第一句。第二');
    expect(queue.pendingText).toBe('句');
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('第一句。第二句');
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('merges graphemes split across delta boundaries (surrogates, ZWJ, flags, combining marks)', () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    const reply = '你\n😀👨‍👩‍👧‍👦🇨🇳é';

    queue.append('你');
    queue.append('\n');
    queue.append('\uD83D');
    queue.append('\uDE00');
    queue.append('👨‍');
    queue.append('👩‍👧‍👦');
    queue.append('🇨');
    queue.append('🇳');
    queue.append('e');
    queue.append('́');

    expect(queue.receivedText).toBe(reply);
    expect(queue.pendingText).toBe(reply);
    expect(queue.displayedText).toBe('');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你\n');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你\n😀');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你\n😀👨‍👩‍👧‍👦');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你\n😀👨‍👩‍👧‍👦🇨🇳');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe(reply);
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);

    expect(chunks.map((item) => item.chunk)).toEqual([
      '你',
      '\n',
      '😀',
      '👨‍👩‍👧‍👦',
      '🇨🇳',
      'é',
    ]);
    expect(chunks.some((item) => LONE_SURROGATE.test(item.chunk))).toBe(false);
  });

  it('pauses briefly after commas and longer after sentence-ending punctuation', () => {
    vi.useFakeTimers();
    const { queue } = createQueue();
    queue.append('你好，世界。再见');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好，');

    // 逗号后额外停顿 90ms，下一次 tick 在 30 + 90 = 120ms 后
    vi.advanceTimersByTime(60);
    expect(queue.displayedText).toBe('你好，');
    vi.advanceTimersByTime(59);
    expect(queue.displayedText).toBe('你好，');
    vi.advanceTimersByTime(1);
    expect(queue.displayedText).toBe('你好，世');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好，世界');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好，世界。');

    // 句号后额外停顿 180ms，下一次 tick 在 30 + 180 = 210ms 后
    vi.advanceTimersByTime(120);
    expect(queue.displayedText).toBe('你好，世界。');
    vi.advanceTimersByTime(89);
    expect(queue.displayedText).toBe('你好，世界。');
    vi.advanceTimersByTime(1);
    expect(queue.displayedText).toBe('你好，世界。再');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好，世界。再见');
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('skips punctuation pauses while catching up on a backlog', () => {
    vi.useFakeTimers();
    const { queue } = createQueue({ softLimit: 1, accelerationWindow: 100 });
    queue.append(`字。${'字'.repeat(10)}`);

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('字。');
    expect(vi.getTimerCount()).toBe(1);

    // 仍有大量积压时进入加速模式，句号后不再额外停顿
    vi.advanceTimersByTime(30);
    expect(queue.displayedText.length).toBeGreaterThan(2);
  });

  it('accelerates automatically when the queue is backlogged', () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    const delta = '字'.repeat(400);
    queue.append(delta);
    expect(queue.pendingCount).toBe(400);

    vi.advanceTimersByTime(30);
    const firstStep = splitGraphemes(chunks[0].chunk).length;
    expect(firstStep).toBeGreaterThan(2);
    expect(firstStep).toBeGreaterThanOrEqual(20);

    let ticks = 1;
    while (queue.pendingText && ticks < 300) {
      vi.advanceTimersByTime(30);
      ticks += 1;
    }
    expect(queue.displayedText).toBe(delta);
    expect(queue.pendingText).toBe('');
    // 按逐字 30ms 的初始节奏需要 400 个 tick；加速后应明显更少
    expect(ticks).toBeLessThan(60);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('caps each tick at maxStep for very large backlogs', () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    const delta = '字'.repeat(20000);
    queue.append(delta);

    vi.advanceTimersByTime(30);
    expect(splitGraphemes(chunks[0].chunk).length).toBe(STREAM_DISPLAY_DEFAULTS.maxStep);
    expect(queue.displayedText.length).toBe(STREAM_DISPLAY_DEFAULTS.maxStep);

    queue.flush();
    expect(queue.displayedText).toBe(delta);
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('finish() stops accepting deltas but keeps typing remaining text until drained', async () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    const delta = '一二三四五六七八九';
    queue.append(delta);
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一');
    expect(vi.getTimerCount()).toBe(1);

    let settled = false;
    const finishPromise = queue.finish().then((text) => {
      settled = true;
      return text;
    });
    expect(queue.isActive).toBe(false);
    expect(queue.displayedText).toBe('一');
    expect(queue.pendingText).toBe('二三四五六七八九');
    expect(settled).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    queue.append('不应再接收');
    expect(queue.receivedText).toBe(delta);

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一二');
    expect(settled).toBe(false);

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一二三');
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(30 * 6);
    await expect(finishPromise).resolves.toBe(delta);
    expect(settled).toBe(true);
    expect(queue.displayedText).toBe(delta);
    expect(queue.pendingText).toBe('');
    expect(queue.pendingCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(chunks.at(-1)).toEqual({ displayedText: delta, chunk: '九' });

    const callsBefore = chunks.length;
    vi.advanceTimersByTime(1000);
    expect(chunks.length).toBe(callsBefore);
    await expect(queue.finish()).resolves.toBe(delta);
    expect(vi.getTimerCount()).toBe(0);

    const { queue: emptyQueue } = createQueue();
    await expect(emptyQueue.finish()).resolves.toBe('');
  });

  it('flush() reveals everything immediately and clears the timer (skip / scene switch)', async () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    queue.append('一二三四五');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一');

    const finishPromise = queue.finish();
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一二');
    expect(vi.getTimerCount()).toBe(1);

    expect(queue.flush()).toBe('一二三四五');
    await expect(finishPromise).resolves.toBe('一二三四五');
    expect(queue.displayedText).toBe('一二三四五');
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
    expect(chunks.at(-1)).toEqual({ displayedText: '一二三四五', chunk: '三四五' });

    const callsBefore = chunks.length;
    vi.advanceTimersByTime(1000);
    expect(chunks.length).toBe(callsBefore);
  });

  it('stop() keeps only displayed content, discards pending text and cleans up timers', () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    queue.append('第一句。第二句');
    vi.advanceTimersByTime(60);
    expect(queue.displayedText).toBe('第一');
    expect(queue.pendingText).toBe('句。第二句');
    expect(vi.getTimerCount()).toBe(1);

    expect(queue.stop()).toBe('第一');
    expect(queue.displayedText).toBe('第一');
    expect(queue.pendingText).toBe('');
    expect(queue.pendingCount).toBe(0);
    expect(queue.receivedText).toBe('第一句。第二句');
    expect(vi.getTimerCount()).toBe(0);
    expect(queue.isActive).toBe(false);

    const callsBefore = chunks.length;
    queue.append('停止后不应再展示');
    vi.advanceTimersByTime(1000);
    expect(queue.displayedText).toBe('第一');
    expect(chunks.length).toBe(callsBefore);
    expect(queue.stop()).toBe('第一');

    const { queue: earlyStop } = createQueue();
    earlyStop.append('尚未展示');
    expect(earlyStop.stop()).toBe('');
    expect(earlyStop.displayedText).toBe('');
    expect(earlyStop.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop() during post-done typing resolves finish() with only displayed text', async () => {
    vi.useFakeTimers();
    const { queue } = createQueue();
    queue.append('一二三四五');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一');

    const finishPromise = queue.finish();
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('一二');

    expect(queue.stop()).toBe('一二');
    await expect(finishPromise).resolves.toBe('一二');
    expect(queue.displayedText).toBe('一二');
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(queue.displayedText).toBe('一二');
  });

  it('dispose() clears timers, pending content and callback references', async () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    queue.append('你好世界');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你');
    expect(vi.getTimerCount()).toBe(1);

    queue.dispose();
    expect(queue.isActive).toBe(false);
    expect(queue.onDisplay).toBe(null);
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);

    const callsBefore = chunks.length;
    vi.advanceTimersByTime(1000);
    queue.append('忽略');
    queue.resume();
    queue.flush();
    queue.finish();
    queue.stop();
    expect(chunks.length).toBe(callsBefore);
    expect(queue.receivedText).toBe('你好世界');
    expect(queue.displayedText).toBe('你');
    expect(vi.getTimerCount()).toBe(0);

    const { queue: finishingQueue } = createQueue();
    finishingQueue.append('你好');
    const finishPromise = finishingQueue.finish();
    finishingQueue.dispose();
    await expect(finishPromise).resolves.toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pause() suspends scheduling and resume() continues without losing queued text', async () => {
    vi.useFakeTimers();
    const { queue } = createQueue();
    queue.append('第一段');
    expect(vi.getTimerCount()).toBe(1);

    queue.pause();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(queue.displayedText).toBe('');

    queue.append('第二段');
    expect(queue.receivedText).toBe('第一段第二段');
    expect(queue.pendingText).toBe('第一段第二段');
    expect(vi.getTimerCount()).toBe(0);

    queue.resume();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('第');

    const finishPromise = queue.finish();
    expect(queue.displayedText).toBe('第');
    await vi.advanceTimersByTimeAsync(30 * 5);
    await expect(finishPromise).resolves.toBe('第一段第二段');
    expect(queue.displayedText).toBe('第一段第二段');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pause() during post-done typing clears the timer and resume() finishes the reveal', async () => {
    vi.useFakeTimers();
    const { queue } = createQueue();
    queue.append('甲乙');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('甲');

    const finishPromise = queue.finish();
    expect(vi.getTimerCount()).toBe(1);

    queue.pause();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(queue.displayedText).toBe('甲');

    queue.resume();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30);
    await expect(finishPromise).resolves.toBe('甲乙');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps scheduling when the onDisplay callback throws', () => {
    vi.useFakeTimers();
    const onDisplay = vi.fn(() => {
      throw new Error('render failed');
    });
    const queue = new StreamDisplayQueue({ onDisplay });
    queue.append('你好世界');

    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好世');
    vi.advanceTimersByTime(30);
    expect(queue.displayedText).toBe('你好世界');
    expect(onDisplay).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps displayed + pending equal to received under arbitrary chunking', () => {
    vi.useFakeTimers();
    const { queue } = createQueue();
    const source =
      '（微笑）你好，世界！\n😀👨‍👩‍👧‍👦\n🇨🇳👍🏽é café\n第二行 (test)';
    let seed = 20261216;
    const next = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };

    let offset = 0;
    while (offset < source.length) {
      const size = 1 + (next() % 3);
      queue.append(source.slice(offset, offset + size));
      offset += size;
      expect(queue.receivedText).toBe(source.slice(0, offset));
      expect(queue.displayedText + queue.pendingText).toBe(queue.receivedText);
    }

    expect(queue.receivedText).toBe(source);
    let guard = 0;
    while (queue.pendingText && guard < 500) {
      vi.advanceTimersByTime(30);
      expect(queue.displayedText + queue.pendingText).toBe(queue.receivedText);
      expect(queue.displayedText).not.toMatch(LONE_SURROGATE);
      guard += 1;
    }
    expect(queue.displayedText).toBe(source);
    expect(queue.pendingText).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('processes long text efficiently', () => {
    vi.useFakeTimers();
    const { queue, chunks } = createQueue();
    const content = '（微笑）这是很长的流式回复，包含中文、English 与 emoji 😀。\n'.repeat(600);
    const cpuStart = process.cpuUsage();

    queue.append(content);
    expect(queue.receivedText).toBe(content);

    let guard = 0;
    while (queue.pendingText && guard < 2000) {
      vi.advanceTimersByTime(30);
      guard += 1;
    }
    const cpu = process.cpuUsage(cpuStart);
    const cpuMs = (cpu.user + cpu.system) / 1000;

    expect(queue.displayedText).toBe(content);
    expect(queue.pendingText).toBe('');
    expect(chunks.every((item) => item.chunk.length > 0)).toBe(true);
    expect(chunks.at(-1).displayedText).toBe(content);
    // 加速调度应远少于逐字素簇 tick 的数量，且实际处理耗时应远低于 1 秒
    expect(chunks.length).toBeLessThan(500);
    expect(cpuMs).toBeLessThan(1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
