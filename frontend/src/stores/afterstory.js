import { markRaw } from 'vue';
import { defineStore } from 'pinia';
import {
  clearAfterstoryMemory,
  createAfterstory,
  deleteAfterstory,
  deleteAfterstoryMemoryFact,
  extractAfterstoryMemory,
  getAfterstory,
  getAfterstoryMemory,
  getAfterstoryMessages,
} from '@/api/afterstory';
import { streamChatMessage } from '@/api/chat';
import { ApiError, toApiError } from '@/api/http';
import {
  AFTERSTORY_CLUE_KEY,
  AFTERSTORY_DEFAULT_MAX_MESSAGES,
  MAX_MESSAGE_LENGTH,
  MESSAGES_PAGE_SIZE,
} from '@/config/constants';
import { toSlotMessage } from '@/stores/chat';
import { createId } from '@/utils/id';
import {
  clearMemoryView,
  normalizeMemoryView,
  removeFactFromMemory,
} from '@/utils/memory';
import { StreamDisplayQueue } from '@/utils/streamDisplayQueue';

const NOT_FOUND_CODES = new Set([
  'AFTERSTORY_NOT_FOUND',
  'AFTERSTORY_DISABLED',
  'INVALID_AFTERSTORY_ID',
]);

function defaultLimits() {
  return { maxMessages: AFTERSTORY_DEFAULT_MAX_MESSAGES, usedMessages: 0 };
}

/** 是否已经用完后日谈消息额度 */
export function isAfterstoryAtLimit(limits) {
  if (!limits || typeof limits !== 'object') return false;
  const max = Number(limits.maxMessages);
  const used = Number(limits.usedMessages);
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(used)) return false;
  return used >= max;
}

function normalizeClue(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const afterstoryId = typeof raw.afterstoryId === 'string' ? raw.afterstoryId.trim() : '';
  const sourceSessionId = typeof raw.sourceSessionId === 'string' ? raw.sourceSessionId.trim() : '';
  const characterId = typeof raw.characterId === 'string' ? raw.characterId.trim() : '';
  if (!afterstoryId && !sourceSessionId && !characterId) return null;
  return { afterstoryId, sourceSessionId, characterId };
}

