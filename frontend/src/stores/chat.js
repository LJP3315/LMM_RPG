import { markRaw } from 'vue';
import { defineStore } from 'pinia';
import { streamChatMessage } from '@/api/chat';
import { toApiError } from '@/api/http';
import {
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_LENGTH,
  MAX_STORED_MESSAGES,
  STORAGE_WARNING,
} from '@/config/constants';
import { createId } from '@/utils/id';
import { loadStoredConversations, saveStoredConversations } from '@/utils/storage';
import { StreamDisplayQueue } from '@/utils/streamDisplayQueue';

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
    /** 本地存储不可用时的提示文案 */
    storageWarning: '',
    /** characterId -> 当前流式请求的 AbortController（不参与响应式追踪） */
    controllers: markRaw(new Map()),
    /** characterId -> 当前流式请求的队列与调度状态（不参与响应式追踪） */
    streamStates: markRaw(new Map()),
  }),

  getters: {
    slotOf: (state) => (characterId) => state.conversations[characterId] || null,
  },

  actions: {
    /** 根据角色列表初始化各角色的独立会话，并从 localStorage 恢复历史 */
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

      const stored = loadStoredConversations();
      if (!stored.ok) this.storageWarning = STORAGE_WARNING;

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

    /** 把当前会话快照写入 localStorage；写入失败不抛错，仅记录提示 */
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
      this.storageWarning = ok ? '' : STORAGE_WARNING;
      return ok;
    },

    /** 更新指定角色的输入草稿（仅保存在内存，按角色隔离） */
    setDraft(characterId, text) {
      const slot = this.conversations[characterId];
      if (!slot) return;
      slot.draft = typeof text === 'string' ? text.slice(0, MAX_MESSAGE_LENGTH) : '';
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

      const history = buildHistory(slot.messages);
      const now = Date.now();
      slot.messages.push({ id: createId('msg'), role: 'user', content: text, createdAt: now });
      slot.lastMessage = text;
      slot.lastActiveTime = now;
      slot.failed = null;
      slot.draft = '';
      this._persist();

      await this._request(characterId, text, history);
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
    _commitStopped(slot, queue, text, history) {
      const displayed = queue.stop();
      const partial = displayed.trim() ? displayed : '';
      slot.streamingText = '';
      slot.pending = false;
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
        this._persist();
      } else {
        slot.failed = {
          message: text,
          history,
          error: '已停止生成，点击重试可以重新回应这条消息。',
          retryable: true,
          stopped: true,
        };
      }
    },

    /** 发起一次流式模型请求并处理成功 / 失败 / 手动停止状态 */
    async _request(characterId, text, history) {
      const slot = this.conversations[characterId];
      if (!slot) return;
      slot.pending = true;
      slot.failed = null;
      slot.streamingText = '';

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
        const reply = await streamChatMessage({
          characterId,
          message: text,
          history,
          signal: controller.signal,
          onDelta: (delta) => {
            if (typeof delta !== 'string' || !delta) return;
            if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
            // 网络层收到的原始增量立即写入非响应式接收缓冲，由显示队列控制展示节奏
            requestState.queue.append(delta);
          },
        });
        if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
        // 收到 done：停止接收新内容，但继续按逐字节奏展示剩余文本；
        // 等显示队列排空（或被跳过 / 停止）后再落地正式消息，保证界面不会整段闪出
        await requestState.queue.finish();
        if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
        if (controller.signal.aborted) {
          // done 之后仍在逐字展示时用户点了停止：只保留已展示内容
          this._commitStopped(slot, requestState.queue, text, history);
          return;
        }
        const current = this.conversations[characterId];
        if (!current) return;
        const now = Date.now();
        current.streamingText = '';
        current.messages.push({ id: createId('msg'), role: 'assistant', content: reply, createdAt: now });
        current.lastMessage = reply;
        current.lastActiveTime = now;
        current.pending = false;
        current.failed = null;
        this._persist();
      } catch (error) {
        if (!this._isActiveStream(characterId, requestState, slot) || !slot.pending) return;
        const current = this.conversations[characterId];
        if (!current) return;

        if (controller.signal.aborted) {
          // 用户手动停止：丢弃尚未展示的队列内容，仅保留已经展示到界面的文本
          this._commitStopped(slot, requestState.queue, text, history);
          return;
        }

        // 异常：清理队列与调度资源，丢弃未完成片段，不产生重复消息
        requestState.queue.dispose();
        current.streamingText = '';
        current.pending = false;
        const apiError = toApiError(error);
        current.failed = {
          message: text,
          history,
          error: apiError.message,
          retryable: apiError.retryable !== false,
        };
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

    /** 重试上一条失败的请求：不重复添加用户气泡 */
    async retry(characterId) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending || !slot.failed) return false;
      if (slot.failed.retryable === false) return false;
      const { message, history } = slot.failed;
      if (typeof message !== 'string' || !message.trim()) {
        slot.failed = null;
        return false;
      }
      await this._request(characterId, message, Array.isArray(history) ? history : []);
      return true;
    },

    /** 清空指定角色的全部记录（包括问候语），不影响其他角色 */
    clear(characterId) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending) return false;
      slot.messages = [];
      slot.lastMessage = '';
      slot.lastActiveTime = null;
      slot.failed = null;
      slot.draft = '';
      slot.streamingText = '';
      this._persist();
      return true;
    },

    /** 开启新对话：回到最初的角色问候，不影响其他角色 */
    startNew(characterId) {
      const slot = this.conversations[characterId];
      if (!slot || slot.pending) return false;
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
  },
});
