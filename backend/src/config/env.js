import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { LIMITS } from './limits.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(currentDir, '../..');
const projectRoot = path.resolve(backendRoot, '..');

// backend/.env 优先；项目根目录 .env 只补充缺失项（dotenv 默认不覆盖已有变量）
dotenv.config({ path: path.join(backendRoot, '.env'), quiet: true });
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true });

const DEFAULT_CORS_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
].join(',');

function toInt(value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function toFloat(value, fallback, { min = 0, max = 2 } = {}) {
  const parsed = Number.parseFloat(String(value ?? ''));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseOrigins(value) {
  const raw = String(value ?? '').trim() || DEFAULT_CORS_ORIGINS;
  const origins = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return origins.length > 0 ? origins : DEFAULT_CORS_ORIGINS.split(',');
}

function toBool(value, fallback = true) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['false', '0', 'off', 'no'].includes(normalized)) return false;
  if (['true', '1', 'on', 'yes'].includes(normalized)) return true;
  return fallback;
}

function resolveDataDir(value) {
  const raw = String(value ?? '').trim() || './data';
  return path.resolve(backendRoot, raw);
}

/**
 * 从环境变量读取配置。测试时可传入自定义 env 对象。
 * 注意：apiKey 只允许在服务端使用，绝不能返回给客户端。
 */
