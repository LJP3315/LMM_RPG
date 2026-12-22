import { LIMITS } from '../config/limits.js';
import { AppError, ModelCallError } from '../errors.js';
import { getCharacter } from '../characters/index.js';
import {
  buildMemoryExtractionMessages,
  parseMemoryExtractionOutput,
  MemoryParseError,
} from '../prompts/memoryExtraction.js';
import {
  FACT_CATEGORIES,
  FACT_CATEGORY_WEIGHTS,
  FACT_CATEGORY_ORDER,
  cleanInline,
  cleanBlock,
  isPlainObject,
  isSensitive,
  normalizeFactKey,
  clampConfidence,
  truncateSummary,
  filterSourceMessageIds,
  mergeSourceMessageIds,
} from './memoryRules.js';
import {
  createDefaultMemory,
  ensureSessionShape,
  ensureAfterstoryShape,
  truncateText,
} from './sessionModel.js';
import { isValidAfterstoryDoc } from './afterstoryService.js';
import {
  isSessionId,
  isAfterstoryId,
  hasPrefix,
  isMemoryFactId,
  newMemoryFactId,
  nowIso,
} from '../utils/ids.js';
import { classifyModelError } from './llmClient.js';

function invalidSessionIdError() {
  return new AppError({
    status: 400,
    code: 'INVALID_SESSION_ID',
    message: '会话 ID 格式不正确。',
  });
}

function invalidAfterstoryIdError() {
  return new AppError({
    status: 400,
    code: 'INVALID_AFTERSTORY_ID',
    message: '后日谈标识不正确。',
  });
}

function afterstoryNotFoundError() {
  return new AppError({
    status: 404,
    code: 'AFTERSTORY_NOT_FOUND',
    message: '后日谈不存在或已结束。',
  });
}

function afterstoryDisabledError() {
  return new AppError({
    status: 404,
    code: 'AFTERSTORY_DISABLED',
    message: '后日谈功能暂未开启。',
  });
}

function sessionNotFoundError() {
  return new AppError({ status: 404, code: 'SESSION_NOT_FOUND', message: '会话不存在。' });
}

function factNotFoundError() {
  return new AppError({
    status: 404,
    code: 'MEMORY_FACT_NOT_FOUND',
    message: '这条记忆不存在或已经被忘记了。',
  });
}

function extractionStatusError(status) {
  if (status === 'archived') {
    return new AppError({
      status: 409,
      code: 'SESSION_ARCHIVED',
      message: '该会话已归档，不能再抽取记忆。',
    });
  }
  return new AppError({
    status: 409,
    code: 'SESSION_ENDED',
    message: '故事已经结束，不能再抽取记忆；可以进入后日谈继续聊。',
  });
}

/**
 * 选出本次抽取窗口（docs/01-long-term-memory.md §5.2）：
 * - 从 lastExtractedMessageId 之后取消息；游标不在会话中时退化为全部消息；
 * - 排除问候语与空内容；
 * - 最多取最近 windowMessages 条。
 */
export function selectExtractionWindow(session, windowMessages = LIMITS.MEMORY_EXTRACT_WINDOW_MESSAGES) {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  const memory = session?.memory ?? {};
  const cursor = typeof memory.lastExtractedMessageId === 'string'
    ? memory.lastExtractedMessageId
    : null;

  let startIndex = 0;
  if (cursor) {
    const cursorIndex = messages.findIndex((message) => message?.id === cursor);
    if (cursorIndex >= 0) startIndex = cursorIndex + 1;
  }

  const eligible = messages
    .slice(startIndex)
    .filter(
      (message) =>
        message &&
        (message.role === 'user' || message.role === 'assistant') &&
        message.kind !== 'greeting' &&
        typeof message.content === 'string' &&
        message.content.trim().length > 0,
    );

  const limit = Number.isFinite(windowMessages) && windowMessages > 0
    ? Math.floor(windowMessages)
    : LIMITS.MEMORY_EXTRACT_WINDOW_MESSAGES;
  return eligible.slice(-limit);
}

function createActiveFact(incoming, now) {
  return {
    id: newMemoryFactId(),
    category: incoming.category,
    key: incoming.key,
    value: incoming.value,
    detail: incoming.detail,
    confidence: incoming.confidence,
    status: 'active',
    sourceMessageIds: [...incoming.sourceMessageIds],
    createdAt: now,
    updatedAt: now,
    supersededBy: null,
  };
}

