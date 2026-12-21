import axios from 'axios';
import { FALLBACK_ERROR_MESSAGE, REQUEST_TIMEOUT_MS } from '@/config/constants';
import { getPlayerId } from '@/utils/playerId';

/**
 * 统一的 HTTP 客户端：只访问本站后端 /api，不包含任何模型供应商地址或密钥。
 * 开发环境由 Vite 代理转发到后端；生产部署时可设置 VITE_API_BASE_URL 指向后端地址。
 */
const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

// 所有请求默认携带本机玩家标识（隔离数据用，不是鉴权凭据）
http.interceptors.request.use((config) => {
  const headers = config.headers || {};
  const playerId = getPlayerId();
  if (typeof headers.set === 'function') {
    headers.set('X-Player-Id', playerId);
  } else {
    headers['X-Player-Id'] = playerId;
  }
  config.headers = headers;
  return config;
});

/** 面向用户的错误对象：只携带可安全展示的文案与重试提示 */
export class ApiError extends Error {
  constructor(message, { code = 'REQUEST_FAILED', status = 0, retryable = true } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

/** 把 axios / 未知异常统一转换成 ApiError */
export function toApiError(error) {
  if (error instanceof ApiError) return error;

  const response = error && error.response;
  if (response) {
    const status = response.status;
    const serverError = response.data && typeof response.data === 'object' ? response.data.error : null;
    if (serverError && typeof serverError.message === 'string' && serverError.message.trim()) {
      return new ApiError(serverError.message, {
        code: typeof serverError.code === 'string' ? serverError.code : 'REQUEST_FAILED',
        status,
        retryable: serverError.retryable !== false,
      });
    }
    if (status === 429) {
      return new ApiError('说得有点快，先歇一小会儿再继续吧。', {
        code: 'RATE_LIMITED',
        status,
        retryable: true,
      });
    }
    if (status >= 500) {
      return new ApiError('服务暂时不可用，请稍后再试。', {
        code: 'SERVICE_UNAVAILABLE',
        status,
        retryable: true,
      });
    }
    return new ApiError(FALLBACK_ERROR_MESSAGE, {
      code: 'REQUEST_FAILED',
      status,
      retryable: status === 408,
    });
  }

  if (error && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')) {
    return new ApiError('等待回应的时间有点久，请稍后重试。', {
      code: 'CLIENT_TIMEOUT',
      retryable: true,
    });
  }

  if (error && error.request) {
    return new ApiError('连接不上服务，请确认后端已启动、网络正常。', {
      code: 'NETWORK_ERROR',
      retryable: true,
    });
  }

  return new ApiError(FALLBACK_ERROR_MESSAGE, { code: 'UNKNOWN_ERROR', retryable: true });
}

/** 发起请求并返回响应体；任何异常都以 ApiError 抛出 */
export async function request(config) {
  try {
    const response = await http.request(config);
    return response.data;
  } catch (error) {
    throw toApiError(error);
  }
}

export default http;
