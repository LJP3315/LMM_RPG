import { Router } from 'express';
import { validateChatRequest } from '../validation/chat.js';

export function createChatRouter({ chatService, rateLimiter }) {
  const router = Router();

  router.post('/', rateLimiter, async (req, res) => {
    const { character, message, history } = validateChatRequest(req.body);
    const reply = await chatService.generateReply({ character, message, history });

    res.json({
      success: true,
      reply,
    });
  });

  return router;
}
