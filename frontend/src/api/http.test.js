import { describe, expect, it } from 'vitest';
import { ApiError, toApiError } from '@/api/http';
import { FALLBACK_ERROR_MESSAGE } from '@/config/constants';

describe('toApiError', () => {
  it('passes ApiError instances through unchanged', () => {
    const original = new ApiError('自定义错误', { code: 'X', status: 418, retryable: false });
    expect(toApiError(original)).toBe(original);
  });

  it('uses the safe error payload returned by the backend', () => {
    const error = toApiError({
      response: {
        status: 400,
        data: { success: false, error: { code: 'MESSAGE_TOO_LONG', message: '消息太长啦，精简一下再发送吧。', retryable: false } },
      },
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      message: '消息太长啦，精简一下再发送吧。',
      code: 'MESSAGE_TOO_LONG',
      status: 400,
      retryable: false,
    });
  });

  it('defaults retryable to true when the backend omits it', () => {
    const error = toApiError({
      response: { status: 504, data: { error: { code: 'MODEL_TIMEOUT', message: '回应超时了，请稍后重试。' } } },
    });
    expect(error).toMatchObject({ code: 'MODEL_TIMEOUT', status: 504, retryable: true });
  });

  it('falls back to friendly messages for errors without a payload', () => {
    const rateLimited = toApiError({ response: { status: 429, data: '' } });
    expect(rateLimited).toMatchObject({ code: 'RATE_LIMITED', retryable: true, status: 429 });

    const serverError = toApiError({ response: { status: 500, data: '<html>oops</html>' } });
    expect(serverError).toMatchObject({ code: 'SERVICE_UNAVAILABLE', retryable: true, status: 500 });
    expect(serverError.message).not.toContain('html');

    const badRequest = toApiError({ response: { status: 400, data: {} } });
    expect(badRequest).toMatchObject({ code: 'REQUEST_FAILED', retryable: false, message: FALLBACK_ERROR_MESSAGE });
  });

  it('maps client timeouts and network errors', () => {
    expect(toApiError({ code: 'ECONNABORTED' })).toMatchObject({ code: 'CLIENT_TIMEOUT', retryable: true });
    expect(toApiError({ code: 'ETIMEDOUT' })).toMatchObject({ code: 'CLIENT_TIMEOUT', retryable: true });
    expect(toApiError({ request: {} })).toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
  });

  it('never leaks raw error details for unknown errors', () => {
    const error = toApiError(new Error('secret stack trace at /srv/app'));
    expect(error).toMatchObject({ code: 'UNKNOWN_ERROR', retryable: true, message: FALLBACK_ERROR_MESSAGE });
    expect(error.message).not.toContain('secret');
  });
});
