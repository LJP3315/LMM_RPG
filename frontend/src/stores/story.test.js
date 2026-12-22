import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { getSessionStory } from '@/api/sessions';
import { useStoryStore } from '@/stores/story';

vi.mock('@/api/sessions', () => ({ getSessionStory: vi.fn() }));

function makeSession(overrides = {}) {
  const { story, ...rest } = overrides;
  return {
    id: 'ses-zhixia',
    characterId: 'zhixia',
    story: {
      chapterId: 'zhixia-ch1',
      affinity: 0,
      activeQuestId: null,
      completedQuestIds: [],
      endingId: null,
      totalUserTurns: 0,
      ...story,
    },
    currentChapter: { id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '第一章梗概' },
    activeQuest: null,
    ending: null,
    ...rest,
  };
}

function makeLogEntry(index, overrides = {}) {
  return {
    id: `log-${index}`,
    type: 'event',
    refId: null,
    title: `事件 ${index}`,
    text: `内容 ${index}`,
    messageId: `msg-${index}`,
    at: '2026-12-21T08:00:00.000Z',
    effects: [],
    ...overrides,
  };
}

function setupStore() {
  setActivePinia(createPinia());
  return useStoryStore();
}

beforeEach(() => {
  getSessionStory.mockReset();
});

describe('hydrateFromSession', () => {
  it('builds an entry from the decorated session and raw story state', () => {
    const store = setupStore();
    const entry = store.hydrateFromSession(
      makeSession({
        story: {
          chapterId: 'zhixia-ch1',
          affinity: 15,
          activeQuestId: 'zhixia.quest.letter',
          completedQuestIds: ['zhixia.quest.letter'],
          endingId: null,
          totalUserTurns: 3,
          log: [makeLogEntry(1)],
        },
        currentChapter: { id: 'zhixia-ch1', title: '服务端章节名', summary: '服务端梗概' },
        activeQuest: {
          id: 'zhixia.quest.letter',
          title: '服务端任务名',
          description: '服务端任务描述',
        },
      }),
    );

    expect(entry).toMatchObject({
      characterId: 'zhixia',
      state: {
        chapterId: 'zhixia-ch1',
        affinity: 15,
        affinityBand: '陌生',
        activeQuestId: 'zhixia.quest.letter',
        completedQuestIds: ['zhixia.quest.letter'],
        endingId: null,
        totalUserTurns: 3,
      },
      chapter: { id: 'zhixia-ch1', title: '服务端章节名', summary: '服务端梗概' },
      quest: {
        id: 'zhixia.quest.letter',
        title: '服务端任务名',
        description: '服务端任务描述',
      },
      completedQuests: [{ id: 'zhixia.quest.letter', title: '未寄出的信' }],
      ending: null,
      endingVisible: false,
      cards: [],
      loading: false,
      error: '',
    });
    expect(entry.log).toHaveLength(1);
    expect(entry.log[0]).toMatchObject({ id: 'log-1', type: 'event', messageId: 'msg-1' });
    expect(store.entryOf('ses-zhixia')).toEqual(entry);
    expect(store.entryOf('missing')).toBe(null);
    expect(store.entryOf('')).toBe(null);
  });

  it('prefers the server chapter/quest fields and falls back to metadata', () => {
    const store = setupStore();
    const fromServer = store.hydrateFromSession(
      makeSession({
        story: { activeQuestId: 'zhixia.quest.letter' },
      }),
    );
    expect(fromServer.quest).toEqual({
      id: 'zhixia.quest.letter',
      title: '未寄出的信',
      description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
    });
    expect(fromServer.chapter).toEqual({
      id: 'zhixia-ch1',
      title: '第一章 · 雨季来信',
      summary: '第一章梗概',
    });

    const fallback = store.hydrateFromSession({
      id: 'ses-raw',
      characterId: 'zhixia',
      story: {},
    });
    expect(fallback.state).toMatchObject({
      chapterId: 'zhixia-ch1',
      affinity: 0,
      affinityBand: '陌生',
      activeQuestId: null,
      completedQuestIds: [],
      endingId: null,
      totalUserTurns: 0,
    });
    expect(fallback.chapter).toEqual({
      id: 'zhixia-ch1',
      title: '第一章 · 雨季来信',
      summary: '雨天，图书馆。知夏总在雨天来，似乎和一封没有寄出的信有关。',
    });
    expect(fallback.quest).toBe(null);
  });

  it('hydrates an ended session with its epilogue', () => {
    const store = setupStore();
    const entry = store.hydrateFromSession(
      makeSession({
        status: 'ended',
        story: {
          chapterId: 'zhixia-ch2',
          affinity: 88,
          completedQuestIds: ['zhixia.quest.letter'],
          endingId: 'zhixia.ending.rain_clear',
          totalUserTurns: 12,
        },
        currentChapter: { id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '第二章梗概' },
        ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      }),
    );

    expect(entry.ending).toEqual({ id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' });
    expect(entry.endingVisible).toBe(true);
    expect(entry.state.affinityBand).toBe('很重要的人');
    expect(entry.chapter).toEqual({ id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '第二章梗概' });
  });

  it('uses metadata titles when the ending decoration is missing or mismatched', () => {
    const store = setupStore();
    const entry = store.hydrateFromSession(
      makeSession({
        story: { endingId: 'zhixia.ending.unsent_letter' },
        ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '错的' },
      }),
    );
    expect(entry.ending).toEqual({ id: 'zhixia.ending.unsent_letter', title: '未寄出的信', epilogue: '' });
    expect(entry.endingVisible).toBe(true);
  });

  it('clamps affinity, filters malformed ids, caps the log and ignores invalid sessions', () => {
    const store = setupStore();
    const high = store.hydrateFromSession(
      makeSession({
        story: {
          affinity: 150,
          affinityBand: '自定义',
          completedQuestIds: ['zhixia.quest.letter', 3, null, 'zhixia.quest.letter'],
          totalUserTurns: -4,
        },
      }),
    );
    expect(high.state.affinity).toBe(100);
    expect(high.state.affinityBand).toBe('自定义');
    expect(high.state.completedQuestIds).toEqual(['zhixia.quest.letter', 'zhixia.quest.letter']);
    expect(high.completedQuests).toEqual([{ id: 'zhixia.quest.letter', title: '未寄出的信' }]);
    expect(high.state.totalUserTurns).toBe(0);

    const low = store.hydrateFromSession(makeSession({ story: { affinity: -20 } }));
    expect(low.state.affinity).toBe(0);
    expect(low.state.affinityBand).toBe('陌生');

    const log = Array.from({ length: 60 }, (_, index) => makeLogEntry(index));
    const capped = store.hydrateFromSession(makeSession({ story: { log } }));
    expect(capped.log).toHaveLength(50);
    expect(capped.log[0].id).toBe('log-10');
    expect(capped.log[49].id).toBe('log-59');

    expect(store.hydrateFromSession(null)).toBe(null);
    expect(store.hydrateFromSession({})).toBe(null);
    expect(store.hydrateFromSession({ id: '' })).toBe(null);
  });
});

describe('applyStoryData', () => {
  it('applies GET /sessions/:id/story data', () => {
    const store = setupStore();
    store.hydrateFromSession(makeSession({ id: 'ses-zhixia' }));
    const entry = store.applyStoryData('ses-zhixia', {
      state: {
        chapterId: 'zhixia-ch2',
        affinity: 64,
        affinityBand: '信任',
        activeQuestId: 'zhixia.quest.letter',
        completedQuestIds: ['zhixia.quest.letter'],
        endingId: 'zhixia.ending.rain_clear',
        totalUserTurns: 9,
      },
      chapter: { id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '服务端第二章梗概' },
      quest: { id: 'zhixia.quest.letter', title: '未寄出的信', description: '服务端任务描述' },
      completedQuests: [{ id: 'zhixia.quest.letter', title: '未寄出的信' }],
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      log: [makeLogEntry(1, { type: 'ending', refId: 'zhixia.ending.rain_clear' })],
    });

    expect(entry).toMatchObject({
      characterId: 'zhixia',
      state: {
        chapterId: 'zhixia-ch2',
        affinity: 64,
        affinityBand: '信任',
        activeQuestId: 'zhixia.quest.letter',
        endingId: 'zhixia.ending.rain_clear',
        totalUserTurns: 9,
      },
      chapter: { id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '服务端第二章梗概' },
      quest: {
        id: 'zhixia.quest.letter',
        title: '未寄出的信',
        description: '服务端任务描述',
      },
      completedQuests: [{ id: 'zhixia.quest.letter', title: '未寄出的信' }],
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      endingVisible: true,
      cards: [],
      loading: false,
      error: '',
    });
    expect(entry.log).toHaveLength(1);
    expect(entry.log[0].type).toBe('ending');
  });

  it('keeps existing epilogue when the response has no ending payload and derives metadata', () => {
    const store = setupStore();
    store.hydrateFromSession(
      makeSession({
        story: { chapterId: 'zhixia-ch2', endingId: 'zhixia.ending.rain_clear' },
        ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      }),
    );
    const entry = store.applyStoryData('ses-zhixia', {
      state: { chapterId: 'zhixia-ch2', endingId: 'zhixia.ending.rain_clear' },
      log: [],
    });
    expect(entry.ending).toEqual({ id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' });
    expect(entry.chapter).toEqual({
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    });
    expect(entry.quest).toBe(null);

    const derived = store.applyStoryData('ses-zhixia', {
      state: {
        chapterId: 'zhixia-ch2',
        affinity: 41,
        activeQuestId: 'zhixia.quest.letter',
        endingId: 'zhixia.ending.unsent_letter',
      },
      log: [],
    });
    expect(derived.state.affinityBand).toBe('亲近');
    expect(derived.quest).toEqual({
      id: 'zhixia.quest.letter',
      title: '未寄出的信',
      description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
    });
    expect(derived.ending).toEqual({ id: 'zhixia.ending.unsent_letter', title: '未寄出的信', epilogue: '' });
  });

  it('accepts string ids in completedQuests and rejects malformed data', () => {
    const store = setupStore();
    const entry = store.applyStoryData(
      'ses-baiye',
      {
        state: { chapterId: 'baiye-ch1', completedQuestIds: ['baiye.quest.bug'] },
        completedQuests: ['baiye.quest.bug'],
        log: [],
      },
      { characterId: 'baiye' },
    );
    expect(entry.characterId).toBe('baiye');
    expect(entry.completedQuests).toEqual([{ id: 'baiye.quest.bug', title: '最后一行报错' }]);

    expect(store.applyStoryData('', { state: {} })).toBe(null);
    expect(store.applyStoryData('ses-baiye', null)).toBe(null);
  });
});

describe('applyDoneState', () => {
  it('merges partial done.state, creates cards from done.story and fills metadata', () => {
    const store = setupStore();
    store.hydrateFromSession(
      makeSession({
        story: { chapterId: 'zhixia-ch1', affinity: 10, activeQuestId: null, totalUserTurns: 1 },
      }),
    );

    const entry = store.applyDoneState(
      'ses-zhixia',
      {
        assistantMessageId: 'a-1',
        state: {
          chapterId: 'zhixia-ch1',
          chapterTitle: '第一章 · 雨季来信',
          affinity: 20,
          activeQuest: { id: 'zhixia.quest.letter', title: '未寄出的信' },
          completedQuestIds: [],
          endingId: null,
        },
        story: [
          {
            id: 'evt-1',
            type: 'quest_start',
            refId: 'zhixia.quest.letter',
            title: '新任务',
            text: '知夏提起一封没寄出的信。',
            effects: [
              { type: 'affinity', delta: 5 },
              { type: 'quest_start', title: '未寄出的信' },
            ],
          },
        ],
      },
      { characterId: 'zhixia', messageId: 'a-1' },
    );

    expect(entry.state).toMatchObject({
      chapterId: 'zhixia-ch1',
      affinity: 20,
      affinityBand: '有些熟悉',
      activeQuestId: 'zhixia.quest.letter',
      completedQuestIds: [],
      endingId: null,
      totalUserTurns: 1,
    });
    expect(entry.chapter).toEqual({ id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '第一章梗概' });
    expect(entry.quest).toEqual({
      id: 'zhixia.quest.letter',
      title: '未寄出的信',
      description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
    });
    expect(entry.cards).toHaveLength(1);
    expect(entry.cards[0]).toMatchObject({
      id: 'evt-1',
      type: 'quest_start',
      refId: 'zhixia.quest.letter',
      messageId: 'a-1',
      effects: [
        { type: 'affinity', delta: 5 },
        { type: 'quest_start', title: '未寄出的信' },
      ],
    });
    expect(typeof entry.cards[0].at).toBe('string');
    expect(entry.log).toHaveLength(1);
    expect(entry.ending).toBe(null);
    expect(entry.endingVisible).toBe(false);
  });

  it('switches chapter metadata when chapterId changes and clears active quest', () => {
    const store = setupStore();
    store.hydrateFromSession(
      makeSession({
        story: {
          chapterId: 'zhixia-ch1',
          affinity: 55,
          activeQuestId: 'zhixia.quest.letter',
          completedQuestIds: ['zhixia.quest.letter'],
          totalUserTurns: 4,
        },
        currentChapter: { id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '旧梗概' },
      }),
    );

    const entry = store.applyDoneState('ses-zhixia', {
      assistantMessageId: 'a-2',
      state: {
        chapterId: 'zhixia-ch2',
        affinity: 60,
        activeQuest: null,
        completedQuestIds: ['zhixia.quest.letter'],
        endingId: null,
      },
      story: [
        {
          id: 'evt-2',
          type: 'chapter_advance',
          refId: 'zhixia-ch2',
          title: '第二章 · 雨停之后',
          text: '雨快停了。',
          effects: [{ type: 'chapter_advance', title: '第二章 · 雨停之后' }],
        },
      ],
    });

    expect(entry.state.chapterId).toBe('zhixia-ch2');
    expect(entry.state.activeQuestId).toBe(null);
    expect(entry.quest).toBe(null);
    expect(entry.chapter).toEqual({
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    });
    expect(entry.completedQuests).toEqual([{ id: 'zhixia.quest.letter', title: '未寄出的信' }]);
    expect(entry.cards[0]).toMatchObject({ type: 'chapter_advance', messageId: 'a-2' });
  });

  it('falls back to SSE storyEvents when done.story is empty and dedupes repeated ids', () => {
    const store = setupStore();
    store.hydrateFromSession(
      makeSession({
        story: {
          log: [makeLogEntry(1, { id: 'evt-dup', type: 'event', messageId: 'a-0' })],
        },
      }),
    );

    const entry = store.applyDoneState(
      'ses-zhixia',
      { assistantMessageId: 'a-1', state: { chapterId: 'zhixia-ch1' }, story: [] },
      {
        characterId: 'zhixia',
        storyEvents: [
          { id: 'evt-dup', type: 'event', title: '重复' },
          { type: 'quest_start', refId: 'zhixia.quest.letter', title: '新任务', text: '任务开启' },
        ],
      },
    );

    expect(entry.cards).toHaveLength(1);
    expect(entry.cards[0]).toMatchObject({
      id: 'story-a-1-1-quest_start',
      type: 'quest_start',
      messageId: 'a-1',
    });
    expect(entry.log.map((item) => item.id)).toEqual(['evt-dup', 'story-a-1-1-quest_start']);
  });

  it('prefers done.story over SSE storyEvents', () => {
    const store = setupStore();
    store.hydrateFromSession(makeSession());
    const entry = store.applyDoneState(
      'ses-zhixia',
      {
        assistantMessageId: 'a-1',
        state: { chapterId: 'zhixia-ch1' },
        story: [{ id: 'from-done', type: 'event', title: '来自 done' }],
      },
      {
        storyEvents: [{ id: 'from-sse', type: 'event', title: '来自 SSE' }],
      },
    );
    expect(entry.cards.map((card) => card.id)).toEqual(['from-done']);
  });

  it('derives endingId from an ending card and keeps the previous ending epilogue', () => {
    const store = setupStore();
    store.hydrateFromSession(
      makeSession({
        story: { chapterId: 'zhixia-ch2', endingId: 'zhixia.ending.rain_clear' },
        ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      }),
    );

    const kept = store.applyDoneState('ses-zhixia', {
      assistantMessageId: 'a-3',
      state: { chapterId: 'zhixia-ch2', endingId: 'zhixia.ending.rain_clear' },
      story: [],
    });
    expect(kept.ending).toEqual({ id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' });
    expect(kept.endingVisible).toBe(true);

    const fallback = store.applyDoneState('ses-zhixia', {
      assistantMessageId: 'a-4',
      state: { chapterId: 'zhixia-ch2', endingId: null },
      story: [
        {
          id: 'evt-end',
          type: 'ending',
          refId: 'zhixia.ending.unsent_letter',
          title: '未寄出的信',
          text: '信没有寄出去。',
          effects: [{ type: 'ending', title: '未寄出的信' }],
        },
      ],
    });
    expect(fallback.state.endingId).toBe('zhixia.ending.unsent_letter');
    expect(fallback.ending).toEqual({ id: 'zhixia.ending.unsent_letter', title: '未寄出的信', epilogue: '' });
    expect(fallback.endingVisible).toBe(true);
  });

  it('caps the merged log at 50 entries and creates a missing entry', () => {
    const store = setupStore();
    const log = Array.from({ length: 50 }, (_, index) => makeLogEntry(index));
    store.hydrateFromSession(makeSession({ story: { log } }));

    const entry = store.applyDoneState('ses-zhixia', {
      assistantMessageId: 'a-5',
      state: { chapterId: 'zhixia-ch1' },
      story: [
        { id: 'evt-new-1', type: 'event', title: '新 1' },
        { id: 'evt-new-2', type: 'event', title: '新 2' },
      ],
    });
    expect(entry.log).toHaveLength(50);
    expect(entry.log[0].id).toBe('log-2');
    expect(entry.log.slice(-2).map((item) => item.id)).toEqual(['evt-new-1', 'evt-new-2']);
    expect(entry.cards.map((card) => card.id)).toEqual(['evt-new-1', 'evt-new-2']);

    const created = store.applyDoneState(
      'ses-new',
      {
        assistantMessageId: 'a-6',
        state: { chapterId: 'baiye-ch2', affinity: 30, totalUserTurns: 2 },
        story: [],
      },
      { characterId: 'baiye' },
    );
    expect(created).toMatchObject({
      characterId: 'baiye',
      state: {
        chapterId: 'baiye-ch2',
        affinity: 30,
        affinityBand: '有些熟悉',
        totalUserTurns: 2,
      },
      chapter: {
        id: 'baiye-ch2',
        title: '第二章 · 天亮之前',
        summary: 'bug 解决了，天也快亮了，你们聊起各自为什么停不下来。',
      },
    });
    expect(store.applyDoneState('', { state: {} })).toBe(null);
    expect(store.applyDoneState('ses-new', null)).toBe(null);
  });
});

describe('setEnding', () => {
  it('updates the ending display and handles clearing or missing entries', () => {
    const store = setupStore();
    store.hydrateFromSession(makeSession());
    expect(store.setEnding('missing', { id: 'x' })).toBe(null);

    const updated = store.setEnding('ses-zhixia', { id: 'zhixia.ending.rain_clear', epilogue: '雨停了。' });
    expect(updated.ending).toEqual({ id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' });
    expect(updated.endingVisible).toBe(true);

    const cleared = store.setEnding('ses-zhixia', null);
    expect(cleared.ending).toBe(null);
    expect(cleared.endingVisible).toBe(false);
  });
});

describe('fetchStory', () => {
  it('loads story data and toggles loading state', async () => {
    const store = setupStore();
    store.hydrateFromSession(makeSession());
    let resolveRequest;
    getSessionStory.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );

    const pending = store.fetchStory('ses-zhixia', { characterId: 'zhixia' });
    expect(getSessionStory).toHaveBeenCalledWith('ses-zhixia');
    expect(store.entryOf('ses-zhixia').loading).toBe(true);

    const data = {
      state: { chapterId: 'zhixia-ch2', affinity: 70, endingId: 'zhixia.ending.rain_clear' },
      chapter: { id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '第二章梗概' },
      quest: null,
      completedQuests: [],
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      log: [],
    };
    resolveRequest(data);
    await expect(pending).resolves.toBe(data);
    expect(store.entryOf('ses-zhixia')).toMatchObject({
      loading: false,
      error: '',
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
    });
    expect(store.entryOf('ses-zhixia').state.affinity).toBe(70);
  });

  it('records errors without throwing and returns null', async () => {
    const store = setupStore();
    store.hydrateFromSession(makeSession());
    getSessionStory.mockRejectedValueOnce(new Error('剧情接口挂了'));

    await expect(store.fetchStory('ses-zhixia')).resolves.toBe(null);
    expect(store.entryOf('ses-zhixia')).toMatchObject({ loading: false, error: '剧情接口挂了' });

    getSessionStory.mockRejectedValueOnce({});
    await expect(store.fetchStory('ses-zhixia')).resolves.toBe(null);
    expect(store.entryOf('ses-zhixia')).toMatchObject({ loading: false, error: '剧情状态加载失败' });

    await expect(store.fetchStory('')).resolves.toBe(null);
    expect(getSessionStory).toHaveBeenCalledTimes(2);
  });
});

describe('clear / clearAll', () => {
  it('removes one session entry or every entry', () => {
    const store = setupStore();
    store.hydrateFromSession(makeSession({ id: 'ses-a' }));
    store.hydrateFromSession(makeSession({ id: 'ses-b' }));

    store.clear('ses-a');
    expect(store.entryOf('ses-a')).toBe(null);
    expect(store.entryOf('ses-b')).toBeTruthy();

    store.clear('missing');
    store.clear('');
    expect(store.entryOf('ses-b')).toBeTruthy();

    store.clearAll();
    expect(store.bySession).toEqual({});
  });
});
