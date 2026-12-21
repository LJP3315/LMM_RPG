function pad2(value) {
  return String(value).padStart(2, '0');
}

function toDate(value) {
  if (value instanceof Date) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/** MM-DD HH:mm（本地时间），用于自动备份名与导入默认名 */
export function formatMonthDayTime(value = new Date()) {
  const date = toDate(value);
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** yyyyMMdd-HHmm（本地时间），用于导出文件名 */
export function formatFileTimestamp(value = new Date()) {
  const date = toDate(value);
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`;
}
