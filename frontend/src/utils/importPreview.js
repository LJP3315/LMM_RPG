import { IMPORT_MAX_BYTES } from '@/config/constants';
import { endingTitleOf } from '@/config/story';
import { describeImportSave } from '@/utils/saveFormat';

export const IMPORT_FORMAT_ERROR = '不是有效的存档导出文件。';
export const IMPORT_VERSION_ERROR = '导出文件版本不受支持。';
export const IMPORT_COUNT_ERROR = '导入的存档数量必须在 1 到 20 之间。';
export const IMPORT_TOO_LARGE_ERROR = '导入文件超过 2 MB 上限。';

/**
 * 从导入信封中提取待预览的存档列表（不信任外部数据，只做浅层结构判断）。
 * 返回 null 表示结构不合法。
 */
export function extractImportSaves(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return null;
  if (envelope.format === 'echoes.save') {
    if (!envelope.save || typeof envelope.save !== 'object' || Array.isArray(envelope.save)) return null;
    return [envelope.save];
  }
  if (envelope.format === 'echoes.saves') {
    if (!Array.isArray(envelope.saves)) return null;
    return envelope.saves;
  }
  return null;
}

/**
 * 根据角色名称表生成单条存档的预览信息（全部按纯文本展示）。
 * characterNames: { [characterId]: name }
 */
export function describeImportItem(save, characterNames = {}) {
  const base = describeImportSave(save);
  const snapshot = save && save.snapshot && typeof save.snapshot === 'object' ? save.snapshot : {};
  const story = snapshot.story && typeof snapshot.story === 'object' ? snapshot.story : {};
  const endingId = typeof story.endingId === 'string' ? story.endingId : '';
  const characterName =
    (base.characterId && characterNames[base.characterId]) || base.characterId || '未知角色';
  return {
    name: base.name,
    characterId: base.characterId,
    characterName,
    messageCount: base.messageCount,
    hasEnding: base.hasEnding,
    endingTitle: base.hasEnding ? endingTitleOf(base.characterId, endingId) : null,
  };
}

/**
 * 解析导入文件文本，返回预览数据或可直接展示的错误。
 * @param {string} text 文件内容
 * @param {{ filename?: string, size?: number, characterNames?: Record<string,string> }} options
 */
export function parseImportFileText(text, { filename = '', size, characterNames = {} } = {}) {
  const byteSize =
    Number.isFinite(size) ? size : typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(String(text ?? '')).length : String(text ?? '').length;
  if (byteSize > IMPORT_MAX_BYTES) {
    return { ok: false, error: IMPORT_TOO_LARGE_ERROR, code: 'PAYLOAD_TOO_LARGE' };
  }

  let envelope;
  try {
    envelope = JSON.parse(String(text ?? ''));
  } catch {
    return { ok: false, error: IMPORT_FORMAT_ERROR, code: 'INVALID_EXPORT_FORMAT' };
  }

  const saves = extractImportSaves(envelope);
  if (!saves) {
    return { ok: false, error: IMPORT_FORMAT_ERROR, code: 'INVALID_EXPORT_FORMAT' };
  }
  if (envelope.formatVersion !== 1) {
    return { ok: false, error: IMPORT_VERSION_ERROR, code: 'EXPORT_VERSION_UNSUPPORTED' };
  }
  if (saves.length < 1 || saves.length > 20) {
    return { ok: false, error: IMPORT_COUNT_ERROR, code: 'IMPORT_VALIDATION_FAILED' };
  }
  // 任意一项不是对象都无法预览，按格式错误拒绝
  if (saves.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    return { ok: false, error: IMPORT_FORMAT_ERROR, code: 'INVALID_EXPORT_FORMAT' };
  }

  const items = saves.map((save) => describeImportItem(save, characterNames));
  return {
    ok: true,
    preview: {
      filename: filename || '未命名文件',
      format: envelope.format,
      count: items.length,
      items,
      envelope,
    },
  };
}
