/**
 * 对外可见的业务错误。
 * publicMessage 可以安全地返回给客户端；cause / logDetail 仅用于服务端日志。
 */
export class AppError extends Error {
  constructor({
    status = 500,
    code = 'INTERNAL_ERROR',
    message = '服务暂时开小差了，请稍后再试。',
    retryable = false,
    cause,
    logDetail,
  } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.publicMessage = message;
    this.retryable = retryable;
    this.logDetail = logDetail ?? '';
  }
}

/**
 * 模型调用层的内部错误，只携带分类信息，不包含任何密钥或供应商原始报错文本。
 * kind: not_configured | timeout | auth | rate_limited | context_length |
 *       content_filter | empty | bad_request | network | unknown
 */
export class ModelCallError extends Error {
  constructor(kind, { cause, upstreamStatus, upstreamCode } = {}) {
    super(`Model call failed: ${kind}`, cause ? { cause } : undefined);
    this.name = 'ModelCallError';
    this.kind = kind;
    this.upstreamStatus = upstreamStatus;
    this.upstreamCode = upstreamCode;
  }
}
