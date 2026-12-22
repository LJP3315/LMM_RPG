import { describe, expect, it } from 'vitest';
import {
  AFFINITY_BANDS,
  FACT_CATEGORY_LABELS,
  FACT_CATEGORY_ORDER,
  SESSION_STATUS_LABELS,
  STORY_CARD_META,
  STORY_LOG_LIMIT,
  STORY_METADATA,
  STORY_LOG_TYPE_LABELS,
  affinityBandOf,
  chapterOf,
  chapterTitleOf,
  effectLabel,
  effectsOf,
  endingOf,
  endingPositionOf,
  endingTitleOf,
  factCategoryLabel,
  mergeStoryCardsIntoMessages,
  normalizeStoryCard,
  normalizeStoryType,
  questOf,
  questTitleOf,
  sessionStatusLabel,
  storyLogTypeLabel,
  storyTypeMeta,
} from '@/config/story';

describe('story metadata titles', () => {
  it('resolves chapter titles for each character', () => {
    expect(chapterTitleOf('zhixia', 'zhixia-ch1')).toBe('第一章 · 雨季来信');
    expect(chapterTitleOf('baiye', 'baiye-ch2')).toBe('第二章 · 天亮之前');
    expect(chapterTitleOf('natsume', 'natsume-ch1')).toBe('第一章 · 周末逃跑计划');
  });

  it('falls back to the chapterId for unknown chapters and returns empty for falsy ids', () => {
    expect(chapterTitleOf('zhixia', 'zhixia-ch9')).toBe('zhixia-ch9');
    expect(chapterTitleOf('unknown', 'some-chapter')).toBe('some-chapter');
    expect(chapterTitleOf('zhixia', '')).toBe('');
    expect(chapterTitleOf('zhixia', null)).toBe('');
  });

  it('resolves quest titles with a 未知任务 fallback', () => {
    expect(questTitleOf('zhixia', 'zhixia.quest.letter')).toBe('未寄出的信');
    expect(questTitleOf('baiye', 'baiye.quest.bug')).toBe('最后一行报错');
    expect(questTitleOf('natsume', 'natsume.quest.weekend')).toBe('周末出走计划');
    expect(questTitleOf('zhixia', 'missing')).toBe('未知任务');
    expect(questTitleOf('zhixia', '')).toBe('');
  });

  it('resolves ending titles and returns null for unknown or missing ids', () => {
    expect(endingTitleOf('zhixia', 'zhixia.ending.rain_clear')).toBe('雨停之后');
    expect(endingTitleOf('zhixia', 'zhixia.ending.unsent_letter')).toBe('未寄出的信');
    expect(endingTitleOf('baiye', 'baiye.ending.null_pointer')).toBe('空指针');
    expect(endingTitleOf('natsume', 'natsume.ending.next_time')).toBe('下次一定');
    expect(endingTitleOf('zhixia', 'missing')).toBe(null);
    expect(endingTitleOf('zhixia', '')).toBe(null);
    expect(endingTitleOf('zhixia', null)).toBe(null);
  });
});

describe('affinityBandOf', () => {
  it('maps every band boundary to the expected label', () => {
    expect(AFFINITY_BANDS.map((band) => band.label)).toEqual([
      '陌生',
      '有些熟悉',
      '亲近',
      '信任',
      '很重要的人',
    ]);
    expect(affinityBandOf(0)).toBe('陌生');
    expect(affinityBandOf(19)).toBe('陌生');
    expect(affinityBandOf(20)).toBe('有些熟悉');
    expect(affinityBandOf(39)).toBe('有些熟悉');
    expect(affinityBandOf(40)).toBe('亲近');
    expect(affinityBandOf(59)).toBe('亲近');
    expect(affinityBandOf(60)).toBe('信任');
    expect(affinityBandOf(79)).toBe('信任');
    expect(affinityBandOf(80)).toBe('很重要的人');
    expect(affinityBandOf(100)).toBe('很重要的人');
  });

  it('truncates decimals and clamps out-of-range values', () => {
    expect(affinityBandOf(19.9)).toBe('陌生');
    expect(affinityBandOf(20.7)).toBe('有些熟悉');
    expect(affinityBandOf(-10)).toBe('陌生');
    expect(affinityBandOf(150)).toBe('很重要的人');
  });

  it('treats non-finite input as 0', () => {
    expect(affinityBandOf(Number.NaN)).toBe('陌生');
    expect(affinityBandOf(undefined)).toBe('陌生');
    expect(affinityBandOf(null)).toBe('陌生');
    expect(affinityBandOf('80')).toBe('陌生');
    expect(affinityBandOf(Number.POSITIVE_INFINITY)).toBe('陌生');
  });
});

