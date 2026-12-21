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
 * 提取流式分片的增量文本。
 * 与 extractText 不同，这里不能对单个分片做 trim：分片之间可能恰好是空格或换行。
 */
function extractDeltaText(delta) {
  const content = delta?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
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
     * @param {{ model?: string, temperature?: number, maxTokens?: number, timeoutMs?: number, signal?: AbortSignal }} [options]
     * @returns {Promise<string>}
     */
    async generateReply(messages, options = {}) {
      if (!client) throw new ModelCallError('not_configured');

      const requestOptions = {};
      if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        requestOptions.timeout = options.timeoutMs;
      }
      if (options.signal) requestOptions.signal = options.signal;
      const hasRequestOptions = Object.keys(requestOptions).length > 0;

      let completion;
      try {
        completion = await client.chat.completions.create(
          {
            model: options.model || config.modelName,
            messages,
            temperature:
              typeof options.temperature === 'number'
                ? options.temperature
                : config.modelTemperature,
            max_tokens: Number.isFinite(options.maxTokens)
              ? options.maxTokens
              : config.modelMaxTokens,
            stream: false,
          },
          hasRequestOptions ? requestOptions : undefined,
        );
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

    /**
     * 以流式方式调用模型，按增量逐段产出文本。
     * - 开启 stream: true，由模型接口直接推送增量，而非服务端自行切分。
     * - 传入的 signal 被中止时，会同时中止上游请求并安静结束（不抛错）。
     * - SDK 自带的 timeout 在收到响应头后即失效，因此这里额外维护逐分片空闲超时，
     *   一旦上游长时间无新数据就中止流并归类为 timeout。
     *
     * @param {Array<{role: 'system'|'user'|'assistant', content: string}>} messages
     * @param {{ signal?: AbortSignal }} [options]
     * @returns {AsyncGenerator<string>}
     */
    async *streamReply(messages, { signal } = {}) {
      if (!client) throw new ModelCallError('not_configured');
      if (signal?.aborted) return;

      let stream;
      try {
        stream = await client.chat.completions.create(
          {
            model: config.modelName,
            messages,
            temperature: config.modelTemperature,
            max_tokens: config.modelMaxTokens,
            stream: true,
          },
          signal ? { signal } : undefined,
        );
      } catch (error) {
        if (signal?.aborted) return;
        throw classifyModelError(error);
      }

      const configuredTimeout = Number(config.modelTimeoutMs);
      const idleTimeoutMs = configuredTimeout > 0 ? configuredTimeout : 45000;
      let idleTimer = null;
      let timedOut = false;
      let finishReason = null;
      let received = '';
      let completed = false;

      const armIdleTimer = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          timedOut = true;
          stream?.controller?.abort?.();
        }, idleTimeoutMs);
        idleTimer.unref?.();
      };

      try {
        armIdleTimer();
        for await (const chunk of stream) {
          if (signal?.aborted) return;
          armIdleTimer();

          const choice = chunk?.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) finishReason = choice.finish_reason;

          const delta = extractDeltaText(choice.delta);
          if (!delta) continue;
          received += delta;
          yield delta;
        }
        completed = true;

        if (signal?.aborted) return;
        if (timedOut) throw new ModelCallError('timeout');
        if (!received.trim()) {
          if (finishReason === 'content_filter') {
            throw new ModelCallError('content_filter');
          }
          throw new ModelCallError('empty');
        }
      } catch (error) {
        if (signal?.aborted) return;
        if (timedOut) throw new ModelCallError('timeout');
        throw classifyModelError(error);
      } finally {
        clearTimeout(idleTimer);
        // 消费者提前停止迭代（如客户端断开）时主动中止上游 HTTP 流，避免继续消耗模型资源
        if (!completed) {
          try {
            stream?.controller?.abort?.();
          } catch {
            // 上游流已经结束时忽略中止异常
          }
        }
      }
    },
  };
}
