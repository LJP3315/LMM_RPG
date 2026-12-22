import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

import { ApiError } from '@/api/http';
import {
  clearAfterstoryMemory,
  createAfterstory,
  deleteAfterstory,
  deleteAfterstoryMemoryFact,
  extractAfterstoryMemory,
  getAfterstory,
  getAfterstoryMemory,
  getAfterstoryMessages,
} from '@/api/afterstory';
import { streamChatMessage } from '@/api/chat';
import {
  AFTERSTORY_CLUE_KEY,
  AFTERSTORY_DEFAULT_MAX_MESSAGES,
} from '@/config/constants';
import {
  isAfterstoryAtLimit,
  readAfterstoryClue,
  resolveAfterstoryFallback,
  useAfterstoryStore,
  writeAfterstoryClue,
} from '@/stores/afterstory';

vi.mock('@/api/afterstory', () => ({
  createAfterstory: vi.fn(),
  getAfterstory: vi.fn(),
  getAfterstoryMessages: vi.fn(),
  deleteAfterstory: vi.fn(),
  getAfterstoryMemory: vi.fn(),
  clearAfterstoryMemory: vi.fn(),
  deleteAfterstoryMemoryFact: vi.fn(),
  extractAfterstoryMemory: vi.fn(),
}));

vi.mock('@/api/chat', () => ({
  streamChatMessage: vi.fn(),
}));

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    clear: () => map.clear(),
  };
}

function installSessionStorage() {
  const storage = createMemoryStorage();
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
}

const basePayload = {
  afterstory: {
    id: 'aft_1',
    characterId: 'zhixia',
    sourceSessionId: 'ses_9',
    baselineMessageCount: 3,
    messages: [],
  },
  character: { id: 'zhixia', name: '林知夏', identity: '图书管理员' },
  ending: { id: 'ending_a', title: '雨停之后', epilogue: '' },
  state: {
    chapterId: 'ch_1',
    chapterTitle: '第一章',
    affinity: 62,
    affinityBand: '信任',
    activeQuest: null,
    completedQuestIds: [],
    endingId: 'ending_a',
  },
  limits: { maxMessages: 200, usedMessages: 0 },
};

function enterAfterstory(store) {
  createAfterstory.mockResolvedValue(basePayload);
  return store.enter('ses_9');
}

describe('afterstory helpers', () => {
  beforeEach(() => {
    installSessionStorage();
  });

  it('detects the message limit', () => {
    expect(isAfterstoryAtLimit({ maxMessages: 200, usedMessages: 200 })).toBe(true);
    expect(isAfterstoryAtLimit({ maxMessages: 200, usedMessages: 199 })).toBe(false);
    expect(isAfterstoryAtLimit({ maxMessages: 0, usedMessages: 10 })).toBe(false);
    expect(isAfterstoryAtLimit(null)).toBe(false);
  });

  it('round-trips the sessionStorage clue', () => {
    expect(readAfterstoryClue()).toBeNull();
    expect(
      writeAfterstoryClue({ afterstoryId: 'aft_1', sourceSessionId: 'ses_9', characterId: 'zhixia' }),
    ).toBe(true);
    expect(readAfterstoryClue()).toEqual({
      afterstoryId: 'aft_1',
      sourceSessionId: 'ses_9',
      characterId: 'zhixia',
    });
    expect(AFTERSTORY_CLUE_KEY).toBe('echoes.afterstory.v1');
  });

  it('resolves fallback only for the matching afterstory', () => {
    writeAfterstoryClue({ afterstoryId: 'aft_1', sourceSessionId: 'ses_9', characterId: 'zhixia' });
    expect(resolveAfterstoryFallback(readAfterstoryClue(), 'aft_1')).toEqual({
      characterId: 'zhixia',
      sourceSessionId: 'ses_9',
    });
    expect(resolveAfterstoryFallback(readAfterstoryClue(), 'aft_other')).toBeNull();
    expect(resolveAfterstoryFallback(null, 'aft_1')).toBeNull();
  });
});

