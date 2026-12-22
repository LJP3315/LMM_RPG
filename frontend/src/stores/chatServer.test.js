import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { streamChatMessage } from '@/api/chat';
import { ApiError } from '@/api/http';
import { fetchPlayer } from '@/api/player';
import { createSave as createSaveRequest } from '@/api/saves';
import { createSession, migrateLocal, getSessionStory } from '@/api/sessions';
import { LOCAL_MODE_WARNING, MIGRATED_AT_KEY, STORAGE_KEY } from '@/config/constants';
import { toSlotMessage, useChatStore } from '@/stores/chat';
import { useStoryStore } from '@/stores/story';
import { getPlayerId, regeneratePlayerId } from '@/utils/playerId';

vi.mock('@/api/chat', () => ({ streamChatMessage: vi.fn() }));
vi.mock('@/api/player', () => ({ fetchPlayer: vi.fn() }));
vi.mock('@/api/saves', () => ({ createSave: vi.fn() }));
vi.mock('@/api/sessions', () => ({
  createSession: vi.fn(),
  migrateLocal: vi.fn(),
  getSessionStory: vi.fn(),
}));
vi.mock('@/utils/playerId', () => ({ getPlayerId: vi.fn(), regeneratePlayerId: vi.fn() }));

const CHARACTERS = [
  { id: 'zhixia', name: '林知夏', greeting: '知夏的问候' },
  { id: 'baiye', name: '白夜', greeting: '白夜的问候' },
  { id: 'natsume', name: '夏目', greeting: '夏目的问候' },
];

const PLAYER_ID = '11111111-1111-4111-8111-111111111111';
const REGENERATED_ID = '22222222-2222-4222-8222-222222222222';

const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
}

function useStorage(value) {
  Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

let memory;

function makePlayer(overrides = {}) {
  return {
    playerId: PLAYER_ID,
    createdAt: '2026-12-01T00:00:00.000Z',
    lastCharacterId: null,
    sessions: [],
    saves: 0,
    migration: { localImportedAt: '2026-12-01T00:00:00.000Z' },
    ...overrides,
  };
}

function makeSession(overrides = {}) {
  const { characterId = 'zhixia', messages, story, ...rest } = overrides;
  return {
    id: `ses-${characterId}`,
    characterId,
    title: '新对话',
    status: 'active',
    source: 'new',
    parentSaveId: null,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    memory: { facts: [] },
    story: {
      chapterId: 'zhixia-ch1',
      affinity: 0,
      activeQuestId: null,
      completedQuestIds: [],
      endingId: null,
      totalUserTurns: 0,
      ...story,
    },
    stats: { totalMessages: 0 },
    character: { id: characterId, name: '林知夏', greeting: '知夏的问候' },
    currentChapter: { id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '雨季的开始' },
    activeQuest: null,
    ending: null,
    messages: messages ?? [
      {
        id: `msg-${characterId}-greeting`,
        role: 'assistant',
        kind: 'greeting',
        content: '知夏的问候',
        createdAt: '2026-12-21T08:00:00.000Z',
      },
    ],
    ...rest,
  };
}

function seedStoredConversations() {
  memory.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      savedAt: 1700000000000,
      conversations: {
        zhixia: {
          messages: [
            { id: 'local-1', role: 'user', content: '旧消息', createdAt: 1700000000000 },
            { id: 'local-2', role: 'assistant', content: '旧回复', createdAt: 1700000001000 },
          ],
          lastMessage: '旧回复',
          lastActiveTime: 1700000001000,
        },
      },
    }),
  );
}

function setupStore() {
  setActivePinia(createPinia());
  const store = useChatStore();
  store.hydrate(CHARACTERS);
  return store;
}

async function connectStore() {
  const store = setupStore();
  await expect(store.initServer()).resolves.toBe(true);
  return store;
}

beforeEach(() => {
  memory = createMemoryStorage();
  useStorage(memory);
  streamChatMessage.mockReset();
  fetchPlayer.mockReset();
  fetchPlayer.mockResolvedValue(makePlayer());
  createSession.mockReset();
  createSession.mockImplementation(({ characterId }) => Promise.resolve(makeSession({ characterId })));
  migrateLocal.mockReset();
  migrateLocal.mockResolvedValue({ imported: 0, skipped: 0, sessions: [] });
  createSaveRequest.mockReset();
  getSessionStory.mockReset();
  getPlayerId.mockReset();
  getPlayerId.mockReturnValue(PLAYER_ID);
  regeneratePlayerId.mockReset();
  regeneratePlayerId.mockReturnValue(REGENERATED_ID);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
  } else {
    delete globalThis.localStorage;
  }
});

describe('toSlotMessage', () => {
  it('returns null for non-objects and normalises fields', () => {
    expect(toSlotMessage(null)).toBe(null);
    expect(toSlotMessage(undefined)).toBe(null);
    expect(toSlotMessage('text')).toBe(null);

    const user = toSlotMessage({
      id: 'u1',
      role: 'user',
      kind: 'greeting',
      content: '你好',
      createdAt: '2026-12-21T08:00:00.000Z',
      interrupted: true,
      clientMessageId: 'cmsg-1',
    });
    expect(user).toEqual({
      id: 'u1',
      role: 'user',
      content: '你好',
      createdAt: Date.parse('2026-12-21T08:00:00.000Z'),
      clientMessageId: 'cmsg-1',
    });
    expect(user.isGreeting).toBeUndefined();
    expect(user.stopped).toBeUndefined();

    const greeting = toSlotMessage({
      id: 'g1',
      role: 'assistant',
      kind: 'greeting',
      content: '早上好',
      createdAt: '2026-12-21T08:00:00.000Z',
      interrupted: true,
    });
    expect(greeting).toMatchObject({ id: 'g1', role: 'assistant', content: '早上好', isGreeting: true });
    expect(greeting.stopped).toBeUndefined();

    const interrupted = toSlotMessage({
      id: 'a1',
      role: 'assistant',
      kind: 'normal',
      content: '半句',
      createdAt: '2026-12-21T08:00:00.000Z',
      interrupted: true,
    });
    expect(interrupted).toMatchObject({ stopped: true });
    expect(interrupted.isGreeting).toBeUndefined();
  });

  it('fills in defaults for missing fields', () => {
    const before = Date.now();
    const message = toSlotMessage({ role: 'assistant', content: 123, createdAt: 'not-a-date', clientMessageId: '' });
    expect(message.role).toBe('assistant');
    expect(message.content).toBe('');
    expect(message.id).toMatch(/^msg-/);
    expect(message.createdAt).toBeGreaterThanOrEqual(before);
    expect(message.createdAt).toBeLessThanOrEqual(Date.now());
    expect(message.clientMessageId).toBeUndefined();
  });
});

