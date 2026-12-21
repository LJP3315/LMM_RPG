/**
 * 在浏览器中触发文件下载（仅用于存档导出）。
 * 非浏览器环境（如单元测试）下安全返回 false。
 */
export function triggerDownload(filename, content, mime = 'application/json;charset=utf-8') {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = typeof filename === 'string' && filename ? filename : 'download.json';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // 忽略释放失败
      }
    }, 0);
    return true;
  } catch {
    return false;
  }
}