/**
 * 新增一条事实，并按 §7.2 去重：
 * 同 category + key 已有 active 事实时：
 * - value 相同：只更新 updatedAt、合并 sourceMessageIds、confidence = max；
 * - value 不同：旧事实置为 superseded，supersededBy 指向新事实，新事实 add。
 * 返回代表该 value 的 active 事实。
 */
function addFactWithDedupe(facts, incoming, now) {
  const normalizedKey = normalizeFactKey(incoming.key);
  const existing = facts.find(
    (fact) =>
      fact &&
      fact.status === 'active' &&
      fact.category === incoming.category &&
      normalizeFactKey(fact.key) === normalizedKey,
  );

  if (existing) {
    if (existing.value === incoming.value) {
      existing.updatedAt = now;
      existing.sourceMessageIds = mergeSourceMessageIds(
        existing.sourceMessageIds,
        incoming.sourceMessageIds,
      );
      existing.confidence = Math.max(
        Number.isFinite(existing.confidence) ? existing.confidence : 0,
        incoming.confidence,
      );
      return existing;
    }
    const newFact = createActiveFact(incoming, now);
    existing.status = 'superseded';
    existing.updatedAt = now;
    existing.supersededBy = newFact.id;
    facts.push(newFact);
    return newFact;
  }

  const newFact = createActiveFact(incoming, now);
  facts.push(newFact);
  return newFact;
}

/** 超过 active 上限时按 §4.4 淘汰：priority 低 → confidence 低 → updatedAt 旧 */
function evictOverflowFacts(facts, maxFacts, now) {
  const active = facts.filter((fact) => fact && fact.status === 'active');
  if (active.length <= maxFacts) return;

  const sorted = [...active].sort((a, b) => {
    const weightA = FACT_CATEGORY_WEIGHTS[a.category] ?? 0;
    const weightB = FACT_CATEGORY_WEIGHTS[b.category] ?? 0;
    if (weightA !== weightB) return weightA - weightB;
    const confidenceA = Number.isFinite(a.confidence) ? a.confidence : 0;
    const confidenceB = Number.isFinite(b.confidence) ? b.confidence : 0;
    if (confidenceA !== confidenceB) return confidenceA - confidenceB;
    const timeA = Date.parse(a.updatedAt ?? a.createdAt ?? '') || 0;
    const timeB = Date.parse(b.updatedAt ?? b.createdAt ?? '') || 0;
    if (timeA !== timeB) return timeA - timeB;
    return String(a.id).localeCompare(String(b.id));
  });

  const overflow = active.length - maxFacts;
  for (let index = 0; index < overflow; index += 1) {
    sorted[index].status = 'forgotten';
    sorted[index].updatedAt = now;
  }
}

/** 总事实数超过上限时，优先清理最旧的非 active 事实（不触碰 active） */
function pruneInactiveFacts(facts, maxTotalFacts) {
  while (facts.length > maxTotalFacts) {
    let candidateIndex = -1;
    let candidateTime = Infinity;
    for (let index = 0; index < facts.length; index += 1) {
      const fact = facts[index];
      if (!fact || fact.status === 'active') continue;
      const time = Date.parse(fact.updatedAt ?? fact.createdAt ?? '') || 0;
      if (time < candidateTime) {
        candidateTime = time;
        candidateIndex = index;
      }
    }
    if (candidateIndex < 0) break;
    facts.splice(candidateIndex, 1);
  }
}

/**
 * 纯函数：把一次抽取结果合并进 memory，返回全新的 memory 对象（不修改入参）。
 * 所有校验、去重、冲突替换、淘汰、摘要更新都在这里完成。
 */
