import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES } from '@/config/constants';
import {
  IMPORT_COUNT_ERROR,
  IMPORT_FORMAT_ERROR,
  IMPORT_TOO_LARGE_ERROR,
  IMPORT_VERSION_ERROR,
  describeImportItem,
  extractImportSaves,
  parseImportFileText,
} from '@/utils/importPreview';

function makeSave(overrides = {}) {
  return {
    characterId: 'zhixia',
    name: '雨夜存档',
    note: '',
    createdAt: '2026-12-21T10:00:00.000Z',
    snapshot: {
      characterId: 'zhixia',
      messages: [{ role: 'user', content: '你好' }],
      memory: { facts: [] },
      story: { chapterId: 'zhixia-ch1', affinity: 10, endingId: null },
      stats: {},
    },
    ...overrides,
  };
}

function makeEnvelope(saves, overrides = {}) {
  return { format: 'echoes.saves', formatVersion: 1, exportedAt: '2026-12-21T10:00:00.000Z', saves, ...overrides };
}

describe('extractImportSaves', () => {
  it('extracts a single save from echoes.save', () => {
    const save = makeSave();
    expect(extractImportSaves({ format: 'echoes.save', save })).toEqual([save]);
  });

  it('extracts the saves array from echoes.saves', () => {
    const saves = [makeSave(), makeSave({ name: '第二份' })];
    expect(extractImportSaves(makeEnvelope(saves))).toEqual(saves);
    expect(extractImportSaves(makeEnvelope([]))).toEqual([]);
  });

  it('rejects invalid structures', () => {
    expect(extractImportSaves(null)).toBe(null);
    expect(extractImportSaves([])).toBe(null);
    expect(extractImportSaves({})).toBe(null);
    expect(extractImportSaves({ format: 'other', save: makeSave() })).toBe(null);
    expect(extractImportSaves({ format: 'echoes.save', save: [] })).toBe(null);
    expect(extractImportSaves({ format: 'echoes.save' })).toBe(null);
    expect(extractImportSaves({ format: 'echoes.saves', saves: 'nope' })).toBe(null);
  });
});

describe('describeImportItem', () => {
  it('resolves character and ending names from metadata', () => {
    const item = describeImportItem(
      makeSave({ snapshot: { messages: [], story: { endingId: 'zhixia.ending.rain_clear' } } }),
      { zhixia: '林知夏' },
    );
    expect(item).toEqual({
      name: '雨夜存档',
      characterId: 'zhixia',
      characterName: '林知夏',
      messageCount: 0,
      hasEnding: true,
      endingTitle: '雨停之后',
    });
  });

  it('falls back to characterId and 未知角色, and returns null endingTitle when not ended', () => {
    expect(describeImportItem(makeSave(), {})).toMatchObject({
      characterName: 'zhixia',
      hasEnding: false,
      endingTitle: null,
    });
    expect(describeImportItem(makeSave({ characterId: '', snapshot: { messages: [] } }), {})).toMatchObject({
      characterName: '未知角色',
      hasEnding: false,
      endingTitle: null,
    });
    expect(
      describeImportItem(makeSave({ snapshot: { messages: [], story: { endingId: 'unknown.ending' } } }), {}),
    ).toMatchObject({ hasEnding: true, endingTitle: null });
  });
});

describe('parseImportFileText', () => {
  it('parses a single-save envelope and uses a default filename', () => {
    const save = makeSave();
    const result = parseImportFileText(JSON.stringify({ format: 'echoes.save', formatVersion: 1, save }), {
      characterNames: { zhixia: '林知夏' },
    });
    expect(result.ok).toBe(true);
    expect(result.preview.filename).toBe('未命名文件');
    expect(result.preview.format).toBe('echoes.save');
    expect(result.preview.count).toBe(1);
    expect(result.preview.items[0]).toMatchObject({
      name: '雨夜存档',
      characterName: '林知夏',
      messageCount: 1,
      hasEnding: false,
    });
    expect(result.preview.envelope.format).toBe('echoes.save');
  });

  it('parses a multi-save envelope and keeps the provided filename', () => {
    const result = parseImportFileText(JSON.stringify(makeEnvelope([makeSave(), makeSave({ name: '第二份' })])), {
      filename: 'echoes-saves.json',
    });
    expect(result.ok).toBe(true);
    expect(result.preview).toMatchObject({ filename: 'echoes-saves.json', format: 'echoes.saves', count: 2 });
    expect(result.preview.items.map((item) => item.name)).toEqual(['雨夜存档', '第二份']);
  });

  it('rejects files over the size limit before parsing', () => {
    const result = parseImportFileText('not json at all', { size: IMPORT_MAX_BYTES + 1 });
    expect(result).toEqual({ ok: false, error: IMPORT_TOO_LARGE_ERROR, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('measures UTF-8 byte length when size is not provided', () => {
    const oversized = 'a'.repeat(IMPORT_MAX_BYTES + 1);
    const result = parseImportFileText(oversized);
    expect(result).toEqual({ ok: false, error: IMPORT_TOO_LARGE_ERROR, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('rejects invalid JSON and unsupported envelopes', () => {
    expect(parseImportFileText('{broken')).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
      code: 'INVALID_EXPORT_FORMAT',
    });
    expect(parseImportFileText(JSON.stringify({ format: 'unknown', formatVersion: 1 }))).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
      code: 'INVALID_EXPORT_FORMAT',
    });
    expect(parseImportFileText(JSON.stringify({ format: 'echoes.saves', formatVersion: 1, saves: 'nope' }))).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
      code: 'INVALID_EXPORT_FORMAT',
    });
  });

  it('rejects unsupported format versions', () => {
    expect(parseImportFileText(JSON.stringify(makeEnvelope([makeSave()], { formatVersion: 2 })))).toEqual({
      ok: false,
      error: IMPORT_VERSION_ERROR,
      code: 'EXPORT_VERSION_UNSUPPORTED',
    });
    expect(parseImportFileText(JSON.stringify(makeEnvelope([makeSave()], { formatVersion: undefined })))).toEqual({
      ok: false,
      error: IMPORT_VERSION_ERROR,
      code: 'EXPORT_VERSION_UNSUPPORTED',
    });
  });

  it('rejects save counts outside 1..20', () => {
    expect(parseImportFileText(JSON.stringify(makeEnvelope([])))).toEqual({
      ok: false,
      error: IMPORT_COUNT_ERROR,
      code: 'IMPORT_VALIDATION_FAILED',
    });
    const tooMany = Array.from({ length: 21 }, (_, index) => makeSave({ name: `存档 ${index}` }));
    expect(parseImportFileText(JSON.stringify(makeEnvelope(tooMany)))).toEqual({
      ok: false,
      error: IMPORT_COUNT_ERROR,
      code: 'IMPORT_VALIDATION_FAILED',
    });
  });

  it('accepts the boundary counts of 1 and 20', () => {
    expect(parseImportFileText(JSON.stringify(makeEnvelope([makeSave()]))).preview.count).toBe(1);
    const twenty = Array.from({ length: 20 }, (_, index) => makeSave({ name: `存档 ${index}` }));
    expect(parseImportFileText(JSON.stringify(makeEnvelope(twenty))).preview.count).toBe(20);
  });

  it('rejects non-object entries in the saves array', () => {
    expect(parseImportFileText(JSON.stringify(makeEnvelope([makeSave(), null])))).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
      code: 'INVALID_EXPORT_FORMAT',
    });
    expect(parseImportFileText(JSON.stringify(makeEnvelope([makeSave(), 'oops'])))).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
      code: 'INVALID_EXPORT_FORMAT',
    });
  });
});
