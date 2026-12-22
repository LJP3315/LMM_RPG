import { Router } from 'express';
import { requirePlayerId } from '../middleware/player.js';
import { isAfterstoryId } from '../utils/ids.js';
import { invalidAfterstoryIdError } from '../services/afterstoryService.js';

/**
 * 进入后日谈（docs/04-afterstory.md §3.2、§9.1）。
 * 路由挂载在 /api/sessions 下：
 * - POST /:sessionId/afterstory
 */
export function createSessionAfterstoryRouter({ afterstoryService }) {
  const router = Router();
  router.use(requirePlayerId);

  router.post('/:sessionId/afterstory', async (req, res) => {
    const payload = await afterstoryService.enter(req.playerId, req.params.sessionId);
    res.status(201).json(payload);
  });

  return router;
}

/**
 * 后日谈接口（docs/04-afterstory.md §9.1）。
 * 路由挂载在 /api/afterstory 下：
 * - GET    /:afterstoryId
 * - GET    /:afterstoryId/messages
 * - DELETE /:afterstoryId
 * - GET    /:afterstoryId/memory
 * - DELETE /:afterstoryId/memory/facts/:factId
 * - DELETE /:afterstoryId/memory
 * - POST   /:afterstoryId/memory/extract
 */
export function createAfterstoryRouter({
  afterstoryService,
  memoryService,
  rateLimiter = null,
}) {
  const router = Router();
  router.use(requirePlayerId);
  router.use((req, res, next) => {
    try {
      afterstoryService.assertEnabled();
      next();
    } catch (error) {
      next(error);
    }
  });

  router.param('afterstoryId', (req, res, next, value) => {
    if (!isAfterstoryId(value)) {
      next(invalidAfterstoryIdError());
      return;
    }
    next();
  });

  router.get('/:afterstoryId', async (req, res) => {
    const payload = await afterstoryService.getAfterstory(
      req.playerId,
      req.params.afterstoryId,
    );
    res.json(payload);
  });

  router.get('/:afterstoryId/messages', async (req, res) => {
    const page = await afterstoryService.getAfterstoryMessages(
      req.playerId,
      req.params.afterstoryId,
      { limit: req.query.limit, before: req.query.before },
    );
    res.json(page);
  });

  router.delete('/:afterstoryId', async (req, res) => {
    await afterstoryService.deleteAfterstory(req.playerId, req.params.afterstoryId);
    res.status(204).end();
  });

  router.get('/:afterstoryId/memory', async (req, res) => {
    const memory = await memoryService.getMemory(req.playerId, req.params.afterstoryId);
    res.json(memory);
  });

  router.delete('/:afterstoryId/memory/facts/:factId', async (req, res) => {
    await memoryService.forgetFact(
      req.playerId,
      req.params.afterstoryId,
      req.params.factId,
    );
    res.status(204).end();
  });

  router.delete('/:afterstoryId/memory', async (req, res) => {
    await memoryService.clearMemory(req.playerId, req.params.afterstoryId);
    res.status(204).end();
  });

  const extractMiddleware = rateLimiter ? [rateLimiter] : [];
  router.post('/:afterstoryId/memory/extract', ...extractMiddleware, async (req, res) => {
    const memory = await memoryService.extractNow(
      req.playerId,
      req.params.afterstoryId,
    );
    res.json(memory);
  });

  return router;
}