export function applyMemoryExtraction({
  memory,
  parsed,
  windowIds,
  lastProcessedMessageId = null,
  now = nowIso(),
  maxFacts = LIMITS.MAX_MEMORY_ACTIVE_FACTS,
  maxTotalFacts = LIMITS.MAX_MEMORY_FACTS,
  summaryMaxChars = LIMITS.MAX_MEMORY_SUMMARY_LENGTH,
} = {}) {
  const base = memory && typeof memory === 'object' ? memory : createDefaultMemory();
  const next = structuredClone({
    ...createDefaultMemory(),
    ...base,
  });
  next.facts = Array.isArray(next.facts)
    ? next.facts.filter((fact) => fact && typeof fact === 'object')
    : [];
  for (const fact of next.facts) {
    if (!Array.isArray(fact.sourceMessageIds)) fact.sourceMessageIds = [];
  }
  if (typeof next.summary !== 'string') next.summary = '';

  const allowedIds = windowIds instanceof Set ? windowIds : new Set(windowIds ?? []);
  const findActiveById = (id) =>
    typeof id === 'string'
      ? next.facts.find((fact) => fact.status === 'active' && fact.id === id)
      : undefined;

  const rawFacts = Array.isArray(parsed?.facts) ? parsed.facts : [];

  for (const raw of rawFacts) {
    if (!isPlainObject(raw)) continue;
    const op = raw.op;
    if (op !== 'add' && op !== 'update' && op !== 'remove') continue;

    if (op === 'remove') {
      const targetId = typeof raw.targetId === 'string' ? raw.targetId : '';
      const target = findActiveById(targetId);
      if (!target) continue; // 目标不存在或非 active → 丢弃
      const sourceIds = filterSourceMessageIds(raw.sourceMessageIds, allowedIds);
      if (sourceIds.length === 0) continue;
      target.status = 'forgotten';
      target.updatedAt = now;
      continue;
    }

    if (!FACT_CATEGORIES.has(raw.category)) continue;
    if (typeof raw.key !== 'string' || typeof raw.value !== 'string') continue;

    const key = truncateText(cleanInline(raw.key), LIMITS.MAX_FACT_KEY_LENGTH);
    const value = cleanInline(raw.value);
    if (!key || !value) continue;
    if (value.length > LIMITS.MAX_FACT_VALUE_LENGTH) continue; // 超长丢弃

    let detail = '';
    if (raw.detail !== undefined && raw.detail !== null) {
      if (typeof raw.detail !== 'string') continue;
      detail = truncateText(cleanInline(raw.detail), LIMITS.MAX_FACT_DETAIL_LENGTH);
    }

    if (isSensitive(key, value, detail)) continue;

    const confidence = clampConfidence(raw.confidence);
    const sourceMessageIds = filterSourceMessageIds(raw.sourceMessageIds, allowedIds);
    if (sourceMessageIds.length === 0) continue;

    const incoming = {
      category: raw.category,
      key,
      value,
      detail,
      confidence,
      sourceMessageIds,
    };

    if (op === 'update') {
      const targetId = typeof raw.targetId === 'string' ? raw.targetId : '';
      const target = findActiveById(targetId);
      if (!target) {
        // 目标不存在或已失效 → 降级为 add
        addFactWithDedupe(next.facts, incoming, now);
        continue;
      }

      const sameCategory = target.category === incoming.category;
      const sameKey = normalizeFactKey(target.key) === normalizeFactKey(incoming.key);
      if (sameCategory && sameKey && target.value === incoming.value) {
        target.updatedAt = now;
        if (incoming.detail) target.detail = incoming.detail;
        target.confidence = Math.max(
          Number.isFinite(target.confidence) ? target.confidence : 0,
          incoming.confidence,
        );
        target.sourceMessageIds = mergeSourceMessageIds(
          target.sourceMessageIds,
          incoming.sourceMessageIds,
        );
        continue;
      }

      // 冲突或字段变化：旧事实置为 superseded，新值通过 add 落库
      target.status = 'superseded';
      target.updatedAt = now;
      const resultFact = addFactWithDedupe(next.facts, incoming, now);
      target.supersededBy = resultFact.id;
      continue;
    }

    // add
    addFactWithDedupe(next.facts, incoming, now);
  }

  const rawSummary = typeof parsed?.summary === 'string' ? cleanBlock(parsed.summary) : '';
  if (rawSummary && !isSensitive(rawSummary)) {
    next.summary = truncateSummary(rawSummary, summaryMaxChars);
  }

  evictOverflowFacts(next.facts, maxFacts, now);
  pruneInactiveFacts(next.facts, maxTotalFacts);

  if (lastProcessedMessageId) next.lastExtractedMessageId = lastProcessedMessageId;
  next.lastExtractedAt = now;
  next.turnsSinceExtraction = 0;
  next.consecutiveFailures = 0;
  next.version = 1;

  return next;
}

