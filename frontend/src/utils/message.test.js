import { describe, expect, it } from 'vitest';
import {
  formatDateTime,
  formatTime,
  parseMessageContent,
  parseStreamingContent,
  relativeTime,
  truncate,
} from '@/utils/message';

describe('parseStreamingContent', () => {
  it('returns an empty list for empty or non-string content', () => {
    expect(parseStreamingContent('')).toEqual([]);
    expect(parseStreamingContent(null)).toEqual([]);
    expect(parseStreamingContent(undefined)).toEqual([]);
  });

  it('styles closed bracketed actions and keeps unclosed brackets as plain text', () => {
    expect(parseStreamingContent('（轻轻笑了笑）你来啦。\n(尚未闭合')).toEqual([
      { type: 'action', text: '（轻轻笑了笑）' },
      { type: 'text', text: '你来啦。' },
      { type: 'break' },
      { type: 'text', text: '(尚未闭合' },
    ]);
  });

  it('matches the full parser for line breaks and actions', () => {
    const content = '第一行\n\n（动作）第二行\r\n第三行';
    expect(parseStreamingContent(content)).toEqual(parseMessageContent(content));
    expect(parseStreamingContent(content).map((segment) => segment.type)).toEqual([
      'text',
      'break',
      'break',
      'action',
      'text',
      'break',
      'text',
    ]);
  });

  it('matches the full parser for multiline actions and nested brackets', () => {
    const samples = [
      '（轻轻\n笑了笑）你好',
      '（a（b）c）',
      '（a(b)c）',
      'pre (half\nwidth) post',
      '未闭合（动作',
      '普通文本没有括号',
      '（笑）😀\n🇨🇳',
    ];
    samples.forEach((sample) => {
      expect(parseStreamingContent(sample)).toEqual(parseMessageContent(sample));
    });
  });

  it('renders long streaming text quickly', () => {
    const content = '（微笑）这是很长的流式回复，包含中文、English 与 emoji 😀。\n'.repeat(1500);
    const start = performance.now();
    const segments = parseStreamingContent(content);
    const elapsed = performance.now() - start;
    expect(segments.length).toBeGreaterThan(3000);
    expect(elapsed).toBeLessThan(500);
  });
});

describe('parseMessageContent', () => {
  it('returns an empty list for empty or non-string content', () => {
    expect(parseMessageContent('')).toEqual([]);
    expect(parseMessageContent(null)).toEqual([]);
    expect(parseMessageContent(undefined)).toEqual([]);
    expect(parseMessageContent(123)).toEqual([]);
  });

  it('keeps plain dialogue as a single text segment', () => {
    expect(parseMessageContent('今天过得怎么样？')).toEqual([{ type: 'text', text: '今天过得怎么样？' }]);
  });

  it('marks full-width bracketed actions separately', () => {
    expect(parseMessageContent('（轻轻笑了笑）你来啦。')).toEqual([
      { type: 'action', text: '（轻轻笑了笑）' },
      { type: 'text', text: '你来啦。' },
    ]);
  });

  it('supports half-width brackets and trailing actions', () => {
    expect(parseMessageContent('(sighs) fine. (smiles)')).toEqual([
      { type: 'action', text: '(sighs)' },
      { type: 'text', text: ' fine. ' },
      { type: 'action', text: '(smiles)' },
    ]);
  });

  it('splits lines into break segments', () => {
    expect(parseMessageContent('第一行\n第二行\r\n第三行')).toEqual([
      { type: 'text', text: '第一行' },
      { type: 'break' },
      { type: 'text', text: '第二行' },
      { type: 'break' },
      { type: 'text', text: '第三行' },
    ]);
  });

  it('keeps empty lines as consecutive breaks', () => {
    expect(parseMessageContent('a\n\nb')).toEqual([
      { type: 'text', text: 'a' },
      { type: 'break' },
      { type: 'break' },
      { type: 'text', text: 'b' },
    ]);
  });

  it('collapses newlines inside an action into spaces', () => {
    expect(parseMessageContent('（低头\n想了想）嗯。')).toEqual([
      { type: 'action', text: '（低头 想了想）' },
      { type: 'text', text: '嗯。' },
    ]);
  });

  it('treats unmatched brackets as plain text', () => {
    expect(parseMessageContent('你好（未闭合')).toEqual([{ type: 'text', text: '你好（未闭合' }]);
    expect(parseMessageContent('）反过来（也一样）')).toEqual([
      { type: 'text', text: '）反过来' },
      { type: 'action', text: '（也一样）' },
    ]);
  });
});

describe('formatTime / formatDateTime', () => {
  const timestamp = new Date(2026, 0, 5, 9, 7, 30).getTime();

  it('pads hours and minutes', () => {
    expect(formatTime(timestamp)).toBe('09:07');
    expect(formatDateTime(timestamp)).toBe('2026-01-05 09:07');
  });

  it('returns an empty string for invalid timestamps', () => {
    expect(formatTime('not-a-date')).toBe('');
    expect(formatDateTime(undefined)).toBe('');
  });
});

describe('relativeTime', () => {
  const now = new Date(2026, 5, 15, 12, 0, 0).getTime();

  it('returns an empty string for non-finite input', () => {
    expect(relativeTime(null, now)).toBe('');
    expect(relativeTime(undefined, now)).toBe('');
    expect(relativeTime(Number.NaN, now)).toBe('');
  });

  it('describes recent moments', () => {
    expect(relativeTime(now - 20 * 1000, now)).toBe('刚刚');
    expect(relativeTime(now + 5000, now)).toBe('刚刚');
    expect(relativeTime(now - 5 * 60 * 1000, now)).toBe('5 分钟前');
    expect(relativeTime(now - 59 * 60 * 1000, now)).toBe('59 分钟前');
  });

  it('describes earlier today and yesterday with a clock time', () => {
    expect(relativeTime(new Date(2026, 5, 15, 9, 5).getTime(), now)).toBe('今天 09:05');
    expect(relativeTime(new Date(2026, 5, 14, 23, 30).getTime(), now)).toBe('昨天 23:30');
  });

  it('falls back to month/day or full date for older moments', () => {
    expect(relativeTime(new Date(2026, 2, 2, 18, 0).getTime(), now)).toBe('3月2日');
    expect(relativeTime(new Date(2025, 11, 31, 8, 0).getTime(), now)).toBe('2025年12月31日');
  });
});

describe('truncate', () => {
  it('returns short text untouched and collapses whitespace', () => {
    expect(truncate('  你好   世界  ', 20)).toBe('你好 世界');
    expect(truncate('短句', 40)).toBe('短句');
  });

  it('cuts long text to the maximum length including the ellipsis', () => {
    const result = truncate('a'.repeat(50), 10);
    expect(result).toBe(`${'a'.repeat(9)}…`);
    expect(result.length).toBe(10);
  });

  it('returns an empty string for non-string input', () => {
    expect(truncate(null)).toBe('');
    expect(truncate(42)).toBe('');
  });
});
