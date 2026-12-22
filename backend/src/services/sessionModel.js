import { LIMITS } from '../config/limits.js';
import { nowIso, newSessionId, newMessageId } from '../utils/ids.js';
import { getInitialChapterId } from '../story/metadata.js';

export const SESSION_STATUSES = Object.freeze(['active', 'ended', 'archived']);
export const SESSION_SOURCES = Object.freeze(['new', 'save-load', 'local-import']);

export function createDefaultMemory() {
  return {
    version: 1,
    facts: [],
    summary: '',
    lastExtractedMessageId: null,
    lastExtractedAt: null,
    turnsSinceExtraction: 0,
    consecutiveFailures: 0,
  };
}

export function createDefaultStory(characterId) {
  return {
    version: 1,
    chapterId: getInitialChapterId(characterId),
    affinity: 0,
    flags: {},
    activeQuestId: null,
    completedQuestIds: [],
    triggeredEventIds: [],
    endingId: null,
    userTurnsInChapter: 0,
    totalUserTurns: 0,
    notes: [],
    log: [],
  };
}

export function createDefaultStats() {
  return {
    userTurns: 0,
    assistantTurns: 0,
    totalChars: 0,
  };
}

export function truncateText(text, max) {
  if (typeof text !== 'string') return '';
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * 统计冗余字段：问候语只展示，不计入统计。
 */
export function computeStats(messages) {
  const stats = createDefaultStats();
  if (!Array.isArray(messages)) return stats;
  for (const message of messages) {
    if (!message || message.kind === 'greeting') continue;
    const length = typeof message.content === 'string' ? message.content.length : 0;
    if (message.role === 'user') stats.userTurns += 1;
    else if (message.role === 'assistant') stats.assistantTurns += 1;
    stats.totalChars += length;
  }
  return stats;
}

/**
 * 列表预览：默认取最后一条消息；excludeGreeting 时取最后一条非问候消息。
 */
export function getPreview(messages, { excludeGreeting = false } = {}) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || typeof message.content !== 'string') continue;
    if (excludeGreeting && message.kind === 'greeting') continue;
    return truncateText(message.content, LIMITS.PREVIEW_MAX_LENGTH);
  }
  return '';
}

export function createGreetingMessage(character, now = nowIso()) {
  return {
    id: newMessageId(),
    role: 'assistant',
    kind: 'greeting',
    content: character.greeting ?? '',
    createdAt: now,
  };
}

export function createSession({
  playerId,
  character,
  title,
  source = 'new',
  parentSaveId = null,
  now = nowIso(),
}) {
  const messages = character.greeting
    ? [createGreetingMessage(character, now)]
    : [];
  return {
    schemaVersion: 1,
    id: newSessionId(),
    playerId,
    characterId: character.id,
    title,
    status: 'active',
    source,
    parentSaveId,
    createdAt: now,
    updatedAt: now,
    messages,
    memory: createDefaultMemory(),
    story: createDefaultStory(character.id),
    stats: computeStats(messages),
  };
}

/**
 * 为旧会话补齐缺失字段（例如 Phase 0 之前创建的会话没有 story / memory / stats）。
 * 原地修改并返回同一个对象。
 */
export function ensureSessionShape(session) {
  if (!session || typeof session !== 'object') return session;
  if (!Array.isArray(session.messages)) session.messages = [];
  if (typeof session.source !== 'string') session.source = 'new';
  if (session.parentSaveId === undefined) session.parentSaveId = null;

  ensureMemoryStoryStats(session);
  return session;
}

/**
 * 后日谈文档补齐缺失字段：与 ensureSessionShape 共享 messages/memory/story/stats 规范化，
 * 但不引入 source / parentSaveId 等会话专属字段（后日谈是临时分支）。
 */
export function ensureAfterstoryShape(afterstory) {
  if (!afterstory || typeof afterstory !== 'object') return afterstory;
  if (!Array.isArray(afterstory.messages)) afterstory.messages = [];
  ensureMemoryStoryStats(afterstory);
  return afterstory;
}

function ensureMemoryStoryStats(session) {
  if (!session.memory || typeof session.memory !== 'object') {
    session.memory = createDefaultMemory();
  } else {
    const defaults = createDefaultMemory();
    for (const [key, value] of Object.entries(defaults)) {
      if (session.memory[key] === undefined || session.memory[key] === null) {
        if (key === 'lastExtractedMessageId' || key === 'lastExtractedAt') {
          if (session.memory[key] === undefined) session.memory[key] = value;
        } else {
          session.memory[key] = value;
        }
      }
    }
    if (!Array.isArray(session.memory.facts)) session.memory.facts = [];
    if (typeof session.memory.summary !== 'string') session.memory.summary = '';
  }

  if (!session.story || typeof session.story !== 'object') {
    session.story = createDefaultStory(session.characterId);
  } else {
    const defaults = createDefaultStory(session.characterId);
    for (const [key, value] of Object.entries(defaults)) {
      if (session.story[key] === undefined) {
        session.story[key] = value;
      }
    }
    if (!session.story.flags || typeof session.story.flags !== 'object' || Array.isArray(session.story.flags)) {
      session.story.flags = {};
    }
    for (const key of ['completedQuestIds', 'triggeredEventIds', 'notes', 'log']) {
      if (!Array.isArray(session.story[key])) session.story[key] = [];
    }
    if (!Number.isFinite(session.story.affinity)) session.story.affinity = 0;
    if (!Number.isFinite(session.story.userTurnsInChapter)) session.story.userTurnsInChapter = 0;
    if (!Number.isFinite(session.story.totalUserTurns)) session.story.totalUserTurns = 0;
  }

  if (!session.stats || typeof session.stats !== 'object') {
    session.stats = computeStats(session.messages);
  } else {
    for (const key of ['userTurns', 'assistantTurns', 'totalChars']) {
      if (!Number.isFinite(session.stats[key])) session.stats[key] = 0;
    }
  }

  return session;
}

export function buildSessionSummary(session) {
  const story = session.story ?? {};
  return {
    id: session.id,
    characterId: session.characterId,
    title: session.title,
    status: session.status,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: Array.isArray(session.messages) ? session.messages.length : 0,
    preview: getPreview(session.messages),
    chapterId: story.chapterId ?? getInitialChapterId(session.characterId),
    endingId: story.endingId ?? null,
  };
}

export function buildSaveSummary(save) {
  const snapshot = save.snapshot ?? {};
  const story = snapshot.story ?? {};
  const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  return {
    id: save.id,
    sessionId: save.sessionId ?? null,
    characterId: save.characterId,
    name: save.name,
    kind: save.kind,
    createdAt: save.createdAt,
    messageCount: messages.length,
    chapterId: story.chapterId ?? getInitialChapterId(save.characterId),
    endingId: story.endingId ?? null,
    preview: getPreview(messages, { excludeGreeting: true }),
  };
}
