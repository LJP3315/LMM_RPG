import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { ApiError } from '@/api/http';
import {
  createSave as createSaveRequest,
  deleteSave as deleteSaveRequest,
  exportAllSaves as exportAllSavesRequest,
  exportSave as exportSaveRequest,
  importSaves as importSavesRequest,
  listSaves,
  loadSave as loadSaveRequest,
  updateSave as updateSaveRequest,
} from '@/api/saves';
import { listSessions } from '@/api/sessions';
import { useChatStore } from '@/stores/chat';
import { useArchiveStore } from '@/stores/archive';
import { triggerDownload } from '@/utils/download';

vi.mock('@/api/saves', () => ({
  listSaves: vi.fn(),
  loadSave: vi.fn(),
  createSave: vi.fn(),
  updateSave: vi.fn(),
  deleteSave: vi.fn(),
  exportSave: vi.fn(),
  exportAllSaves: vi.fn(),
  importSaves: vi.fn(),
}));
vi.mock('@/api/sessions', () => ({ listSessions: vi.fn() }));
vi.mock('@/utils/download', () => ({ triggerDownload: vi.fn() }));
vi.mock('@/stores/chat', () => ({ useChatStore: vi.fn() }));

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

function makeSummary(overrides = {}) {
  return {
    id: 'sv-1',
    sessionId: 'ses-1',
    characterId: 'zhixia',
    name: '雨夜存档',
    kind: 'manual',
    createdAt: '2026-12-21T10:00:00.000Z',
    messageCount: 4,
    chapterId: 'zhixia-ch1',
    endingId: null,
    preview: '最近一条消息',
    ...overrides,
  };
}

let store;
let chatStore;

beforeEach(() => {
  setActivePinia(createPinia());
  store = useArchiveStore();
  chatStore = { loadSession: vi.fn() };
  useChatStore.mockReturnValue(chatStore);
  listSaves.mockReset();
  listSessions.mockReset();
  loadSaveRequest.mockReset();
  createSaveRequest.mockReset();
  updateSaveRequest.mockReset();
  deleteSaveRequest.mockReset();
  exportSaveRequest.mockReset();
  exportAllSavesRequest.mockReset();
  importSavesRequest.mockReset();
  triggerDownload.mockReset();
});

describe('loadArchive', () => {
  it('loads sessions and saves, normalizes summaries and tracks active sessions', async () => {
    const pending = deferred();
    listSessions.mockReturnValue(pending.promise);
    listSaves.mockResolvedValue({
      saves: [
        makeSummary({ id: 'sv-1', kind: 'auto', messageCount: 2 }),
        { id: 'sv-2', name: '导入的存档', kind: 'manual', importedAt: '2026-12-20T00:00:00.000Z' },
      ],
    });

    const promise = store.loadArchive();
    expect(store.loading).toBe(true);
    expect(store.error).toBe('');

    pending.resolve({
      sessions: [
        { id: 'ses-1', characterId: 'zhixia', status: 'active' },
        { id: 'ses-2', characterId: 'baiye', status: 'archived' },
        { id: 'ses-3', characterId: 'natsume', status: 'active' },
      ],
    });

    await expect(promise).resolves.toBe(true);
    expect(store.loading).toBe(false);
    expect(store.error).toBe('');
    expect(store.sessions).toHaveLength(3);
    expect(store.activeSessionIdByCharacter).toEqual({ zhixia: 'ses-1', natsume: 'ses-3' });
    expect(store.saves).toEqual([
      {
        id: 'sv-1',
        sessionId: 'ses-1',
        characterId: 'zhixia',
        name: '雨夜存档',
        kind: 'auto',
        createdAt: '2026-12-21T10:00:00.000Z',
        importedAt: null,
        messageCount: 2,
        chapterId: 'zhixia-ch1',
        endingId: null,
        preview: '最近一条消息',
      },
      {
        id: 'sv-2',
        sessionId: null,
        characterId: null,
        name: '导入的存档',
        kind: 'manual',
        createdAt: null,
        importedAt: '2026-12-20T00:00:00.000Z',
        messageCount: 0,
        chapterId: null,
        endingId: null,
        preview: '',
      },
    ]);
    expect(store.manualSaves.map((save) => save.id)).toEqual(['sv-2']);
    expect(store.autoSaves.map((save) => save.id)).toEqual(['sv-1']);
  });

  it('keeps partial results and joins error messages when one request fails', async () => {
    listSessions.mockRejectedValue(new ApiError('会话列表加载失败', { code: 'X', status: 500 }));
    listSaves.mockResolvedValue({ saves: [makeSummary()] });

    await expect(store.loadArchive()).resolves.toBe(false);
    expect(store.error).toBe('会话列表加载失败');
    expect(store.sessions).toEqual([]);
    expect(store.saves).toHaveLength(1);
    expect(store.loading).toBe(false);
  });

  it('joins both error messages and tolerates malformed payloads', async () => {
    listSessions.mockResolvedValue({});
    listSaves.mockRejectedValue(new ApiError('存档列表加载失败', { code: 'Y', status: 500 }));

    await expect(store.loadArchive()).resolves.toBe(false);
    expect(store.sessions).toEqual([]);
    expect(store.saves).toEqual([]);
    expect(store.error).toBe('存档列表加载失败');

    listSessions.mockRejectedValue(new ApiError('会话错误', { code: 'X' }));
    listSaves.mockRejectedValue(new ApiError('存档错误', { code: 'Y' }));
    await expect(store.loadArchive()).resolves.toBe(false);
    expect(store.error).toBe('会话错误 存档错误');
  });
});

