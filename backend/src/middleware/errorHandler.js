import { AppError } from '../errors.js';

function sendError(res, status, code, message, retryable = false) {
  return res.status(status).json({
    success: false,
    error: { code, message, retryable },
  });
}

/** 未匹配到任何路由时返回统一的 JSON 404 */
export function notFoundHandler(req, res) {
  return sendError(res, 404, 'NOT_FOUND', '接口不存在。');
}

/**
 * 统一错误处理：只向客户端暴露安全的 code / message / retryable，
 * 堆栈、供应商原始报错、环境变量等内部信息只留在服务端。
 */
export function createErrorHandler({ logger = console } = {}) {
  // eslint-disable-next-line no-unused-vars -- Express 通过参数个数识别错误中间件
  return (err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }

    if (err instanceof AppError) {
      if (err.status >= 500) {
        logger.error?.('[api] request failed', {
          code: err.code,
          status: err.status,
          path: req.path,
          detail: err.logDetail || undefined,
        });
      }
      return sendError(res, err.status, err.code, err.publicMessage, Boolean(err.retryable));
    }

    if (err?.type === 'entity.too.large') {
      return sendError(res, 413, 'PAYLOAD_TOO_LARGE', '发送的内容太长了，请精简后再试。');
    }

    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
      return sendError(res, 400, 'INVALID_JSON', '请求格式不正确。');
    }

    logger.error?.('[api] unexpected error', {
      name: err?.name ?? 'Error',
      path: req.path,
      method: req.method,
    });
    return sendError(res, 500, 'INTERNAL_ERROR', '服务暂时开小差了，请稍后再试。', true);
  };
}
