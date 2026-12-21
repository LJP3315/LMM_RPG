import { Router } from 'express';
import { requirePlayerId } from '../middleware/player.js';

/**
 * 长期记忆接口（docs/01-long-term-memory.md §10）。
 * 路由挂载在 /api/sessions 下：
 * - GET    /:sessionId/memory
 * - DELETE /:sessionId/memory/facts/:factId
 * - DELETE /:sessionId/memory
 * - POST   /:sessionId/memory/extract
 */
export function createMemoriesRouter({ memoryService, rateLimiter = null }) {
  const router = Router();
  router.use(requirePlayerId);

  router.get('/:sessionId/memory', async (req, res) => {
    const memory = await memoryService.getMemory(req.playerId, req.params.sessionId);
    res.json(memory);
  });

  router.delete('/:sessionId/memory/facts/:factId', async (req, res) => {
    await memoryService.forgetFact(
      req.playerId,
      req.params.sessionId,
      req.params.factId,
    );
    res.status(204).end();
  });

  router.delete('/:sessionId/memory', async (req, res) => {
    await memoryService.clearMemory(req.playerId, req.params.sessionId);
    res.status(204).end();
  });

  const extractMiddleware = rateLimiter ? [rateLimiter] : [];
  router.post('/:sessionId/memory/extract', ...extractMiddleware, async (req, res) => {
    const memory = await memoryService.extractNow(req.playerId, req.params.sessionId);
    res.json(memory);
  });

  return router;
}