describe('initServer', () => {
  it('connects the player and restores every character session', async () => {
    const store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);

    expect(fetchPlayer).toHaveBeenCalledTimes(1);
    expect(migrateLocal).not.toHaveBeenCalled();
    expect(createSession.mock.calls.map(([args]) => args)).toEqual([
      { characterId: 'zhixia', reuseActive: true },
      { characterId: 'baiye', reuseActive: true },
      { characterId: 'natsume', reuseActive: true },
    ]);

    expect(store.playerId).toBe(PLAYER_ID);
    expect(store.playerReady).toBe(true);
    expect(store.serverMode).toBe(true);
    expect(store.serverConnecting).toBe(false);
    expect(store.serverWarning).toBe('');
    expect(store.serverError).toBe('');
    expect(store.storageWarning).toBe('');
    expect(store.sessionIdByCharacter).toEqual({
      zhixia: 'ses-zhixia',
      baiye: 'ses-baiye',
      natsume: 'ses-natsume',
    });
    expect(store.pendingBySession).toEqual({
      'ses-zhixia': false,
      'ses-baiye': false,
      'ses-natsume': false,
    });

    expect(store.sessions.zhixia).toMatchObject({
      id: 'ses-zhixia',
      characterId: 'zhixia',
      title: '新对话',
      status: 'active',
      source: 'new',
      parentSaveId: null,
      memory: { facts: [] },
      story: {
        chapterId: 'zhixia-ch1',
        affinity: 0,
        activeQuestId: null,
        completedQuestIds: [],
        endingId: null,
        totalUserTurns: 0,
      },
      stats: { totalMessages: 0 },
      character: { id: 'zhixia', name: '林知夏', greeting: '知夏的问候' },
      currentChapter: { id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '雨季的开始' },
      activeQuest: null,
      ending: null,
    });
    expect(store.sessions.zhixia.messages).toEqual([
      {
        id: 'msg-zhixia-greeting',
        role: 'assistant',
        kind: 'greeting',
        content: '知夏的问候',
        createdAt: '2026-12-21T08:00:00.000Z',
      },
    ]);

    const slot = store.slotOf('zhixia');
    expect(slot.messages).toEqual([
      {
        id: 'msg-zhixia-greeting',
        role: 'assistant',
        content: '知夏的问候',
        createdAt: Date.parse('2026-12-21T08:00:00.000Z'),
        isGreeting: true,
      },
    ]);
    expect(slot.lastMessage).toBe('知夏的问候');
    expect(slot.lastActiveTime).toBe(null);
    expect(slot.pending).toBe(false);
    expect(slot.failed).toBe(null);

    expect(store.sessionSummaries.zhixia).toEqual({
      id: 'ses-zhixia',
      characterId: 'zhixia',
      title: '新对话',
      status: 'active',
      source: 'new',
      createdAt: '2026-12-21T08:00:00.000Z',
      updatedAt: '2026-12-21T08:00:00.000Z',
      messageCount: 1,
      preview: '知夏的问候',
      chapterId: 'zhixia-ch1',
      endingId: null,
    });

    const persisted = JSON.parse(memory.getItem(STORAGE_KEY));
    expect(persisted.conversations.zhixia.messages).toEqual([
      {
        id: 'msg-zhixia-greeting',
        role: 'assistant',
        content: '知夏的问候',
        createdAt: Date.parse('2026-12-21T08:00:00.000Z'),
        isGreeting: true,
      },
    ]);
    expect(persisted.conversations.zhixia.lastActiveTime).toBe(null);
  });

  it('is a no-op once connected', async () => {
    const store = await connectStore();
    await expect(store.initServer()).resolves.toBe(true);
    expect(fetchPlayer).toHaveBeenCalledTimes(1);
    expect(createSession).toHaveBeenCalledTimes(3);
  });

  it('shares one connection attempt across concurrent callers', async () => {
    const pending = deferred();
    fetchPlayer.mockReturnValueOnce(pending.promise);
    const store = setupStore();

    const first = store.initServer();
    const second = store.initServer();
    expect(store.serverConnecting).toBe(true);
    expect(fetchPlayer).toHaveBeenCalledTimes(1);

    pending.resolve(makePlayer());
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(fetchPlayer).toHaveBeenCalledTimes(1);
    expect(createSession).toHaveBeenCalledTimes(3);
    expect(store.serverConnecting).toBe(false);
    expect(store.serverMode).toBe(true);
  });

  it('regenerates an invalid player id and retries once', async () => {
    fetchPlayer
      .mockRejectedValueOnce(new ApiError('玩家标识无效', { code: 'INVALID_PLAYER_ID', status: 400, retryable: false }))
      .mockResolvedValueOnce(makePlayer({ playerId: REGENERATED_ID }));
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(true);
    expect(regeneratePlayerId).toHaveBeenCalledTimes(1);
    expect(fetchPlayer).toHaveBeenCalledTimes(2);
    expect(store.playerId).toBe(REGENERATED_ID);
    expect(store.serverWarning).toContain('本机保存的玩家标识无效');
    expect(store.serverError).toBe('');
    expect(store.serverMode).toBe(true);
    expect(createSession).toHaveBeenCalledTimes(3);
  });

  it('falls back to local mode when the player retry also fails', async () => {
    fetchPlayer
      .mockRejectedValueOnce(new ApiError('玩家标识无效', { code: 'INVALID_PLAYER_ID', status: 400, retryable: false }))
      .mockRejectedValueOnce(new ApiError('服务暂时不可用', { code: 'SERVICE_UNAVAILABLE', status: 503, retryable: true }));
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(false);
    expect(regeneratePlayerId).toHaveBeenCalledTimes(1);
    expect(fetchPlayer).toHaveBeenCalledTimes(2);
    expect(store.serverMode).toBe(false);
    expect(store.playerReady).toBe(false);
    expect(store.serverConnecting).toBe(false);
    expect(store.serverError).toBe('服务暂时不可用');
    expect(store.storageWarning).toBe(LOCAL_MODE_WARNING);
    expect(store.serverWarning).toContain('已重新生成');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('falls back to localStorage mode when the backend is unreachable', async () => {
    fetchPlayer.mockRejectedValue(
      new ApiError('连接不上服务，请确认后端已启动、网络正常。', { code: 'NETWORK_ERROR', retryable: true }),
    );
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(false);
    expect(store.serverMode).toBe(false);
    expect(store.playerReady).toBe(false);
    expect(store.serverConnecting).toBe(false);
    expect(store.serverError).toBe('连接不上服务，请确认后端已启动、网络正常。');
    expect(store.storageWarning).toBe(LOCAL_MODE_WARNING);
    expect(store.playerId).toBe(PLAYER_ID);
    expect(regeneratePlayerId).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it('migrates legacy localStorage conversations once before loading sessions', async () => {
    seedStoredConversations();
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).toHaveBeenCalledTimes(1);
    const migrated = migrateLocal.mock.calls[0][0];
    expect(migrated.zhixia.messages.map((message) => message.content)).toEqual(['旧消息', '旧回复']);
    expect(migrated.zhixia.lastMessage).toBe('旧回复');
    expect(fetchPlayer.mock.invocationCallOrder[0]).toBeLessThan(migrateLocal.mock.invocationCallOrder[0]);
    expect(migrateLocal.mock.invocationCallOrder[0]).toBeLessThan(createSession.mock.invocationCallOrder[0]);

    const migratedAt = memory.getItem(MIGRATED_AT_KEY);
    expect(typeof migratedAt).toBe('string');
    expect(Number.isNaN(Date.parse(migratedAt))).toBe(false);
    expect(store.serverWarning).toBe('');
    expect(store.serverMode).toBe(true);
  });

  it('skips migration when already imported, when storage is empty, or when no messages exist', async () => {
    seedStoredConversations();
    fetchPlayer.mockResolvedValue(makePlayer());
    let store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).not.toHaveBeenCalled();

    migrateLocal.mockClear();
    memory.clear();
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).not.toHaveBeenCalled();

    memory.removeItem(MIGRATED_AT_KEY);
    memory.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        conversations: { zhixia: { messages: [], lastMessage: '', lastActiveTime: null } },
      }),
    );
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).not.toHaveBeenCalled();
    expect(typeof memory.getItem(MIGRATED_AT_KEY)).toBe('string');
  });

  it('does not re-import server-cached conversations after a reload', async () => {
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    let store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).not.toHaveBeenCalled();
    expect(typeof memory.getItem(MIGRATED_AT_KEY)).toBe('string');

    // 首屏缓存里已有服务端会话内容，再次初始化时不应被当作旧版本地对话迁移
    store.conversations.zhixia.messages.push({
      id: 'u1',
      role: 'user',
      content: '服务端缓存消息',
      createdAt: Date.now(),
    });
    store._persist();
    migrateLocal.mockClear();
    store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).not.toHaveBeenCalled();
  });

  it('skips migration when the local handled marker exists even if server record is empty', async () => {
    seedStoredConversations();
    memory.setItem(MIGRATED_AT_KEY, '2026-12-01T00:00:00.000Z');
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(true);
    expect(migrateLocal).not.toHaveBeenCalled();
  });

  it('falls back to local mode and keeps legacy data when migration fails', async () => {
    seedStoredConversations();
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    migrateLocal.mockRejectedValue(new ApiError('迁移失败', { code: 'STORE_CORRUPTED', status: 500, retryable: false }));
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(false);
    expect(store.serverMode).toBe(false);
    expect(store.playerReady).toBe(false);
    expect(store.serverError).toBe('迁移失败');
    expect(store.storageWarning).toBe(`${LOCAL_MODE_WARNING}（旧对话迁移失败，稍后会自动重试）`);
    expect(createSession).not.toHaveBeenCalled();
    expect(memory.getItem(MIGRATED_AT_KEY)).toBe(null);
    expect(store.slotOf('zhixia').messages.map((message) => message.content)).toEqual(['旧消息', '旧回复']);
  });

  it('keeps going and warns when a single character session fails to load', async () => {
    createSession.mockImplementation(({ characterId }) =>
      characterId === 'baiye'
        ? Promise.reject(new ApiError('白夜会话损坏', { code: 'STORE_CORRUPTED', status: 500, retryable: false }))
        : Promise.resolve(makeSession({ characterId })),
    );
    const store = setupStore();

    await expect(store.initServer()).resolves.toBe(true);
    expect(store.serverWarning).toBe('部分会话加载失败：白夜会话损坏');
    expect(store.serverMode).toBe(true);
    expect(store.sessions.zhixia.id).toBe('ses-zhixia');
    expect(store.sessions.baiye).toBeUndefined();
    expect(store.sessionIdByCharacter.baiye).toBeUndefined();
    expect(store.pendingBySession).toEqual({ 'ses-zhixia': false, 'ses-natsume': false });
    const baiyeSlot = store.slotOf('baiye');
    expect(baiyeSlot.messages).toHaveLength(1);
    expect(baiyeSlot.messages[0]).toMatchObject({ content: '白夜的问候', isGreeting: true });
  });

  it('maps server messages, fills fallback greetings, and filters malformed entries', async () => {
    createSession.mockImplementation(({ characterId }) => {
      if (characterId === 'zhixia') {
        return Promise.resolve(
          makeSession({
            characterId,
            messages: [
              {
                id: 'g1',
                role: 'assistant',
                kind: 'greeting',
                content: '服务端问候',
                createdAt: '2026-12-21T08:00:00.000Z',
              },
              {
                id: 'u1',
                role: 'user',
                content: '你好',
                createdAt: '2026-12-21T08:01:00.000Z',
                clientMessageId: 'cmsg-1',
              },
              {
                id: 'a1',
                role: 'assistant',
                kind: 'normal',
                content: '半句',
                createdAt: '2026-12-21T08:02:00.000Z',
                interrupted: true,
              },
            ],
          }),
        );
      }
      if (characterId === 'baiye') {
        return Promise.resolve(makeSession({ characterId, messages: [] }));
      }
      return Promise.resolve(
        makeSession({
          characterId,
          messages: [
            null,
            { id: 'a2', role: 'assistant', kind: 'normal', content: '开场白', createdAt: '2026-12-21T09:00:00.000Z' },
            42,
          ],
        }),
      );
    });
    const store = setupStore();
    await expect(store.initServer()).resolves.toBe(true);

    const zhixia = store.slotOf('zhixia');
    expect(zhixia.messages).toEqual([
      {
        id: 'g1',
        role: 'assistant',
        content: '服务端问候',
        createdAt: Date.parse('2026-12-21T08:00:00.000Z'),
        isGreeting: true,
      },
      {
        id: 'u1',
        role: 'user',
        content: '你好',
        createdAt: Date.parse('2026-12-21T08:01:00.000Z'),
        clientMessageId: 'cmsg-1',
      },
      {
        id: 'a1',
        role: 'assistant',
        content: '半句',
        createdAt: Date.parse('2026-12-21T08:02:00.000Z'),
        stopped: true,
      },
    ]);
    expect(zhixia.lastMessage).toBe('半句');
    expect(zhixia.lastActiveTime).toBe(Date.parse('2026-12-21T08:02:00.000Z'));

    const baiye = store.slotOf('baiye');
    expect(baiye.messages).toHaveLength(1);
    expect(baiye.messages[0]).toMatchObject({ content: '白夜的问候', isGreeting: true });
    expect(baiye.messages[0].id).toMatch(/^greeting-/);
    expect(baiye.lastMessage).toBe('白夜的问候');
    expect(baiye.lastActiveTime).toBe(null);
    expect(store.sessions.baiye.messages).toHaveLength(1);
    expect(store.sessions.baiye.messages[0]).toMatchObject({ kind: 'greeting', content: '白夜的问候' });

    const natsume = store.slotOf('natsume');
    expect(natsume.messages).toHaveLength(1);
    expect(natsume.messages[0]).toMatchObject({
      id: 'a2',
      role: 'assistant',
      content: '开场白',
      createdAt: Date.parse('2026-12-21T09:00:00.000Z'),
    });
    expect(natsume.messages[0].isGreeting).toBeUndefined();
    expect(natsume.lastActiveTime).toBe(Date.parse('2026-12-21T09:00:00.000Z'));
  });

  it('discards a pending connection when the roster is hydrated again', async () => {
    const pending = deferred();
    fetchPlayer.mockReturnValueOnce(pending.promise);
    const store = setupStore();
    const connecting = store.initServer();
    expect(store.serverConnecting).toBe(true);

    store.hydrate([{ id: 'zhixia', name: '林知夏', greeting: '知夏的问候' }]);
    pending.resolve(makePlayer());

    await expect(connecting).resolves.toBe(false);
    expect(store.hydratedKey).toBe('zhixia');
    expect(store.sessions).toEqual({});
    expect(store.sessionIdByCharacter).toEqual({});
    expect(store.serverMode).toBe(false);
    expect(store.playerReady).toBe(false);
    expect(store.serverConnecting).toBe(false);
    expect(store.serverError).toBe('');
    expect(store.storageWarning).toBe('');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('discards a connection when the roster changes during migration', async () => {
    seedStoredConversations();
    fetchPlayer.mockResolvedValue(makePlayer({ migration: { localImportedAt: null } }));
    const migration = deferred();
    migrateLocal.mockReturnValueOnce(migration.promise);
    const store = setupStore();
    const connecting = store.initServer();
    await flush();
    expect(migrateLocal).toHaveBeenCalledTimes(1);

    store.hydrate([{ id: 'baiye', name: '白夜', greeting: '白夜的问候' }]);
    migration.resolve({ imported: 1, skipped: 0, sessions: [] });

    await expect(connecting).resolves.toBe(false);
    expect(createSession).not.toHaveBeenCalled();
    expect(store.hydratedKey).toBe('baiye');
    expect(store.serverMode).toBe(false);
  });
});