/** 读取 sessionStorage 中的后日谈线索（存储不可用或内容损坏时返回 null） */
export function readAfterstoryClue() {
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return null;
    const raw = storage.getItem(AFTERSTORY_CLUE_KEY);
    if (!raw) return null;
    return normalizeClue(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 写入后日谈线索（仅保存在当前标签页，刷新后可恢复） */
export function writeAfterstoryClue(clue) {
  const normalized = normalizeClue(clue);
  if (!normalized) return false;
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return false;
    storage.setItem(AFTERSTORY_CLUE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

/** 清除后日谈线索 */
export function clearAfterstoryClue() {
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return;
    storage.removeItem(AFTERSTORY_CLUE_KEY);
  } catch {
    // 存储不可用时忽略
  }
}

/**
 * 解析刷新 / 恢复失败时用于返回源会话结局页的线索。
 * 只有线索指向同一个 afterstoryId 且带有角色 ID 时才有效。
 */
export function resolveAfterstoryFallback(clue, afterstoryId) {
  if (!clue || typeof clue !== 'object') return null;
  const targetId = typeof afterstoryId === 'string' ? afterstoryId.trim() : '';
  if (!targetId || clue.afterstoryId !== targetId) return null;
  const characterId = typeof clue.characterId === 'string' ? clue.characterId.trim() : '';
  if (!characterId) return null;
  return {
    characterId,
    sourceSessionId:
      typeof clue.sourceSessionId === 'string' ? clue.sourceSessionId.trim() : '',
  };
}

function notFoundError(message = '后日谈不存在或已结束。', status = 404) {
  return new ApiError(message, { code: 'AFTERSTORY_NOT_FOUND', status, retryable: false });
}

function isIgnorableDeleteError(apiError) {
  return (
    apiError.status === 404 ||
    apiError.code === 'AFTERSTORY_NOT_FOUND' ||
    apiError.code === 'AFTERSTORY_DISABLED' ||
    apiError.code === 'INVALID_AFTERSTORY_ID'
  );
}

export const useAfterstoryStore = defineStore('afterstory', {
  state: () => ({
    /** 当前后日谈临时分支 ID（aft_ 前缀） */
    afterstoryId: '',
    /** 源会话 ID，返回结局时用于定位已结束的会话 */
    sourceSessionId: '',
    /** 角色 ID */
    characterId: '',
    /** 角色公开信息（来自载荷） */
    character: null,
    /** 结局信息 { id, title, epilogue } */
    ending: null,
    /** 冻结状态快照 { chapterId, chapterTitle, affinity, affinityBand, activeQuest, completedQuestIds, endingId } */
    state: null,
    /** 后日谈消息列表（仅保存在内存，不持久化） */
    messages: [],
    /** 后日谈独立记忆快照（面板自行拉取，这里保存最近一次结果） */
    memory: null,
    /** 消息额度 { maxMessages, usedMessages } */
    limits: defaultLimits(),
    /** 是否正在生成回复 */
    pending: false,
    /** 是否正在退出后日谈（幂等保护） */
    leaving: false,
    /** 是否已加载当前后日谈 */
    loaded: false,

    /** 输入草稿（仅内存） */
    draft: '',
    /** 上一条失败 / 被停止的请求（可重试） */
    failed: null,
    /** 是否还有更早的消息可分页加载 */
    hasMore: false,
    /** 下一页的 before 游标 */
    nextBefore: null,
    /** 正在分页加载更早消息 */
    loadingOlder: false,
    /** 分页加载错误文案 */
    olderError: '',
    /** 源会话快照中的消息条数（用于计算本次新增的 usedMessages） */
    baselineMessageCount: 0,
    /** 本次后日谈是否已经产生新消息（用于离开确认） */
    hasNewMessages: false,
    /** 已经展示到界面的流式文本（仅内存） */
    streamingText: '',
    /** 服务端返回 AFTERSTORY_FULL 后锁定输入 */
    limitReached: false,

    /** 当前流式请求的 AbortController（不参与响应式追踪） */
    controllers: markRaw(new Map()),
    /** 当前流式请求的队列与调度状态（不参与响应式追踪） */
    streamStates: markRaw(new Map()),
  }),

  getters: {
    /** 是否已达到消息上限（输入锁定） */
    atLimit: (state) =>
      state.limitReached || isAfterstoryAtLimit(state.limits),
  },

  actions: {
    /* ---------------- 生命周期 ---------------- */

    /**
     * 从已结束的会话进入后日谈：POST /sessions/:sessionId/afterstory。
     * 成功后写入 sessionStorage 线索并返回后日谈 ID；失败时不写入线索。
     */
    async enter(sessionId) {
      const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (!sid) {
        throw new ApiError('只有已经结束的故事才能进入后日谈。', {
          code: 'INVALID_SESSION_ID',
          status: 400,
          retryable: false,
        });
      }
      const payload = await createAfterstory(sid);
      const afterstory =
        payload && typeof payload.afterstory === 'object' && payload.afterstory
          ? payload.afterstory
          : null;
      const afterstoryId =
        (afterstory && typeof afterstory.id === 'string' && afterstory.id) ||
        (typeof payload?.afterstoryId === 'string' && payload.afterstoryId) ||
        (typeof payload?.id === 'string' && payload.id) ||
        '';
      if (!afterstoryId) {
        throw new ApiError('后日谈开启失败，请稍后再试。', {
          code: 'INVALID_RESPONSE',
          status: 0,
          retryable: true,
        });
      }
      this.abortStream();
      this._applyPayload(afterstoryId, payload, { sourceSessionId: sid });
      writeAfterstoryClue({
        afterstoryId: this.afterstoryId,
        sourceSessionId: this.sourceSessionId,
        characterId: this.characterId,
      });
      return this.afterstoryId;
    },

    /**
     * 刷新恢复：GET /afterstory/:afterstoryId。
     * 失败时清理状态并抛出 AFTERSTORY_NOT_FOUND（保留原始 status 供页面区分网络错误）。
     */
    async hydrate(afterstoryId, { force = false } = {}) {
      const id = typeof afterstoryId === 'string' ? afterstoryId.trim() : '';
      if (!id) {
        this._resetState();
        throw notFoundError();
      }
      if (!force && this.loaded && this.afterstoryId === id) return true;
      this.abortStream();
      try {
        const payload = await getAfterstory(id);
        this._applyPayload(id, payload);
        return true;
      } catch (error) {
        this._resetState();
        const apiError = toApiError(error);
        const missing = apiError.status === 404 || NOT_FOUND_CODES.has(apiError.code);
        if (missing) {
          throw notFoundError(apiError.message || '后日谈不存在或已结束。', apiError.status || 404);
        }
        throw notFoundError(
          apiError.message || '后日谈加载失败，请稍后重试。',
          apiError.status,
        );
      }
    },

    /**
     * 退出后日谈（幂等）：停止生成 → DELETE 临时文件（404 忽略）→ 清理状态与线索。
     * 其他删除失败时保留状态并向上抛出，调用方据此停留在当前页面。
     */
    async leave() {
      if (this.leaving) return false;
      const afterstoryId = this.afterstoryId;
      if (!afterstoryId) {
        this._resetState();
        clearAfterstoryClue();
        return true;
      }
      this.leaving = true;
      this.abortStream();
      try {
        try {
          await deleteAfterstory(afterstoryId);
        } catch (error) {
          const apiError = toApiError(error);
          if (!isIgnorableDeleteError(apiError)) throw apiError;
        }
        this._resetState();
        clearAfterstoryClue();
        return true;
      } catch (error) {
        this.leaving = false;
        throw error;
      }
    },

    /* ---------------- 消息收发 ---------------- */

    setDraft(text) {
      this.draft = typeof text === 'string' ? text.slice(0, MAX_MESSAGE_LENGTH) : '';
    },

    /** 发送一条消息：先插入乐观用户消息，再经 SSE 流式接收回复 */
    async send(rawText) {
      if (!this.loaded || this.pending || this.leaving || !this.afterstoryId) return false;
      if (typeof rawText !== 'string') return false;
      const text = rawText.trim();
      if (!text || text.length > MAX_MESSAGE_LENGTH) return false;
      if (this.atLimit) return false;
      this.failed = null;
      this.draft = '';
      this.hasNewMessages = true;
      const clientMessageId = createId('cmsg');
      this.messages.push({
        id: createId('msg'),
        role: 'user',
        content: text,
        createdAt: Date.now(),
        clientMessageId,
      });
      this._syncUsedMessages();
      return this._request(text, clientMessageId, { optimistic: true });
    },

    /** 重试上一条失败的请求：不重复添加用户气泡，复用 clientMessageId */
    async retry() {
      if (!this.loaded || this.pending || this.leaving) return false;
      if (!this.failed || this.failed.retryable === false) return false;
      if (this.atLimit) return false;
      const text = this.failed.message;
      if (typeof text !== 'string' || !text.trim()) {
        this.failed = null;
        return false;
      }
      const clientMessageId =
        typeof this.failed.clientMessageId === 'string' && this.failed.clientMessageId
          ? this.failed.clientMessageId
          : createId('cmsg');
      this.failed = null;
      await this._request(text, clientMessageId, { optimistic: false });
      return true;
    },

    /** 停止当前后日谈正在进行的流式生成 */
    stop() {
      const controller = this.controllers.get(this.afterstoryId);
      if (!controller || controller.signal.aborted) return false;
      const requestState = this.streamStates.get(this.afterstoryId);
      requestState?.queue?.stop();
      controller.abort();
      return true;
    },

    /** 立即展示所有已接收但尚未展示的流式内容 */
    flushStreaming() {
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.flush();
      }
    },

    /** 暂停流式显示调度（组件卸载时调用），队列内容保留以便恢复 */
    suspendStreaming() {
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.pause();
      }
    },

    /** 恢复流式显示调度（组件重新挂载时调用） */
    resumeStreaming() {
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.resume();
      }
    },

    /** 中止当前所有流式请求并释放队列（离开 / 重新加载时调用） */
    abortStream() {
      for (const requestState of this.streamStates.values()) {
        requestState?.queue?.stop();
        requestState?.queue?.dispose();
        requestState?.controller?.abort();
      }
      this.streamStates.clear();
      this.controllers.clear();
      this.pending = false;
      this.streamingText = '';
    },

    _isActiveStream(requestState) {
      return (
        this.streamStates.get(requestState.afterstoryId) === requestState &&
        this.pending === true &&
        this.afterstoryId === requestState.afterstoryId
      );
    },

    /** 用户手动停止或连接中断：仅保留已经展示到界面的文本 */
    _commitStopped(queue, text, clientMessageId) {
      const displayed = queue.stop();
      const partial = displayed.trim() ? displayed : '';
      this.streamingText = '';
      this.pending = false;
      this.hasNewMessages = true;
      if (partial) {
        this.messages.push({
          id: createId('msg'),
          role: 'assistant',
          content: partial,
          createdAt: Date.now(),
          stopped: true,
        });
        this.failed = null;
      } else {
        this.failed = {
          message: text,
          error: '已停止生成，点击重试可以重新回应这条消息。',
          retryable: true,
          stopped: true,
          clientMessageId,
        };
      }
      this._syncUsedMessages();
    },

    /**
     * 发起一次后日谈流式请求。
     * - 成功：按 done 载荷修补消息 ID、更新冻结状态并同步 usedMessages
     * - AFTERSTORY_FULL：回滚本次乐观用户消息（首次发送时）并锁定输入
     * - 用户停止：保留已展示部分
     */
    async _request(text, clientMessageId, { optimistic = false } = {}) {
      if (!this.afterstoryId || this.pending || this.leaving) return false;
      const afterstoryId = this.afterstoryId;
      this.pending = true;
      this.failed = null;
      this.streamingText = '';
      this.olderError = '';

      const previousState = this.streamStates.get(afterstoryId);
      if (previousState) {
        previousState.queue?.dispose();
        previousState.controller?.abort();
        this.streamStates.delete(afterstoryId);
        if (this.controllers.get(afterstoryId) === previousState.controller) {
          this.controllers.delete(afterstoryId);
        }
      }

      const controller = new AbortController();
      const requestState = {
        controller,
        afterstoryId,
        queue: null,
        done: null,
        clientMessageId,
      };
      requestState.queue = new StreamDisplayQueue({
        onDisplay: (displayedText) => {
          if (!this._isActiveStream(requestState)) return;
          this.streamingText = displayedText;
        },
      });
      this.controllers.set(afterstoryId, controller);
      this.streamStates.set(afterstoryId, requestState);

      let reply = '';
      try {
        reply = await streamChatMessage({
          characterId: this.characterId,
          message: text,
          history: [],
          sessionId: afterstoryId,
          clientMessageId,
          signal: controller.signal,
          onDelta: (delta) => {
            if (typeof delta !== 'string' || !delta) return;
            if (!this._isActiveStream(requestState)) return;
            requestState.queue.append(delta);
          },
          onDone: (payload) => {
            requestState.done = payload;
          },
        });
        if (!this._isActiveStream(requestState)) return false;
        await requestState.queue.finish();
        if (!this._isActiveStream(requestState)) return false;
        if (controller.signal.aborted && !requestState.done) {
          this._commitStopped(requestState.queue, text, clientMessageId);
          return true;
        }

        const done =
          requestState.done && typeof requestState.done === 'object' ? requestState.done : null;
        this.streamingText = '';
        if (done && typeof done.userMessageId === 'string' && done.userMessageId) {
          for (let i = this.messages.length - 1; i >= 0; i -= 1) {
            const message = this.messages[i];
            if (message.role === 'user' && message.clientMessageId === clientMessageId) {
              message.id = done.userMessageId;
              break;
            }
          }
        }
        const assistantId =
          done && typeof done.assistantMessageId === 'string' && done.assistantMessageId
            ? done.assistantMessageId
            : createId('msg');
        const content = typeof reply === 'string' && reply ? reply : done?.reply || '';
        this.messages.push({
          id: assistantId,
          role: 'assistant',
          content,
          createdAt: Date.now(),
        });
        this.pending = false;
        this.failed = null;
        this.hasNewMessages = true;
        if (done && done.state && typeof done.state === 'object') {
          this.state = { ...(this.state || {}), ...done.state };
        }
        this._syncUsedMessages();
        return true;
      } catch (error) {
        if (!this._isActiveStream(requestState)) return false;
        if (controller.signal.aborted) {
          this._commitStopped(requestState.queue, text, clientMessageId);
          return true;
        }
        requestState.queue.dispose();
        this.streamingText = '';
        this.pending = false;
        const apiError = toApiError(error);
        if (apiError.code === 'AFTERSTORY_FULL') {
          this.limitReached = true;
          if (optimistic) this._rollbackOptimisticUser(clientMessageId);
          const max = Number(this.limits?.maxMessages) > 0
            ? this.limits.maxMessages
            : AFTERSTORY_DEFAULT_MAX_MESSAGES;
          this.limits = { ...this.limits, maxMessages: max, usedMessages: max };
          this.failed = {
            message: text,
            error: apiError.message || '本次后日谈已达上限，请返回结局。',
            retryable: false,
            code: apiError.code,
            clientMessageId,
          };
          return false;
        }
        this.failed = {
          message: text,
          error: apiError.message,
          retryable: apiError.retryable !== false,
          code: apiError.code,
          clientMessageId,
        };
        if (NOT_FOUND_CODES.has(apiError.code)) {
          this.failed.error = apiError.message || '后日谈不存在或已结束。';
        }
        this._syncUsedMessages();
        return false;
      } finally {
        requestState.queue?.dispose();
        if (this.controllers.get(afterstoryId) === controller) {
          this.controllers.delete(afterstoryId);
        }
        if (this.streamStates.get(afterstoryId) === requestState) {
          this.streamStates.delete(afterstoryId);
        }
      }
    },

    _rollbackOptimisticUser(clientMessageId) {
      for (let i = this.messages.length - 1; i >= 0; i -= 1) {
        const message = this.messages[i];
        if (message.role === 'user' && message.clientMessageId === clientMessageId) {
          this.messages.splice(i, 1);
          break;
        }
      }
    },

    /* ---------------- 分页 / 记忆 ---------------- */

    /**
     * 分页加载更早的消息（复用 /messages 接口）。
     * 源会话快照中的消息不计入本次 afterstory 的 usedMessages。
     */
    async loadOlder() {
      if (this.loadingOlder || !this.hasMore || !this.nextBefore || !this.afterstoryId) {
        return false;
      }
      const afterstoryId = this.afterstoryId;
      this.loadingOlder = true;
      this.olderError = '';
      try {
        const page = await getAfterstoryMessages(afterstoryId, {
          limit: MESSAGES_PAGE_SIZE,
          before: this.nextBefore,
        });
        if (this.afterstoryId !== afterstoryId) return false;
        const existing = new Set(this.messages.map((message) => message.id));
        const older = (Array.isArray(page?.messages) ? page.messages : [])
          .map(toSlotMessage)
          .filter((message) => message && !existing.has(message.id));
        if (older.length > 0) {
          this.messages = [...older, ...this.messages];
          this.baselineMessageCount += older.length;
        }
        this.hasMore = Boolean(page?.hasMore);
        this.nextBefore =
          typeof page?.nextBefore === 'string' && page.nextBefore ? page.nextBefore : null;
        this._syncUsedMessages();
        return true;
      } catch (error) {
        if (this.afterstoryId !== afterstoryId) return false;
        this.olderError = toApiError(error).message || '更早的消息暂时加载不了。';
        return false;
      } finally {
        if (this.afterstoryId === afterstoryId) this.loadingOlder = false;
      }
    },

    /** 重新读取后日谈独立记忆快照 */
    async refreshMemory() {
      const afterstoryId = this._requireAfterstoryId();
      const data = await getAfterstoryMemory(afterstoryId);
      this.memory = normalizeMemoryView(data);
      return this.memory;
    },

    /** 删除后日谈记忆中的单条事实 */
    async forgetFact(factId) {
      const afterstoryId = this._requireAfterstoryId();
      if (typeof factId !== 'string' || !factId) {
        throw new ApiError('记忆条目不存在。', {
          code: 'VALIDATION_ERROR',
          status: 400,
          retryable: false,
        });
      }
      await deleteAfterstoryMemoryFact(afterstoryId, factId);
      if (this.memory) this.memory = removeFactFromMemory(this.memory, factId);
      return true;
    },

    /** 清空后日谈独立记忆 */
    async clearMemory() {
      const afterstoryId = this._requireAfterstoryId();
      await clearAfterstoryMemory(afterstoryId);
      if (this.memory) this.memory = clearMemoryView(this.memory);
      return true;
    },

    /** 手动触发一次后日谈记忆抽取 */
    async extractMemory() {
      const afterstoryId = this._requireAfterstoryId();
      const data = await extractAfterstoryMemory(afterstoryId);
      this.memory = normalizeMemoryView(data);
      return this.memory;
    },

    _requireAfterstoryId() {
      if (!this.afterstoryId) {
        throw new ApiError('后日谈不存在或已结束。', {
          code: 'AFTERSTORY_NOT_FOUND',
          status: 404,
          retryable: false,
        });
      }
      return this.afterstoryId;
    },

    /* ---------------- 内部工具 ---------------- */

    _applyPayload(id, payload, { sourceSessionId = '' } = {}) {
      const data = payload && typeof payload === 'object' ? payload : {};
      const afterstory =
        data.afterstory && typeof data.afterstory === 'object' ? data.afterstory : {};
      const character =
        data.character && typeof data.character === 'object' ? data.character : null;
      const ending = data.ending && typeof data.ending === 'object' ? data.ending : null;
      const frozenState =
        data.state && typeof data.state === 'object' ? { ...data.state } : null;

      const messages = (Array.isArray(afterstory.messages) ? afterstory.messages : [])
        .map(toSlotMessage)
        .filter(Boolean);
      const limitsSource = data.limits && typeof data.limits === 'object' ? data.limits : {};
      const maxMessages =
        Number.isFinite(limitsSource.maxMessages) && limitsSource.maxMessages > 0
          ? Math.trunc(limitsSource.maxMessages)
          : AFTERSTORY_DEFAULT_MAX_MESSAGES;
      const usedMessages = Number.isFinite(limitsSource.usedMessages)
        ? Math.max(0, Math.trunc(limitsSource.usedMessages))
        : 0;

      const resolvedAfterstoryId =
        typeof afterstory.id === 'string' && afterstory.id ? afterstory.id : id;
      const resolvedCharacterId =
        typeof afterstory.characterId === 'string' && afterstory.characterId
          ? afterstory.characterId
          : character?.id || '';
      const resolvedSourceSessionId =
        typeof afterstory.sourceSessionId === 'string' && afterstory.sourceSessionId
          ? afterstory.sourceSessionId
          : sourceSessionId;

      this.afterstoryId = resolvedAfterstoryId;
      this.sourceSessionId = resolvedSourceSessionId;
      this.characterId = resolvedCharacterId;
      this.character = character || { id: resolvedCharacterId, name: '' };
      this.ending = ending || {
        id: frozenState?.endingId || afterstory.baselineEndingId || '',
        title: '',
        epilogue: '',
      };
      this.state = frozenState;
      this.messages = messages;
      this.memory =
        afterstory.memory && typeof afterstory.memory === 'object'
          ? normalizeMemoryView(afterstory.memory)
          : null;
      this.limits = { maxMessages, usedMessages };
      this.baselineMessageCount = Math.max(0, messages.length - usedMessages);
      this.hasNewMessages = usedMessages > 0;
      this.limitReached = maxMessages > 0 && usedMessages >= maxMessages;
      this.draft = '';
      this.failed = null;
      this.hasMore = false;
      this.nextBefore = null;
      this.loadingOlder = false;
      this.olderError = '';
      this.streamingText = '';
      this.pending = false;
      this.leaving = false;
      this.loaded = true;
    },

    _syncUsedMessages() {
      const baseline = Number.isFinite(this.baselineMessageCount)
        ? this.baselineMessageCount
        : 0;
      const max =
        Number.isFinite(this.limits?.maxMessages) && this.limits.maxMessages > 0
          ? this.limits.maxMessages
          : AFTERSTORY_DEFAULT_MAX_MESSAGES;
      const used = Math.max(0, this.messages.length - baseline);
      this.limits = { ...this.limits, maxMessages: max, usedMessages: used };
    },

    _resetState() {
      this.abortStream();
      this.afterstoryId = '';
      this.sourceSessionId = '';
      this.characterId = '';
      this.character = null;
      this.ending = null;
      this.state = null;
      this.messages = [];
      this.memory = null;
      this.limits = defaultLimits();
      this.pending = false;
      this.leaving = false;
      this.loaded = false;
      this.draft = '';
      this.failed = null;
      this.hasMore = false;
      this.nextBefore = null;
      this.loadingOlder = false;
      this.olderError = '';
      this.baselineMessageCount = 0;
      this.hasNewMessages = false;
      this.streamingText = '';
      this.limitReached = false;
      this.controllers = markRaw(new Map());
      this.streamStates = markRaw(new Map());
    },
  },
});