describe('label helpers', () => {
  it('maps session statuses with an active fallback', () => {
    expect(sessionStatusLabel('active')).toBe(SESSION_STATUS_LABELS.active);
    expect(sessionStatusLabel('ended')).toBe('已结束');
    expect(sessionStatusLabel('archived')).toBe('已归档');
    expect(sessionStatusLabel('unknown')).toBe('进行中');
    expect(sessionStatusLabel(undefined)).toBe('进行中');
  });

  it('maps fact categories with a 记忆 fallback', () => {
    for (const category of Object.keys(FACT_CATEGORY_LABELS)) {
      expect(factCategoryLabel(category)).toBe(FACT_CATEGORY_LABELS[category]);
    }
    expect(factCategoryLabel('other')).toBe('记忆');
    expect(factCategoryLabel(undefined)).toBe('记忆');
  });

  it('orders fact categories consistently with the backend', () => {
    expect(FACT_CATEGORY_ORDER).toEqual([
      'boundary',
      'identity',
      'event',
      'relationship',
      'goal',
      'preference',
    ]);
    expect([...FACT_CATEGORY_ORDER].sort()).toEqual(Object.keys(FACT_CATEGORY_LABELS).sort());
  });
});

describe('chapter / quest / ending detail helpers', () => {
  it('returns chapter metadata with an id fallback and null for empty ids', () => {
    expect(chapterOf('zhixia', 'zhixia-ch2')).toEqual({
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    });
    expect(chapterOf('zhixia', 'missing')).toEqual({ id: 'missing', title: 'missing', summary: '' });
    expect(chapterOf('unknown', 'some-chapter')).toEqual({
      id: 'some-chapter',
      title: 'some-chapter',
      summary: '',
    });
    expect(chapterOf('zhixia', '')).toBe(null);
    expect(chapterOf('zhixia', null)).toBe(null);
  });

  it('returns quest metadata with an 未知任务 fallback', () => {
    expect(questOf('zhixia', 'zhixia.quest.letter')).toEqual({
      id: 'zhixia.quest.letter',
      chapterId: 'zhixia-ch1',
      title: '未寄出的信',
      description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
    });
    expect(questOf('zhixia', 'missing')).toEqual({ id: 'missing', title: '未知任务', description: '' });
    expect(questOf('zhixia', '')).toBe(null);
    expect(questOf('zhixia', null)).toBe(null);
  });

  it('returns ending metadata and 1-based positions, null when unknown', () => {
    expect(endingOf('zhixia', 'zhixia.ending.rain_clear')).toEqual({
      id: 'zhixia.ending.rain_clear',
      title: '雨停之后',
    });
    expect(endingOf('zhixia', 'missing')).toBe(null);
    expect(endingOf('zhixia', '')).toBe(null);
    expect(endingPositionOf('zhixia', 'zhixia.ending.rain_clear')).toEqual({ index: 1, total: 2 });
    expect(endingPositionOf('zhixia', 'zhixia.ending.unsent_letter')).toEqual({ index: 2, total: 2 });
    expect(endingPositionOf('natsume', 'natsume.ending.next_time')).toEqual({ index: 2, total: 2 });
    expect(endingPositionOf('zhixia', 'missing')).toBe(null);
    expect(endingPositionOf('unknown', 'zhixia.ending.rain_clear')).toBe(null);
    expect(endingPositionOf('zhixia', '')).toBe(null);
  });

  it('uses 她 for 白夜 and never masculine pronouns for female characters in display copy', () => {
    const textsOf = (characterId) => {
      const walk = (value, out = []) => {
        if (typeof value === 'string') out.push(value);
        else if (Array.isArray(value)) value.forEach((item) => walk(item, out));
        else if (value && typeof value === 'object') {
          Object.entries(value).forEach(([key, child]) => {
            if (key === 'id' || key === 'chapterId') return;
            walk(child, out);
          });
        }
        return out;
      };
      return walk(STORY_METADATA[characterId]);
    };

    expect(questOf('baiye', 'baiye.quest.bug').description).toBe(
      '陪白夜一起找出那个卡了三天的 bug，也让她愿意停下来歇一会儿。',
    );
    for (const characterId of ['zhixia', 'baiye']) {
      for (const text of textsOf(characterId)) {
        expect(text).not.toMatch(/(?<!其)他(?![们人])/u);
      }
    }
    expect(textsOf('baiye').some((text) => text.includes('她'))).toBe(true);
    for (const text of textsOf('natsume')) {
      expect(text).not.toContain('她');
    }
  });
});