describe('session epoch guards', () => {
  it('discards a stale session connection result after loadSession switches the session', async () => {
    const pending = deferred();
    createSession.mockImplementation(({ characterId }) =>
      characterId === 'zhixia' ? pending.promise : Promise.resolve(makeSession({ characterId })),
    );
    const store = setupStore();
    const connecting = store.initServer();
    await flush();
    expect(createSession).toHaveBeenCalledTimes(3);

    const loaded = makeSession({
      characterId: 'zhixia',
      id: 'ses-loaded',
      messages: [
        { id: 'l1', role: 'assistant', kind: 'greeting', content: '读档问候', createdAt: '2026-12-21T10:00:00.000Z' },
        { id: 'l2', role: 'user', content: '读档消息', createdAt: '2026-12-21T10:01:00.000Z' },
      ],
    });
    expect(store.loadSession(loaded)).toBe(true);
    expect(store.sessionEpochs.zhixia).toBe(1);

    pending.resolve(
      makeSession({
        characterId: 'zhixia',
        id: 'ses-old',
        messages: [
          {
            id: 'old-g',
            role: 'assistant',
            kind: 'greeting',
            content: '旧问候',
            createdAt: '2026-12-21T08:00:00.000Z',
          },
        ],
      }),
    );
    await expect(connecting).resolves.toBe(true);
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-loaded');
    expect(store.sessions.zhixia.id).toBe('ses-loaded');
    expect(store.slotOf('zhixia').messages.map((message) => message.content)).toEqual(['读档问候', '读档消息']);
    expect(store.serverWarning).toBe('');
  });

  it('ignores a stale session connection failure after loadSession', async () => {
    const pending = deferred();
    createSession.mockImplementation(({ characterId }) =>
      characterId === 'zhixia' ? pending.promise : Promise.resolve(makeSession({ characterId })),
    );
    const store = setupStore();
    const connecting = store.initServer();
    await flush();

    const loaded = makeSession({ characterId: 'zhixia', id: 'ses-loaded', messages: [] });
    expect(store.loadSession(loaded)).toBe(true);

    pending.reject(new ApiError('旧会话加载失败', { code: 'STORE_CORRUPTED', status: 500 }));
    await expect(connecting).resolves.toBe(true);
    expect(store.serverWarning).toBe('');
    expect(store.sessions.zhixia.id).toBe('ses-loaded');
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-loaded');
  });

  it('discards stale clear / startNew results when loadSession happens meanwhile', async () => {
    const store = await connectStore();
    const pending = deferred();
    createSession.mockReturnValueOnce(pending.promise);
    const clearing = store.clear('zhixia');
    expect(store.sessionEpochs.zhixia).toBe(1);

    const loaded = makeSession({ characterId: 'zhixia', id: 'ses-loaded', messages: [] });
    expect(store.loadSession(loaded)).toBe(true);
    expect(store.sessionEpochs.zhixia).toBe(2);

    pending.resolve(makeSession({ characterId: 'zhixia', id: 'ses-stale', messages: [] }));
    await expect(clearing).resolves.toBe(false);
    expect(store.sessions.zhixia.id).toBe('ses-loaded');
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-loaded');
    expect(store.serverWarning).toBe('');

    const failing = deferred();
    createSession.mockReturnValueOnce(failing.promise);
    const starting = store.startNew('zhixia');
    const loadedAgain = makeSession({ characterId: 'zhixia', id: 'ses-loaded-2', messages: [] });
    expect(store.loadSession(loadedAgain)).toBe(true);

    failing.reject(new ApiError('新会话创建失败', { code: 'STORE_CORRUPTED', status: 500 }));
    await expect(starting).resolves.toBe(false);
    expect(store.serverWarning).toBe('');
    expect(store.sessions.zhixia.id).toBe('ses-loaded-2');
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-loaded-2');
  });
});

