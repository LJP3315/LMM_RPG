import { defineStore } from 'pinia';
import { toApiError } from '@/api/http';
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
import { triggerDownload } from '@/utils/download';
import { toTimestamp } from '@/utils/saveFormat';

function normalizeSaveSummary(save) {
  if (!save || typeof save !== 'object') return null;
  return {
    id: save.id,
    sessionId: save.sessionId ?? null,
    characterId: save.characterId ?? null,
    name: typeof save.name === 'string' ? save.name : '',
    kind: save.kind === 'auto' ? 'auto' : 'manual',
    createdAt: save.createdAt ?? null,
    importedAt: save.importedAt ?? null,
    messageCount: Number.isFinite(save.messageCount) ? save.messageCount : 0,
    chapterId: save.chapterId ?? null,
    endingId: save.endingId ?? null,
    preview: typeof save.preview === 'string' ? save.preview : '',
  };
}

function sortSaves(saves) {
  return [...saves].sort((a, b) => {
    const ta = toTimestamp(a?.createdAt) ?? 0;
    const tb = toTimestamp(b?.createdAt) ?? 0;
    if (tb !== ta) return tb - ta;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

function computeActiveByCharacter(sessions) {
  const active = {};
  for (const session of sessions) {
    if (session && session.status === 'active' && session.characterId) {
      active[session.characterId] = session.id;
    }
  }
  return active;
}

export const useArchiveStore = defineStore('archive', {
  state: () => ({
    sessions: [],
    saves: [],
    loading: false,
    error: '',
    activeSessionIdByCharacter: {},
  }),

  getters: {
    manualSaves: (state) => state.saves.filter((save) => save.kind === 'manual'),
    autoSaves: (state) => state.saves.filter((save) => save.kind === 'auto'),
  },

  actions: {
    /** 并行加载历史会话与存档；任一失败仍展示另一部分并给出错误提示 */
    async loadArchive() {
      this.loading = true;
      this.error = '';
      try {
        const [sessionsResult, savesResult] = await Promise.allSettled([listSessions(), listSaves()]);
        const errors = [];
        if (sessionsResult.status === 'fulfilled') {
          const sessions = Array.isArray(sessionsResult.value?.sessions) ? sessionsResult.value.sessions : [];
          this.sessions = sessions;
          this.activeSessionIdByCharacter = computeActiveByCharacter(sessions);
        } else {
          errors.push(toApiError(sessionsResult.reason).message);
        }
        if (savesResult.status === 'fulfilled') {
          const saves = Array.isArray(savesResult.value?.saves) ? savesResult.value.saves : [];
          this.saves = saves.map(normalizeSaveSummary).filter(Boolean);
        } else {
          errors.push(toApiError(savesResult.reason).message);
        }
        this.error = errors.join(' ');
        return errors.length === 0;
      } finally {
        this.loading = false;
      }
    },

    /** 后台刷新会话列表（读档/新建后调用），失败静默 */
    async _refreshSessions() {
      try {
        const result = await listSessions();
        const sessions = Array.isArray(result?.sessions) ? result.sessions : [];
        this.sessions = sessions;
        this.activeSessionIdByCharacter = computeActiveByCharacter(sessions);
      } catch {
        // 静默失败：本地状态已更新
      }
    },

    /** 后台刷新存档列表（导入后调用），失败静默 */
    async _refreshSaves() {
      try {
        const result = await listSaves();
        const saves = Array.isArray(result?.saves) ? result.saves : [];
        this.saves = saves.map(normalizeSaveSummary).filter(Boolean);
      } catch {
        // 静默失败：本地列表已合并导入结果
      }
    },

    /** 保存当前会话为手动存档，并更新本地列表 */
    async createSave(sessionId, name, note = '') {
      const summary = await createSaveRequest({ sessionId, name, note });
      const normalized = normalizeSaveSummary(summary);
      if (normalized) {
        this.saves = sortSaves([normalized, ...this.saves.filter((save) => save.id !== normalized.id)]);
      }
      return normalized;
    },

    /** 读档：调用服务端加载接口并把结果写入聊天 store */
    async loadSave(saveId, mode = 'branch') {
      const result = await loadSaveRequest(saveId, mode);
      const session = result?.session;
      if (session) {
        const chatStore = useChatStore();
        chatStore.loadSession(session);
        if (session.characterId) {
          this.activeSessionIdByCharacter = {
            ...this.activeSessionIdByCharacter,
            [session.characterId]: session.id,
          };
        }
        if (mode === 'branch' && result.archivedSessionId) {
          this.sessions = this.sessions.map((item) =>
            item.id === result.archivedSessionId ? { ...item, status: 'archived' } : item,
          );
        }
        this._refreshSessions();
      }
      return result;
    },

    /** 重命名存档 / 修改备注，并局部更新列表 */
    async renameSave(saveId, patch = {}) {
      const summary = await updateSaveRequest(saveId, patch);
      const normalized = normalizeSaveSummary(summary);
      if (normalized) {
        const existing = this.saves.find((save) => save.id === saveId);
        // PATCH 返回的摘要可能不含 importedAt，保留本地已有字段
        const merged = { ...normalized, importedAt: normalized.importedAt ?? existing?.importedAt ?? null };
        this.saves = sortSaves([merged, ...this.saves.filter((save) => save.id !== saveId)]);
        return merged;
      }
      return null;
    },

    /** 删除手动存档 */
    async removeSave(saveId) {
      await deleteSaveRequest(saveId);
      this.saves = this.saves.filter((save) => save.id !== saveId);
    },

    /** 导出单份存档并触发下载 */
    async exportSave(saveId) {
      const result = await exportSaveRequest(saveId);
      const ok = triggerDownload(result.filename, result.text);
      if (!ok) throw new Error('当前环境无法下载文件。');
      return { ok: true, filename: result.filename, count: 1 };
    },

    /** 导出全部手动存档；没有可导出的存档时不下载空文件 */
    async exportAllSaves({ characterId } = {}) {
      const result = await exportAllSavesRequest(characterId ? { characterId } : {});
      const saves = Array.isArray(result?.envelope?.saves) ? result.envelope.saves : [];
      if (result?.envelope?.format === 'echoes.saves' && saves.length === 0) {
        return { ok: false, empty: true, count: 0 };
      }
      const ok = triggerDownload(result.filename, result.text);
      if (!ok) throw new Error('当前环境无法下载文件。');
      return { ok: true, filename: result.filename, count: saves.length };
    },

    /** 导入存档：提交后合并返回的摘要并后台刷新完整列表 */
    async importSaves(envelope) {
      const result = await importSavesRequest(envelope);
      const imported = Array.isArray(result?.saves) ? result.saves.map(normalizeSaveSummary).filter(Boolean) : [];
      if (imported.length > 0) {
        const importedIds = new Set(imported.map((save) => save.id));
        this.saves = sortSaves([...imported, ...this.saves.filter((save) => !importedIds.has(save.id))]);
        this._refreshSaves();
      }
      return {
        imported: Number.isFinite(result?.imported) ? result.imported : imported.length,
        saves: imported,
      };
    },
  },
});
