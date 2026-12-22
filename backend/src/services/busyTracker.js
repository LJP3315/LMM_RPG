/**
 * 进程内会话 / 后日谈生成占用标记。
 * 同一会话（或后日谈）同时只允许一个生成请求；用于聊天接口兜底与存档时的 SESSION_BUSY 检查。
 */
export function createSessionBusyTracker() {
  const busy = new Set();
  const controllers = new Map();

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
      controllers.delete(id);
    },
    /** 登记该资源当前生成请求的 AbortController，供删除/退出时中断 */
    attachController(id, controller) {
      if (!controller) return;
      const list = controllers.get(id) ?? new Set();
      list.add(controller);
      controllers.set(id, list);
    },
    detachController(id, controller) {
      if (!controller) return;
      const list = controllers.get(id);
      if (!list) return;
      list.delete(controller);
      if (list.size === 0) controllers.delete(id);
    },
    /** 中止该资源所有进行中的生成请求（下次 event loop 触发 abort 事件） */
    abort(id) {
      const list = controllers.get(id);
      if (!list) return;
      for (const controller of [...list]) {
        try {
          controller.abort();
        } catch {
          /* ignore */
        }
      }
      controllers.delete(id);
    },
  };
}
