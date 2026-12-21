import { AppError } from '../errors.js';

export function createPlayerService({ store }) {
  return {
    /** 获取或创建当前玩家，返回索引摘要（不含内部路径等字段） */
    async getPlayer(playerId) {
      const index = await store.ensurePlayer(playerId);
      return {
        playerId: index.playerId,
        createdAt: index.createdAt,
        lastCharacterId: index.lastCharacterId ?? null,
        sessions: Array.isArray(index.sessions) ? index.sessions : [],
        saves: Array.isArray(index.saves) ? index.saves : [],
        migration: index.migration ?? { localImportedAt: null },
      };
    },

    /** 物理删除玩家全部数据（会话、存档、后日谈临时文件） */
    async deletePlayer(playerId, body) {
      if (!body || typeof body !== 'object' || Array.isArray(body) || body.confirm !== 'DELETE') {
        throw new AppError({
          status: 400,
          code: 'VALIDATION_ERROR',
          message: '请输入 DELETE 以确认删除全部数据。',
        });
      }
      const index = await store.readIndex(playerId);
      if (!index) {
        throw new AppError({ status: 404, code: 'PLAYER_NOT_FOUND', message: '玩家数据不存在。' });
      }
      await store.deletePlayer(playerId);
    },
  };
}
