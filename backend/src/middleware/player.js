import { AppError } from '../errors.js';
import { isPlayerId } from '../utils/ids.js';

/**
 * 解析并校验 X-Player-Id 请求头，返回规范化后的小写 playerId。
 * playerId 只是匿名隔离标识，不是鉴权凭证；统一转小写避免大小写产生两个目录。
 */
export function parsePlayerId(req) {
  const header = req.get('X-Player-Id');
  const playerId = typeof header === 'string' ? header.trim().toLowerCase() : '';
  if (!isPlayerId(playerId)) {
    throw new AppError({
      status: 400,
      code: 'INVALID_PLAYER_ID',
      message: '缺少或无效的玩家标识。',
      retryable: false,
    });
  }
  return playerId;
}

/**
 * 校验 X-Player-Id 请求头并挂到 req.playerId。
 */
export function requirePlayerId(req, _res, next) {
  try {
    req.playerId = parsePlayerId(req);
    return next();
  } catch (error) {
    return next(error);
  }
}
