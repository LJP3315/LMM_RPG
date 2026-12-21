import { beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from '@/api/http';
import {
  clearSessionMemory,
  deleteSessionMemoryFact,
  extractSessionMemory,
  getSessionMemory,
} from '@/api/memory';

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, request: vi.fn() };
});

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
});

describe('memory api requests', () => {
  it('fetches session memory with encoded ids', async () => {
    await getSessionMemory('ses_abc-123');
    expect(request).toHaveBeenLastCalledWith({ url: '/sessions/ses_abc-123/memory', method: 'GET' });

    await getSessionMemory('ses/1');
    expect(request).toHaveBeenLastCalledWith({ url: '/sessions/ses%2F1/memory', method: 'GET' });
  });

  it('deletes a single fact with encoded ids', async () => {
    await deleteSessionMemoryFact('ses_1', 'mem_abc-123');
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses_1/memory/facts/mem_abc-123',
      method: 'DELETE',
    });

    await deleteSessionMemoryFact('ses 1', 'mem/1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses%201/memory/facts/mem%2F1',
      method: 'DELETE',
    });
  });

  it('clears memory and triggers manual extraction', async () => {
    await clearSessionMemory('ses_1');
    expect(request).toHaveBeenLastCalledWith({ url: '/sessions/ses_1/memory', method: 'DELETE' });

    await extractSessionMemory('ses_1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses_1/memory/extract',
      method: 'POST',
    });
  });

  it('returns the request result', async () => {
    const view = { summary: '', facts: [] };
    request.mockResolvedValue(view);
    await expect(getSessionMemory('ses_1')).resolves.toBe(view);
  });
});
