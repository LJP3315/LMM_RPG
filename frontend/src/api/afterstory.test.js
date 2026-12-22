import { beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from '@/api/http';
import {
  clearAfterstoryMemory,
  createAfterstory,
  deleteAfterstory,
  deleteAfterstoryMemoryFact,
  extractAfterstoryMemory,
  getAfterstory,
  getAfterstoryMessages,
  getAfterstoryMemory,
} from '@/api/afterstory';

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, request: vi.fn() };
});

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
});

describe('afterstory api requests', () => {
  it('creates an afterstory from an ended session', async () => {
    await createAfterstory('ses_abc-123');
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses_abc-123/afterstory',
      method: 'POST',
    });

    await createAfterstory('ses/1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses%2F1/afterstory',
      method: 'POST',
    });
  });

  it('reads and deletes an afterstory with encoded ids', async () => {
    await getAfterstory('aft_abc-123');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_abc-123',
      method: 'GET',
    });

    await deleteAfterstory('aft/1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft%2F1',
      method: 'DELETE',
    });
  });

  it('paginates afterstory messages', async () => {
    await getAfterstoryMessages('aft_1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_1/messages',
      method: 'GET',
      params: { limit: 50 },
    });

    await getAfterstoryMessages('aft_1', { limit: 20, before: 'msg_9' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_1/messages',
      method: 'GET',
      params: { limit: 20, before: 'msg_9' },
    });
  });

  it('manages afterstory memory', async () => {
    await getAfterstoryMemory('aft_1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_1/memory',
      method: 'GET',
    });

    await clearAfterstoryMemory('aft_1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_1/memory',
      method: 'DELETE',
    });

    await deleteAfterstoryMemoryFact('aft_1', 'mem/abc');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_1/memory/facts/mem%2Fabc',
      method: 'DELETE',
    });

    await extractAfterstoryMemory('aft_1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/afterstory/aft_1/memory/extract',
      method: 'POST',
    });
  });

  it('returns the request result', async () => {
    const view = { afterstory: { id: 'aft_1' } };
    request.mockResolvedValue(view);
    await expect(getAfterstory('aft_1')).resolves.toBe(view);
  });
});
