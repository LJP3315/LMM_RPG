import { describe, expect, it } from 'vitest';
import {
  AFFINITY_BANDS,
  FACT_CATEGORY_LABELS,
  FACT_CATEGORY_ORDER,
  SESSION_STATUS_LABELS,
  affinityBandOf,
  chapterTitleOf,
  endingTitleOf,
  factCategoryLabel,
  questTitleOf,
  sessionStatusLabel,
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
