import { describe, expect, it } from 'vitest';
import {
  chapterOf,
  coreTraitsOf,
  countRealMessages,
  enterLabelOf,
  historyNoteOf,
} from '@/utils/characterSelect';

describe('chapterOf', () => {
  it('pads zero-based index to a two-digit chapter number', () => {
    expect(chapterOf(0)).toBe('01');
    expect(chapterOf(2)).toBe('03');
    expect(chapterOf(11)).toBe('12');
  });

  it('falls back to chapter 01 for invalid index', () => {
    expect(chapterOf(-1)).toBe('01');
    expect(chapterOf(undefined)).toBe('01');
    expect(chapterOf('1')).toBe('01');
  });
});

describe('coreTraitsOf', () => {
  it('returns at most two non-empty traits, trimmed', () => {
    expect(coreTraitsOf({ personality: [' 温柔细腻 ', '善于倾听', '外柔内刚'] })).toEqual([
      '温柔细腻',
      '善于倾听',
    ]);
  });

  it('ignores blank or non-string entries', () => {
    expect(coreTraitsOf({ personality: ['', '   ', null, '理性冷静'] })).toEqual(['理性冷静']);
    expect(coreTraitsOf({})).toEqual([]);
    expect(coreTraitsOf(null)).toEqual([]);
  });
});

describe('countRealMessages', () => {
  it('excludes greeting messages', () => {
    const conversation = {
      messages: [
        { id: 'g', isGreeting: true, content: '你好' },
        { id: 'u1', content: '在吗' },
        { id: 'a1', content: '我在' },
      ],
    };
    expect(countRealMessages(conversation)).toBe(2);
  });

  it('returns 0 for missing or malformed conversations', () => {
    expect(countRealMessages(null)).toBe(0);
    expect(countRealMessages({})).toBe(0);
    expect(countRealMessages({ messages: [] })).toBe(0);
  });
});

describe('enterLabelOf', () => {
  it('shows entering state while navigating', () => {
    expect(enterLabelOf({ selecting: true, started: false })).toBe('正在进入…');
    expect(enterLabelOf({ selecting: true, started: true })).toBe('正在进入…');
  });

  it('distinguishes a fresh start from continuing a story', () => {
    expect(enterLabelOf({ selecting: false, started: false })).toBe('开始相遇');
    expect(enterLabelOf({ selecting: false, started: true })).toBe('继续故事');
    expect(enterLabelOf()).toBe('开始相遇');
  });
});

describe('historyNoteOf', () => {
  it('returns an empty note when there are no real messages', () => {
    expect(historyNoteOf(null)).toBe('');
    expect(historyNoteOf({ messages: [{ isGreeting: true }] })).toBe('');
  });

  it('summarizes message count and relative time', () => {
    const conversation = {
      messages: [{ id: 'u1' }, { id: 'a1' }, { id: 'u2' }],
      lastActiveTime: Date.now() - 5 * 60 * 1000,
    };
    expect(historyNoteOf(conversation)).toBe('已留下 3 条回响 · 5 分钟前');
  });

  it('omits time when lastActiveTime is missing', () => {
    expect(historyNoteOf({ messages: [{ id: 'u1' }] })).toBe('已留下 1 条回响');
  });
});
