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

/** 对话界面角色面板收起状态的存储键 */
export const STAGE_COLLAPSED_KEY = 'echoes.ui.stageCollapsed.v1';

/** 立绘加载失败时的占位图 */
export const PLACEHOLDER_AVATAR = '/characters/placeholder.svg';

/** 通用兜底错误文案 */
export const FALLBACK_ERROR_MESSAGE = '回应没能送达，请稍后再试一次。';

/** 本地存储不可用时的提示 */
export const STORAGE_WARNING = '浏览器本地存储不可用，刷新后对话记录可能无法保留。';

/** 路由页面标题 */
export const SITE_TITLE = 'Echoes · 心语回响';
