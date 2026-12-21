/**
 * 进程内会话 / 后日谈生成占用标记。
 * 同一会话（或后日谈）同时只允许一个生成请求；用于聊天接口兜底与存档时的 SESSION_BUSY 检查。
 */
export function createSessionBusyTracker() {
  const busy = new Set();
  return {
    isBusy(id) {
      return busy.has(id);
    },
    tryAcquire(id) {
      if (busy.has(id)) return false;
      busy.add(id);
      return true;
    },
    release(id) {
      busy.delete(id);
    },
  };
}
