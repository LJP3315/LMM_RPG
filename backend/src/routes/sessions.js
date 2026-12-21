import { Router } from 'express';
import { requirePlayerId } from '../middleware/player.js';

export function createSessionsRouter({ sessionService }) {
  const router = Router();
  router.use(requirePlayerId);

  router.post('/', async (req, res) => {
    const { session, created } = await sessionService.createOrReuseSession(
      req.playerId,
      req.body,
    );
    res.status(created ? 201 : 200).json(session);
  });

  router.get('/', async (req, res) => {
    const sessions = await sessionService.listSessions(req.playerId, {
      characterId: req.query.characterId,
      status: req.query.status,
    });
    res.json({ sessions });
  });

  router.get('/:sessionId', async (req, res) => {
    const session = await sessionService.getSession(req.playerId, req.params.sessionId);
    res.json(session);
  });

  router.get('/:sessionId/messages', async (req, res) => {
    const page = await sessionService.getSessionMessages(req.playerId, req.params.sessionId, {
      limit: req.query.limit,
      before: req.query.before,
    });
    res.json(page);
  });

  router.get('/:sessionId/story', async (req, res) => {
    const story = await sessionService.getSessionStory(req.playerId, req.params.sessionId);
    res.json(story);
  });

  router.patch('/:sessionId', async (req, res) => {
    const session = await sessionService.updateSession(
      req.playerId,
      req.params.sessionId,
      req.body,
    );
    res.json(session);
  });

  router.delete('/:sessionId', async (req, res) => {
    await sessionService.deleteSession(req.playerId, req.params.sessionId);
    res.status(204).end();
  });

  return router;
}
