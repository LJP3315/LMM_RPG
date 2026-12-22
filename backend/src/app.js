import express from 'express';
import cors from 'cors';
import { loadConfig } from './config/env.js';
import { LIMITS } from './config/limits.js';
import { AppError } from './errors.js';
import { createLlmClient } from './services/llmClient.js';
import { createChatService } from './services/chatService.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createCharactersRouter } from './routes/characters.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMemoriesRouter } from './routes/memories.js';
import { createPlayerRouter } from './routes/player.js';
import { createSessionsRouter } from './routes/sessions.js';
import {
  createSessionAfterstoryRouter,
  createAfterstoryRouter,
} from './routes/afterstory.js';
import { createMigrateRouter } from './routes/migrate.js';
import { createSavesRouter } from './routes/saves.js';
import { createFilePlayerStore, createMemoryPlayerStore } from './storage/playerStore.js';
import { createPlayerService } from './services/playerService.js';
import { createMemoryService } from './services/memoryService.js';
import { createSessionService } from './services/sessionService.js';
import { createMigrationService } from './services/migrationService.js';
import { createSessionBusyTracker } from './services/busyTracker.js';
import { createSaveService } from './services/saveService.js';
import { createSaveExportService } from './services/saveExportService.js';
import { createStoryEngine } from './services/storyEngine.js';
import { createAfterstoryService } from './services/afterstoryService.js';
import { validateAllStories } from './story/index.js';

/**
 * 组装 Express 应用。
 * 依赖可注入（llmClient / chatService / store），便于自动化测试时替换模型调用与存储。
 */
