import { Router } from 'express';
import { requirePlayerId } from '../middleware/player.js';

/**
 * 本地旧对话迁移路由。
 * 路由级 2mb JSON 解析器在 app.js 中先于全局 128kb 解析器挂载。
 */
export function createMigrateRouter({ migrationService }) {
  const router = Router();
  router.use(requirePlayerId);

  router.post('/local', async (req, res) => {
    const result = await migrationService.migrateLocal(req.playerId, req.body);
    res.json(result);
  });

  return router;
}
