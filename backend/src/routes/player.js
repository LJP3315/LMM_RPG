import { Router } from 'express';
import { requirePlayerId } from '../middleware/player.js';

export function createPlayerRouter({ playerService }) {
  const router = Router();
  router.use(requirePlayerId);

  router.get('/', async (req, res) => {
    const player = await playerService.getPlayer(req.playerId);
    res.json(player);
  });

  router.delete('/', async (req, res) => {
    await playerService.deletePlayer(req.playerId, req.body);
    res.status(204).end();
  });

  return router;
}
