import { AppError } from '../errors.js';
import { hasPrefix, isSaveId } from './ids.js';

export function afterstoryReadonlyError() {
  return new AppError({
    status: 409,
    code: 'AFTERSTORY_READONLY',
    message: '后日谈内容为只读临时分支，不支持此操作。',
  });
}

/**
 * 路径参数中的 saveId：aft_ 前缀返回 409 AFTERSTORY_READONLY，其他非法格式返回 400 INVALID_SAVE_ID。
 */
export function assertSaveIdParam(saveId) {
  if (hasPrefix(saveId, 'aft_')) throw afterstoryReadonlyError();
  if (!isSaveId(saveId)) {
    throw new AppError({ status: 400, code: 'INVALID_SAVE_ID', message: '存档标识不正确。' });
  }
}