function compareFactsForView(a, b) {
  const orderA = FACT_CATEGORY_ORDER.indexOf(a.category);
  const orderB = FACT_CATEGORY_ORDER.indexOf(b.category);
  const rankA = orderA < 0 ? FACT_CATEGORY_ORDER.length : orderA;
  const rankB = orderB < 0 ? FACT_CATEGORY_ORDER.length : orderB;
  if (rankA !== rankB) return rankA - rankB;
  const confidenceA = Number.isFinite(a.confidence) ? a.confidence : 0;
  const confidenceB = Number.isFinite(b.confidence) ? b.confidence : 0;
  if (confidenceA !== confidenceB) return confidenceB - confidenceA;
  return String(b.updatedAt ?? b.createdAt ?? '').localeCompare(
    String(a.updatedAt ?? a.createdAt ?? ''),
  );
}

export function createMemoryService({ llmClient, store, config = {}, logger = console } = {}) {
  const enabled = config.memoryEnabled !== false;
  const afterstoryEnabled = config.afterstoryEnabled !== false;
  const everyTurns = Number.isFinite(config.memoryExtractEveryTurns)
    ? config.memoryExtractEveryTurns
    : LIMITS.MEMORY_EXTRACT_EVERY_TURNS;
  const windowMessages = Number.isFinite(config.memoryExtractWindowMessages)
    ? config.memoryExtractWindowMessages
    : LIMITS.MEMORY_EXTRACT_WINDOW_MESSAGES;
  const maxFacts = Number.isFinite(config.memoryMaxFacts)
    ? config.memoryMaxFacts
    : LIMITS.MAX_MEMORY_ACTIVE_FACTS;
  const promptBudgetChars = Number.isFinite(config.memoryPromptBudgetChars)
    ? config.memoryPromptBudgetChars
    : LIMITS.MEMORY_PROMPT_BUDGET;
  const summaryMaxChars = Number.isFinite(config.memorySummaryMaxChars)
    ? config.memorySummaryMaxChars
    : LIMITS.MAX_MEMORY_SUMMARY_LENGTH;
  const confidenceThreshold = Number.isFinite(config.memoryConfidenceThreshold)
    ? config.memoryConfidenceThreshold
    : LIMITS.MEMORY_CONFIDENCE_THRESHOLD;
  const extractTimeoutMs = Number.isFinite(config.memoryExtractTimeoutMs)
    ? config.memoryExtractTimeoutMs
    : LIMITS.MEMORY_EXTRACT_TIMEOUT_MS;
  const modelName =
    (typeof config.memoryModelName === 'string' && config.memoryModelName.trim()) ||
    (typeof config.modelName === 'string' && config.modelName.trim()) ||
    'gpt-4o-mini';
  const temperature = Number.isFinite(config.memoryTemperature) ? config.memoryTemperature : 0;

  /** sessionId / afterstoryId（含 playerId 作用域）→ 进行中的抽取 Promise */
  const inflight = new Map();

  function inflightKey(playerId, resourceId) {
    return `${playerId}:${resourceId}`;
  }

  function isAfterstoryResource(resourceId) {
    return hasPrefix(resourceId, 'aft_');
  }

  function resolveResourceKind(resourceId) {
    if (isAfterstoryResource(resourceId)) {
      if (!isAfterstoryId(resourceId)) throw invalidAfterstoryIdError();
      return 'afterstory';
    }
    if (!isSessionId(resourceId)) throw invalidSessionIdError();
    return 'session';
  }

  function assertAfterstoryEnabled() {
    if (!afterstoryEnabled) throw afterstoryDisabledError();
  }

  /**
   * 读取后日谈临时文件；不存在、损坏或归属不符都视为 null（调用方不重建文件）。
   */
  async function readAfterstoryOrNull(playerId, afterstoryId) {
    let doc;
    try {
      doc = await store.readAfterstory(playerId, afterstoryId);
    } catch (error) {
      if (error && error.code === 'STORE_CORRUPTED') return null;
      throw error;
    }
    if (!doc) return null;
    if (!isValidAfterstoryDoc(doc, afterstoryId, playerId)) return null;
    return ensureAfterstoryShape(doc);
  }

  function logFailure({ trigger, consecutiveFailures, code, kind, upstreamStatus, upstreamCode }) {
    const meta = { code, trigger, consecutiveFailures };
    if (kind) meta.kind = kind;
    if (upstreamStatus) meta.upstreamStatus = upstreamStatus;
    if (upstreamCode) meta.upstreamCode = upstreamCode;
    // 连续失败 3 次后降为 warn，避免刷屏；日志不包含记忆/对话正文与原始上游错误
    const level = consecutiveFailures >= 3 ? 'warn' : 'error';
    if (typeof logger?.[level] === 'function') {
      logger[level]('[memory] extraction failed', meta);
    }
  }

  async function recordFailure({ playerId, sessionId, trigger, code, kind, upstreamStatus, upstreamCode }) {
    let consecutiveFailures = 1;
    try {
      await store.withPlayerLock(playerId, async () => {
        if (isAfterstoryResource(sessionId)) {
          const latest = await readAfterstoryOrNull(playerId, sessionId);
          if (!latest) return;
          const current = Number.isFinite(latest.memory.consecutiveFailures)
            ? latest.memory.consecutiveFailures
            : 0;
          latest.memory.consecutiveFailures = current + 1;
          consecutiveFailures = latest.memory.consecutiveFailures;
          latest.updatedAt = nowIso();
          await store.writeAfterstory(playerId, latest);
          return;
        }
        const latest = await store.readSession(playerId, sessionId);
        if (!latest) return;
        ensureSessionShape(latest);
        if (latest.status !== 'active') return;
        const current = Number.isFinite(latest.memory.consecutiveFailures)
          ? latest.memory.consecutiveFailures
          : 0;
        latest.memory.consecutiveFailures = current + 1;
        consecutiveFailures = latest.memory.consecutiveFailures;
        await store.writeSession(playerId, latest);
      });
    } catch {
      // 失败计数写入失败不影响主流程
    }
    logFailure({ trigger, consecutiveFailures, code, kind, upstreamStatus, upstreamCode });
    return consecutiveFailures;
  }

  async function callExtractionModel({ messages, timeoutMs }) {
    const configured =
      llmClient &&
      typeof llmClient.generateReply === 'function' &&
      (typeof llmClient.isConfigured !== 'function' || llmClient.isConfigured());
    if (!configured) throw new ModelCallError('not_configured');

    const controller = new AbortController();
    let timer = null;
    const timeoutError = new ModelCallError('timeout');

    const callPromise = Promise.resolve().then(() =>
      llmClient.generateReply(messages, {
        model: modelName,
        temperature,
        maxTokens: LIMITS.MEMORY_EXTRACT_MAX_TOKENS,
        timeoutMs,
        signal: controller.signal,
      }),
    );
    // 超时后上游调用可能仍在进行，提前挂上 catch 避免未处理的 Promise 拒绝
    callPromise.catch(() => {});

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(timeoutError);
      }, timeoutMs);
      timer.unref?.();
    });

    try {
      return await Promise.race([callPromise, timeoutPromise]);
    } catch (error) {
      throw classifyModelError(error);
    } finally {
      clearTimeout(timer);
    }
  }

  async function performExtraction({
    playerId,
    sessionId,
    trigger,
    timeoutMs,
    characterId,
    characterName,
  }) {
    const afterstory = isAfterstoryResource(sessionId);
    if (afterstory) assertAfterstoryEnabled();

    const session = afterstory
      ? await readAfterstoryOrNull(playerId, sessionId)
      : await store.readSession(playerId, sessionId);
    if (!session) {
      return {
        skipped: true,
        reason: afterstory ? 'afterstory-not-found' : 'session-not-found',
      };
    }
    if (!afterstory) {
      ensureSessionShape(session);
      if (session.status !== 'active') return { skipped: true, reason: 'inactive' };
    }

    const windowMessagesList = selectExtractionWindow(session, windowMessages);
    if (!windowMessagesList.some((message) => message.role === 'user')) {
      return { skipped: true, reason: 'no-user-message' };
    }

    const resolvedCharacterId = characterId ?? session.characterId;
    const resolvedCharacterName =
      characterName || getCharacter(resolvedCharacterId)?.name || '角色';

    const messages = buildMemoryExtractionMessages({
      memory: session.memory,
      windowMessages: windowMessagesList,
      characterName: resolvedCharacterName,
      summaryMaxChars,
    });

    let rawOutput;
    try {
      rawOutput = await callExtractionModel({ messages, timeoutMs });
    } catch (error) {
      const modelError = classifyModelError(error);
      await recordFailure({
        playerId,
        sessionId,
        trigger,
        code: 'MEMORY_EXTRACT_FAILED',
        kind: modelError.kind,
        upstreamStatus: modelError.upstreamStatus,
        upstreamCode: modelError.upstreamCode,
      });
      throw modelError;
    }

    let parsed;
    try {
      parsed = parseMemoryExtractionOutput(rawOutput);
    } catch (error) {
      const parseError = error instanceof MemoryParseError ? error : new MemoryParseError();
      await recordFailure({
        playerId,
        sessionId,
        trigger,
        code: 'MEMORY_PARSE_FAILED',
      });
      throw parseError;
    }

    const now = nowIso();
    const windowIds = new Set(windowMessagesList.map((message) => message.id));
    const lastWindowMessage = windowMessagesList[windowMessagesList.length - 1];

    const applyResult = await store.withPlayerLock(playerId, async () => {
      if (afterstory) {
        // 在途抽取保护：写入前重新读取临时文件，已删除/损坏则丢弃结果，不重建文件
        const latest = await readAfterstoryOrNull(playerId, sessionId);
        if (!latest) return { applied: false, reason: 'afterstory-not-found' };
        const nextMemory = applyMemoryExtraction({
          memory: latest.memory,
          parsed,
          windowIds,
          lastProcessedMessageId: lastWindowMessage.id,
          now,
          maxFacts,
          maxTotalFacts: LIMITS.MAX_MEMORY_FACTS,
          summaryMaxChars,
        });
        latest.memory = nextMemory;
        latest.updatedAt = nowIso();
        await store.writeAfterstory(playerId, latest);
        return { applied: true, memory: nextMemory };
      }

      const latest = await store.readSession(playerId, sessionId);
      if (!latest) return { applied: false, reason: 'session-not-found' };
      ensureSessionShape(latest);
      if (latest.status !== 'active') return { applied: false, reason: 'inactive' };

      const nextMemory = applyMemoryExtraction({
        memory: latest.memory,
        parsed,
        windowIds,
        lastProcessedMessageId: lastWindowMessage.id,
        now,
        maxFacts,
        maxTotalFacts: LIMITS.MAX_MEMORY_FACTS,
        summaryMaxChars,
      });
      latest.memory = nextMemory;
      await store.writeSession(playerId, latest);
      return { applied: true, memory: nextMemory };
    });

    if (!applyResult.applied) {
      // 抽取期间会话被结束/归档/删除，或后日谈临时文件已被删除：丢弃本次结果，不落库
      return { skipped: true, reason: applyResult.reason };
    }
    return { skipped: false, memory: applyResult.memory };
  }

  function startExtraction(options) {
    const key = inflightKey(options.playerId, options.sessionId);
    const existing = inflight.get(key);
    if (existing) return existing;

    const promise = performExtraction(options).finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
    inflight.set(key, promise);
    return promise;
  }

  /**
   * 等待指定资源（会话/后日谈）在途的抽取结束，最多等待 timeoutMs；不抛出异常。
   * 返回 true 表示等到任务结束，false 表示无在途任务或等待超时。
   */
  async function waitForInflight(
    playerId,
    resourceId,
    { timeoutMs = LIMITS.MEMORY_EXTRACT_TIMEOUT_MS } = {},
  ) {
    if (typeof playerId !== 'string' || !playerId) return false;
    if (typeof resourceId !== 'string' || !resourceId) return false;
    const existing = inflight.get(inflightKey(playerId, resourceId));
    if (!existing) return false;
    const limit =
      Number.isFinite(timeoutMs) && timeoutMs > 0
        ? timeoutMs
        : LIMITS.MEMORY_EXTRACT_TIMEOUT_MS;
    let timer = null;
    try {
      const result = await Promise.race([
        existing.then(
          () => 'done',
          () => 'failed',
        ),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve('timeout'), limit);
          timer.unref?.();
        }),
      ]);
      return result === 'done';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 丢弃某资源在途抽取的内存标记（文件删除后调用；任务本身因文件不存在会自行丢弃结果） */
  function clearInflight(playerId, resourceId) {
    if (typeof playerId !== 'string' || typeof resourceId !== 'string') return;
    inflight.delete(inflightKey(playerId, resourceId));
  }

  function buildMemoryView(session) {
    const memory = session.memory ?? createDefaultMemory();
    const activeFacts = (Array.isArray(memory.facts) ? memory.facts : [])
      .filter((fact) => fact && fact.status === 'active')
      .sort(compareFactsForView)
      .map((fact) => ({
        id: fact.id,
        category: fact.category,
        key: fact.key,
        value: fact.value,
        detail: typeof fact.detail === 'string' ? fact.detail : '',
        confidence: Number.isFinite(fact.confidence) ? fact.confidence : 0.5,
        updatedAt: fact.updatedAt ?? fact.createdAt ?? null,
        sourceMessageIds: Array.isArray(fact.sourceMessageIds)
          ? [...fact.sourceMessageIds]
          : [],
      }));

    return {
      summary: typeof memory.summary === 'string' ? memory.summary : '',
      facts: activeFacts,
      lastExtractedAt: memory.lastExtractedAt ?? null,
      turnsSinceExtraction: Number.isFinite(memory.turnsSinceExtraction)
        ? memory.turnsSinceExtraction
        : 0,
      limits: {
        maxFacts,
        promptBudgetChars,
      },
    };
  }

  async function getMemory(playerId, sessionId) {
    const kind = resolveResourceKind(sessionId);
    if (kind === 'afterstory') {
      assertAfterstoryEnabled();
      const afterstory = await readAfterstoryOrNull(playerId, sessionId);
      if (!afterstory) throw afterstoryNotFoundError();
      return buildMemoryView(afterstory);
    }
    const session = await store.readSession(playerId, sessionId);
    if (!session) throw sessionNotFoundError();
    ensureSessionShape(session);
    return buildMemoryView(session);
  }

  async function forgetFact(playerId, sessionId, factId) {
    const kind = resolveResourceKind(sessionId);
    if (kind === 'afterstory') assertAfterstoryEnabled();
    if (typeof factId !== 'string' || !isMemoryFactId(factId)) throw factNotFoundError();

    await store.withPlayerLock(playerId, async () => {
      if (kind === 'afterstory') {
        const afterstory = await readAfterstoryOrNull(playerId, sessionId);
        if (!afterstory) throw afterstoryNotFoundError();
        const fact = afterstory.memory.facts.find(
          (item) => item && item.id === factId && item.status === 'active',
        );
        if (!fact) throw factNotFoundError();
        fact.status = 'forgotten';
        fact.updatedAt = nowIso();
        afterstory.updatedAt = nowIso();
        await store.writeAfterstory(playerId, afterstory);
        return;
      }
      const session = await store.readSession(playerId, sessionId);
      if (!session) throw sessionNotFoundError();
      ensureSessionShape(session);
      const fact = session.memory.facts.find(
        (item) => item && item.id === factId && item.status === 'active',
      );
      if (!fact) throw factNotFoundError();
      fact.status = 'forgotten';
      fact.updatedAt = nowIso();
      await store.writeSession(playerId, session);
    });
  }

  async function clearMemory(playerId, sessionId) {
    const kind = resolveResourceKind(sessionId);
    if (kind === 'afterstory') assertAfterstoryEnabled();
    await store.withPlayerLock(playerId, async () => {
      if (kind === 'afterstory') {
        const afterstory = await readAfterstoryOrNull(playerId, sessionId);
        if (!afterstory) throw afterstoryNotFoundError();
        afterstory.memory.facts = [];
        afterstory.memory.summary = '';
        afterstory.memory.lastExtractedMessageId = null;
        afterstory.updatedAt = nowIso();
        await store.writeAfterstory(playerId, afterstory);
        return;
      }
      const session = await store.readSession(playerId, sessionId);
      if (!session) throw sessionNotFoundError();
      ensureSessionShape(session);
      session.memory.facts = [];
      session.memory.summary = '';
      session.memory.lastExtractedMessageId = null;
      await store.writeSession(playerId, session);
    });
  }

  /**
   * 对话完成后的异步自动抽取（不阻塞回复，永不抛出）。
   * 未达到回合阈值、已有抽取进行中或会话非 active 时跳过。
   */
  async function maybeAutoExtract({ playerId, sessionId, characterId, characterName } = {}) {
    if (!enabled) return null;
    if (typeof playerId !== 'string' || !playerId) return null;
    if (typeof sessionId !== 'string' || !sessionId) return null;
    try {
      const afterstory = isAfterstoryResource(sessionId);
      if (afterstory) {
        if (!afterstoryEnabled || !isAfterstoryId(sessionId)) return null;
      } else if (!isSessionId(sessionId)) {
        return null;
      }
      if (inflight.has(inflightKey(playerId, sessionId))) return null;
      let session;
      if (afterstory) {
        session = await readAfterstoryOrNull(playerId, sessionId);
        if (!session) return null;
      } else {
        session = await store.readSession(playerId, sessionId);
        if (!session) return null;
        ensureSessionShape(session);
        if (session.status !== 'active') return null;
      }
      const turns = Number.isFinite(session.memory.turnsSinceExtraction)
        ? session.memory.turnsSinceExtraction
        : 0;
      if (turns < everyTurns) return null;
      return await startExtraction({
        playerId,
        sessionId,
        trigger: 'auto',
        timeoutMs: extractTimeoutMs,
        characterId: characterId ?? session.characterId,
        characterName,
      });
    } catch {
      // 自动抽取失败已在 performExtraction 内记录，不影响对话
      return null;
    }
  }

  /**
   * 归档/结局前的尽力抽取：最多等待 timeoutMs，失败或超时都静默跳过。
   */
  async function flushBeforeArchive(
    playerId,
    sessionId,
    { timeoutMs = LIMITS.MEMORY_ARCHIVE_FLUSH_TIMEOUT_MS } = {},
  ) {
    if (!enabled) return null;
    if (typeof playerId !== 'string' || !playerId) return null;
    if (typeof sessionId !== 'string' || !sessionId) return null;
    if (isAfterstoryResource(sessionId)) return null;
    try {
      // 已有抽取进行中时不等待（避免持锁等待死锁），直接跳过
      if (inflight.has(inflightKey(playerId, sessionId))) return null;
      const session = await store.readSession(playerId, sessionId);
      if (!session) return null;
      ensureSessionShape(session);
      if (session.status !== 'active') return null;
      const windowMessagesList = selectExtractionWindow(session, windowMessages);
      if (!windowMessagesList.some((message) => message.role === 'user')) return null;
      return await startExtraction({
        playerId,
        sessionId,
        trigger: 'flush',
        timeoutMs,
      });
    } catch {
      return null;
    }
  }

  /**
   * 手动抽取（§10.4）：仅 active 会话；同步等待最多 extractTimeoutMs。
   * 若已有抽取在进行中，等待其完成后返回最新记忆。
   */
  async function extractNow(playerId, sessionId) {
    const kind = resolveResourceKind(sessionId);
    const isAfterstory = kind === 'afterstory';
    if (isAfterstory) assertAfterstoryEnabled();
    let session;
    if (isAfterstory) {
      session = await readAfterstoryOrNull(playerId, sessionId);
      if (!session) throw afterstoryNotFoundError();
    } else {
      session = await store.readSession(playerId, sessionId);
      if (!session) throw sessionNotFoundError();
      if (session.status !== 'active') throw extractionStatusError(session.status);
    }
    if (!enabled) return buildMemoryView(session);

    const key = inflightKey(playerId, sessionId);
    const existing = inflight.get(key);
    if (existing) {
      try {
        await existing;
      } catch {
        // 已有任务失败时返回当前记忆
      }
      return getMemory(playerId, sessionId);
    }

    try {
      await startExtraction({
        playerId,
        sessionId,
        trigger: 'manual',
        timeoutMs: extractTimeoutMs,
      });
    } catch (error) {
      if (error instanceof ModelCallError && error.kind === 'timeout') {
        throw new AppError({
          status: 504,
          code: 'MEMORY_TIMEOUT',
          message: '记忆抽取超时了，请稍后再试。',
          retryable: true,
        });
      }
      if (error instanceof MemoryParseError) {
        throw new AppError({
          status: 502,
          code: 'MEMORY_EXTRACT_FAILED',
          message: '记忆抽取失败了，请稍后再试。',
          retryable: true,
        });
      }
      if (error instanceof AppError) throw error;
      throw new AppError({
        status: 502,
        code: 'MEMORY_EXTRACT_FAILED',
        message: '记忆抽取失败了，请稍后再试。',
        retryable: true,
      });
    }

    return getMemory(playerId, sessionId);
  }

  function getPromptOptions() {
    return {
      enabled,
      budget: promptBudgetChars,
      minConfidence: confidenceThreshold,
    };
  }

  return {
    getMemory,
    forgetFact,
    clearMemory,
    extractNow,
    maybeAutoExtract,
    flushBeforeArchive,
    getPromptOptions,
    waitForInflight,
    clearInflight,
  };
}