describe('afterstory store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    installSessionStorage();
    vi.clearAllMocks();
    createAfterstory.mockResolvedValue(basePayload);
    getAfterstory.mockResolvedValue(basePayload);
    getAfterstoryMessages.mockResolvedValue({ messages: [], hasMore: false, nextBefore: null });
    getAfterstoryMemory.mockResolvedValue({
      summary: '',
      facts: [],
      lastExtractedAt: null,
      turnsSinceExtraction: 0,
      limits: { maxFacts: 40, factCount: 0 },
    });
    deleteAfterstory.mockResolvedValue(undefined);
    clearAfterstoryMemory.mockResolvedValue(undefined);
    deleteAfterstoryMemoryFact.mockResolvedValue(undefined);
    extractAfterstoryMemory.mockResolvedValue({
      summary: '',
      facts: [],
      lastExtractedAt: null,
      turnsSinceExtraction: 0,
      limits: { maxFacts: 40, factCount: 0 },
    });
    streamChatMessage.mockReset();
  });

  it('enters an afterstory from an ended session and writes the clue', async () => {
    const store = useAfterstoryStore();
    const afterstoryId = await enterAfterstory(store);
    expect(afterstoryId).toBe('aft_1');
    expect(createAfterstory).toHaveBeenCalledWith('ses_9');
    expect(store.characterId).toBe('zhixia');
    expect(store.ending.title).toBe('雨停之后');
    expect(store.state.affinity).toBe(62);
    expect(store.loaded).toBe(true);
    expect(readAfterstoryClue()).toEqual({
      afterstoryId: 'aft_1',
      sourceSessionId: 'ses_9',
      characterId: 'zhixia',
    });
  });

  it('rejects entering without a session id', async () => {
    const store = useAfterstoryStore();
    await expect(store.enter('')).rejects.toMatchObject({
      code: 'INVALID_SESSION_ID',
      status: 400,
    });
    expect(createAfterstory).not.toHaveBeenCalled();
  });

  it('rejects entering when the payload has no afterstory id', async () => {
    createAfterstory.mockResolvedValue({ afterstory: {} });
    const store = useAfterstoryStore();
    await expect(store.enter('ses_9')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      retryable: true,
    });
    expect(readAfterstoryClue()).toBeNull();
  });

  it('hydrates an afterstory after a refresh', async () => {
    const store = useAfterstoryStore();
    await store.hydrate('aft_1');
    expect(getAfterstory).toHaveBeenCalledWith('aft_1');
    expect(store.afterstoryId).toBe('aft_1');
    expect(store.loaded).toBe(true);
  });

  it('maps missing afterstory to AFTERSTORY_NOT_FOUND', async () => {
    getAfterstory.mockRejectedValue(
      new ApiError('后日谈不存在或已结束。', { code: 'AFTERSTORY_NOT_FOUND', status: 404 }),
    );
    const store = useAfterstoryStore();
    await expect(store.hydrate('aft_gone')).rejects.toMatchObject({
      code: 'AFTERSTORY_NOT_FOUND',
      status: 404,
    });
    expect(store.loaded).toBe(false);
  });

  it('keeps a network failure as AFTERSTORY_NOT_FOUND with status 0', async () => {
    getAfterstory.mockRejectedValue(new Error('network down'));
    const store = useAfterstoryStore();
    await expect(store.hydrate('aft_1')).rejects.toMatchObject({
      code: 'AFTERSTORY_NOT_FOUND',
      status: 0,
    });
  });

  it('sends a message, streams the reply and merges frozen state', async () => {
    streamChatMessage.mockImplementation(async (config) => {
      config.onDelta('你');
      config.onDelta('好');
      config.onDone({
        reply: '你好',
        userMessageId: 'um_1',
        assistantMessageId: 'am_1',
        state: { affinity: 63 },
      });
      return '你好';
    });

    const store = useAfterstoryStore();
    await enterAfterstory(store);
    await store.send('你好');

    expect(streamChatMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        characterId: 'zhixia',
        message: '你好',
        sessionId: 'aft_1',
        history: [],
      }),
    );
    expect(store.pending).toBe(false);
    expect(store.messages).toHaveLength(2);
    expect(store.messages[0].role).toBe('user');
    expect(store.messages[1]).toMatchObject({ role: 'assistant', id: 'am_1', content: '你好' });
    expect(store.state.affinity).toBe(63);
    expect(store.limits.usedMessages).toBe(2);
    expect(store.hasNewMessages).toBe(true);
  });

  it('locks input and rolls back the optimistic user message at the limit', async () => {
    streamChatMessage.mockRejectedValue(
      new ApiError('本次后日谈已达上限，请返回结局。', {
        code: 'AFTERSTORY_FULL',
        status: 409,
        retryable: false,
      }),
    );

    const store = useAfterstoryStore();
    await enterAfterstory(store);
    const ok = await store.send('最后一条');
    expect(ok).toBe(false);
    expect(store.messages).toHaveLength(0);
    expect(store.atLimit).toBe(true);
    expect(store.limitReached).toBe(true);
    expect(store.failed).toMatchObject({ retryable: false, code: 'AFTERSTORY_FULL' });
    expect(store.limits.usedMessages).toBe(AFTERSTORY_DEFAULT_MAX_MESSAGES);
  });

  it('keeps the user message and marks it retryable when stopped before any text arrived', async () => {
    let releaseStream;
    streamChatMessage.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          releaseStream = () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        }),
    );

    const store = useAfterstoryStore();
    await enterAfterstory(store);
    const sending = store.send('在吗');
    await vi.waitFor(() => expect(store.pending).toBe(true));
    store.stop();
    releaseStream();
    await sending;

    expect(store.pending).toBe(false);
    expect(store.messages).toHaveLength(1);
    expect(store.messages[0]).toMatchObject({ role: 'user', content: '在吗' });
    expect(store.failed).toMatchObject({ stopped: true, retryable: true, message: '在吗' });
  });

  it('leaves by deleting the temporary branch and clearing the clue', async () => {
    const store = useAfterstoryStore();
    await enterAfterstory(store);
    const ok = await store.leave();
    expect(ok).toBe(true);
    expect(deleteAfterstory).toHaveBeenCalledWith('aft_1');
    expect(store.loaded).toBe(false);
    expect(store.afterstoryId).toBe('');
    expect(readAfterstoryClue()).toBeNull();
  });

  it('ignores a 404 delete when leaving', async () => {
    deleteAfterstory.mockRejectedValue(
      new ApiError('后日谈不存在或已结束。', { code: 'AFTERSTORY_NOT_FOUND', status: 404 }),
    );
    const store = useAfterstoryStore();
    await enterAfterstory(store);
    await expect(store.leave()).resolves.toBe(true);
    expect(readAfterstoryClue()).toBeNull();
  });

  it('prepends older messages while preserving the baseline', async () => {
    const store = useAfterstoryStore();
    await store.hydrate('aft_1');
    store.messages = [{ id: 'm1', role: 'assistant', content: '后来', createdAt: 2 }];
    store.baselineMessageCount = 1;
    store.hasMore = true;
    store.nextBefore = 'msg_9';
    getAfterstoryMessages.mockResolvedValue({
      messages: [{ id: 'm0', role: 'user', content: '早', createdAt: 1 }],
      hasMore: false,
      nextBefore: null,
    });

    const ok = await store.loadOlder();
    expect(ok).toBe(true);
    expect(store.messages.map((message) => message.id)).toEqual(['m0', 'm1']);
    expect(store.baselineMessageCount).toBe(2);
    expect(store.hasMore).toBe(false);
    expect(store.nextBefore).toBeNull();
  });

  it('reports older-message load failures without throwing', async () => {
    const store = useAfterstoryStore();
    await store.hydrate('aft_1');
    store.hasMore = true;
    store.nextBefore = 'msg_9';
    getAfterstoryMessages.mockRejectedValue(new ApiError('boom', { retryable: true }));
    const ok = await store.loadOlder();
    expect(ok).toBe(false);
    expect(store.olderError).toBe('boom');
  });

  it('manages afterstory memory', async () => {
    getAfterstoryMemory.mockResolvedValue({
      summary: 'TA 记得你叫小林',
      facts: [{ id: 'f1', key: '名字', value: '小林', category: 'basic' }],
      lastExtractedAt: '2026-12-22T00:00:00.000Z',
      turnsSinceExtraction: 1,
      limits: { maxFacts: 40, factCount: 1 },
    });
    const store = useAfterstoryStore();
    await enterAfterstory(store);
    await store.refreshMemory();
    expect(store.memory.summary).toBe('TA 记得你叫小林');

    await store.forgetFact('f1');
    expect(deleteAfterstoryMemoryFact).toHaveBeenCalledWith('aft_1', 'f1');
    expect(store.memory.facts).toHaveLength(0);

    await store.clearMemory();
    expect(clearAfterstoryMemory).toHaveBeenCalledWith('aft_1');
    expect(store.memory.summary).toBe('');

    await store.extractMemory();
    expect(extractAfterstoryMemory).toHaveBeenCalledWith('aft_1');
    expect(store.memory).toBeTruthy();
  });
});
