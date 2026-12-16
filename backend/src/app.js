import express from 'express';
import cors from 'cors';
import { loadConfig } from './config/env.js';
import { createLlmClient } from './services/llmClient.js';
import { createChatService } from './services/chatService.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createCharactersRouter } from './routes/characters.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';

/**
 * 组装 Express 应用。
 * 依赖可注入（llmClient / chatService），便于自动化测试时替换模型调用。
 */
export function createApp({ config = loadConfig(), llmClient, chatService, logger = console } = {}) {
  const activeLlmClient = llmClient ?? createLlmClient(config);
  const activeChatService =
    chatService ?? createChatService({ llmClient: activeLlmClient, logger });

  const app = express();
  app.disable('x-powered-by');

  // 基础安全响应头
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(
    cors({
      origin(origin, callback) {
        // 无 Origin 的请求（curl、同源代理、服务端调用）直接放行；浏览器跨域请求按白名单校验
        if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Accept'],
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: '128kb' }));

  app.use('/api/health', createHealthRouter({ llmClient: activeLlmClient }));
  app.use('/api/characters', createCharactersRouter());
  app.use(
    '/api/chat',
    createChatRouter({
      chatService: activeChatService,
      rateLimiter: createRateLimiter({
        windowMs: config.rateLimitWindowMs,
        max: config.rateLimitMaxRequests,
      }),
      logger,
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));

  return app;
}
