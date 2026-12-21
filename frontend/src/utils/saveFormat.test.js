import { describe, expect, it } from 'vitest';
import {
  buildDefaultSaveName,
  describeImportSave,
  formatMonthDayTime,
  toTimestamp,
} from '@/utils/saveFormat';

describe('formatMonthDayTime', () => {
  it('formats local time as MM-DD HH:mm with zero padding', () => {
    expect(formatMonthDayTime(new Date(2026, 0, 5, 9, 7))).toBe('01-05 09:07');
    expect(formatMonthDayTime(new Date(2026, 11, 21, 22, 45).getTime())).toBe('12-21 22:45');
  });

  it('returns an empty string for invalid input', () => {
    expect(formatMonthDayTime('not-a-date')).toBe('');
    expect(formatMonthDayTime(Number.NaN)).toBe('');
  });
});

describe('buildDefaultSaveName', () => {
  const now = new Date(2026, 11, 21, 22, 5).getTime();

  it('joins character, chapter and time', () => {
    expect(buildDefaultSaveName({ characterName: '林知夏', chapterTitle: '第一章 · 雨季来信', now })).toBe(
      '林知夏 · 第一章 · 雨季来信 · 12-21 22:05',
    );
  });

  it('adds the ending title only when the session ended', () => {
    expect(
      buildDefaultSaveName({
        characterName: '林知夏',
        chapterTitle: '第二章 · 雨停之后',
        endingTitle: '雨停之后',
        ended: true,
        now,
      }),
    ).toBe('林知夏 · 第二章 · 雨停之后 · 结局 · 雨停之后 · 12-21 22:05');

    expect(
      buildDefaultSaveName({
        characterName: '林知夏',
        chapterTitle: '第二章 · 雨停之后',
        endingTitle: '雨停之后',
        ended: false,
        now,
      }),
    ).toBe('林知夏 · 第二章 · 雨停之后 · 12-21 22:05');
  });

  it('skips missing or blank parts and still includes the time', () => {
    expect(buildDefaultSaveName({ now })).toBe('12-21 22:05');
    expect(buildDefaultSaveName({ characterName: '  ', chapterTitle: '  ', now })).toBe('12-21 22:05');
    expect(buildDefaultSaveName({ characterName: ' 白夜 ', now })).toBe('白夜 · 12-21 22:05');
  });
});

describe('describeImportSave', () => {
  it('extracts summary fields from a save document', () => {
    const info = describeImportSave({
      name: ' 雨夜存档 ',
      characterId: 'zhixia',
      snapshot: {
        messages: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '嗯' }],
        story: { endingId: 'zhixia.ending.rain_clear' },
      },
    });
    expect(info).toEqual({
      name: '雨夜存档',
      characterId: 'zhixia',
      messageCount: 2,
      hasEnding: true,
    });
  });

  it('falls back safely for missing or malformed fields', () => {
    expect(describeImportSave(null)).toEqual({
      name: '未命名存档',
      characterId: '',
      messageCount: 0,
      hasEnding: false,
    });
    expect(describeImportSave({ name: '   ', snapshot: { messages: 'oops', story: { endingId: '  ' } } })).toEqual({
      name: '未命名存档',
      characterId: '',
      messageCount: 0,
      hasEnding: false,
    });
  });
});

describe('toTimestamp', () => {
  it('accepts finite numbers and parseable strings', () => {
    expect(toTimestamp(1700000000000)).toBe(1700000000000);
    expect(toTimestamp('2026-12-21T10:00:00.000Z')).toBe(Date.parse('2026-12-21T10:00:00.000Z'));
  });

  it('returns null for invalid values', () => {
    expect(toTimestamp('')).toBe(null);
    expect(toTimestamp('not-a-date')).toBe(null);
    expect(toTimestamp(Number.POSITIVE_INFINITY)).toBe(null);
    expect(toTimestamp(null)).toBe(null);
    expect(toTimestamp(undefined)).toBe(null);
    expect(toTimestamp({})).toBe(null);
  });
});
