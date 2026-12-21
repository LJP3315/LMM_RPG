import { AppError, ModelCallError } from '../errors.js';

/**
 * 模型异常 → 对外错误。对外文案不包含供应商原始报错、状态码或密钥信息。
 */
const MODEL_ERROR_RESPONSES = Object.freeze({
  not_configured: {
    status: 503,
    code: 'MODEL_NOT_CONFIGURED',
    message: 'AI 服务还没有配置好，请检查后端的环境变量后重启服务。',
    retryable: false,
  },
  timeout: {
    status: 504,
    code: 'MODEL_TIMEOUT',
    message: '回应等得有点久，请稍后重试。',
    retryable: true,
  },
  auth: {
    status: 503,
    code: 'MODEL_AUTH_FAILED',
    message: 'AI 服务暂时无法使用，请稍后再试。',
    retryable: false,
  },
  rate_limited: {
    status: 503,
    code: 'MODEL_BUSY',
    message: '现在对话的人有点多，稍等片刻再试一次吧。',
    retryable: true,
  },
  context_length: {
    status: 400,
    code: 'CONTEXT_TOO_LONG',
    message: '这段对话有点长了，可以开启新对话后再继续。',
    retryable: false,
  },
  content_filter: {
    status: 400,
    code: 'CONTENT_BLOCKED',
    message: '这个话题暂时没办法继续，我们换个方向聊聊吧。',
    retryable: false,
  },
  empty: {
    status: 502,
    code: 'EMPTY_REPLY',
    message: '对方似乎走神了，没有说出话来。再试一次吧。',
    retryable: true,
  },
  bad_request: {
    status: 502,
    code: 'MODEL_BAD_REQUEST',
    message: 'AI 服务暂时无法完成这次回应，请稍后再试。',
    retryable: false,
  },
  network: {
    status: 502,
    code: 'MODEL_UNAVAILABLE',
    message: '暂时连接不上 AI 服务，请检查网络后再试。',
    retryable: true,
  },
  unknown: {
    status: 502,
    code: 'MODEL_ERROR',
    message: 'AI 服务暂时出了点状况，请稍后重试。',
    retryable: true,
  },
});

export function createChatService({ llmClient, logger = console }) {
  /**
   * 组装 System Prompt + 已清洗的历史 + 当前消息。
   * System Prompt 始终来自服务端角色配置，绝不采用客户端传入的任何 system 内容。
   */
  function buildMessages({ character, message, history, systemPrompt }) {
    const systemContent =
      typeof systemPrompt === 'string' && systemPrompt
        ? systemPrompt
        : character.systemPrompt;
    return [
      { role: 'system', content: systemContent },
      ...history,
      { role: 'user', content: message },
    ];
  }

  /**
   * 把模型调用异常转换为对外 AppError，并记录不含敏感信息的分类日志。
   */
  function toAppError(error, character) {
    const modelError =
      error instanceof ModelCallError ? error : new ModelCallError('unknown', { cause: error });
    const mapped = MODEL_ERROR_RESPONSES[modelError.kind] ?? MODEL_ERROR_RESPONSES.unknown;

    // 只记录分类与上游状态码，不记录原始报错文本，避免任何凭证意外落日志
    logger.error?.('[chat] model call failed', {
      kind: modelError.kind,
      upstreamStatus: modelError.upstreamStatus ?? null,
      upstreamCode: modelError.upstreamCode ?? null,
      characterId: character.id,
    });

    return new AppError({ ...mapped, cause: modelError, logDetail: modelError.kind });
  }

  return {
    /**
     * 组装消息，调用模型并返回完整回复文本（非流式，保留给普通 JSON 请求使用）。
     */
    async generateReply({ character, message, history, systemPrompt }) {
      const messages = buildMessages({ character, message, history, systemPrompt });

      try {
        const reply = await llmClient.generateReply(messages);
        const cleaned = typeof reply === 'string' ? reply.trim() : '';
        if (!cleaned) throw new ModelCallError('empty');
        return cleaned;
      } catch (error) {
        throw toAppError(error, character);
      }
    },

    /**
     * 流式版本：把模型推送的增量文本逐段产出。
     * 当 signal 被中止时安静结束（不抛错、不记录失败日志）。
     *
     * @param {{ character: object, message: string, history: Array<object>, signal?: AbortSignal }} params
     * @returns {AsyncGenerator<string>}
     */
    async *streamReply({ character, message, history, signal, systemPrompt }) {
      const messages = buildMessages({ character, message, history, systemPrompt });
      let raw = '';

      try {
        for await (const delta of llmClient.streamReply(messages, { signal })) {
          if (signal?.aborted) return;
          if (typeof delta !== 'string' || !delta) continue;
          raw += delta;
          yield delta;
        }
        if (signal?.aborted) return;
        if (!raw.trim()) throw new ModelCallError('empty');
      } catch (error) {
        if (signal?.aborted) return;
        throw toAppError(error, character);
      }
    },
  };
}
