const ACTION_PATTERN = /(（[^（）]*）|\([^()]*\))/g;

/**
 * 流式阶段的轻量解析：单次线性扫描完成换行与动作描写拆分，
 * 不执行完整的 parseMessageContent 正则解析，适合随每个显示 tick 重复调用。
 * 已闭合的括号动作描写会立即套用动作样式；未闭合的括号按普通文本处理。
 */
export function parseStreamingContent(content) {
  if (typeof content !== 'string' || content.length === 0) return [];
  const segments = [];
  const pushText = (raw) => {
    if (!raw) return;
    const lines = raw.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (index > 0) segments.push({ type: 'break' });
      if (line) segments.push({ type: 'text', text: line });
    });
  };

  let textStart = 0;
  let index = 0;
  while (index < content.length) {
    const char = content[index];
    if (char === '（' || char === '(') {
      const close = char === '（' ? '）' : ')';
      let end = index + 1;
      // 与完整解析保持一致：同类括号内部不能再嵌套同类括号
      while (end < content.length && content[end] !== close && content[end] !== char) {
        end += 1;
      }
      if (end < content.length && content[end] === close) {
        if (index > textStart) pushText(content.slice(textStart, index));
        const actionText = content.slice(index, end + 1).replace(/\s*\r?\n\s*/g, ' ');
        segments.push({ type: 'action', text: actionText });
        index = end + 1;
        textStart = index;
        continue;
      }
    }
    if (char === '\r' && content[index + 1] === '\n') {
      if (index > textStart) pushText(content.slice(textStart, index));
      segments.push({ type: 'break' });
      index += 2;
      textStart = index;
      continue;
    }
    if (char === '\n') {
      if (index > textStart) pushText(content.slice(textStart, index));
      segments.push({ type: 'break' });
      index += 1;
      textStart = index;
      continue;
    }
    index += 1;
  }
  if (textStart < content.length) pushText(content.slice(textStart));
  return segments;
}

/**
 * 把消息内容拆成可渲染片段：
 * - action：括号里的动作 / 神态描写，如（轻轻笑了笑）
 * - text：普通对白
 * - break：换行
 * 未闭合的括号按普通文本处理。
 */
export function parseMessageContent(content) {
  if (typeof content !== 'string' || content.length === 0) return [];
  const segments = [];
  const pushText = (raw) => {
    if (!raw) return;
    const lines = raw.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (index > 0) segments.push({ type: 'break' });
      if (line) segments.push({ type: 'text', text: line });
    });
  };

  let lastIndex = 0;
  ACTION_PATTERN.lastIndex = 0;
  let match = ACTION_PATTERN.exec(content);
  while (match !== null) {
    if (match.index > lastIndex) {
      pushText(content.slice(lastIndex, match.index));
    }
    const actionText = match[0].replace(/\s*\r?\n\s*/g, ' ');
    segments.push({ type: 'action', text: actionText });
    lastIndex = match.index + match[0].length;
    match = ACTION_PATTERN.exec(content);
  }
  if (lastIndex < content.length) {
    pushText(content.slice(lastIndex));
  }
  return segments;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 格式化为 HH:mm */
export function formatTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 格式化为 YYYY-MM-DD HH:mm，用作 time 标签的 datetime 属性 */
export function formatDateTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`;
}

/** 相对时间：刚刚 / N 分钟前 / 今天 HH:mm / 昨天 HH:mm / M月D日 / YYYY年M月D日 */
export function relativeTime(timestamp, now = Date.now()) {
  if (!Number.isFinite(timestamp)) return '';
  const diff = now - timestamp;
  if (diff < 0) return '刚刚';
  const minute = 60 * 1000;
  const hour = 60 * minute;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;

  const date = new Date(timestamp);
  const current = new Date(now);
  const startOfToday = new Date(current.getFullYear(), current.getMonth(), current.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * hour;
  if (timestamp >= startOfToday) return `今天 ${formatTime(timestamp)}`;
  if (timestamp >= startOfYesterday) return `昨天 ${formatTime(timestamp)}`;
  if (date.getFullYear() === current.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 截断长文本用于预览，折叠空白 */
export function truncate(text, max = 40) {
  if (typeof text !== 'string') return '';
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, Math.max(1, max - 1))}…`;
}
