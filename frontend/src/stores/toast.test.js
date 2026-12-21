import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useToastStore } from '@/stores/toast';

let store;

beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  store = useToastStore();
});

afterEach(() => {
  store.clear();
  vi.useRealTimers();
});

describe('toast store', () => {
  it('ignores empty or non-string messages and trims the rest', () => {
    expect(store.show('')).toBe(null);
    expect(store.show('   ')).toBe(null);
    expect(store.show(null)).toBe(null);
    expect(store.show(42)).toBe(null);
    expect(store.items).toHaveLength(0);

    const id = store.show('  已保存  ');
    expect(id).toMatch(/^toast-\d+$/);
    expect(store.items).toEqual([{ id, message: '已保存', type: 'info' }]);
  });

  it('supports success, info and error types with an error-specific default duration', () => {
    store.success('保存成功');
    store.info('提示');
    store.error('出错了');
    expect(store.items.map((item) => item.type)).toEqual(['success', 'info', 'error']);

    vi.advanceTimersByTime(3200);
    expect(store.items.map((item) => item.message)).toEqual(['出错了']);

    vi.advanceTimersByTime(1399);
    expect(store.items.map((item) => item.message)).toEqual(['出错了']);

    vi.advanceTimersByTime(1);
    expect(store.items).toHaveLength(0);
  });

  it('keeps at most four toasts and evicts the oldest', () => {
    const ids = [];
    for (let index = 0; index < 5; index += 1) {
      ids.push(store.show(`提示 ${index}`, { duration: 0 }));
    }
    expect(store.items).toHaveLength(4);
    expect(store.items.map((item) => item.id)).toEqual(ids.slice(1));
    expect(store.items[0].message).toBe('提示 1');
  });

  it('does not schedule auto-dismiss when duration is 0 or negative', () => {
    store.show('常驻', { duration: 0 });
    store.show('常驻2', { duration: -1 });
    vi.advanceTimersByTime(60000);
    expect(store.items).toHaveLength(2);
  });

  it('dismisses a single toast and cancels its timer', () => {
    const first = store.show('第一条');
    const second = store.show('第二条');
    store.dismiss(first);
    expect(store.items.map((item) => item.id)).toEqual([second]);
    vi.advanceTimersByTime(3200);
    expect(store.items).toHaveLength(0);
  });

  it('clear() removes all toasts and cancels pending timers', () => {
    store.show('第一条');
    store.error('第二条');
    store.clear();
    expect(store.items).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
