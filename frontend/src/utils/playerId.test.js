import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_ID_STORAGE_KEY } from '@/config/constants';
import {
  PLAYER_ID_PATTERN,
  generatePlayerId,
  getPlayerId,
  isValidPlayerId,
  regeneratePlayerId,
  resetPlayerIdCache,
} from '@/utils/playerId';

const VALID_ID = '11111111-1111-4111-8111-111111111111';
const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
}

function useStorage(value) {
  Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });
}

let memory;

beforeEach(() => {
  resetPlayerIdCache();
  memory = createMemoryStorage();
  useStorage(memory);
});

afterEach(() => {
  resetPlayerIdCache();
  vi.unstubAllGlobals();
  if (originalDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
  } else {
    delete globalThis.localStorage;
  }
});

describe('isValidPlayerId', () => {
  it('accepts UUID v1-v5 in any case', () => {
    expect(isValidPlayerId(VALID_ID)).toBe(true);
    expect(isValidPlayerId(VALID_ID.toUpperCase())).toBe(true);
    expect(isValidPlayerId('6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe(true);
  });

  it('rejects malformed values', () => {
    expect(isValidPlayerId('')).toBe(false);
    expect(isValidPlayerId('not-a-uuid')).toBe(false);
    expect(isValidPlayerId('11111111-1111-4111-8111-11111111111')).toBe(false);
    expect(isValidPlayerId('11111111-1111-6111-8111-111111111111')).toBe(false);
    expect(isValidPlayerId('11111111-1111-4111-c111-111111111111')).toBe(false);
    expect(isValidPlayerId(' 11111111-1111-4111-8111-111111111111')).toBe(false);
    expect(isValidPlayerId(null)).toBe(false);
    expect(isValidPlayerId(123)).toBe(false);
  });
});

describe('generatePlayerId', () => {
  it('returns a lowercase UUID v4', () => {
    const id = generatePlayerId();
    expect(isValidPlayerId(id)).toBe(true);
    expect(id).toMatch(PLAYER_ID_PATTERN);
    expect(id).toBe(id.toLowerCase());
    expect(id[14]).toBe('4');
    expect(['8', '9', 'a', 'b']).toContain(id[19]);
  });

  it('lowercases the value returned by crypto.randomUUID', () => {
    vi.stubGlobal('crypto', {
      randomUUID: () => 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE',
    });
    expect(generatePlayerId()).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  });

  it('falls back to getRandomValues when randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (buffer) => {
        for (let i = 0; i < buffer.length; i += 1) buffer[i] = 0xff;
        return buffer;
      },
    });
    const id = generatePlayerId();
    expect(isValidPlayerId(id)).toBe(true);
    expect(id[14]).toBe('4');
    expect(id[19]).toBe('b');
  });
});

describe('getPlayerId', () => {
  it('generates and persists a new id when storage is empty', () => {
    const id = getPlayerId();
    expect(isValidPlayerId(id)).toBe(true);
    expect(memory.getItem(PLAYER_ID_STORAGE_KEY)).toBe(id);
    expect(getPlayerId()).toBe(id);
  });

  it('reads a valid stored id and lowercases it', () => {
    memory.setItem(PLAYER_ID_STORAGE_KEY, VALID_ID.toUpperCase());
    expect(getPlayerId()).toBe(VALID_ID);
    expect(getPlayerId()).toBe(VALID_ID);
  });

  it('replaces an invalid stored id', () => {
    memory.setItem(PLAYER_ID_STORAGE_KEY, 'broken');
    const id = getPlayerId();
    expect(isValidPlayerId(id)).toBe(true);
    expect(memory.getItem(PLAYER_ID_STORAGE_KEY)).toBe(id);
  });

  it('keeps working in memory when localStorage is unavailable', () => {
    delete globalThis.localStorage;
    const id = getPlayerId();
    expect(isValidPlayerId(id)).toBe(true);
    expect(getPlayerId()).toBe(id);
  });

  it('keeps working when localStorage throws', () => {
    useStorage({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    const id = getPlayerId();
    expect(isValidPlayerId(id)).toBe(true);
  });
});

describe('regeneratePlayerId', () => {
  it('creates a new id, caches it and overwrites storage', () => {
    memory.setItem(PLAYER_ID_STORAGE_KEY, VALID_ID);
    expect(getPlayerId()).toBe(VALID_ID);

    const next = regeneratePlayerId();
    expect(isValidPlayerId(next)).toBe(true);
    expect(next).not.toBe(VALID_ID);
    expect(memory.getItem(PLAYER_ID_STORAGE_KEY)).toBe(next);
    expect(getPlayerId()).toBe(next);
  });
});
