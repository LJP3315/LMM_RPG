import { Router } from 'express';
import { characters, toPublicCharacter } from '../characters/index.js';

export function createCharactersRouter() {
  const router = Router();

  // 只返回公开档案，systemPrompt 永远留在服务端
  router.get('/', (req, res) => {
    res.json({
      success: true,
      data: characters.map(toPublicCharacter),
    });
  });

  return router;
}