describe('loadSession', () => {
  it('applies a loaded session, clears draft and failed state, and updates pending bookkeeping', async () => {
    const store = await connectStore();
    const slot = store.slotOf('zhixia');
    slot.draft = '未发送草稿';
    slot.failed = { message: '失败的消息', history: [], error: '出错了', retryable: true };
    store.pendingBySession = { ...store.pendingBySession, 'ses-zhixia': true };

    const loaded = makeSession({
      characterId: 'zhixia',
      id: 'ses-loaded',
      status: 'ended',
      title: '雨停之后',
      story: {
        chapterId: 'zhixia-ch2',
        affinity: 88,
        activeQuestId: null,
        completedQuestIds: ['zhixia.quest.letter'],
        endingId: 'zhixia.ending.rain_clear',
        totalUserTurns: 12,
      },
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      currentChapter: { id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '第二章梗概' },
      messages: [
        { id: 'l1', role: 'assistant', kind: 'greeting', content: '读档问候', createdAt: '2026-12-21T10:00:00.000Z' },
        { id: 'l2', role: 'user', content: '读档消息', createdAt: '2026-12-21T10:01:00.000Z' },
        { id: 'l3', role: 'assistant', kind: 'normal', content: '读档回复', createdAt: '2026-12-21T10:02:00.000Z' },
      ],
    });

    expect(store.loadSession(loaded)).toBe(true);
    expect(store.sessionEpochs.zhixia).toBe(1);
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-loaded');
    expect(store.sessions.zhixia).toMatchObject({
      id: 'ses-loaded',
      characterId: 'zhixia',
      title: '雨停之后',
      status: 'ended',
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      currentChapter: { id: 'zhixia-ch2', title: '第二章 · 雨停之后', summary: '第二章梗概' },
    });
    expect(store.sessions.zhixia.story).toEqual(loaded.story);
    expect(store.sessions.zhixia.messages.map((message) => message.content)).toEqual([
      '读档问候',
      '读档消息',
      '读档回复',
    ]);

    expect(slot.messages.map((message) => message.content)).toEqual(['读档问候', '读档消息', '读档回复']);
    expect(slot.draft).toBe('');
    expect(slot.failed).toBe(null);
    expect(slot.pending).toBe(false);
    expect(slot.streamingText).toBe('');
    expect(slot.lastMessage).toBe('读档回复');
    expect(slot.lastActiveTime).toBe(Date.parse('2026-12-21T10:02:00.000Z'));

    expect(store.pendingBySession['ses-zhixia']).toBeUndefined();
    expect(store.pendingBySession['ses-loaded']).toBe(false);
    expect(store.sessionSummaries.zhixia).toMatchObject({
      id: 'ses-loaded',
      status: 'ended',
      messageCount: 3,
      preview: '读档回复',
      chapterId: 'zhixia-ch2',
      endingId: 'zhixia.ending.rain_clear',
    });

    const persisted = JSON.parse(memory.getItem(STORAGE_KEY));
    expect(persisted.conversations.zhixia.messages.map((message) => message.content)).toEqual([
      '读档问候',
      '读档消息',
      '读档回复',
    ]);
    expect(persisted.conversations.zhixia.lastActiveTime).toBe(Date.parse('2026-12-21T10:02:00.000Z'));

    expect(store.loadSession(loaded)).toBe(true);
    expect(store.sessionEpochs.zhixia).toBe(2);
  });

  it('rejects malformed loadSession payloads', () => {
    const store = setupStore();
    expect(store.loadSession(null)).toBe(false);
    expect(store.loadSession({ id: 'ses-1' })).toBe(false);
    expect(store.loadSession({ characterId: 'ghost', id: 'ses-1' })).toBe(false);
    expect(store.sessionEpochs).toEqual({});
    expect(store.sessionIdByCharacter).toEqual({});

    expect(store.loadSession({ characterId: 'zhixia' })).toBe(false);
    expect(store.sessionIdByCharacter).toEqual({});
    expect(store.slotOf('zhixia').messages).toHaveLength(1);
  });

  it('aborts an in-flight stream when another session is loaded', async () => {
    const store = await connectStore();
    const pending = deferred();
    let captured = null;
    streamChatMessage.mockImplementationOnce((options) => {
      captured = options;
      return pending.promise;
    });
    const sending = store.send('zhixia', '正在生成的回复');
    expect(captured).toBeTruthy();
    expect(captured.signal.aborted).toBe(false);

    const loaded = makeSession({
      characterId: 'zhixia',
      id: 'ses-loaded',
      messages: [
        {
          id: 'l1',
          role: 'assistant',
          kind: 'greeting',
          content: '读档问候',
          createdAt: '2026-12-21T10:00:00.000Z',
        },
      ],
    });
    expect(store.loadSession(loaded)).toBe(true);
    expect(captured.signal.aborted).toBe(true);

    pending.resolve('旧回复');
    await sending;
    expect(store.slotOf('zhixia').messages.map((message) => message.content)).toEqual(['读档问候']);
    expect(store.sessions.zhixia.id).toBe('ses-loaded');
    expect(store.slotOf('zhixia').pending).toBe(false);
    expect(store.pendingBySession['ses-loaded']).toBe(false);
  });
});

