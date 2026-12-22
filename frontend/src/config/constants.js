/** 单条消息最大长度（与后端校验保持一致） */
export const MAX_MESSAGE_LENGTH = 2000;

/** 发送给后端的历史消息条数上限（与后端保持一致） */
export const MAX_HISTORY_MESSAGES = 40;

/** 每个角色在 localStorage 中最多保留的消息条数 */
export const MAX_STORED_MESSAGES = 200;

/** 前端等待模型回复的超时时间（毫秒），略大于后端模型超时 */
export const REQUEST_TIMEOUT_MS = 60000;

/** localStorage 存储键 */
export const STORAGE_KEY = 'echoes.conversations.v1';

/** 玩家标识（X-Player-Id）在 localStorage 中的存储键 */
export const PLAYER_ID_STORAGE_KEY = 'echoes.playerId.v1';

/** 旧本地对话迁移完成时间（双保险记录） */
export const MIGRATED_AT_KEY = 'echoes.migratedAt.v1';

/** 对话界面角色面板收起状态的存储键 */
export const STAGE_COLLAPSED_KEY = 'echoes.ui.stageCollapsed.v1';

/** 立绘加载失败时的占位图 */
export const PLACEHOLDER_AVATAR = '/characters/placeholder.svg';

/** 通用兜底错误文案 */
export const FALLBACK_ERROR_MESSAGE = '回应没能送达，请稍后再试一次。';

/** 本地存储不可用时的提示 */
export const STORAGE_WARNING = '浏览器本地存储不可用，刷新后对话记录可能无法保留。';

/** 后端不可用、回退到本地模式时的提示 */
export const LOCAL_MODE_WARNING = '当前为本地模式，剧情与云端存档不可用';

/** 存档名称 / 备注长度上限（与后端保持一致） */
export const SAVE_NAME_MAX_LENGTH = 40;
export const SAVE_NOTE_MAX_LENGTH = 200;

/** 手动存档数量上限（与后端保持一致） */
export const MAX_MANUAL_SAVES = 20;

/** 存档导入文件大小上限（2 MB） */
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;

/** 回顾页每次分页加载的消息条数 */
export const MESSAGES_PAGE_SIZE = 50;

/** 后日谈线索（sessionStorage）：记录当前后日谈与源会话，刷新或临时文件过期后用于返回结局 */
export const AFTERSTORY_CLUE_KEY = 'echoes.afterstory.v1';

/** 后日谈默认消息上限（与后端保持一致） */
export const AFTERSTORY_DEFAULT_MAX_MESSAGES = 200;

/** 路由页面标题 */
export const SITE_TITLE = 'Echoes · 心语回响';
