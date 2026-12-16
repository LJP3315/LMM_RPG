import OpenAI from 'openai';
import { ModelCallError } from '../errors.js';

/**
 * 兼容不同供应商的返回格式：content 可能是字符串，也可能是分段数组。
 */
function extractText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

/**
 * 把 OpenAI SDK 或网络层抛出的异常归类为内部错误类型。
 * 只保留状态码与错误码，不保留可能包含敏感信息的原始报错文本。
 */
export function classifyModelError(error) {
  if (error instanceof ModelCallError) return error;

  const status = Number(error?.status ?? error?.response?.status) || undefined;
  const code = String(error?.code ?? error?.error?.code ?? '');
  const name = String(error?.name ?? '');
  const message = String(error?.message ?? '').toLowerCase();
  const options = { cause: error, upstreamStatus: status, upstreamCode: code || undefined };

  const isTimeout =
    name === 'APIConnectionTimeoutError' ||
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNABORTED'].includes(code) ||
    message.includes('timeout') ||
    message.includes('timed out');
  if (isTimeout) return new ModelCallError('timeout', options);

  if (status === 401 || status === 403 || code === 'invalid_api_key') {
    return new ModelCallError('auth', options);
  }

  if (status === 429 || code === 'rate_limit_exceeded' || code === 'insufficient_quota') {
    return new ModelCallError('rate_limited', options);
  }

  if (
    code === 'context_length_exceeded' ||
    message.includes('context_length') ||
    message.includes('context length') ||
    message.includes('maximum context') ||
    message.includes('too many tokens') ||
    message.includes('token limit')
  ) {
    return new ModelCallError('context_length', options);
  }

  if (status === 400 && /(content|safety|moderation).*(filter|policy)|content_policy/.test(`${message} ${code}`)) {
    return new ModelCallError('content_filter', options);
  }

  if (status === 400 || status === 404 || status === 422) {
    return new ModelCallError('bad_request', options);
  }

  const isNetwork =
    name === 'APIConnectionError' ||
    ['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'EPIPE'].includes(code) ||
    message.includes('connection error');
  if (isNetwork) return new ModelCallError('network', options);

  return new ModelCallError('unknown', options);
}

/**
 * 创建兼容 OpenAI Chat Completions 协议的模型客户端。
 * API Key 只在服务端内存中使用，不会出现在日志或响应里。
 */
export function createLlmClient(config, { OpenAIImpl = OpenAI } = {}) {
  let client = null;

  if (config.apiKey) {
    client = new OpenAIImpl({
      apiKey: config.apiKey,
      baseURL: config.apiBaseUrl,
      timeout: config.modelTimeoutMs,
      maxRetries: 0, // 失败后由用户在前端主动重试，避免一次请求等待过久
    });
  }

  return {
    isConfigured() {
      return Boolean(client);
    },

    /**
     * @param {Array<{role: 'system'|'user'|'assistant', content: string}>} messages
     * @returns {Promise<string>}
     */
    async generateReply(messages) {
      if (!client) throw new ModelCallError('not_configured');

      let completion;
      try {
        completion = await client.chat.completions.create({
          model: config.modelName,
          messages,
          temperature: config.modelTemperature,
          max_tokens: config.modelMaxTokens,
          stream: false,
        });
      } catch (error) {
        throw classifyModelError(error);
      }

      const choice = completion?.choices?.[0];
      const text = extractText(choice?.message);
      if (!text) {
        if (choice?.finish_reason === 'content_filter') {
          throw new ModelCallError('content_filter');
        }
        throw new ModelCallError('empty');
      }
      return text;
    },
  };
}
