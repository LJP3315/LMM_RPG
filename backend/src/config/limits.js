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

  // ---- 会话与存储 ----
  /** 每个玩家最多保留的会话数（含已归档/已结束） */
  MAX_SESSIONS_PER_PLAYER: 20,
  /** 每个玩家最多保留的手动存档数 */
  MAX_SAVES_PER_PLAYER: 20,
  /** 读档前自动备份最多保留的份数 */
  MAX_AUTO_BACKUPS: 3,
  /** 单会话消息上限 */
  MAX_SESSION_MESSAGES: 1000,
  /** 会话标题最大长度 */
  SESSION_TITLE_MAX_LENGTH: 40,
  /** 存档名称最大长度 */
  SAVE_NAME_MAX_LENGTH: 40,
  /** 存档备注最大长度 */
  SAVE_NOTE_MAX_LENGTH: 200,
  /** 单次导入存档文件最多包含的存档数 */
  MAX_IMPORT_SAVES: 20,
  /** 导出/导入文件大小上限（字节） */
  MAX_EXPORT_BYTES: 2 * 1024 * 1024,
  /** 会话/存档预览文本长度 */
  PREVIEW_MAX_LENGTH: 60,
  /** 客户端消息幂等 ID 最大长度 */
  CLIENT_MESSAGE_ID_MAX_LENGTH: 64,
  /** 消息分页默认条数 */
  MESSAGES_PAGE_DEFAULT: 50,
  /** 消息分页最大条数 */
  MESSAGES_PAGE_MAX: 200,
  /** 后日谈消息上限 */
  MAX_AFTERSTORY_MESSAGES: 200,
  /** 孤儿后日谈保留时长（小时） */
  AFTERSTORY_TTL_HOURS: 24,

  // ---- 长期记忆 ----
  /** 单个会话可保存的记忆事实总数（含已失效） */
  MAX_MEMORY_FACTS: 100,
  /** 单个会话 active 事实上限 */
  MAX_MEMORY_ACTIVE_FACTS: 40,
  MAX_FACT_KEY_LENGTH: 20,
  MAX_FACT_VALUE_LENGTH: 60,
  MAX_FACT_DETAIL_LENGTH: 120,
  /** 单条事实最多引用的消息数 */
  MAX_FACT_SOURCE_IDS: 5,
  /** 记忆摘要最大长度 */
  MAX_MEMORY_SUMMARY_LENGTH: 500,
  /** 注入 prompt 的记忆段总预算（字符） */
  MEMORY_PROMPT_BUDGET: 800,
  /** 注入 prompt 的记忆摘要预算（字符） */
  MEMORY_SUMMARY_PROMPT_BUDGET: 400,
  /** 每 N 个用户回合触发一次自动抽取 */
  MEMORY_EXTRACT_EVERY_TURNS: 4,
  /** 每次抽取最多读取的消息数 */
  MEMORY_EXTRACT_WINDOW_MESSAGES: 8,
  /** 低于此置信度的事实不注入 prompt */
  MEMORY_CONFIDENCE_THRESHOLD: 0.6,
  /** 手动抽取/后日谈抽取超时（毫秒） */
  MEMORY_EXTRACT_TIMEOUT_MS: 8000,
  /** 结局/归档前尽力抽取的超时（毫秒） */
  MEMORY_ARCHIVE_FLUSH_TIMEOUT_MS: 2000,
  /** 手动抽取每个会话的限流窗口（毫秒）与次数 */
  MEMORY_MANUAL_RATE_LIMIT_WINDOW_MS: 60000,
  MEMORY_MANUAL_RATE_LIMIT_MAX: 3,
  /** 抽取请求的 max_tokens */
  MEMORY_EXTRACT_MAX_TOKENS: 1200,

  // ---- 剧情 ----
  /** 注入 prompt 的剧情段总预算（字符） */
  STORY_PROMPT_BUDGET: 600,
  /** 会话内剧情 flags 最大键数 */
  MAX_STORY_FLAGS: 100,
  /** 运行时剧情日志最多保留条数 */
  MAX_STORY_LOG: 50,
  /** 导入时剧情日志最大条数 */
  MAX_IMPORT_STORY_LOG: 200,
  /** 剧情注记最多保留条数 */
  MAX_STORY_NOTES: 8,
  /** 剧情注记单条最大长度 */
  MAX_STORY_NOTE_TEXT_LENGTH: 120,
  /** 剧情日志单条文本最大长度 */
  MAX_STORY_LOG_TEXT_LENGTH: 500,
  /** 剧情日志标题最大长度 */
  MAX_STORY_LOG_TITLE_LENGTH: 80,
  /** 剧情日志单条 effects 最大条数 */
  MAX_STORY_LOG_EFFECTS: 20,
  /** 剧情数组字段（completedQuestIds 等）最大条数 */
  MAX_STORY_ARRAY_ITEMS: 100,

  // ---- 导入校验 ----
  /** 导入存档中单份快照最多消息数 */
  MAX_IMPORT_MESSAGES: 1000,
  /** 导入存档单条消息最大字符数 */
  MAX_IMPORT_MESSAGE_CONTENT: 2000,
});
