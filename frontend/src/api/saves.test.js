import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, request } from '@/api/http';
import {
  createSave,
  deleteSave,
  exportAllSaves,
  exportSave,
  getSave,
  getSaveMessages,
  importSaves,
  listSaves,
  loadSave,
  parseContentDispositionFilename,
  updateSave,
} from '@/api/saves';

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, request: vi.fn() };
});

vi.mock('@/utils/playerId', () => ({
  getPlayerId: vi.fn(() => '11111111-1111-4111-8111-111111111111'),
}));

function exportResponse({ text = '{}', header = null, ok = true, status = 200, json } = {}) {
  return {
    ok,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-disposition' ? header : null) },
    text: vi.fn(async () => text),
    json: vi.fn(async () => {
      if (typeof json === 'function') return json();
      return json;
    }),
  };
}

let fetchMock;

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('saves api requests', () => {
  it('lists saves with only valid filters', async () => {
    await listSaves();
    expect(request).toHaveBeenLastCalledWith({ url: '/saves', method: 'GET', params: {} });

    await listSaves({ characterId: 'zhixia', kind: 'manual' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves',
      method: 'GET',
      params: { characterId: 'zhixia', kind: 'manual' },
    });

    await listSaves({ characterId: '', kind: 'auto' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves',
      method: 'GET',
      params: { kind: 'auto' },
    });

    await listSaves({ characterId: 'zhixia', kind: 'bogus' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves',
      method: 'GET',
      params: { characterId: 'zhixia' },
    });
  });

  it('fetches and paginates saves with encoded ids', async () => {
    await getSave('save/1');
    expect(request).toHaveBeenLastCalledWith({ url: '/saves/save%2F1', method: 'GET' });

    await getSaveMessages('save 1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves/save%201/messages',
      method: 'GET',
      params: { limit: 50 },
    });

    await getSaveMessages('save-1', { limit: 10, before: 'msg-2' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves/save-1/messages',
      method: 'GET',
      params: { limit: 10, before: 'msg-2' },
    });
  });

  it('creates, updates, deletes and loads saves', async () => {
    await createSave({ sessionId: 'ses-1', name: '雨夜存档' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves',
      method: 'POST',
      data: { sessionId: 'ses-1', name: '雨夜存档', note: '' },
    });

    await createSave({ sessionId: 'ses-1', name: '雨夜存档', note: '备注' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves',
      method: 'POST',
      data: { sessionId: 'ses-1', name: '雨夜存档', note: '备注' },
    });

    await updateSave('save-1', { name: '新名字' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves/save-1',
      method: 'PATCH',
      data: { name: '新名字' },
    });

    await deleteSave('save-1');
    expect(request).toHaveBeenLastCalledWith({ url: '/saves/save-1', method: 'DELETE' });

    await loadSave('save-1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves/save-1/load',
      method: 'POST',
      data: { mode: 'branch' },
    });

    await loadSave('save-1', 'overwrite');
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves/save-1/load',
      method: 'POST',
      data: { mode: 'overwrite' },
    });
  });

  it('posts the import envelope as-is', async () => {
    const envelope = { format: 'echoes.save', formatVersion: 1, save: { name: 'x' } };
    await importSaves(envelope);
    expect(request).toHaveBeenLastCalledWith({
      url: '/saves/import',
      method: 'POST',
      data: envelope,
    });
  });
});

describe('parseContentDispositionFilename', () => {
  it('prefers RFC 5987 filename* and decodes UTF-8', () => {
    expect(
      parseContentDispositionFilename(
        `attachment; filename*=UTF-8''%E9%9B%A8%E5%A4%9C.json; filename="fallback.json"`,
      ),
    ).toBe('雨夜.json');
    expect(parseContentDispositionFilename(`attachment; filename*=utf-8''%E9%9B%A8.json`)).toBe('雨.json');
  });

  it('reads quoted and unquoted filename parameters', () => {
    expect(parseContentDispositionFilename('attachment; filename="echoes-saves.json"')).toBe(
      'echoes-saves.json',
    );
    expect(parseContentDispositionFilename('attachment; filename=echoes-save.json')).toBe(
      'echoes-save.json',
    );
    expect(parseContentDispositionFilename('attachment; filename="a;b.json"')).toBe('a;b.json');
  });

  it('returns the raw value when percent decoding fails and empty string when missing', () => {
    expect(parseContentDispositionFilename(`attachment; filename*=UTF-8''%E9%9B`)).toBe('%E9%9B');
    expect(parseContentDispositionFilename('attachment')).toBe('');
    expect(parseContentDispositionFilename('')).toBe('');
    expect(parseContentDispositionFilename(undefined)).toBe('');
  });
});

describe('export requests', () => {
  it('downloads a single save with the player header and parses the envelope', async () => {
    const envelope = { format: 'echoes.save', formatVersion: 1, save: { name: '雨夜存档' } };
    const text = JSON.stringify(envelope);
    fetchMock.mockResolvedValue(
      exportResponse({ text, header: `attachment; filename*=UTF-8''%E9%9B%A8%E5%A4%9C.json` }),
    );

    const result = await exportSave('save/1');

    expect(fetchMock).toHaveBeenCalledWith('/api/saves/save%2F1/export', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Player-Id': '11111111-1111-4111-8111-111111111111',
      },
    });
    expect(result).toEqual({ filename: '雨夜.json', envelope, text });
  });

  it('falls back to safe filenames when Content-Disposition is missing', async () => {
    fetchMock.mockResolvedValue(exportResponse({ text: JSON.stringify({ format: 'echoes.save' }) }));
    expect((await exportSave('save-1')).filename).toBe('echoes-save.json');

    fetchMock.mockResolvedValue(
      exportResponse({ text: JSON.stringify({ format: 'echoes.saves', saves: [] }) }),
    );
    expect((await exportAllSaves()).filename).toBe('echoes-saves.json');
  });

  it('exports all saves with an optional character filter', async () => {
    fetchMock.mockResolvedValue(exportResponse({ text: JSON.stringify({ format: 'echoes.saves', saves: [] }) }));

    await exportAllSaves();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/saves/export', expect.any(Object));

    await exportAllSaves({ characterId: 'zhixia' });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/saves/export?characterId=zhixia', expect.any(Object));

    await exportAllSaves({ characterId: '' });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/saves/export', expect.any(Object));
  });

  it('maps backend error payloads to ApiError', async () => {
    fetchMock.mockResolvedValue(
      exportResponse({
        ok: false,
        status: 404,
        json: {
          success: false,
          error: { code: 'SAVE_NOT_FOUND', message: '存档不存在或已被删除。', retryable: false },
        },
      }),
    );
    const error = await exportSave('missing').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: 'SAVE_NOT_FOUND',
      status: 404,
      retryable: false,
      message: '存档不存在或已被删除。',
    });
  });

  it('handles non-JSON error bodies safely', async () => {
    fetchMock.mockResolvedValue(
      exportResponse({
        ok: false,
        status: 500,
        json: () => {
          throw new Error('not json');
        },
      }),
    );
    const error = await exportAllSaves().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 500 });
  });

  it('reports invalid export JSON and network failures', async () => {
    fetchMock.mockResolvedValue(exportResponse({ text: 'not-json' }));
    const invalid = await exportSave('save-1').catch((e) => e);
    expect(invalid).toMatchObject({ name: 'ApiError', code: 'INVALID_EXPORT', retryable: true });

    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const network = await exportSave('save-1').catch((e) => e);
    expect(network).toMatchObject({ name: 'ApiError', code: 'NETWORK_ERROR', retryable: true });
  });
});