export function loadConfig(env = process.env) {
  return {
    port: toInt(env.PORT, 3001, { min: 1, max: 65535 }),
    apiKey: String(env.API_KEY ?? '').trim(),
    apiBaseUrl: String(env.API_BASE_URL ?? '').trim() || 'https://api.openai.com/v1',
    modelName: String(env.MODEL_NAME ?? '').trim() || 'gpt-4o-mini',
    modelTimeoutMs: toInt(env.MODEL_TIMEOUT_MS, 45000, { min: 5000, max: 120000 }),
    modelMaxTokens: toInt(env.MODEL_MAX_TOKENS, 1600, { min: 64, max: 4096 }),
    modelTemperature: toFloat(env.MODEL_TEMPERATURE, 0.9, { min: 0, max: 2 }),
    corsOrigins: parseOrigins(env.CORS_ORIGINS),
    rateLimitWindowMs: toInt(env.RATE_LIMIT_WINDOW_MS, 60000, { min: 1000, max: 3600000 }),
    rateLimitMaxRequests: toInt(env.RATE_LIMIT_MAX_REQUESTS, 20, { min: 1, max: 10000 }),

    // ---- 会话与存档（Phase 0 / Phase 1） ----
    dataDir: resolveDataDir(env.DATA_DIR),
    playerStore: String(env.PLAYER_STORE ?? '').trim().toLowerCase() === 'memory' ? 'memory' : 'file',
    maxSessionsPerPlayer: toInt(env.MAX_SESSIONS_PER_PLAYER, LIMITS.MAX_SESSIONS_PER_PLAYER, {
      min: 1,
      max: 200,
    }),
    maxSavesPerPlayer: toInt(env.MAX_SAVES_PER_PLAYER, LIMITS.MAX_SAVES_PER_PLAYER, {
      min: 1,
      max: 200,
    }),
    maxSessionMessages: toInt(env.MAX_SESSION_MESSAGES, LIMITS.MAX_SESSION_MESSAGES, {
      min: 10,
      max: 10000,
    }),
    sessionTitleMaxLength: toInt(
      env.SESSION_TITLE_MAX_LENGTH,
      LIMITS.SESSION_TITLE_MAX_LENGTH,
      { min: 1, max: 200 },
    ),
    migrationBodyLimit: String(env.MIGRATION_BODY_LIMIT ?? '').trim() || '2mb',
    importBodyLimit: '2mb',
    playerChatRateLimitMax: toInt(env.PLAYER_CHAT_RATE_LIMIT_MAX, 30, { min: 1, max: 10000 }),
    afterstoryEnabled: toBool(env.AFTERSTORY_ENABLED, true),
    maxAfterstoryMessages: toInt(
      env.MAX_AFTERSTORY_MESSAGES,
      LIMITS.MAX_AFTERSTORY_MESSAGES,
      { min: 1, max: 5000 },
    ),
    afterstoryTtlHours: toInt(env.AFTERSTORY_TTL_HOURS, LIMITS.AFTERSTORY_TTL_HOURS, {
      min: 1,
      max: 720,
    }),
    afterstoryCleanupIntervalMinutes: toInt(
      env.AFTERSTORY_CLEANUP_INTERVAL_MINUTES,
      LIMITS.AFTERSTORY_CLEANUP_INTERVAL_MINUTES,
      { min: 1, max: 1440 },
    ),
    afterstoryPromptBudgetChars: toInt(
      env.AFTERSTORY_PROMPT_BUDGET_CHARS,
      LIMITS.AFTERSTORY_PROMPT_BUDGET,
      { min: 100, max: 5000 },
    ),

    // ---- 长期记忆（Phase 2） ----
    memoryEnabled: toBool(env.MEMORY_ENABLED, true),
    memoryExtractEveryTurns: toInt(
      env.MEMORY_EXTRACT_EVERY_TURNS,
      LIMITS.MEMORY_EXTRACT_EVERY_TURNS,
      { min: 1, max: 50 },
    ),
    memoryExtractWindowMessages: toInt(
      env.MEMORY_EXTRACT_WINDOW_MESSAGES,
      LIMITS.MEMORY_EXTRACT_WINDOW_MESSAGES,
      { min: 2, max: 100 },
    ),
    memoryMaxFacts: toInt(env.MEMORY_MAX_FACTS, LIMITS.MAX_MEMORY_ACTIVE_FACTS, {
      min: 1,
      max: LIMITS.MAX_MEMORY_FACTS,
    }),
    memoryPromptBudgetChars: toInt(
      env.MEMORY_PROMPT_BUDGET_CHARS,
      LIMITS.MEMORY_PROMPT_BUDGET,
      { min: 100, max: 5000 },
    ),
    memorySummaryMaxChars: toInt(
      env.MEMORY_SUMMARY_MAX_CHARS,
      LIMITS.MAX_MEMORY_SUMMARY_LENGTH,
      { min: 50, max: 2000 },
    ),
    memoryConfidenceThreshold: toFloat(
      env.MEMORY_CONFIDENCE_THRESHOLD,
      LIMITS.MEMORY_CONFIDENCE_THRESHOLD,
      { min: 0, max: 1 },
    ),
    memoryExtractTimeoutMs: toInt(
      env.MEMORY_EXTRACT_TIMEOUT_MS,
      LIMITS.MEMORY_EXTRACT_TIMEOUT_MS,
      { min: 1000, max: 60000 },
    ),
    memoryModelName:
      String(env.MEMORY_MODEL_NAME ?? '').trim() ||
      String(env.MODEL_NAME ?? '').trim() ||
      'gpt-4o-mini',
    memoryTemperature: toFloat(env.MEMORY_TEMPERATURE, 0, { min: 0, max: 2 }),

    // ---- 剧情引擎（Phase 3） ----
    storyEnabled: toBool(env.STORY_ENABLED, true),
    storyMaxCandidates: toInt(env.STORY_MAX_CANDIDATES, LIMITS.STORY_MAX_CANDIDATES, {
      min: 1,
      max: 10,
    }),
    storyJudgeTimeoutMs: toInt(env.STORY_JUDGE_TIMEOUT_MS, LIMITS.STORY_JUDGE_TIMEOUT_MS, {
      min: 500,
      max: 30000,
    }),
    storyJudgeMinConfidence: toFloat(
      env.STORY_JUDGE_MIN_CONFIDENCE,
      LIMITS.STORY_JUDGE_MIN_CONFIDENCE,
      { min: 0, max: 1 },
    ),
    storyJudgeRecentMessages: toInt(
      env.STORY_JUDGE_RECENT_MESSAGES,
      LIMITS.STORY_JUDGE_RECENT_MESSAGES,
      { min: 2, max: 50 },
    ),
    storyJudgeMaxTokens: toInt(env.STORY_JUDGE_MAX_TOKENS, LIMITS.STORY_JUDGE_MAX_TOKENS, {
      min: 50,
      max: 2000,
    }),
    storyJudgeTemperature: toFloat(
      env.STORY_JUDGE_TEMPERATURE,
      LIMITS.STORY_JUDGE_TEMPERATURE,
      { min: 0, max: 2 },
    ),
    storyModelName:
      String(env.STORY_MODEL_NAME ?? '').trim() ||
      String(env.MODEL_NAME ?? '').trim() ||
      'gpt-4o-mini',
    storyNotesMax: toInt(env.STORY_NOTES_MAX, LIMITS.MAX_STORY_NOTES, { min: 1, max: 50 }),
    storyLogMax: toInt(env.STORY_LOG_MAX, LIMITS.MAX_STORY_LOG, { min: 1, max: 500 }),
    storyPromptBudgetChars: toInt(
      env.STORY_PROMPT_BUDGET_CHARS,
      LIMITS.STORY_PROMPT_BUDGET,
      { min: 100, max: 5000 },
    ),
  };
}

export const config = loadConfig();
