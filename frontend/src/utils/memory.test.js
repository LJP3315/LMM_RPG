import { describe, expect, it } from 'vitest';
import {
  clearMemoryView,
  groupFactsByCategory,
  hasMemoryContent,
  normalizeMemoryView,
  removeFactFromMemory,
} from '@/utils/memory';

const fact = (overrides = {}) => ({
  id: 'mem_1',
  category: 'identity',
  key: '称呼',
  value: '阿林',
  detail: '',
  confidence: 0.9,
  updatedAt: '2026-12-21T10:20:00.000Z',
  sourceMessageIds: ['msg_1'],
  ...overrides,
});

describe('normalizeMemoryView', () => {
  it('keeps a well-formed view and defaults missing fields', () => {
    const view = normalizeMemoryView({
      summary: '较早的经过',
      facts: [fact()],
      lastExtractedAt: '2026-12-21T10:20:00.000Z',
      turnsSinceExtraction: 2,
      limits: { maxFacts: 40, promptBudgetChars: 800 },
    });
    expect(view).toEqual({
      summary: '较早的经过',
      facts: [fact()],
      lastExtractedAt: '2026-12-21T10:20:00.000Z',
      turnsSinceExtraction: 2,
      limits: { maxFacts: 40, promptBudgetChars: 800 },
    });
  });

  it('drops invalid facts and sanitizes non-object responses', () => {
    const view = normalizeMemoryView({
      summary: 123,
      facts: [fact(), null, { id: '' }, { id: 'mem_2', category: 'goal', key: '目标', value: '考研' }, 'x'],
      turnsSinceExtraction: -3,
    });
    expect(view.summary).toBe('');
    expect(view.facts.map((item) => item.id)).toEqual(['mem_1', 'mem_2']);
    expect(view.turnsSinceExtraction).toBe(0);
    expect(view.lastExtractedAt).toBe(null);
    expect(view.limits).toBe(null);

    expect(normalizeMemoryView(null)).toEqual({
      summary: '',
      facts: [],
      lastExtractedAt: null,
      turnsSinceExtraction: 0,
      limits: null,
    });
    expect(normalizeMemoryView('oops').facts).toEqual([]);
    expect(normalizeMemoryView({ turnsSinceExtraction: 2.9 }).turnsSinceExtraction).toBe(2);
  });
});

describe('groupFactsByCategory', () => {
  it('orders known categories, hides empty groups and appends unknown categories', () => {
    const groups = groupFactsByCategory([
      fact({ id: 'mem_p', category: 'preference', key: '天气', value: '雨天' }),
      fact({ id: 'mem_i', category: 'identity', key: '称呼', value: '阿林' }),
      fact({ id: 'mem_x', category: 'mystery', key: '其它', value: '内容' }),
      fact({ id: 'mem_b', category: 'boundary', key: '雷区', value: '别提考试' }),
      fact({ id: 'mem_i2', category: 'identity', key: '专业', value: '计算机' }),
    ]);
    expect(groups.map((group) => group.category)).toEqual([
      'boundary',
      'identity',
      'preference',
      'mystery',
    ]);
    expect(groups.map((group) => group.label)).toEqual(['边界', '身份', '喜好', '记忆']);
    expect(groups.find((group) => group.category === 'identity').facts.map((item) => item.key)).toEqual([
      '称呼',
      '专业',
    ]);
  });

  it('handles empty and malformed input', () => {
    expect(groupFactsByCategory([])).toEqual([]);
    expect(groupFactsByCategory(null)).toEqual([]);
    expect(groupFactsByCategory([null, undefined, 'x'])).toEqual([]);
    expect(groupFactsByCategory([fact({ category: '' })])).toEqual([
      { category: 'other', label: '记忆', facts: [fact({ category: '' })] },
    ]);
  });
});

describe('memory mutations and content check', () => {
  it('detects whether there is content to show or clear', () => {
    expect(hasMemoryContent(null)).toBe(false);
    expect(hasMemoryContent({ summary: '', facts: [] })).toBe(false);
    expect(hasMemoryContent({ summary: '   ', facts: [] })).toBe(false);
    expect(hasMemoryContent({ summary: '经过', facts: [] })).toBe(true);
    expect(hasMemoryContent({ summary: '', facts: [fact()] })).toBe(true);
  });

  it('removes a fact locally without mutating the original', () => {
    const original = { summary: 's', facts: [fact({ id: 'mem_1' }), fact({ id: 'mem_2' })] };
    const next = removeFactFromMemory(original, 'mem_1');
    expect(next.facts.map((item) => item.id)).toEqual(['mem_2']);
    expect(original.facts).toHaveLength(2);
    expect(removeFactFromMemory(original, 'missing').facts).toHaveLength(2);
    expect(removeFactFromMemory(null, 'mem_1')).toBe(null);
  });

  it('clears summary and facts while keeping metadata', () => {
    const original = {
      summary: '经过',
      facts: [fact()],
      lastExtractedAt: '2026-12-21T10:20:00.000Z',
      turnsSinceExtraction: 1,
      limits: { maxFacts: 40 },
    };
    const next = clearMemoryView(original);
    expect(next).toEqual({
      summary: '',
      facts: [],
      lastExtractedAt: '2026-12-21T10:20:00.000Z',
      turnsSinceExtraction: 1,
      limits: { maxFacts: 40 },
    });
    expect(original.facts).toHaveLength(1);
    expect(clearMemoryView(null)).toBe(null);
  });
});