describe('createSave', () => {
  it('inserts the new save sorted by createdAt desc and replaces duplicates', async () => {
    store.saves = [
      { id: 'sv-old', name: '旧', kind: 'manual', createdAt: '2026-12-20T10:00:00.000Z' },
      { id: 'sv-mid', name: '中', kind: 'manual', createdAt: '2026-12-21T09:00:00.000Z' },
    ];
    createSaveRequest.mockResolvedValue(makeSummary({ id: 'sv-new', name: '新', createdAt: '2026-12-21T11:00:00.000Z' }));

    const created = await store.createSave('ses-1', '新', '备注');

    expect(createSaveRequest).toHaveBeenCalledWith({ sessionId: 'ses-1', name: '新', note: '备注' });
    expect(created).toMatchObject({ id: 'sv-new', name: '新', kind: 'manual', messageCount: 4 });
    expect(store.saves.map((save) => save.id)).toEqual(['sv-new', 'sv-mid', 'sv-old']);

    createSaveRequest.mockResolvedValue(makeSummary({ id: 'sv-mid', name: '更新', createdAt: '2026-12-21T12:00:00.000Z' }));
    await store.createSave('ses-1', '更新');
    expect(store.saves.map((save) => save.id)).toEqual(['sv-mid', 'sv-new', 'sv-old']);
  });

  it('defaults note to an empty string', async () => {
    createSaveRequest.mockResolvedValue(makeSummary());
    await store.createSave('ses-1', '雨夜存档');
    expect(createSaveRequest).toHaveBeenCalledWith({ sessionId: 'ses-1', name: '雨夜存档', note: '' });
  });
});

describe('loadSave', () => {
  it('applies the returned session to the chat store and refreshes sessions in branch mode', async () => {
    store.sessions = [
      { id: 'ses-old', characterId: 'zhixia', status: 'active' },
      { id: 'ses-other', characterId: 'baiye', status: 'active' },
    ];
    const session = { id: 'ses-new', characterId: 'zhixia', status: 'active', messages: [] };
    loadSaveRequest.mockResolvedValue({ session, archivedSessionId: 'ses-old', mode: 'branch' });
    const refresh = deferred();
    listSessions.mockReturnValue(refresh.promise);

    const result = await store.loadSave('sv-1');

    expect(loadSaveRequest).toHaveBeenCalledWith('sv-1', 'branch');
    expect(chatStore.loadSession).toHaveBeenCalledWith(session);
    expect(store.activeSessionIdByCharacter).toEqual({ zhixia: 'ses-new' });
    expect(store.sessions.find((item) => item.id === 'ses-old').status).toBe('archived');
    expect(store.sessions.find((item) => item.id === 'ses-other').status).toBe('active');
    expect(result).toEqual({ session, archivedSessionId: 'ses-old', mode: 'branch' });

    refresh.resolve({
      sessions: [
        { id: 'ses-old', characterId: 'zhixia', status: 'archived' },
        { id: 'ses-new', characterId: 'zhixia', status: 'active' },
      ],
    });
    await flush();
    expect(store.sessions.map((item) => item.id)).toEqual(['ses-old', 'ses-new']);
  });

  it('passes overwrite mode through and keeps sessions untouched until the refresh resolves', async () => {
    store.sessions = [{ id: 'ses-old', characterId: 'zhixia', status: 'active' }];
    const session = { id: 'ses-overwrite', characterId: 'zhixia', status: 'active', messages: [] };
    loadSaveRequest.mockResolvedValue({ session, checkpointSaveId: 'sv-cp', mode: 'overwrite' });
    const refresh = deferred();
    listSessions.mockReturnValue(refresh.promise);

    const result = await store.loadSave('sv-1', 'overwrite');

    expect(loadSaveRequest).toHaveBeenCalledWith('sv-1', 'overwrite');
    expect(chatStore.loadSession).toHaveBeenCalledWith(session);
    expect(result).toEqual({ session, checkpointSaveId: 'sv-cp', mode: 'overwrite' });
    expect(store.sessions.find((item) => item.id === 'ses-old').status).toBe('active');
    expect(store.activeSessionIdByCharacter).toEqual({ zhixia: 'ses-overwrite' });

    refresh.resolve({ sessions: [{ id: 'ses-overwrite', characterId: 'zhixia', status: 'active' }] });
    await flush();
    expect(store.sessions.map((item) => item.id)).toEqual(['ses-overwrite']);
  });

  it('ignores responses without a session and silently tolerates refresh failures', async () => {
    loadSaveRequest.mockResolvedValue({ mode: 'branch' });
    await store.loadSave('sv-1');
    expect(chatStore.loadSession).not.toHaveBeenCalled();

    const session = { id: 'ses-new', characterId: 'zhixia', status: 'active' };
    loadSaveRequest.mockResolvedValue({ session, archivedSessionId: 'ses-old', mode: 'branch' });
    store.sessions = [{ id: 'ses-old', characterId: 'zhixia', status: 'active' }];
    listSessions.mockRejectedValue(new ApiError('离线', { code: 'NETWORK_ERROR' }));
    await store.loadSave('sv-1');
    await flush();
    expect(store.sessions.find((item) => item.id === 'ses-old').status).toBe('archived');
    expect(store.error).toBe('');
  });
});

