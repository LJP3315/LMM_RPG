/**
 * 对话内容的长度与上下文预算限制。
 * 前端输入框上限与这里保持一致（见 frontend/src/config/constants.js）。
 */
export const LIMITS = Object.freeze({
  /** 单条玩家消息最大字符数 */
  MAX_MESSAGE_LENGTH: 2000,
  /** 提交给模型的历史消息最多条数（不含 system 与当前消息） */
  MAX_HISTORY_MESSAGES: 40,
  /** 单条历史消息最大字符数 */
  MAX_HISTORY_ITEM_LENGTH: 2000,
  /** 历史消息总字符预算 */
  MAX_HISTORY_TOTAL_CHARS: 12000,
  /** 客户端单次可提交的原始历史条目上限（超出直接拒绝） */
  MAX_RAW_HISTORY_ITEMS: 200,
});
