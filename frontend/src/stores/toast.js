import { defineStore } from 'pinia';

let nextToastId = 0;
const timers = new Map();

function clearTimer(id) {
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

export const useToastStore = defineStore('toast', {
  state: () => ({
    items: [],
  }),

  actions: {
    show(message, { type = 'info', duration = 3200 } = {}) {
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text) return null;
      const id = `toast-${++nextToastId}`;
      this.items.push({ id, message: text, type });
      // 最多同时保留 4 条，避免连续操作时堆叠遮挡
      while (this.items.length > 4) {
        const removed = this.items.shift();
        if (removed) clearTimer(removed.id);
      }
      if (typeof setTimeout === 'function' && duration > 0) {
        timers.set(
          id,
          setTimeout(() => {
            timers.delete(id);
            this.dismiss(id);
          }, duration),
        );
      }
      return id;
    },

    success(message, options = {}) {
      return this.show(message, { ...options, type: 'success' });
    },

    error(message, options = {}) {
      return this.show(message, { ...options, type: 'error', duration: options.duration ?? 4600 });
    },

    info(message, options = {}) {
      return this.show(message, { ...options, type: 'info' });
    },

    dismiss(id) {
      clearTimer(id);
      this.items = this.items.filter((item) => item.id !== id);
    },

    clear() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      this.items = [];
    },
  },
});