describe('story card helpers', () => {
  it('exposes card metadata for every log type and normalizes aliases', () => {
    expect(STORY_LOG_LIMIT).toBe(50);
    expect(Object.keys(STORY_CARD_META).sort()).toEqual(Object.keys(STORY_LOG_TYPE_LABELS).sort());
    expect(normalizeStoryType('chapter')).toBe('chapter_advance');
    expect(normalizeStoryType('quest_start')).toBe('quest_start');
    expect(normalizeStoryType('unknown')).toBe('event');
    expect(normalizeStoryType(null)).toBe('event');
    expect(normalizeStoryType(42)).toBe('event');

    expect(storyTypeMeta('event')).toEqual({ label: '剧情', icon: 'sparkles' });
    expect(storyTypeMeta('quest_start')).toEqual({ label: '新任务', icon: 'flag' });
    expect(storyTypeMeta('quest_complete')).toEqual({ label: '任务完成', icon: 'trophy' });
    expect(storyTypeMeta('chapter')).toEqual({ label: '章节', icon: 'book' });
    expect(storyTypeMeta('ending')).toEqual({ label: '结局', icon: 'heart' });
    expect(storyTypeMeta('weird')).toEqual({ label: '剧情', icon: 'sparkles' });

    expect(storyLogTypeLabel('event')).toBe('事件');
    expect(storyLogTypeLabel('chapter')).toBe('章节推进');
    expect(storyLogTypeLabel('unknown')).toBe('事件');
    expect(storyLogTypeLabel(null)).toBe('记录');
  });

  it('formats every effect type with fallbacks', () => {
    expect(effectLabel({ type: 'affinity', delta: 5 })).toBe('好感 +5');
    expect(effectLabel({ type: 'affinity', delta: -3 })).toBe('好感 -3');
    expect(effectLabel({ type: 'affinity', delta: 0 })).toBe('好感 +0');
    expect(effectLabel({ type: 'affinity', delta: 'x' })).toBe('好感 +0');
    expect(effectLabel({ type: 'quest_start', title: '未寄出的信' })).toBe('开启任务：未寄出的信');
    expect(effectLabel({ type: 'quest_start' })).toBe('开启任务');
    expect(effectLabel({ type: 'quest_complete', title: '未寄出的信' })).toBe('完成任务：未寄出的信');
    expect(effectLabel({ type: 'quest_complete' })).toBe('完成任务');
    expect(effectLabel({ type: 'chapter_advance', title: '第二章 · 雨停之后' })).toBe(
      '进入新章节：第二章 · 雨停之后',
    );
    expect(effectLabel({ type: 'chapter_advance' })).toBe('进入新章节');
    expect(effectLabel({ type: 'ending', title: '雨停之后' })).toBe('抵达结局：雨停之后');
    expect(effectLabel({ type: 'ending' })).toBe('抵达结局');
    expect(effectLabel({ type: 'custom', title: '自定义' })).toBe('自定义');
    expect(effectLabel({ type: 'custom' })).toBe('');
    expect(effectLabel(null)).toBe('');
    expect(effectLabel('affinity')).toBe('');
  });

  it('filters non-object effects', () => {
    expect(effectsOf({ effects: [{ type: 'affinity', delta: 1 }, null, 'x', 2] })).toEqual([
      { type: 'affinity', delta: 1 },
    ]);
    expect(effectsOf({ effects: 'nope' })).toEqual([]);
    expect(effectsOf(null)).toEqual([]);
  });

  it('normalizes log entries and SSE events into cards', () => {
    const card = normalizeStoryCard({
      id: 'log-1',
      type: 'chapter',
      refId: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      text: '雨快停了。',
      messageId: 'msg-a1',
      at: '2026-12-21T08:05:00.000Z',
      effects: [{ type: 'chapter_advance', title: '第二章 · 雨停之后' }],
    });
    expect(card).toEqual({
      id: 'log-1',
      type: 'chapter_advance',
      rawType: 'chapter',
      refId: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      text: '雨快停了。',
      effects: [{ type: 'chapter_advance', title: '第二章 · 雨停之后' }],
      messageId: 'msg-a1',
      at: '2026-12-21T08:05:00.000Z',
    });

    const live = normalizeStoryCard(
      { type: 'quest_start', refId: 'zhixia.quest.letter', title: '未寄出的信', text: '新任务' },
      { messageId: 'a-live', at: '2026-12-21T08:06:00.000Z', index: 2 },
    );
    expect(live).toEqual({
      id: 'story-a-live-2-quest_start',
      type: 'quest_start',
      rawType: 'quest_start',
      refId: 'zhixia.quest.letter',
      title: '未寄出的信',
      text: '新任务',
      effects: [],
      messageId: 'a-live',
      at: '2026-12-21T08:06:00.000Z',
    });

    const fallback = normalizeStoryCard(null);
    expect(fallback).toMatchObject({
      id: 'story-live-0-event',
      type: 'event',
      rawType: 'event',
      refId: null,
      title: '',
      text: '',
      effects: [],
      messageId: null,
      at: null,
    });
    const overrides = normalizeStoryCard(
      { id: 'x', type: 'event', messageId: 'm1', at: 't1' },
      { messageId: null, at: null },
    );
    expect(overrides.messageId).toBe(null);
    expect(overrides.at).toBe(null);
  });
});