describe('renameSave', () => {
  it('merges the PATCH summary into the local list and preserves importedAt', async () => {
    store.saves = [
      {
        id: 'sv-1',
        sessionId: 'ses-1',
        characterId: 'zhixia',
        name: '旧名字',
        kind: 'manual',
        createdAt: '2026-12-20T10:00:00.000Z',
        importedAt: '2026-12-20T11:00:00.000Z',
        messageCount: 3,
        chapterId: null,
        endingId: null,
        preview: 'p',
      },
      { id: 'sv-2', name: '其他', kind: 'manual', createdAt: '2026-12-21T10:00:00.000Z' },
    ];
    updateSaveRequest.mockResolvedValue(
      makeSummary({ id: 'sv-1', name: '新名字', createdAt: '2026-12-21T12:00:00.000Z' }),
    );

    const updated = await store.renameSave('sv-1', { name: '新名字', note: '新备注' });

    expect(updateSaveRequest).toHaveBeenCalledWith('sv-1', { name: '新名字', note: '新备注' });
    expect(updated).toMatchObject({
      id: 'sv-1',
      name: '新名字',
      importedAt: '2026-12-20T11:00:00.000Z',
      kind: 'manual',
    });
    expect(store.saves.map((save) => save.id)).toEqual(['sv-1', 'sv-2']);
    expect(store.saves[0].name).toBe('新名字');
  });

  it('returns null when the response is not a valid summary', async () => {
    store.saves = [{ id: 'sv-1', name: '旧名字', kind: 'manual', createdAt: null }];
    updateSaveRequest.mockResolvedValue(null);
    await expect(store.renameSave('sv-1', { name: 'x' })).resolves.toBe(null);
    expect(store.saves[0].name).toBe('旧名字');
  });
});

describe('removeSave', () => {
  it('deletes a save and removes it from the list', async () => {
    store.saves = [{ id: 'sv-1' }, { id: 'sv-2' }];
    deleteSaveRequest.mockResolvedValue(undefined);
    await store.removeSave('sv-1');
    expect(deleteSaveRequest).toHaveBeenCalledWith('sv-1');
    expect(store.saves.map((save) => save.id)).toEqual(['sv-2']);
  });

  it('keeps the list unchanged when deletion fails', async () => {
    store.saves = [{ id: 'sv-1' }];
    deleteSaveRequest.mockRejectedValue(new ApiError('删除失败', { code: 'X' }));
    await expect(store.removeSave('sv-1')).rejects.toMatchObject({ message: '删除失败' });
    expect(store.saves.map((save) => save.id)).toEqual(['sv-1']);
  });
});

