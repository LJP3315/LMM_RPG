import { Router } from 'express';
import { requirePlayerId } from '../middleware/player.js';

function sendExport(res, result) {
  res.setHeader('Content-Type', result.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(result.body);
}

/**
 * 存档路由。
 * 注意：GET /export 必须注册在 GET /:saveId 之前，否则会被当成 saveId 解析。
 */
export function createSavesRouter({ saveService, saveExportService }) {
  const router = Router();
  router.use(requirePlayerId);

  router.get('/export', async (req, res) => {
    const result = await saveExportService.exportAllSaves(req.playerId, {
      characterId: req.query.characterId,
    });
    sendExport(res, result);
  });

  router.post('/import', async (req, res) => {
    const result = await saveExportService.importSaves(req.playerId, req.body);
    res.status(201).json(result);
  });

  router.post('/', async (req, res) => {
    const summary = await saveService.createSave(req.playerId, req.body);
    res.status(201).json(summary);
  });

  router.get('/', async (req, res) => {
    const saves = await saveService.listSaves(req.playerId, {
      characterId: req.query.characterId,
      kind: req.query.kind,
    });
    res.json({ saves });
  });

  router.get('/:saveId', async (req, res) => {
    const save = await saveService.getSave(req.playerId, req.params.saveId);
    res.json(save);
  });

  router.get('/:saveId/messages', async (req, res) => {
    const page = await saveService.getSaveMessages(req.playerId, req.params.saveId, {
      limit: req.query.limit,
      before: req.query.before,
    });
    res.json(page);
  });

  router.patch('/:saveId', async (req, res) => {
    const summary = await saveService.updateSave(
      req.playerId,
      req.params.saveId,
      req.body,
    );
    res.json(summary);
  });

  router.delete('/:saveId', async (req, res) => {
    await saveService.deleteSave(req.playerId, req.params.saveId);
    res.status(204).end();
  });

  router.post('/:saveId/load', async (req, res) => {
    const result = await saveService.loadSave(req.playerId, req.params.saveId, req.body);
    res.json(result);
  });

  router.get('/:saveId/export', async (req, res) => {
    const result = await saveExportService.exportSave(req.playerId, req.params.saveId);
    sendExport(res, result);
  });

  return router;
}