describe('mergeStoryCardsIntoMessages', () => {
  const messages = [
    { id: 'g1', role: 'assistant', content: '问候' },
    { id: 'u1', role: 'user', content: '你好' },
    { id: 'a1', role: 'assistant', content: '回复一' },
    { id: 'a2', role: 'assistant', content: '回复二' },
  ];

  it('inserts cards after their matching assistant message in log order', () => {
    const log = [
      { id: 's1', type: 'quest_start', messageId: 'a1', title: '新任务' },
      { id: 's2', type: 'event', messageId: 'a1', title: '事件' },
      { id: 's3', type: 'ending', messageId: 'a2', title: '结局' },
    ];
    const timeline = mergeStoryCardsIntoMessages(messages, log);
    expect(timeline.map((item) => (item.kind === 'message' ? `m:${item.message.id}` : `s:${item.card.id}`))).toEqual([
      'm:g1',
      'm:u1',
      'm:a1',
      's:s1',
      's:s2',
      'm:a2',
      's:s3',
    ]);
    expect(timeline[0].key).toBe('message-g1');
    expect(timeline[3].key).toBe('story-s1');
  });

  it('only attaches cards to assistant messages, never user messages', () => {
    const log = [{ id: 's1', type: 'event', messageId: 'u1', title: '事件' }];
    const timeline = mergeStoryCardsIntoMessages(messages, log);
    expect(timeline.map((item) => (item.kind === 'message' ? `m:${item.message.id}` : `s:${item.card.id}`))).toEqual([
      'm:g1',
      'm:u1',
      'm:a1',
      'm:a2',
      's:s1',
    ]);
  });

  it('appends unmatched cards at the end by default and skips them when includeUnmatched is false', () => {
    const log = [
      { id: 's-old', type: 'event', messageId: 'missing', title: '旧事件' },
      { id: 's-live', type: 'quest_complete', title: '无 messageId' },
    ];
    const withUnmatched = mergeStoryCardsIntoMessages(messages, log);
    expect(withUnmatched.slice(-2).map((item) => item.card.id)).toEqual(['s-old', 's-live']);

    const withoutUnmatched = mergeStoryCardsIntoMessages(messages, log, { includeUnmatched: false });
    expect(withoutUnmatched).toHaveLength(messages.length);
    expect(withoutUnmatched.every((item) => item.kind === 'message')).toBe(true);
  });

  it('handles empty or malformed inputs', () => {
    expect(mergeStoryCardsIntoMessages(null, null)).toEqual([]);
    const timeline = mergeStoryCardsIntoMessages(messages, 'nope');
    expect(timeline).toHaveLength(messages.length);
    expect(mergeStoryCardsIntoMessages([], [{ type: 'event' }])).toEqual([
      expect.objectContaining({ kind: 'story' }),
    ]);
  });
});