describe('export actions', () => {
  it('downloads a single export and reports the filename', async () => {
    exportSaveRequest.mockResolvedValue({ filename: '雨夜.json', text: '{"format":"echoes.save"}' });
    triggerDownload.mockReturnValue(true);

    await expect(store.exportSave('sv-1')).resolves.toEqual({ ok: true, filename: '雨夜.json', count: 1 });
    expect(exportSaveRequest).toHaveBeenCalledWith('sv-1');
    expect(triggerDownload).toHaveBeenCalledWith('雨夜.json', '{"format":"echoes.save"}');
  });

  it('throws when the browser cannot download', async () => {
    exportSaveRequest.mockResolvedValue({ filename: 'a.json', text: '{}' });
    triggerDownload.mockReturnValue(false);
    await expect(store.exportSave('sv-1')).rejects.toThrow('当前环境无法下载文件。');
  });

  it('skips downloading an empty export-all envelope', async () => {
    exportAllSavesRequest.mockResolvedValue({
      filename: 'echoes-saves.json',
      text: '{"format":"echoes.saves","saves":[]}',
      envelope: { format: 'echoes.saves', saves: [] },
    });

    await expect(store.exportAllSaves()).resolves.toEqual({ ok: false, empty: true, count: 0 });
    expect(exportAllSavesRequest).toHaveBeenCalledWith({});
    expect(triggerDownload).not.toHaveBeenCalled();
  });

  it('downloads all saves with an optional character filter', async () => {
    exportAllSavesRequest.mockResolvedValue({
      filename: 'echoes-saves.json',
      text: '{"format":"echoes.saves","saves":[{},{}]}',
      envelope: { format: 'echoes.saves', saves: [{}, {}] },
    });
    triggerDownload.mockReturnValue(true);

    await expect(store.exportAllSaves({ characterId: 'zhixia' })).resolves.toEqual({
      ok: true,
      filename: 'echoes-saves.json',
      count: 2,
    });
    expect(exportAllSavesRequest).toHaveBeenCalledWith({ characterId: 'zhixia' });
    expect(triggerDownload).toHaveBeenCalledWith('echoes-saves.json', '{"format":"echoes.saves","saves":[{},{}]}');
  });
});

describe('importSaves', () => {
  it('merges imported summaries, dedupes by id and refreshes the full list in the background', async () => {
    store.saves = [
      { id: 'sv-existing', name: '已有', kind: 'manual', createdAt: '2026-12-21T10:00:00.000Z' },
      { id: 'sv-dup', name: '旧导入', kind: 'manual', createdAt: '2026-12-19T10:00:00.000Z' },
    ];
    importSavesRequest.mockResolvedValue({
      imported: 2,
      saves: [
        makeSummary({ id: 'sv-dup', name: '新导入', createdAt: '2026-12-21T12:00:00.000Z', importedAt: '2026-12-21T12:30:00.000Z' }),
        { id: 'sv-new', characterId: 'baiye', name: '白夜的存档', kind: 'manual', createdAt: '2026-12-21T11:00:00.000Z', importedAt: '2026-12-21T12:30:00.000Z' },
      ],
    });
    const refresh = deferred();
    listSaves.mockReturnValue(refresh.promise);

    const envelope = { format: 'echoes.saves', formatVersion: 1, saves: [] };
    const result = await store.importSaves(envelope);

    expect(importSavesRequest).toHaveBeenCalledWith(envelope);
    expect(result.imported).toBe(2);
    expect(result.saves.map((save) => save.id)).toEqual(['sv-dup', 'sv-new']);
    expect(store.saves.map((save) => save.id)).toEqual(['sv-dup', 'sv-new', 'sv-existing']);
    expect(store.saves[0].name).toBe('新导入');

    // 服务端按 createdAt 倒序返回
    refresh.resolve({
      saves: [
        makeSummary({ id: 'sv-dup', name: '新导入', createdAt: '2026-12-21T12:00:00.000Z', importedAt: '2026-12-21T12:30:00.000Z' }),
        makeSummary({ id: 'sv-new', name: '白夜的存档', createdAt: '2026-12-21T11:00:00.000Z', importedAt: '2026-12-21T12:30:00.000Z' }),
        makeSummary({ id: 'sv-existing', name: '已有', createdAt: '2026-12-21T10:00:00.000Z' }),
      ],
    });
    await flush();
    expect(store.saves.map((save) => save.id)).toEqual(['sv-dup', 'sv-new', 'sv-existing']);
  });

  it('falls back to the returned count and skips refresh when nothing was imported', async () => {
    importSavesRequest.mockResolvedValue({ saves: [] });
    await expect(store.importSaves({ format: 'echoes.saves', formatVersion: 1, saves: [] })).resolves.toEqual({
      imported: 0,
      saves: [],
    });
    expect(listSaves).not.toHaveBeenCalled();

    importSavesRequest.mockResolvedValue({ saves: [makeSummary({ id: 'sv-9' })] });
    listSaves.mockRejectedValue(new ApiError('离线', { code: 'NETWORK_ERROR' }));
    const result = await store.importSaves({ format: 'echoes.save', formatVersion: 1, save: {} });
    expect(result.imported).toBe(1);
    expect(store.saves.map((save) => save.id)).toEqual(['sv-9']);
    await flush();
    expect(store.saves.map((save) => save.id)).toEqual(['sv-9']);
  });
});
