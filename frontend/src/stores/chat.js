import { markRaw } from 'vue';
import { defineStore } from 'pinia';
import { streamChatMessage } from '@/api/chat';
import { ApiError, toApiError } from '@/api/http';
import { fetchPlayer } from '@/api/player';
import { createSave as createSaveRequest } from '@/api/saves';
import { createSession, migrateLocal } from '@/api/sessions';
import {
  LOCAL_MODE_WARNING,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_LENGTH,
  MAX_STORED_MESSAGES,
  MIGRATED_AT_KEY,
  STORAGE_WARNING,
} from '@/config/constants';
import { createId } from '@/utils/id';
import { getPlayerId, regeneratePlayerId } from '@/utils/playerId';
import { toTimestamp } from '@/utils/saveFormat';
import { loadStoredConversations, saveStoredConversations } from '@/utils/storage';
import { StreamDisplayQueue } from '@/utils/streamDisplayQueue';
import { chapterOf, endingTitleOf, questOf } from '@/config/story';
import { useStoryStore } from '@/stores/story';

function createSlot() {
  return {
    messages: [],
    lastMessage: '',
    lastActiveTime: null,
    pending: false,
    failed: null,
    draft: '',
    /**
     * 已经展示到界面的流式文本（仅内存，不持久化）。
     * 网络已接收的完整原文与尚未展示的缓冲文本保存在非响应式的
     * StreamDisplayQueue 中，避免每个 delta 都触发响应式更新。
     */
    streamingText: '',
  };
}

/** 把服务端消息转换成界面消息（时间转毫秒，kind/interrupted 转界面字段） */
export function toSlotMessage(serverMessage) {
  if (!serverMessage || typeof serverMessage !== 'object') return null;
  const role = serverMessage.role === 'user' ? 'user' : 'assistant';
  const content = typeof serverMessage.content === 'string' ? serverMessage.content : '';
  const createdAt = toTimestamp(serverMessage.createdAt) ?? Date.now();
  const message = {
    id: typeof serverMessage.id === 'string' && serverMessage.id ? serverMessage.id : createId('msg'),
    role,
    content,
    createdAt,
  };
  if (role === 'assistant' && serverMessage.kind === 'greeting') message.isGreeting = true;
  if (role === 'assistant' && serverMessage.kind !== 'greeting' && serverMessage.interrupted === true) {
    message.stopped = true;
  }
  if (typeof serverMessage.clientMessageId === 'string' && serverMessage.clientMessageId) {
    message.clientMessageId = serverMessage.clientMessageId;
  }
  return message;
}

/** 把界面消息转换成服务端会话格式（仅用于本地同步与摘要，不直接回传服务端） */
function toServerMessage(slotMessage) {
  const role = slotMessage.role === 'user' ? 'user' : 'assistant';
  const createdAt = Number.isFinite(slotMessage.createdAt) ? slotMessage.createdAt : Date.now();
  const message = {
    id: slotMessage.id,
    role,
    kind: role === 'assistant' && slotMessage.isGreeting ? 'greeting' : 'normal',
    content: slotMessage.content,
    createdAt: new Date(createdAt).toISOString(),
  };
  if (typeof slotMessage.clientMessageId === 'string' && slotMessage.clientMessageId) {
    message.clientMessageId = slotMessage.clientMessageId;
  }
  if (role === 'assistant' && !slotMessage.isGreeting && slotMessage.stopped === true) {
    message.interrupted = true;
  }
  return message;
}

function buildSummaryFromSession(session, slotMessages) {
  const messages = Array.isArray(slotMessages) ? slotMessages : [];
  const last = messages[messages.length - 1];
  const preview = last && typeof last.content === 'string' ? last.content.slice(0, 60) : '';
  const story = session && session.story && typeof session.story === 'object' ? session.story : {};
  return {
    id: session?.id ?? null,
    characterId: session?.characterId ?? null,
    title: typeof session?.title === 'string' ? session.title : '',
    status: typeof session?.status === 'string' ? session.status : 'active',
    source: typeof session?.source === 'string' ? session.source : 'new',
    createdAt: session?.createdAt ?? null,
    updatedAt: session?.updatedAt ?? null,
    messageCount: messages.length,
    preview,
    chapterId: typeof story.chapterId === 'string' ? story.chapterId : null,
    endingId: typeof story.endingId === 'string' ? story.endingId : null,
  };
}

/**
 * 把界面消息转换为发给后端的历史上下文：
 * - 只保留 user / assistant，排除问候语与空消息
 * - 只取最近 MAX_HISTORY_MESSAGES 条，并确保首条是用户消息
 */