describe('server mode send', () => {
  it('sends with session context and applies done state, ids and summaries', async () => {
    const store = await connectStore();
    streamChatMessage.mockImplementationOnce((options) => {
      options.onStory?.([{ type: 'chapter_changed' }]);
      options.onDone?.({
        reply: '知夏的回复',
        sessionId: 'ses-zhixia',
        userMessageId: 'srv-user-1',
        assistantMessageId: 'srv-assistant-1',
        state: {
          chapterId: 'zhixia-ch2',
          chapterTitle: '第二章 · 雨停之后',
          affinity: 42,
          completedQuestIds: ['zhixia.quest.letter'],
          activeQuest: { id: 'zhixia.quest.letter', title: '未寄出的信' },
          endingId: null,
        },
        story: [{ type: 'chapter_changed' }],
      });
      return Promise.resolve('知夏的回复');
    });

    await expect(store.send('zhixia', '  你好  ')).resolves.toBe(true);

    expect(streamChatMessage).toHaveBeenCalledTimes(1);
    const args = streamChatMessage.mock.calls[0][0];
    expect(args.characterId).toBe('zhixia');
    expect(args.message).toBe('你好');
    expect(args.history).toEqual([]);
    expect(args.sessionId).toBe('ses-zhixia');
    expect(args.clientMessageId).toMatch(/^cmsg-/);
    expect(args.signal.aborted).toBe(false);
    expect(typeof args.onDone).toBe('function');
    expect(typeof args.onStory).toBe('function');

    const slot = store.slotOf('zhixia');
    expect(slot.pending).toBe(false);
    expect(slot.failed).toBe(null);
    expect(slot.streamingText).toBe('');
    expect(slot.draft).toBe('');
    expect(slot.messages).toHaveLength(3);
    expect(slot.messages[1]).toMatchObject({
      id: 'srv-user-1',
      role: 'user',
      content: '你好',
      clientMessageId: args.clientMessageId,
    });
    expect(slot.messages[2]).toMatchObject({
      id: 'srv-assistant-1',
      role: 'assistant',
      content: '知夏的回复',
    });
    expect(slot.lastMessage).toBe('知夏的回复');

    const session = store.sessions.zhixia;
    expect(session.status).toBe('active');
    expect(session.story).toMatchObject({
      chapterId: 'zhixia-ch2',
      affinity: 42,
      completedQuestIds: ['zhixia.quest.letter'],
      activeQuestId: 'zhixia.quest.letter',
      endingId: null,
    });
    expect(session.currentChapter).toEqual({
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    });
    expect(session.messages).toHaveLength(3);
    expect(session.messages[0]).toMatchObject({ id: 'msg-zhixia-greeting', kind: 'greeting' });
    expect(session.messages[1]).toMatchObject({
      id: 'srv-user-1',
      role: 'user',
      kind: 'normal',
      content: '你好',
      clientMessageId: args.clientMessageId,
    });
    expect(session.messages[2]).toMatchObject({
      id: 'srv-assistant-1',
      role: 'assistant',
      kind: 'normal',
      content: '知夏的回复',
    });
    expect(Number.isNaN(Date.parse(session.updatedAt))).toBe(false);

    expect(store.sessionSummaries.zhixia).toMatchObject({
      id: 'ses-zhixia',
      status: 'active',
      messageCount: 3,
      preview: '知夏的回复',
      chapterId: 'zhixia-ch2',
      endingId: null,
    });
    expect(store.pendingBySession['ses-zhixia']).toBe(false);

    const persisted = JSON.parse(memory.getItem(STORAGE_KEY));
    expect(persisted.conversations.zhixia.messages.map((message) => message.content)).toEqual([
      '知夏的问候',
      '你好',
      '知夏的回复',
    ]);
    expect(persisted.conversations.zhixia.lastMessage).toBe('知夏的回复');
  });

  it('marks the session ended when done reports an ending and blocks further sends', async () => {
    const store = await connectStore();
    streamChatMessage.mockImplementationOnce((options) => {
      options.onDone?.({
        reply: '雨停了。',
        sessionId: 'ses-zhixia',
        userMessageId: 'srv-user-1',
        assistantMessageId: 'srv-assistant-1',
        state: {
          chapterId: 'zhixia-ch2',
          chapterTitle: '第二章 · 雨停之后',
          affinity: 90,
          completedQuestIds: ['zhixia.quest.letter'],
          activeQuest: null,
          endingId: 'zhixia.ending.rain_clear',
        },
        story: [],
      });
      return Promise.resolve('雨停了。');
    });

    await expect(store.send('zhixia', '再见')).resolves.toBe(true);
    expect(store.sessions.zhixia.status).toBe('ended');
    expect(store.sessions.zhixia.story.endingId).toBe('zhixia.ending.rain_clear');
    expect(store.sessions.zhixia.story.activeQuestId).toBe(null);
    expect(store.sessions.zhixia.story.affinity).toBe(90);
    expect(store.sessionSummaries.zhixia.status).toBe('ended');
    expect(store.sessionSummaries.zhixia.endingId).toBe('zhixia.ending.rain_clear');

    const messageCount = store.slotOf('zhixia').messages.length;
    await expect(store.send('zhixia', '还在吗')).resolves.toBe(false);
    expect(streamChatMessage).toHaveBeenCalledTimes(1);
    expect(store.slotOf('zhixia').messages).toHaveLength(messageCount);

    store.sessions = { ...store.sessions, baiye: { ...store.sessions.baiye, status: 'archived' } };
    await expect(store.send('baiye', '你好')).resolves.toBe(false);
    expect(streamChatMessage).toHaveBeenCalledTimes(1);

    store.sessionIdByCharacter = { ...store.sessionIdByCharacter, natsume: null };
    await expect(store.send('natsume', '你好')).resolves.toBe(false);
    expect(streamChatMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps untouched story fields when done.state only contains partial updates', async () => {
    const store = await connectStore();
    store.sessions = {
      ...store.sessions,
      zhixia: {
        ...store.sessions.zhixia,
        story: {
          ...store.sessions.zhixia.story,
          affinity: 15,
          completedQuestIds: ['zhixia.quest.letter'],
          activeQuestId: 'zhixia.quest.letter',
        },
        currentChapter: { id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '原有梗概' },
      },
    };
    streamChatMessage.mockImplementationOnce((options) => {
      options.onDone?.({
        reply: '嗯。',
        sessionId: 'ses-zhixia',
        userMessageId: 'u1',
        assistantMessageId: 'a1',
        state: { chapterId: 'zhixia-ch1' },
        story: [],
      });
      return Promise.resolve('嗯。');
    });

    await expect(store.send('zhixia', '继续')).resolves.toBe(true);
    const session = store.sessions.zhixia;
    expect(session.status).toBe('active');
    expect(session.story).toMatchObject({
      chapterId: 'zhixia-ch1',
      affinity: 15,
      completedQuestIds: ['zhixia.quest.letter'],
      activeQuestId: 'zhixia.quest.letter',
      endingId: null,
    });
    expect(session.currentChapter).toEqual({
      id: 'zhixia-ch1',
      title: '第一章 · 雨季来信',
      summary: '原有梗概',
    });
  });

  it('syncs story cards and state into the story store from done.story', async () => {
    const store = await connectStore();
    const storyStore = useStoryStore();
    expect(storyStore.entryOf('ses-zhixia')).toMatchObject({
      characterId: 'zhixia',
      state: { chapterId: 'zhixia-ch1', affinity: 0, endingId: null },
      chapter: { id: 'zhixia-ch1', title: '第一章 · 雨季来信', summary: '雨季的开始' },
      cards: [],
      endingVisible: false,
    });

    streamChatMessage.mockImplementationOnce((options) => {
      options.onStory?.([
        {
          id: 'sse-ignored',
          type: 'quest_start',
          refId: 'zhixia.quest.letter',
          title: 'SSE 事件',
          text: '不应被采用',
          effects: [],
        },
      ]);
      options.onDone?.({
        reply: '知夏把信推到你面前。',
        sessionId: 'ses-zhixia',
        userMessageId: 'srv-user-1',
        assistantMessageId: 'srv-assistant-1',
        state: {
          chapterId: 'zhixia-ch2',
          chapterTitle: '第二章 · 雨停之后',
          affinity: 65,
          completedQuestIds: ['zhixia.quest.letter'],
          activeQuest: null,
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
      return Promise.resolve('知夏把信推到你面前。');
    });

    await expect(store.send('zhixia', '那封信呢？')).resolves.toBe(true);

    const session = store.sessions.zhixia;
    expect(session.story).toMatchObject({
      chapterId: 'zhixia-ch2',
      affinity: 65,
      activeQuestId: null,
      completedQuestIds: ['zhixia.quest.letter'],
      endingId: null,
    });
    expect(session.currentChapter).toEqual({
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    });
    expect(session.activeQuest).toBe(null);

    const entry = storyStore.entryOf('ses-zhixia');
    expect(entry.state).toMatchObject({
      chapterId: 'zhixia-ch2',
      affinity: 65,
      affinityBand: '信任',
      activeQuestId: null,
      completedQuestIds: ['zhixia.quest.letter'],
      endingId: null,
    });
    expect(entry.chapter).toEqual({
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    });
    expect(entry.completedQuests).toEqual([{ id: 'zhixia.quest.letter', title: '未寄出的信' }]);
    expect(entry.cards).toHaveLength(2);
    expect(entry.cards.map((card) => card.id)).toEqual(['evt-1', 'evt-2']);
    expect(entry.cards.every((card) => card.messageId === 'srv-assistant-1')).toBe(true);
    expect(entry.cards.every((card) => typeof card.at === 'string' && card.at.length > 0)).toBe(true);
    expect(entry.cards[0].effects).toEqual([
      { type: 'affinity', delta: 5 },
      { type: 'quest_start', title: '未寄出的信' },
    ]);
    expect(entry.log.map((item) => item.id)).toEqual(['evt-1', 'evt-2']);
    expect(entry.ending).toBe(null);
    expect(entry.endingVisible).toBe(false);
  });

  it('falls back to SSE story events when done.story is empty', async () => {
    const store = await connectStore();
    const storyStore = useStoryStore();
    streamChatMessage.mockImplementationOnce((options) => {
      options.onStory?.([
        {
          type: 'quest_complete',
          refId: 'zhixia.quest.letter',
          title: '任务完成',
          text: '信终于寄出去了。',
          effects: [{ type: 'quest_complete', title: '未寄出的信' }],
        },
      ]);
      options.onDone?.({
        reply: '她轻轻说了声谢谢。',
        sessionId: 'ses-zhixia',
        userMessageId: 'srv-user-2',
        assistantMessageId: 'srv-assistant-2',
        state: {
          chapterId: 'zhixia-ch1',
          affinity: 55,
          activeQuest: { id: 'zhixia.quest.letter', title: '未寄出的信' },
          completedQuestIds: [],
          endingId: null,
        },
        story: [],
      });
      return Promise.resolve('她轻轻说了声谢谢。');
    });

    await expect(store.send('zhixia', '寄出去吧')).resolves.toBe(true);

    const entry = storyStore.entryOf('ses-zhixia');
    expect(entry.cards).toHaveLength(1);
    expect(entry.cards[0]).toMatchObject({
      id: 'story-srv-assistant-2-0-quest_complete',
      type: 'quest_complete',
      refId: 'zhixia.quest.letter',
      messageId: 'srv-assistant-2',
      effects: [{ type: 'quest_complete', title: '未寄出的信' }],
    });
    expect(entry.log).toHaveLength(1);
    expect(entry.quest).toEqual({
      id: 'zhixia.quest.letter',
      title: '未寄出的信',
      description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
    });
  });

  it('syncs the ending into the session and story store when done reports one', async () => {
    const store = await connectStore();
    const storyStore = useStoryStore();
    streamChatMessage.mockImplementationOnce((options) => {
      options.onDone?.({
        reply: '雨停了。',
        sessionId: 'ses-zhixia',
        userMessageId: 'srv-user-3',
        assistantMessageId: 'srv-assistant-3',
        state: {
          chapterId: 'zhixia-ch2',
          chapterTitle: '第二章 · 雨停之后',
          affinity: 92,
          completedQuestIds: ['zhixia.quest.letter'],
          activeQuest: null,
          endingId: 'zhixia.ending.rain_clear',
        },
        story: [
          {
            id: 'evt-ending',
            type: 'ending',
            refId: 'zhixia.ending.rain_clear',
            title: '雨停之后',
            text: '雨停了，她把信放进了邮筒。',
            effects: [{ type: 'ending', title: '雨停之后' }],
          },
        ],
      });
      return Promise.resolve('雨停了。');
    });

    await expect(store.send('zhixia', '再见')).resolves.toBe(true);

    const session = store.sessions.zhixia;
    expect(session.status).toBe('ended');
    expect(session.ending).toEqual({ id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '' });
    expect(session.story.endingId).toBe('zhixia.ending.rain_clear');
    expect(store.sessionSummaries.zhixia).toMatchObject({
      status: 'ended',
      endingId: 'zhixia.ending.rain_clear',
    });

    const entry = storyStore.entryOf('ses-zhixia');
    expect(entry.state).toMatchObject({
      chapterId: 'zhixia-ch2',
      affinity: 92,
      affinityBand: '很重要的人',
      endingId: 'zhixia.ending.rain_clear',
    });
    expect(entry.ending).toEqual({ id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '' });
    expect(entry.endingVisible).toBe(true);
    expect(entry.cards.map((card) => card.id)).toEqual(['evt-ending']);
    expect(entry.cards[0].messageId).toBe('srv-assistant-3');
  });

  it('still commits the reply when no done payload arrives', async () => {
    const store = await connectStore();
    streamChatMessage.mockResolvedValueOnce('直接回复');

    await expect(store.send('zhixia', '你好')).resolves.toBe(true);
    const slot = store.slotOf('zhixia');
    expect(slot.messages).toHaveLength(3);
    expect(slot.messages[1].id).toMatch(/^msg-/);
    expect(slot.messages[2]).toMatchObject({ role: 'assistant', content: '直接回复' });
    expect(slot.messages[2].id).toMatch(/^msg-/);
    expect(store.sessions.zhixia.messages).toHaveLength(3);
    expect(store.pendingBySession['ses-zhixia']).toBe(false);
  });

  it('records SESSION_ARCHIVED / SESSION_ENDED errors and syncs session status', async () => {
    const store = await connectStore();
    streamChatMessage.mockRejectedValueOnce(
      new ApiError('该会话已归档，请开始新对话。', { code: 'SESSION_ARCHIVED', status: 409, retryable: false }),
    );
    await expect(store.send('zhixia', '你好')).resolves.toBe(true);

    const args = streamChatMessage.mock.calls[0][0];
    const slot = store.slotOf('zhixia');
    expect(slot.pending).toBe(false);
    expect(slot.messages).toHaveLength(2);
    expect(slot.failed).toEqual({
      message: '你好',
      history: [],
      error: '该会话已归档，请开始新对话。',
      retryable: false,
      clientMessageId: args.clientMessageId,
      code: 'SESSION_ARCHIVED',
    });
    expect(store.sessions.zhixia.status).toBe('archived');
    expect(store.sessionSummaries.zhixia.status).toBe('archived');
    expect(store.pendingBySession['ses-zhixia']).toBe(false);
    await expect(store.send('zhixia', '再试')).resolves.toBe(false);
    await expect(store.retry('zhixia')).resolves.toBe(false);
    expect(streamChatMessage).toHaveBeenCalledTimes(1);

    streamChatMessage.mockRejectedValueOnce(
      new ApiError('这段故事已经结束了。', { code: 'SESSION_ENDED', status: 409, retryable: false }),
    );
    await expect(store.send('baiye', '你好')).resolves.toBe(true);
    expect(store.sessions.baiye.status).toBe('ended');
    expect(store.sessionSummaries.baiye.status).toBe('ended');
    expect(store.slotOf('baiye').failed.code).toBe('SESSION_ENDED');
  });

  it('keeps the clientMessageId across a retryable failure and updates ids on retry', async () => {
    const store = await connectStore();
    streamChatMessage.mockRejectedValueOnce(
      new ApiError('等待回应的时间有点久，请稍后重试。', { code: 'CLIENT_TIMEOUT', retryable: true }),
    );
    await expect(store.send('zhixia', '你好')).resolves.toBe(true);

    const firstArgs = streamChatMessage.mock.calls[0][0];
    const slot = store.slotOf('zhixia');
    expect(slot.failed).toMatchObject({
      message: '你好',
      error: '等待回应的时间有点久，请稍后重试。',
      retryable: true,
      code: 'CLIENT_TIMEOUT',
      clientMessageId: firstArgs.clientMessageId,
    });
    expect(store.sessions.zhixia.status).toBe('active');
    expect(store.sessions.zhixia.messages).toHaveLength(2);
    expect(store.sessions.zhixia.messages[1]).toMatchObject({
      role: 'user',
      content: '你好',
      clientMessageId: firstArgs.clientMessageId,
    });

    streamChatMessage.mockImplementationOnce((options) => {
      options.onDone?.({
        reply: '这次收到了。',
        sessionId: 'ses-zhixia',
        userMessageId: 'srv-user-2',
        assistantMessageId: 'srv-assistant-2',
        state: {},
        story: [],
      });
      return Promise.resolve('这次收到了。');
    });

    await expect(store.retry('zhixia')).resolves.toBe(true);
    expect(streamChatMessage).toHaveBeenCalledTimes(2);
    const secondArgs = streamChatMessage.mock.calls[1][0];
    expect(secondArgs.clientMessageId).toBe(firstArgs.clientMessageId);
    expect(secondArgs.message).toBe('你好');
    expect(secondArgs.sessionId).toBe('ses-zhixia');
    expect(secondArgs.history).toEqual([]);
    expect(slot.messages).toHaveLength(3);
    expect(slot.messages[1]).toMatchObject({
      id: 'srv-user-2',
      role: 'user',
      content: '你好',
      clientMessageId: firstArgs.clientMessageId,
    });
    expect(slot.messages[2]).toMatchObject({
      id: 'srv-assistant-2',
      role: 'assistant',
      content: '这次收到了。',
    });
    expect(slot.failed).toBe(null);
    expect(slot.pending).toBe(false);
    expect(store.sessionSummaries.zhixia).toMatchObject({ messageCount: 3, preview: '这次收到了。' });
  });

  it('saves only the displayed part as an interrupted message when stopped mid-stream', async () => {
    const store = await connectStore();
    vi.useFakeTimers();
    const pending = deferred();
    let captured = null;
    streamChatMessage.mockImplementationOnce((options) => {
      captured = options;
      return pending.promise;
    });
    const sending = store.send('zhixia', '继续');
    expect(captured).toBeTruthy();
    expect(captured.sessionId).toBe('ses-zhixia');

    captured.onDelta('第一句。第二句');
    vi.advanceTimersByTime(60);
    expect(store.slotOf('zhixia').streamingText).toBe('第一');
    expect(store.stop('zhixia')).toBe(true);
    expect(captured.signal.aborted).toBe(true);
    pending.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await sending;

    const slot = store.slotOf('zhixia');
    expect(slot.pending).toBe(false);
    expect(slot.streamingText).toBe('');
    expect(slot.failed).toBe(null);
    expect(slot.messages).toHaveLength(3);
    expect(slot.messages[2]).toMatchObject({ role: 'assistant', content: '第一', stopped: true });
    expect(slot.lastMessage).toBe('第一');
    const session = store.sessions.zhixia;
    expect(session.messages).toHaveLength(3);
    expect(session.messages[2]).toMatchObject({
      role: 'assistant',
      kind: 'normal',
      content: '第一',
      interrupted: true,
    });
    expect(store.sessionSummaries.zhixia).toMatchObject({ messageCount: 3, preview: '第一' });
    expect(store.pendingBySession['ses-zhixia']).toBe(false);
    expect(store.stop('zhixia')).toBe(false);
    const persisted = JSON.parse(memory.getItem(STORAGE_KEY));
    expect(persisted.conversations.zhixia.messages[2]).toMatchObject({ content: '第一', stopped: true });
  });

  it('turns a stop before any text is shown into a retryable failure reusing the clientMessageId', async () => {
    const store = await connectStore();
    vi.useFakeTimers();
    const pending = deferred();
    let captured = null;
    streamChatMessage.mockImplementationOnce((options) => {
      captured = options;
      return pending.promise;
    });
    const sending = store.send('zhixia', '继续');
    captured.onDelta('第一句');
    expect(store.stop('zhixia')).toBe(true);
    pending.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await sending;

    const slot = store.slotOf('zhixia');
    expect(slot.messages).toHaveLength(2);
    expect(slot.pending).toBe(false);
    expect(slot.failed).toEqual({
      message: '继续',
      history: [],
      error: '已停止生成，点击重试可以重新回应这条消息。',
      retryable: true,
      stopped: true,
      clientMessageId: captured.clientMessageId,
    });
    expect(store.sessions.zhixia.messages).toHaveLength(2);
    expect(store.sessionSummaries.zhixia.messageCount).toBe(2);
    expect(store.pendingBySession['ses-zhixia']).toBe(false);

    vi.useRealTimers();
    streamChatMessage.mockImplementationOnce((options) => {
      options.onDone?.({
        reply: '重新回应',
        sessionId: 'ses-zhixia',
        userMessageId: 'u-retry',
        assistantMessageId: 'a-retry',
        state: {},
        story: [],
      });
      return Promise.resolve('重新回应');
    });
    await expect(store.retry('zhixia')).resolves.toBe(true);
    expect(streamChatMessage.mock.calls[1][0].clientMessageId).toBe(captured.clientMessageId);
    expect(slot.messages).toHaveLength(3);
    expect(slot.messages[1]).toMatchObject({ id: 'u-retry', role: 'user', content: '继续' });
    expect(slot.messages[2]).toMatchObject({ id: 'a-retry', role: 'assistant', content: '重新回应' });
    expect(slot.failed).toBe(null);
  });
});

describe('server mode session management', () => {
  it('archives and starts a new server session on clear / startNew', async () => {
    const store = await connectStore();
    const slot = store.slotOf('zhixia');
    slot.draft = '草稿';
    store.pendingBySession = { ...store.pendingBySession, 'ses-zhixia': true };

    createSession.mockResolvedValueOnce(
      makeSession({
        characterId: 'zhixia',
        id: 'ses-new',
        messages: [
          {
            id: 'n1',
            role: 'assistant',
            kind: 'greeting',
            content: '新的问候',
            createdAt: '2026-12-21T11:00:00.000Z',
          },
        ],
      }),
    );
    expect(await store.clear('zhixia')).toBe(true);
    expect(createSession).toHaveBeenLastCalledWith({ characterId: 'zhixia', reuseActive: false });
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-new');
    expect(store.sessions.zhixia.id).toBe('ses-new');
    expect(store.sessionSummaries.zhixia.id).toBe('ses-new');
    expect(slot.messages).toHaveLength(1);
    expect(slot.messages[0]).toMatchObject({ id: 'n1', content: '新的问候', isGreeting: true });
    expect(slot.draft).toBe('');
    expect(store.sessionEpochs.zhixia).toBe(1);
    expect(store.pendingBySession['ses-zhixia']).toBeUndefined();
    expect(store.pendingBySession['ses-new']).toBe(false);

    createSession.mockResolvedValueOnce(makeSession({ characterId: 'zhixia', id: 'ses-new2', messages: [] }));
    expect(await store.startNew('zhixia')).toBe(true);
    expect(createSession).toHaveBeenLastCalledWith({ characterId: 'zhixia', reuseActive: false });
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-new2');
    expect(store.sessionEpochs.zhixia).toBe(2);
    expect(slot.messages).toHaveLength(1);
    expect(slot.messages[0]).toMatchObject({ content: '知夏的问候', isGreeting: true });
    expect(slot.messages[0].id).toMatch(/^greeting-/);

    slot.pending = true;
    expect(await store.clear('zhixia')).toBe(false);
    expect(createSession).toHaveBeenCalledTimes(5);
    slot.pending = false;

    createSession.mockRejectedValueOnce(new ApiError('创建会话失败', { code: 'STORE_CORRUPTED', status: 500 }));
    expect(await store.clear('zhixia')).toBe(false);
    expect(store.serverWarning).toBe('创建会话失败');
    expect(store.sessionIdByCharacter.zhixia).toBe('ses-new2');
    expect(store.sessions.zhixia.id).toBe('ses-new2');
    expect(slot.messages).toHaveLength(1);
    expect(slot.messages[0].content).toBe('知夏的问候');
    expect(store.sessionEpochs.zhixia).toBe(3);
  });

  it('saves the current session via the saves API and rejects when unavailable', async () => {
    const localStore = setupStore();
    await expect(localStore.saveCurrent('zhixia', '雨夜存档')).rejects.toMatchObject({
      code: 'LOCAL_MODE',
      message: LOCAL_MODE_WARNING,
      retryable: false,
    });
    expect(createSaveRequest).not.toHaveBeenCalled();

    const store = await connectStore();
    store.sessionIdByCharacter = {};
    await expect(store.saveCurrent('zhixia', '雨夜存档')).rejects.toMatchObject({
      code: 'NO_SESSION',
      message: '当前没有可保存的会话。',
      retryable: false,
    });
    expect(createSaveRequest).not.toHaveBeenCalled();

    store.sessionIdByCharacter = { zhixia: 'ses-zhixia' };
    createSaveRequest.mockResolvedValue({
      id: 'sv-1',
      sessionId: 'ses-zhixia',
      name: '雨夜存档',
      kind: 'manual',
    });
    await expect(store.saveCurrent('zhixia', '雨夜存档', '备注')).resolves.toEqual({
      id: 'sv-1',
      sessionId: 'ses-zhixia',
      name: '雨夜存档',
      kind: 'manual',
    });
    expect(createSaveRequest).toHaveBeenLastCalledWith({
      sessionId: 'ses-zhixia',
      name: '雨夜存档',
      note: '备注',
    });
    await store.saveCurrent('zhixia', '默认备注');
    expect(createSaveRequest).toHaveBeenLastCalledWith({
      sessionId: 'ses-zhixia',
      name: '默认备注',
      note: '',
    });
  });

  it('hydrates, switches and clears story store entries with the session lifecycle', async () => {
    const store = await connectStore();
    const storyStore = useStoryStore();
    expect(storyStore.entryOf('ses-zhixia')).toBeTruthy();
    expect(storyStore.entryOf('ses-baiye')).toBeTruthy();
    expect(storyStore.entryOf('ses-natsume')).toBeTruthy();

    const loaded = makeSession({
      characterId: 'zhixia',
      id: 'ses-loaded',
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
    });
    expect(store.loadSession(loaded)).toBe(true);
    expect(storyStore.entryOf('ses-zhixia')).toBe(null);
    expect(storyStore.entryOf('ses-loaded')).toMatchObject({
      characterId: 'zhixia',
      state: { chapterId: 'zhixia-ch2', affinity: 88, endingId: 'zhixia.ending.rain_clear' },
      ending: { id: 'zhixia.ending.rain_clear', title: '雨停之后', epilogue: '雨停了。' },
      endingVisible: true,
    });
    expect(storyStore.entryOf('ses-baiye')).toBeTruthy();

    createSession.mockResolvedValueOnce(
      makeSession({ characterId: 'zhixia', id: 'ses-new', messages: [] }),
    );
    await expect(store.startNew('zhixia')).resolves.toBe(true);
    expect(storyStore.entryOf('ses-loaded')).toBe(null);
    expect(storyStore.entryOf('ses-new')).toMatchObject({
      characterId: 'zhixia',
      state: { chapterId: 'zhixia-ch1', affinity: 0, endingId: null },
      endingVisible: false,
    });

    store.hydrate([{ id: 'zhixia', name: '林知夏', greeting: '知夏的问候' }]);
    expect(storyStore.bySession).toEqual({});
  });

  it('resets all server session state when the hydrated roster changes', async () => {
    const store = await connectStore();
    store.hydrate([{ id: 'zhixia', name: '林知夏', greeting: '知夏的问候' }]);

    expect(store.hydratedKey).toBe('zhixia');
    expect(Object.keys(store.conversations)).toEqual(['zhixia']);
    expect(store.sessions).toEqual({});
    expect(store.sessionIdByCharacter).toEqual({});
    expect(store.sessionSummaries).toEqual({});
    expect(store.sessionEpochs).toEqual({});
    expect(store.pendingBySession).toEqual({});
    expect(store.playerReady).toBe(false);
    expect(store.serverMode).toBe(false);
    expect(store.serverConnecting).toBe(false);
    expect(store.serverWarning).toBe('');
    expect(store.serverError).toBe('');
    expect(store.streamStates.size).toBe(0);
    expect(store.controllers.size).toBe(0);
    expect(store.slotOf('zhixia').messages).toHaveLength(1);
  });
});
