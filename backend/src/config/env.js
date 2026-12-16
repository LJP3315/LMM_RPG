import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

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
  };
}

export const config = loadConfig();