export function buildHistory(messages) {
  const cleaned = (messages || [])
    .filter(
      (message) =>
        message &&
        (message.role === 'user' || message.role === 'assistant') &&
        !message.isGreeting &&
        typeof message.content === 'string' &&
        message.content.trim(),
    )
    .map((message) => ({ role: message.role, content: message.content }));
  const firstUser = cleaned.findIndex((message) => message.role === 'user');
  if (firstUser === -1) return [];
  const sliced = cleaned.slice(firstUser).slice(-MAX_HISTORY_MESSAGES);
  while (sliced.length > 0 && sliced[0].role !== 'user') sliced.shift();
  return sliced;
}

/** 是否存在问候语之外的真实对话内容 */
export function hasConversation(slot) {
  return !!slot && Array.isArray(slot.messages) && slot.messages.some((message) => !message.isGreeting);
}

export const useChatStore = defineStore('chat', {
  state: () => ({
    /** characterId -> 会话槽位（消息、最近状态、待发送状态、草稿） */
    conversations: {},
    /** characterId -> 角色问候语，用于“新对话”时重新生成 */
    greetings: {},
    /** 已完成初始化的角色列表签名 */
    hydratedKey: '',
    /** 本地存储 / 本地模式提示文案 */
    storageWarning: '',
    /** 当前玩家标识（来自 localStorage 的 UUID） */
    playerId: '',
    /** 服务端会话是否已就绪 */
    playerReady: false,
    /** 是否处于服务端会话模式；false 时回退到 localStorage 模式 */
    serverMode: false,
    /** 正在连接服务端 */
    serverConnecting: false,
    /** 非阻塞提示（例如旧对话迁移失败、部分会话加载失败） */
    serverWarning: '',
    /** 回退本地模式时的原因 */
    serverError: '',
    /** characterId -> 当前 active 会话（含 messages / memory / story / stats 与装饰字段） */
    sessions: {},
    /** characterId -> 当前 active sessionId */
    sessionIdByCharacter: {},
    /** characterId -> 当前会话摘要 */
    sessionSummaries: {},
    /** characterId -> 会话切换代数，用于丢弃过期的后台连接结果 */
    sessionEpochs: {},
    /** sessionId -> 是否正在生成回复 */
    pendingBySession: {},
    /** characterId -> 当前流式请求的 AbortController（不参与响应式追踪） */
    controllers: markRaw(new Map()),
    /** characterId -> 当前流式请求的队列与调度状态（不参与响应式追踪） */
    streamStates: markRaw(new Map()),
    /** 进行中的服务端连接 Promise（避免并发重复连接） */
    _connectPromise: null,
  }),

  getters: {
    slotOf: (state) => (characterId) => state.conversations[characterId] || null,
    sessionOf: (state) => (characterId) => state.sessions[characterId] || null,
    sessionIdOf: (state) => (characterId) => state.sessionIdByCharacter[characterId] || null,
  },

  actions: {
    /** 根据角色列表初始化各角色的独立会话，并从 localStorage 缓存恢复历史（同步） */
    hydrate(characterList) {
      const list = Array.isArray(characterList)
        ? characterList.filter((item) => item && typeof item.id === 'string' && item.id && typeof item.greeting === 'string')
        : [];
      if (list.length === 0) return;
      const key = list.map((item) => item.id).join('|');
      if (this.hydratedKey === key) return;

      // 角色列表发生变化时，先释放旧的流式队列并中止旧请求，避免污染新会话
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.dispose();
        requestState?.controller?.abort();
      }
      this.streamStates.clear();
      this.controllers.clear();

      // 角色列表变化后需要重新连接服务端
      this.sessions = {};
      this.sessionIdByCharacter = {};
      this.sessionSummaries = {};
      this.sessionEpochs = {};
      this.pendingBySession = {};
      this.playerReady = false;
      this.serverMode = false;
      this.serverConnecting = false;
      this.serverWarning = '';
      this.serverError = '';
      this._connectPromise = null;
      useStoryStore().clearAll();

      const stored = loadStoredConversations();
      this.storageWarning = stored.ok ? '' : STORAGE_WARNING;

      const conversations = {};
      const greetings = {};
      const now = Date.now();

      for (const character of list) {
        greetings[character.id] = character.greeting;
        const saved = stored.data && stored.data[character.id];
        const slot = createSlot();
        if (saved) {
          slot.messages = saved.messages.map((message) => ({ ...message }));
          slot.lastMessage = saved.lastMessage || '';
          slot.lastActiveTime = saved.lastActiveTime ?? null;
          this._restoreUnanswered(slot);
        } else {
          slot.messages = [
            {
              id: createId('greeting'),
              role: 'assistant',
              content: character.greeting,
              createdAt: now,
              isGreeting: true,
            },
          ];
          slot.lastMessage = character.greeting;
          slot.lastActiveTime = null;
        }
        conversations[character.id] = slot;
      }

      this.conversations = conversations;
      this.greetings = greetings;
      this.hydratedKey = key;
    },

    /** 刷新恢复时，如果最后一条是未收到回复的用户消息，则恢复为可重试状态 */
    _restoreUnanswered(slot) {
      const last = slot.messages[slot.messages.length - 1];
      if (!last || last.role !== 'user') return;
      slot.failed = {
        message: last.content,
        history: buildHistory(slot.messages.slice(0, -1)),
        error: '上一次的回应没有收到，点击重试继续这段对话。',
        retryable: true,
      };
    },

    /** 把当前会话快照写入 localStorage（仅作首屏缓存 / 本地模式存储）；写入失败不抛错 */
    _persist() {
      const snapshot = {};
      for (const [characterId, slot] of Object.entries(this.conversations)) {
        snapshot[characterId] = {
          messages: slot.messages.slice(-MAX_STORED_MESSAGES),
          lastMessage: slot.lastMessage,
          lastActiveTime: slot.lastActiveTime,
        };
      }
      const ok = saveStoredConversations(snapshot);
      // 服务端模式下缓存失败不影响数据安全，不覆盖本地模式提示
      if (!this.serverMode) this.storageWarning = ok ? '' : STORAGE_WARNING;
      return ok;
    },

    /** 更新指定角色的输入草稿（仅保存在内存，按角色隔离） */
    setDraft(characterId, text) {
      const slot = this.conversations[characterId];
      if (!slot) return;
      slot.draft = typeof text === 'string' ? text.slice(0, MAX_MESSAGE_LENGTH) : '';
    },

    /**
     * 连接服务端并恢复各角色当前 active 会话。
     * - 先 GET /api/player（首次会创建玩家档案），必要时迁移旧 localStorage 对话
     * - 再对每个角色 POST /api/sessions { reuseActive: true }
     * - 任意一步连接失败（后端未升级 / 网络错误）则回退到 localStorage 本地模式
     * @returns {Promise<boolean>} 是否处于服务端模式
     */
    async initServer() {
      if (this.serverMode && this.playerReady) return true;
      if (this._connectPromise) return this._connectPromise;
      const promise = this._connectServer();
      this._connectPromise = promise;
      try {
        return await promise;
      } finally {
        if (this._connectPromise === promise) this._connectPromise = null;
      }
    },

    async _connectServer() {
      const key = this.hydratedKey;
      this.playerId = getPlayerId();
      this.serverConnecting = true;
      this.serverError = '';
      try {
        let player;
        try {
          player = await fetchPlayer();
        } catch (error) {
          const apiError = toApiError(error);
          if (apiError.code === 'INVALID_PLAYER_ID') {
            // 本机 playerId 损坏：重新生成并提示旧数据无法访问
            this.playerId = regeneratePlayerId();
            this.serverWarning = '本机保存的玩家标识无效，已重新生成；此前的云端数据将无法访问。';
            try {
              player = await fetchPlayer();
            } catch (retryError) {
              throw toApiError(retryError);
            }
          } else {
            throw apiError;
          }
        }
        if (this.hydratedKey !== key) return false;

        this.playerId = typeof player?.playerId === 'string' && player.playerId ? player.playerId : this.playerId;
        this.playerReady = true;
        this.serverMode = true;
        this.storageWarning = '';

        // 旧 localStorage 对话迁移（仅一次；失败则回退本地模式并保留旧数据）
        await this._maybeMigrateLocal(player);
        if (this.hydratedKey !== key) return false;

        const characterIds = Object.keys(this.greetings);
        await Promise.all(characterIds.map((characterId) => this._connectCharacterSession(characterId, key)));
        if (this.hydratedKey !== key) return false;
        this._persist();
        return true;
      } catch (error) {
        const apiError = toApiError(error);
        if (this.hydratedKey !== key) return false;
        this.serverMode = false;
        this.playerReady = false;
        this.serverError = apiError.message;
        this.storageWarning = apiError.migrationFailed
          ? `${LOCAL_MODE_WARNING}（旧对话迁移失败，稍后会自动重试）`
          : LOCAL_MODE_WARNING;
        return false;
      } finally {
        this.serverConnecting = false;
      }
    },

    /** 记录本机已处理过旧对话迁移，避免服务端缓存被再次当作旧数据导入 */
    _markLocalMigrationHandled() {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(MIGRATED_AT_KEY, new Date().toISOString());
        }
      } catch {
        // 本地标记写入失败不影响迁移结果（服务端已记录 localImportedAt）
      }
    },

    /** 若服务端尚未记录迁移且本机存在旧对话，则调用一次迁移接口 */
    async _maybeMigrateLocal(player) {
      const alreadyImported = player && player.migration && player.migration.localImportedAt;
      let handledLocally = false;
      try {
        handledLocally = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(MIGRATED_AT_KEY));
      } catch {
        handledLocally = false;
      }
      if (alreadyImported || handledLocally) {
        if (alreadyImported && !handledLocally) this._markLocalMigrationHandled();
        return;
      }
      const stored = loadStoredConversations();
      if (!stored.ok || !stored.data) {
        this._markLocalMigrationHandled();
        return;
      }
      const hasMessages = Object.values(stored.data).some(
        (slot) => slot && Array.isArray(slot.messages) && slot.messages.length > 0,
      );
      if (!hasMessages) {
        this._markLocalMigrationHandled();
        return;
      }
      try {
        await migrateLocal(stored.data);
        this._markLocalMigrationHandled();
      } catch (error) {
        const apiError = toApiError(error);
        const wrapped = new ApiError(apiError.message, {
          code: apiError.code,
          status: apiError.status,
          retryable: apiError.retryable,
        });
        wrapped.migrationFailed = true;
        throw wrapped;
      }
    },

    /** 连接单个角色的 active 会话 */
    async _connectCharacterSession(characterId, key) {
      const epoch = this.sessionEpochs[characterId] || 0;
      try {
        const session = await createSession({ characterId, reuseActive: true });
        if (this.hydratedKey !== key) return false;
        // 连接期间该角色已切换会话（读档 / 新对话），丢弃过期结果
        if ((this.sessionEpochs[characterId] || 0) !== epoch) return false;
        return this._applyServerSession(characterId, session, { persist: false });
      } catch (error) {
        const apiError = toApiError(error);
        if (this.hydratedKey !== key) return false;
        if ((this.sessionEpochs[characterId] || 0) !== epoch) return false;
        this.serverWarning = this.serverWarning || `部分会话加载失败：${apiError.message}`;
        return false;
      }
    },

    /** 用服务端会话替换本地槽位与元数据 */
    _applyServerSession(characterId, session, { persist = true, clearDraft = false } = {}) {
      if (!session || typeof session !== 'object' || typeof session.id !== 'string') return false;
      const greeting = this.greetings[characterId] || '';
      const previous = this.conversations[characterId];
      const slot = previous || createSlot();

      // 释放该角色可能存在的旧流式请求
      const existingState = this.streamStates.get(characterId);
      if (existingState) {
        existingState.queue?.dispose();
        existingState.controller?.abort();
        this.streamStates.delete(characterId);
        if (this.controllers.get(characterId) === existingState.controller) {
          this.controllers.delete(characterId);
        }
      }

      const messages = (Array.isArray(session.messages) ? session.messages : [])
        .map(toSlotMessage)
        .filter(Boolean);
      if (messages.length === 0 && greeting) {
        messages.push({
          id: createId('greeting'),
          role: 'assistant',
          content: greeting,
          createdAt: Date.now(),
          isGreeting: true,
        });
      }
      const last = messages[messages.length - 1];
      const hasReal = messages.some((message) => !message.isGreeting);

      slot.messages = messages;
      slot.lastMessage = last ? last.content : '';
      slot.lastActiveTime = hasReal && last ? last.createdAt : null;
      slot.failed = null;
      slot.streamingText = '';
      slot.pending = false;
      if (clearDraft) slot.draft = '';
      this.conversations[characterId] = slot;

      const previousSessionId = this.sessionIdByCharacter[characterId];
      if (previousSessionId && previousSessionId !== session.id) {
        if (this.pendingBySession[previousSessionId]) {
          const nextPending = { ...this.pendingBySession };
          delete nextPending[previousSessionId];
          this.pendingBySession = nextPending;
        }
        useStoryStore().clear(previousSessionId);
      }

      this.sessions = {
        ...this.sessions,
        [characterId]: this._buildServerSession(session, messages),
      };
      this.sessionIdByCharacter = { ...this.sessionIdByCharacter, [characterId]: session.id };
      useStoryStore().hydrateFromSession(session);
      this.sessionSummaries = {
        ...this.sessionSummaries,
        [characterId]: buildSummaryFromSession(session, messages),
      };
      this._syncPending(characterId);
      if (persist) this._persist();
      return true;
    },

    _buildServerSession(session, slotMessages) {
      const story = session && session.story && typeof session.story === 'object' ? { ...session.story } : {};
      return {
        id: session.id,
        characterId: session.characterId,
        title: typeof session.title === 'string' ? session.title : '',
        status: typeof session.status === 'string' ? session.status : 'active',
        source: typeof session.source === 'string' ? session.source : 'new',
        parentSaveId: session.parentSaveId ?? null,
        createdAt: session.createdAt ?? null,
        updatedAt: session.updatedAt ?? null,
        memory: session.memory && typeof session.memory === 'object' ? session.memory : null,
        story,
        stats: session.stats && typeof session.stats === 'object' ? session.stats : null,
        character: session.character ?? null,
        currentChapter: session.currentChapter ?? null,
        activeQuest: session.activeQuest ?? null,
        ending: session.ending ?? null,
        messages: (slotMessages || []).map(toServerMessage),
      };
    },

    /** 同步 sessionId -> pending 映射（服务端模式） */
    _syncPending(characterId) {
      if (!this.serverMode) return;
      const sessionId = this.sessionIdByCharacter[characterId];
      const slot = this.conversations[characterId];
      if (!sessionId || !slot) return;
      this.pendingBySession = { ...this.pendingBySession, [sessionId]: slot.pending === true };
    },

    /** 把界面消息同步回当前会话对象并刷新摘要 */
    _syncSessionMessages(characterId) {
      const session = this.sessions[characterId];
      const slot = this.conversations[characterId];
      if (!session || !slot) return;
      const messages = slot.messages.map(toServerMessage);
      const last = slot.messages[slot.messages.length - 1];
      const updatedAt =
        last && Number.isFinite(last.createdAt) ? new Date(last.createdAt).toISOString() : new Date().toISOString();
      this.sessions = { ...this.sessions, [characterId]: { ...session, messages, updatedAt } };
      this._updateSummary(characterId);
    },

    _updateSummary(characterId) {
      const session = this.sessions[characterId];
      const slot = this.conversations[characterId];
      if (!session || !slot) return;
      this.sessionSummaries = {
        ...this.sessionSummaries,
        [characterId]: buildSummaryFromSession(session, slot.messages),
      };
    },

    /** 把 done 事件里的剧情状态合并到当前会话，并同步到 story store */
    _applyDoneState(characterId, done, meta = {}) {
      const session = this.sessions[characterId];
      if (!session) return;
      const storyEvents = Array.isArray(meta.storyEvents) ? meta.storyEvents : [];
      const safeDone = done && typeof done === 'object' ? done : {};
      const next = { ...session };

      if (safeDone.state && typeof safeDone.state === 'object') {
        const state = safeDone.state;
        const story = { ...(session.story || {}) };
        if (typeof state.chapterId === 'string') story.chapterId = state.chapterId;
        if (typeof state.affinity === 'number' && Number.isFinite(state.affinity)) {
          story.affinity = state.affinity;
        }
        if (Array.isArray(state.completedQuestIds)) {
          story.completedQuestIds = [...state.completedQuestIds];
        }
        if (state.endingId !== undefined) story.endingId = state.endingId ?? null;
        if (state.activeQuest !== undefined) {
          story.activeQuestId = state.activeQuest ? state.activeQuest.id : null;
        }
        next.story = story;

        if (typeof state.chapterId === 'string' && state.chapterId) {
          const metaChapter = chapterOf(characterId, state.chapterId);
          const previousChapter = session.currentChapter;
          const sameChapter = Boolean(previousChapter && previousChapter.id === state.chapterId);
          next.currentChapter = {
            id: state.chapterId,
            title:
              state.chapterTitle ||
              (sameChapter ? previousChapter.title : '') ||
              metaChapter?.title ||
              state.chapterId,
            summary: sameChapter
              ? previousChapter.summary || metaChapter?.summary || ''
              : metaChapter?.summary || '',
          };
        }

        if (state.activeQuest !== undefined) {
          if (state.activeQuest) {
            const questId = state.activeQuest.id;
            const metaQuest = questOf(characterId, questId);
            const previousQuest =
              session.activeQuest && session.activeQuest.id === questId ? session.activeQuest : null;
            next.activeQuest = {
              id: questId,
              title:
                state.activeQuest.title ||
                previousQuest?.title ||
                metaQuest?.title ||
                '未知任务',
              description:
                state.activeQuest.description ||
                previousQuest?.description ||
                metaQuest?.description ||
                '',
            };
          } else {
            next.activeQuest = null;
          }
        }

        if (state.endingId) {
          const previousEnding =
            session.ending && session.ending.id === state.endingId ? session.ending : null;
          next.ending = previousEnding
            ? { ...previousEnding }
            : {
                id: state.endingId,
                title: endingTitleOf(characterId, state.endingId) || state.endingId,
                epilogue: '',
              };
          next.status = 'ended';
        } else if (state.endingId === null) {
          next.ending = null;
        }
      }

      this.sessions = { ...this.sessions, [characterId]: next };
      this._updateSummary(characterId);

      const sessionId = session.id || this.sessionIdByCharacter[characterId];
      if (sessionId && (done || storyEvents.length > 0)) {
        useStoryStore().applyDoneState(sessionId, safeDone, {
          characterId,
          messageId:
            meta.assistantMessageId ||
            (typeof safeDone.assistantMessageId === 'string'
              ? safeDone.assistantMessageId
              : null),
          storyEvents,
        });
      }
    },

    /** 服务端返回会话状态类错误时同步本地状态（已归档 / 已结束） */
    _applyServerError(characterId, apiError) {
      const session = this.sessions[characterId];
      if (!session) return;
      let status = '';
      if (apiError.code === 'SESSION_ARCHIVED') status = 'archived';
      else if (apiError.code === 'SESSION_ENDED') status = 'ended';
      if (!status) return;
      this.sessions = { ...this.sessions, [characterId]: { ...session, status } };
      this._updateSummary(characterId);
    },

    /**
     * 发送消息：先写入用户消息并持久化，再请求模型回复。
     * 同一角色在上一条回复到达前不会重复发送。
     * @returns {Promise<boolean>} 消息是否被接受发送
     */
    async send(characterId, rawText) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending) return false;
      if (typeof rawText !== 'string') return false;
      const text = rawText.trim();
      if (!text || text.length > MAX_MESSAGE_LENGTH) return false;

      const serverMode = this.serverMode === true;
      if (serverMode) {
        const session = this.sessions[characterId];
        const sessionId = this.sessionIdByCharacter[characterId];
        if (!session || !sessionId) return false;
        if (session.status === 'ended' || session.status === 'archived') return false;
      }

      const history = serverMode ? [] : buildHistory(slot.messages);
      const now = Date.now();
      const clientMessageId = serverMode ? createId('cmsg') : undefined;
      const userMessage = { id: createId('msg'), role: 'user', content: text, createdAt: now };
      if (clientMessageId) userMessage.clientMessageId = clientMessageId;
      slot.messages.push(userMessage);
      slot.lastMessage = text;
      slot.lastActiveTime = now;
      slot.failed = null;
      slot.draft = '';
      this._persist();

      if (serverMode) {
        await this._request(characterId, text, [], { clientMessageId });
      } else {
        await this._request(characterId, text, history);
      }
      return true;
    },

    /** 判断回调是否仍属于当前有效的流式请求与同一个会话槽位 */
    _isActiveStream(characterId, requestState, slot) {
      return (
        this.streamStates.get(characterId) === requestState &&
        this.controllers.get(characterId) === requestState.controller &&
        this.conversations[characterId] === slot
      );
    },

    /**
     * 读取当前流式请求的三段状态，便于区分：
     * - receivedText：网络层已经接收的完整原始文本
     * - displayedText：已经展示到界面的文本
     * - pendingText：尚未展示的缓冲文本
     */
    streamSnapshot(characterId) {
      const requestState = this.streamStates.get(characterId);
      const queue = requestState?.queue;
      if (!queue) return null;
      return {
        receivedText: queue.receivedText,
        displayedText: queue.displayedText,
        pendingText: queue.pendingText,
      };
    },

    /** 立即展示所有已接收但尚未展示的流式内容，并清理对应定时器（切换角色时调用） */
    flushStreaming() {
      for (const [characterId, requestState] of this.streamStates.entries()) {
        if (!requestState?.queue) continue;
        if (!this._isActiveStream(characterId, requestState, requestState.slot)) continue;
        requestState.queue.flush();
      }
    },

    /** 暂停所有流式显示调度并清理定时器（组件卸载时调用），队列内容保留以便恢复 */
    suspendStreaming() {
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.pause();
      }
    },

    /** 恢复所有流式显示调度（组件重新挂载时调用） */
    resumeStreaming() {
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.resume();
      }
    },

    /** 用户手动停止：丢弃尚未展示的队列内容，仅保留已经展示到界面的文本 */
    _commitStopped(slot, queue, text, history, meta = {}) {
      const displayed = queue.stop();
      const partial = displayed.trim() ? displayed : '';
      slot.streamingText = '';
      slot.pending = false;
      const serverMode = meta.serverMode === true;
      if (partial) {
        const now = Date.now();
        slot.messages.push({
          id: createId('msg'),
          role: 'assistant',
          content: partial,
          createdAt: now,
          stopped: true,
        });
        slot.lastMessage = partial;
        slot.lastActiveTime = now;
        slot.failed = null;
        if (serverMode) {
          this._syncSessionMessages(meta.characterId);
          this._syncPending(meta.characterId);
        }
        this._persist();
      } else {
        slot.failed = {
          message: text,
          history,
          error: '已停止生成，点击重试可以重新回应这条消息。',
          retryable: true,
          stopped: true,
        };
        if (serverMode) {
          slot.failed.clientMessageId = meta.clientMessageId;
          this._syncSessionMessages(meta.characterId);
          this._syncPending(meta.characterId);
        }
      }
    },

    /** 发起一次流式模型请求并处理成功 / 失败 / 手动停止状态 */
    async _request(characterId, text, history, options = {}) {
      const slot = this.conversations[characterId];
      if (!slot) return;
      const serverMode = this.serverMode === true && !!this.sessionIdByCharacter[characterId];
      const sessionId = serverMode ? this.sessionIdByCharacter[characterId] : undefined;
      const clientMessageId = serverMode
        ? typeof options.clientMessageId === 'string' && options.clientMessageId
          ? options.clientMessageId
          : createId('cmsg')
        : undefined;
      const failedHistory = serverMode ? [] : history;

      slot.pending = true;
      slot.failed = null;
      slot.streamingText = '';
      this._syncPending(characterId);

      // 同一角色若意外存在旧请求，先中止并释放其显示队列，避免两个请求竞争同一槽位
      const previousState = this.streamStates.get(characterId);
      if (previousState) {
        previousState.queue?.dispose();
        previousState.controller.abort();
        this.streamStates.delete(characterId);
        if (this.controllers.get(characterId) === previousState.controller) {
          this.controllers.delete(characterId);
        }
      }

      const controller = new AbortController();
      const requestState = {
        controller,
        slot,
        queue: null,
        done: null,
        storyEvents: null,
        clientMessageId,
      };
      requestState.queue = new StreamDisplayQueue({
        onDisplay: (displayedText) => {
          if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
          slot.streamingText = displayedText;
        },
      });
      this.controllers.set(characterId, controller);
      this.streamStates.set(characterId, requestState);

      try {
        const requestArgs = {
          characterId,
          message: text,
          history: failedHistory,
          signal: controller.signal,
          onDelta: (delta) => {
            if (typeof delta !== 'string' || !delta) return;
            if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
            // 网络层收到的原始增量立即写入非响应式接收缓冲，由显示队列控制展示节奏
            requestState.queue.append(delta);
          },
        };
        if (serverMode) {
          requestArgs.sessionId = sessionId;
          requestArgs.clientMessageId = clientMessageId;
          requestArgs.onDone = (payload) => {
            requestState.done = payload;
          };
          requestArgs.onStory = (events) => {
            if (!Array.isArray(events) || events.length === 0) return;
            requestState.storyEvents = [
              ...(Array.isArray(requestState.storyEvents) ? requestState.storyEvents : []),
              ...events,
            ];
          };
        }
        const reply = await streamChatMessage(requestArgs);
        if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
        // 收到 done：停止接收新内容，但继续按逐字节奏展示剩余文本；
        // 等显示队列排空（或被跳过 / 停止）后再落地正式消息，保证界面不会整段闪出
        await requestState.queue.finish();
        if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
        if (controller.signal.aborted && !(serverMode && requestState.done)) {
          // done 之后仍在逐字展示时用户点了停止：只保留已展示内容
          this._commitStopped(slot, requestState.queue, text, failedHistory, {
            characterId,
            clientMessageId,
            serverMode,
          });
          return;
        }
        const current = this.conversations[characterId];
        if (!current) return;
        const now = Date.now();
        current.streamingText = '';
        const done = requestState.done && typeof requestState.done === 'object' ? requestState.done : null;
        if (serverMode && done) {
          if (typeof done.userMessageId === 'string' && done.userMessageId) {
            for (let i = current.messages.length - 1; i >= 0; i -= 1) {
              const message = current.messages[i];
              if (message.role === 'user' && message.clientMessageId === clientMessageId) {
                message.id = done.userMessageId;
                break;
              }
            }
          }
        }
        const assistantId =
          serverMode && done && typeof done.assistantMessageId === 'string' && done.assistantMessageId
            ? done.assistantMessageId
            : createId('msg');
        current.messages.push({ id: assistantId, role: 'assistant', content: reply, createdAt: now });
        current.lastMessage = reply;
        current.lastActiveTime = now;
        current.pending = false;
        current.failed = null;
        if (serverMode) {
          const storyEvents =
            Array.isArray(done?.story) && done.story.length > 0
              ? done.story
              : Array.isArray(requestState.storyEvents)
                ? requestState.storyEvents
                : [];
          this._applyDoneState(characterId, done, {
            assistantMessageId: assistantId,
            storyEvents,
          });
          this._syncSessionMessages(characterId);
          this._syncPending(characterId);
          this._persist();
        } else {
          this._persist();
        }
      } catch (error) {
        if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
        const current = this.conversations[characterId];
        if (!current) return;

        if (controller.signal.aborted) {
          // 用户手动停止：丢弃尚未展示的队列内容，仅保留已经展示到界面的文本
          this._commitStopped(slot, requestState.queue, text, failedHistory, {
            characterId,
            clientMessageId,
            serverMode,
          });
          return;
        }

        // 异常：清理队列与调度资源，丢弃未完成片段，不产生重复消息
        requestState.queue.dispose();
        current.streamingText = '';
        current.pending = false;
        const apiError = toApiError(error);
        current.failed = {
          message: text,
          history: failedHistory,
          error: apiError.message,
          retryable: apiError.retryable !== false,
        };
        if (serverMode) {
          current.failed.clientMessageId = clientMessageId;
          current.failed.code = apiError.code;
          this._syncSessionMessages(characterId);
          this._applyServerError(characterId, apiError);
          this._syncPending(characterId);
          this._persist();
        }
      } finally {
        requestState.queue?.dispose();
        if (this.controllers.get(characterId) === controller) {
          this.controllers.delete(characterId);
        }
        if (this.streamStates.get(characterId) === requestState) {
          this.streamStates.delete(characterId);
        }
      }
    },

    /** 停止指定角色正在进行的流式生成，同时中断前端连接与后端模型请求 */
    stop(characterId) {
      const controller = this.controllers.get(characterId);
      if (!controller || controller.signal.aborted) return false;
      const requestState = this.streamStates.get(characterId);
      // 用户主动停止：仅保留已展示内容，丢弃尚未展示的队列并清理调度定时器
      requestState?.queue?.stop();
      controller.abort();
      return true;
    },

    /** 重试上一条失败的请求：不重复添加用户气泡；服务端模式复用 clientMessageId */
    async retry(characterId) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending || !slot.failed) return false;
      if (slot.failed.retryable === false) return false;
      const { message, history, clientMessageId } = slot.failed;
      if (typeof message !== 'string' || !message.trim()) {
        slot.failed = null;
        return false;
      }
      const options = typeof clientMessageId === 'string' && clientMessageId ? { clientMessageId } : {};
      await this._request(characterId, message, Array.isArray(history) ? history : [], options);
      return true;
    },

    /** 服务端模式：归档当前 active 会话并创建新会话 */
    async _startServerSession(characterId) {
      const epoch = (this.sessionEpochs[characterId] || 0) + 1;
      this.sessionEpochs[characterId] = epoch;
      try {
        const session = await createSession({ characterId, reuseActive: false });
        if ((this.sessionEpochs[characterId] || 0) !== epoch) return false;
        return this._applyServerSession(characterId, session, { persist: true, clearDraft: true });
      } catch (error) {
        const apiError = toApiError(error);
        if ((this.sessionEpochs[characterId] || 0) !== epoch) return false;
        this.serverWarning = apiError.message;
        return false;
      }
    },

    /** 清空指定角色的全部记录（包括问候语），不影响其他角色；服务端模式语义为归档并开新会话 */
    clear(characterId) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending) return false;
      if (this.serverMode) return this._startServerSession(characterId);
      slot.messages = [];
      slot.lastMessage = '';
      slot.lastActiveTime = null;
      slot.failed = null;
      slot.draft = '';
      slot.streamingText = '';
      this._persist();
      return true;
    },

    /** 开启新对话：回到最初的角色问候，不影响其他角色；服务端模式由服务端归档旧会话并创建新会话 */
    startNew(characterId) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending) return false;
      if (this.serverMode) return this._startServerSession(characterId);
      const greeting = this.greetings[characterId];
      if (typeof greeting !== 'string' || !greeting) return false;
      slot.messages = [
        {
          id: createId('greeting'),
          role: 'assistant',
          content: greeting,
          createdAt: Date.now(),
          isGreeting: true,
        },
      ];
      slot.lastMessage = greeting;
      slot.lastActiveTime = null;
      slot.failed = null;
      slot.draft = '';
      slot.streamingText = '';
      this._persist();
      return true;
    },

    /** 把当前角色的 active 会话保存为手动存档（仅服务端模式可用） */
    async saveCurrent(characterId, name, note = '') {
      if (!this.serverMode) {
        throw new ApiError(LOCAL_MODE_WARNING, { code: 'LOCAL_MODE', status: 0, retryable: false });
      }
      const sessionId = this.sessionIdByCharacter[characterId];
      if (!sessionId) {
        throw new ApiError('当前没有可保存的会话。', { code: 'NO_SESSION', status: 0, retryable: false });
      }
      return createSaveRequest({ sessionId, name, note });
    },

    /** 读档后替换指定角色的当前消息、剧情与记忆状态，并清空草稿与失败状态 */
    loadSession(session) {
      if (!session || typeof session !== 'object' || typeof session.characterId !== 'string') return false;
      const characterId = session.characterId;
      if (!this.conversations[characterId]) return false;
      this.sessionEpochs[characterId] = (this.sessionEpochs[characterId] || 0) + 1;
      return this._applyServerSession(characterId, session, { persist: true, clearDraft: true });
    },
  },
});
