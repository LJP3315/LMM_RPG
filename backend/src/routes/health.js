import { Router } from 'express';

export function createHealthRouter({ llmClient }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({
      success: true,
      data: {
        status: 'ok',
        modelConfigured: llmClient.isConfigured(),
        time: new Date().toISOString(),
      },
    });
  });

  return router;
}
