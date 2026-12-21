import { beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from '@/api/http';
import {
  createSession,
  deleteSession,
  getSession,
  getSessionMessages,
  getSessionStory,
  listSessions,
  migrateLocal,
  updateSession,
} from '@/api/sessions';

vi.mock('@/api/http', () => ({ request: vi.fn() }));

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
});

describe('sessions api', () => {
  it('creates a session with reuseActive defaulting to true', async () => {
    await createSession({ characterId: 'zhixia' });
    expect(request).toHaveBeenCalledWith({
      url: '/sessions',
      method: 'POST',
      data: { characterId: 'zhixia', reuseActive: true },
    });
  });

  it('creates a new session when reuseActive is false and trims a non-empty title', async () => {
    await createSession({ characterId: 'zhixia', reuseActive: false, title: '  雨夜  ' });
    expect(request).toHaveBeenCalledWith({
      url: '/sessions',
      method: 'POST',
      data: { characterId: 'zhixia', reuseActive: false, title: '雨夜' },
    });
  });

  it('omits blank titles', async () => {
    await createSession({ characterId: 'zhixia', title: '   ' });
    expect(request.mock.calls[0][0].data).toEqual({ characterId: 'zhixia', reuseActive: true });
  });

  it('lists sessions', async () => {
    await listSessions();
    expect(request).toHaveBeenCalledWith({ url: '/sessions', method: 'GET' });
  });

  it('encodes session ids in urls', async () => {
    await getSession('ses/../1');
    expect(request).toHaveBeenCalledWith({ url: '/sessions/ses%2F..%2F1', method: 'GET' });

    await getSessionStory('ses 1');
    expect(request).toHaveBeenCalledWith({ url: '/sessions/ses%201/story', method: 'GET' });

    await updateSession('ses/1', { status: 'archived' });
    expect(request).toHaveBeenCalledWith({
      url: '/sessions/ses%2F1',
      method: 'PATCH',
      data: { status: 'archived' },
    });

    await deleteSession('ses/1');
    expect(request).toHaveBeenCalledWith({ url: '/sessions/ses%2F1', method: 'DELETE' });
  });

  it('requests session messages with default and custom pagination params', async () => {
    await getSessionMessages('ses-1');
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses-1/messages',
      method: 'GET',
      params: { limit: 50 },
    });

    await getSessionMessages('ses-1', { limit: 20, before: 'msg-9' });
    expect(request).toHaveBeenLastCalledWith({
      url: '/sessions/ses-1/messages',
      method: 'GET',
      params: { limit: 20, before: 'msg-9' },
    });
  });

  it('submits local conversations to the migration endpoint', async () => {
    const conversations = { zhixia: { messages: [], lastMessage: '', lastActiveTime: null } };
    await migrateLocal(conversations);
    expect(request).toHaveBeenCalledWith({
      url: '/migrate/local',
      method: 'POST',
      data: { version: 1, conversations },
    });
  });
});