export function createApp({
  config = loadConfig(),
  llmClient,
  chatService,
  store,
  logger = console,
} = {}) {
  // 启动时校验全部剧情配置，配置非法直接抛出错误阻止服务启动
  validateAllStories();

  const activeLlmClient = llmClient ?? createLlmClient(config);
  const activeChatService =
    chatService ?? createChatService({ llmClient: activeLlmClient, logger });

  const activeStore =
    store ??
    (config.playerStore === 'memory'
      ? createMemoryPlayerStore()
      : createFilePlayerStore({ dataDir: config.dataDir, logger }));

  const playerService = createPlayerService({ store: activeStore });
  const memoryService = createMemoryService({
    llmClient: activeLlmClient,
    store: activeStore,
    config,
    logger,
  });
  const sessionService = createSessionService({
    store: activeStore,
    config,
    logger,
    memoryService,
  });
  const migrationService = createMigrationService({ store: activeStore, config, logger });
  const busyTracker = createSessionBusyTracker();
  const saveService = createSaveService({
    store: activeStore,
    config,
    logger,
    busyTracker,
    memoryService,
  });
  const memoryExtractRateLimiter = createRateLimiter({
    windowMs:
      config.memoryManualRateLimitWindowMs ?? LIMITS.MEMORY_MANUAL_RATE_LIMIT_WINDOW_MS,
    max: config.memoryManualRateLimitMax ?? LIMITS.MEMORY_MANUAL_RATE_LIMIT_MAX,
    keyGenerator: (req) => `memory-extract:${req.playerId}:${req.params.sessionId}`,
    code: 'MEMORY_EXTRACT_RATE_LIMITED',
    message: (retryAfterSeconds) =>
      `让 TA 回想的次数太频繁了，休息 ${retryAfterSeconds} 秒再试一次吧。`,
  });
  const saveExportService = createSaveExportService({
    store: activeStore,
    config,
    logger,
  });
  const afterstoryMemoryExtractRateLimiter = createRateLimiter({
    windowMs:
      config.memoryManualRateLimitWindowMs ?? LIMITS.MEMORY_MANUAL_RATE_LIMIT_WINDOW_MS,
    max: config.memoryManualRateLimitMax ?? LIMITS.MEMORY_MANUAL_RATE_LIMIT_MAX,
    keyGenerator: (req) => `memory-extract:${req.playerId}:${req.params.afterstoryId}`,
    code: 'MEMORY_EXTRACT_RATE_LIMITED',
    message: (retryAfterSeconds) =>
      `让 TA 回想的次数太频繁了，休息 ${retryAfterSeconds} 秒再试一次吧。`,
  });
  const afterstoryService = createAfterstoryService({
    store: activeStore,
    config,
    logger,
    busyTracker,
    memoryService,
    clearExtractRateLimit: (playerId, afterstoryId) => {
      afterstoryMemoryExtractRateLimiter.clearKey(
        `memory-extract:${playerId}:${afterstoryId}`,
      );
    },
  });
  const storyEngine = createStoryEngine({
    llmClient: activeLlmClient,
    store: activeStore,
    config,
    logger,
    memoryService,
  });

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
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Accept', 'X-Player-Id'],
      maxAge: 600,
    }),
  );

  // 迁移接口需要接收较大的本地对话数据，先于全局 128kb 解析器挂载 2mb 解析器
  app.use(
    '/api/migrate/local',
    express.json({ limit: config.migrationBodyLimit ?? '2mb' }),
  );

  // 存档导入接口：2mb 上限，并把 JSON 解析错误映射为导入专用的错误码
  const importJsonParser = express.json({ limit: config.importBodyLimit ?? '2mb' });
  app.use('/api/saves/import', (req, res, next) => {
    importJsonParser(req, res, (error) => {
      if (!error) return next();
      if (error.type === 'entity.too.large') {
        return next(
          new AppError({
            status: 413,
            code: 'PAYLOAD_TOO_LARGE',
            message: '导入文件超过 2 MB 上限。',
          }),
        );
      }
      if (error.type === 'entity.parse.failed' || error instanceof SyntaxError) {
        return next(
          new AppError({
            status: 400,
            code: 'INVALID_EXPORT_FORMAT',
            message: '不是有效的存档导出文件。',
          }),
        );
      }
      return next(error);
    });
  });

  app.use(express.json({ limit: '128kb' }));

  app.use('/api/health', createHealthRouter({ llmClient: activeLlmClient }));
  app.use('/api/characters', createCharactersRouter());
  app.use('/api/player', createPlayerRouter({ playerService }));
  app.use('/api/sessions', createSessionsRouter({ sessionService }));
  app.use('/api/sessions', createSessionAfterstoryRouter({ afterstoryService }));
  app.use(
    '/api/sessions',
    createMemoriesRouter({
      memoryService,
      rateLimiter: memoryExtractRateLimiter,
    }),
  );
  app.use(
    '/api/afterstory',
    createAfterstoryRouter({
      afterstoryService,
      memoryService,
      rateLimiter: afterstoryMemoryExtractRateLimiter,
    }),
  );
  app.use('/api/migrate', createMigrateRouter({ migrationService }));
  app.use(
    '/api/saves',
    createSavesRouter({ saveService, saveExportService }),
  );

  const chatRateLimiter = createRateLimiter({
    windowMs: config.rateLimitWindowMs,
    max: config.rateLimitMaxRequests,
  });
  const playerChatRateLimiter = createRateLimiter({
    windowMs: config.rateLimitWindowMs,
    max: config.playerChatRateLimitMax ?? 30,
    keyGenerator: (req) => `player:${req.get('X-Player-Id')?.trim().toLowerCase() ?? ''}`,
  });
  // 带 X-Player-Id 的请求额外按玩家限流；不带该头的旧版无状态请求只走 IP 限流
  const chatLimiters = [
    chatRateLimiter,
    (req, res, next) => {
      if (!req.get('X-Player-Id')) return next();
      return playerChatRateLimiter(req, res, next);
    },
  ];

  app.use(
    '/api/chat',
    createChatRouter({
      chatService: activeChatService,
      rateLimiter: chatLimiters,
      sessionService,
      storyEngine,
      memoryService,
      memoryOptions: memoryService.getPromptOptions(),
      storyOptions: {
        enabled: config.storyEnabled !== false,
        budget: config.storyPromptBudgetChars ?? LIMITS.STORY_PROMPT_BUDGET,
      },
      busyTracker,
      logger,
      afterstoryEnabled: config.afterstoryEnabled !== false,
      afterstoryService,
      afterstoryOptions: {
        budget: config.afterstoryPromptBudgetChars ?? LIMITS.AFTERSTORY_PROMPT_BUDGET,
      },
    }),
  );

  // 启动时清理过期/损坏的后日谈临时文件，并按间隔定时清理
  afterstoryService.startCleanupScheduler();

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));

  return app;
}
