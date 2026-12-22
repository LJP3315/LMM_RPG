import { LIMITS } from '../config/limits.js';
import { ModelCallError } from '../errors.js';
import { getCharacter } from '../characters/index.js';
import { getStoryConfig } from '../story/index.js';
import { getChapter, getQuest } from '../story/metadata.js';
import {
  evaluateConditions,
  executeEffects,
  cleanupExpiredNotes,
  createStoryLogEntry,
} from '../story/schema.js';
import {
  buildEventJudgeMessages,
  buildEndingJudgeMessages,
  parseEventJudgeOutput,
  parseEndingJudgeOutput,
} from '../prompts/storyJudge.js';
import { cleanInline } from './memoryRules.js';
import { ensureSessionShape, buildSessionSummary } from './sessionModel.js';
import { classifyModelError } from './llmClient.js';
import { nowIso } from '../utils/ids.js';

function toFiniteInt(value, fallback) {
  return Number.isFinite(value) ? Math.floor(value) : fallback;
}

function toFiniteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function sortByPriority(items) {
  return [...items].sort((a, b) => {
    const pa = Number.isFinite(a?.priority) ? a.priority : 0;
    const pb = Number.isFinite(b?.priority) ? b.priority : 0;
    if (pb !== pa) return pb - pa;
    const ida = String(a?.id ?? '');
    const idb = String(b?.id ?? '');
    if (ida < idb) return -1;
    if (ida > idb) return 1;
    return 0;
  });
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

function matchesKeyword(event, playerMessage) {
  if (typeof playerMessage !== 'string' || !playerMessage) return false;
  const text = playerMessage.toLowerCase();
  const keywords = Array.isArray(event?.keywords) ? event.keywords : [];
  return keywords.some(
    (keyword) => typeof keyword === 'string' && keyword.length > 0 && text.includes(keyword.toLowerCase()),
  );
}

function getValidNotes(story, limit) {
  const totalTurns = Number.isFinite(story?.totalUserTurns) ? story.totalUserTurns : 0;
  const notes = Array.isArray(story?.notes) ? story.notes : [];
  return notes
    .filter((note) => {
      if (!note || typeof note !== 'object') return false;
      if (typeof note.text !== 'string' || !note.text.trim()) return false;
      if (typeof note.expiresAtTurn === 'number' && totalTurns > note.expiresAtTurn) return false;
      return true;
    })
    .map((note) => ({
      text: cleanInline(note.text).slice(0, LIMITS.MAX_STORY_NOTE_TEXT_LENGTH),
      createdAt: note.createdAt ?? '',
    }))
    .filter((note) => note.text)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, limit);
}

function collectRecentMessages(session, messageId, limit) {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  let endIndex = messages.length;
  if (typeof messageId === 'string') {
    const anchor = messages.findIndex((message) => message?.id === messageId);
    if (anchor >= 0) endIndex = anchor + 1;
  }
  return messages
    .slice(0, endIndex)
    .filter(
      (message) =>
        message &&
        (message.role === 'user' || message.role === 'assistant') &&
        message.kind !== 'greeting' &&
        typeof message.content === 'string' &&
        message.content.trim().length > 0,
    )
    .slice(-limit)
    .map((message) => ({ role: message.role, content: message.content }));
}

function resolvePlayerMessage(session, messageId, playerMessage) {
  if (typeof playerMessage === 'string' && playerMessage.trim()) return playerMessage;
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  let endIndex = messages.length;
  if (typeof messageId === 'string') {
    const anchor = messages.findIndex((message) => message?.id === messageId);
    if (anchor >= 0) endIndex = anchor;
  }
  for (let index = endIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && message.role === 'user' && message.kind !== 'greeting' && typeof message.content === 'string') {
      return message.content;
    }
  }
  return '';
}

function isEventOnCooldown({ event, story, session }) {
  const cooldown = Number.isInteger(event?.cooldownTurns) ? event.cooldownTurns : 0;
  if (cooldown <= 0) return false;
  const logs = Array.isArray(story?.log) ? story.log : [];
  let lastLog = null;
  for (let index = logs.length - 1; index >= 0; index -= 1) {
    const entry = logs[index];
    if (entry && entry.type === 'event' && entry.refId === event.id) {
      lastLog = entry;
      break;
    }
  }
  if (!lastLog) return false;
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  const anchor = typeof lastLog.messageId === 'string'
    ? messages.findIndex((message) => message?.id === lastLog.messageId)
    : -1;
  if (anchor < 0) return false;
  let turnsSince = 0;
  for (let index = anchor + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (message && message.role === 'user' && message.kind !== 'greeting') turnsSince += 1;
  }
  return turnsSince < cooldown;
}

function collectEventCandidates({ config, story, session, maxCandidates }) {
  const events = Array.isArray(config?.events) ? config.events : [];
  const triggered = Array.isArray(story?.triggeredEventIds) ? story.triggeredEventIds : [];
  const passing = events.filter((event) => {
    if (!event || event.chapterId !== story.chapterId) return false;
    if (event.once !== false && triggered.includes(event.id)) return false;
    if (event.once === false && isEventOnCooldown({ event, story, session })) return false;
    return evaluateConditions(event.conditions, story);
  });
  return sortByPriority(passing).slice(0, maxCandidates);
}

function collectEndingCandidates({ config, story }) {
  const endings = Array.isArray(config?.endings) ? config.endings : [];
  return sortByPriority(
    endings.filter(
      (ending) =>
        ending &&
        ending.chapterId === story.chapterId &&
        evaluateConditions(ending.conditions, story),
    ),
  );
}

function toStoryEvent(entry) {
  return {
    id: entry.id,
    type: entry.type,
    refId: entry.refId ?? null,
    title: entry.title ?? '',
    text: entry.text ?? '',
    effects: Array.isArray(entry.effects) ? entry.effects.map((effect) => ({ ...effect })) : [],
  };
}

function appendLog(story, entry, storyEvents) {
  story.log.push(entry);
  storyEvents.push(toStoryEvent(entry));
}

export function createStoryEngine({
  llmClient,
  store,
  config = {},
  logger = console,
  memoryService = null,
  now: nowProvider = null,
  // 剧情配置解析器，默认按角色 ID 读取注册表；测试可注入自定义配置
  configResolver = getStoryConfig,
} = {}) {
  const enabled = config?.storyEnabled !== false;
  const maxCandidates = toFiniteInt(config?.storyMaxCandidates, LIMITS.STORY_MAX_CANDIDATES);
  const judgeTimeoutMs = toFiniteInt(config?.storyJudgeTimeoutMs, LIMITS.STORY_JUDGE_TIMEOUT_MS);
  const minConfidence = toFiniteNumber(config?.storyJudgeMinConfidence, LIMITS.STORY_JUDGE_MIN_CONFIDENCE);
  const recentMessagesLimit = toFiniteInt(config?.storyJudgeRecentMessages, LIMITS.STORY_JUDGE_RECENT_MESSAGES);
  const judgeMaxTokens = toFiniteInt(config?.storyJudgeMaxTokens, LIMITS.STORY_JUDGE_MAX_TOKENS);
  const judgeTemperature = toFiniteNumber(config?.storyJudgeTemperature, LIMITS.STORY_JUDGE_TEMPERATURE);
  const modelName =
    (typeof config?.storyModelName === 'string' && config.storyModelName.trim()) ||
    (typeof config?.modelName === 'string' && config.modelName.trim()) ||
    'gpt-4o-mini';
  const notesMax = toFiniteInt(config?.storyNotesMax, LIMITS.MAX_STORY_NOTES);
  const logMax = toFiniteInt(config?.storyLogMax, LIMITS.MAX_STORY_LOG);
  const archiveFlushTimeoutMs = LIMITS.STORY_ARCHIVE_FLUSH_TIMEOUT_MS;

  const currentNow = () => (typeof nowProvider === 'function' ? nowProvider() : nowIso());

  function warn(message, detail = {}) {
    try {
      logger?.warn?.(`[story] ${message}`, detail);
    } catch {
      // 日志失败不影响对话
    }
  }

  function warnError(message, error, detail = {}) {
    warn(message, {
      ...detail,
      name: error?.name ?? 'Error',
      code: error?.code ?? null,
    });
  }

  async function callJudge(messages, signal) {
    const configured =
      llmClient &&
      typeof llmClient.generateReply === 'function' &&
      (typeof llmClient.isConfigured !== 'function' || llmClient.isConfigured());
    if (!configured) throw new ModelCallError('not_configured');

    const controller = new AbortController();
    let timer = null;
    const timeoutError = new ModelCallError('timeout');
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const callPromise = Promise.resolve().then(() =>
      llmClient.generateReply(messages, {
        model: modelName,
        temperature: judgeTemperature,
        maxTokens: judgeMaxTokens,
        timeoutMs: judgeTimeoutMs,
        signal: controller.signal,
      }),
    );
    // 超时后上游调用可能仍在进行，提前挂上 catch 避免未处理的 Promise 拒绝
    callPromise.catch(() => {});

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(timeoutError);
      }, judgeTimeoutMs);
      timer.unref?.();
    });

    try {
      return await Promise.race([callPromise, timeoutPromise]);
    } catch (error) {
      throw classifyModelError(error);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  function buildJudgeContext({ session, story, character, messageId }) {
    const characterId = session.characterId;
    const activeQuest = story.activeQuestId ? getQuest(characterId, story.activeQuestId) : null;
    return {
      characterName: character?.name ?? '角色',
      chapter: getChapter(characterId, story.chapterId),
      story,
      activeQuest,
      notes: getValidNotes(story, LIMITS.MAX_STORY_NOTES),
      recentMessages: collectRecentMessages(session, messageId, recentMessagesLimit),
    };
  }

  async function judgeSemanticEvents({ candidates, session, story, character, messageId, signal }) {
    const semanticCandidates = candidates.filter((event) => event.mode === 'semantic');
    if (semanticCandidates.length === 0) {
      return { results: new Map(), failed: false };
    }
    const context = buildJudgeContext({ session, story, character, messageId });
    const messages = buildEventJudgeMessages({
      ...context,
      candidates: semanticCandidates,
    });
    try {
      const raw = await callJudge(messages, signal);
      const results = parseEventJudgeOutput(raw, semanticCandidates.map((event) => event.id));
      return { results, failed: false };
    } catch (error) {
      warnError('event judge failed; falling back to keywords', error, {
        characterId: session.characterId,
        sessionId: session.id,
      });
      return { results: null, failed: true };
    }
  }

  async function judgeSemanticEnding({ semanticEndings, session, story, character, messageId, signal }) {
    if (semanticEndings.length === 0) return null;
    const context = buildJudgeContext({ session, story, character, messageId });
    const messages = buildEndingJudgeMessages({
      ...context,
      candidates: semanticEndings,
    });
    try {
      const raw = await callJudge(messages, signal);
      return parseEndingJudgeOutput(raw, semanticEndings.map((ending) => ending.id));
    } catch (error) {
      warnError('ending judge failed; treating as not triggered', error, {
        characterId: session.characterId,
        sessionId: session.id,
      });
      return null;
    }
  }

  /**
   * 在已持有玩家锁的前提下执行一轮剧情判定与效果应用。
   * 直接修改传入的 session.story，不落库。
   * @returns {{ storyEvents: object[], ended: boolean, story: object }}
   */
  async function runStoryTurn({ session, config: storyConfig, character, messageId, playerMessage, signal, now }) {
    const story = session.story;
    const storyEvents = [];
    const onWarn = (reason) =>
      warn('skipped invalid effect', {
        characterId: session.characterId,
        sessionId: session.id,
        reason,
      });

    // 1. 收集候选事件（规则门控 + 优先级截断）
    const candidates = collectEventCandidates({
      config: storyConfig,
      story,
      session,
      maxCandidates,
    });

    // 2. 语义判定（仅当存在 semantic 候选时调用一次 LLM）
    const { results: judgeResults } = await judgeSemanticEvents({
      candidates,
      session,
      story,
      character,
      messageId,
      signal,
    });

    // 3. 决定触发事件并执行
    const triggeredEvents = candidates.filter((event) => {
      if (event.mode === 'auto') return true;
      if (event.mode === 'keyword') return matchesKeyword(event, playerMessage);
      if (event.mode === 'semantic') {
        if (judgeResults) {
          const result = judgeResults.get(event.id);
          return Boolean(result && result.triggered && result.confidence >= minConfidence);
        }
        // 判定失败/超时：降级为关键词匹配
        return matchesKeyword(event, playerMessage);
      }
      return false;
    });

    let stopped = false;
    let endingTriggered = false;

    for (const event of triggeredEvents) {
      if (stopped) break;
      if (!story.triggeredEventIds.includes(event.id)) {
        story.triggeredEventIds.push(event.id);
      }
      const eventLog = createStoryLogEntry({
        type: 'event',
        refId: event.id,
        title: event.title,
        text: event.narration ?? '',
        messageId,
        now,
      });
      const result = executeEffects({
        effects: event.effects,
        story,
        config: storyConfig,
        messageId,
        now,
        maxNotes: notesMax,
        onWarn,
      });
      eventLog.effects = result.summaries.slice(0, LIMITS.MAX_STORY_LOG_EFFECTS);
      appendLog(story, eventLog, storyEvents);
      for (const log of result.logs) appendLog(story, log, storyEvents);
      if (result.stop) {
        stopped = true;
        if (result.ending) endingTriggered = true;
      }
    }

    // 4. 任务完成检查
    if (!stopped && story.activeQuestId) {
      const quest = (Array.isArray(storyConfig.quests) ? storyConfig.quests : []).find(
        (item) => item && item.id === story.activeQuestId,
      );
      if (
        quest &&
        !story.completedQuestIds.includes(quest.id) &&
        evaluateConditions(quest.completeConditions, story)
      ) {
        story.activeQuestId = null;
        if (!story.completedQuestIds.includes(quest.id)) {
          story.completedQuestIds.push(quest.id);
        }
        const questLog = createStoryLogEntry({
          type: 'quest_complete',
          refId: quest.id,
          title: quest.title,
          text: quest.onComplete?.narration ?? '',
          messageId,
          now,
        });
        const result = executeEffects({
          effects: quest.onComplete?.effects,
          story,
          config: storyConfig,
          messageId,
          now,
          maxNotes: notesMax,
          onWarn,
        });
        questLog.effects = result.summaries.slice(0, LIMITS.MAX_STORY_LOG_EFFECTS);
        appendLog(story, questLog, storyEvents);
        for (const log of result.logs) appendLog(story, log, storyEvents);
        if (result.stop) {
          stopped = true;
          if (result.ending) endingTriggered = true;
        }
      }
    }

    // 5. 结局检查（仅当前章节；auto 直接通过，semantic 需要一次额外判定）
    if (!stopped && !story.endingId) {
      const endingCandidates = collectEndingCandidates({ config: storyConfig, story });
      if (endingCandidates.length > 0) {
        const semanticEndings = endingCandidates.filter((ending) => ending.mode === 'semantic');
        let endingJudgeResolved = false;
        let endingJudge = null;
        for (const ending of endingCandidates) {
          let passes = false;
          if (ending.mode === 'auto') {
            passes = true;
          } else if (ending.mode === 'semantic') {
            if (!endingJudgeResolved) {
              endingJudgeResolved = true;
              endingJudge = await judgeSemanticEnding({
                semanticEndings,
                session,
                story,
                character,
                messageId,
                signal,
              });
            }
            passes = Boolean(
              endingJudge &&
                endingJudge.id === ending.id &&
                endingJudge.triggered &&
                endingJudge.confidence >= minConfidence,
            );
          }
          if (!passes) continue;

          const result = executeEffects({
            effects: [{ type: 'ending', endingId: ending.id }],
            story,
            config: storyConfig,
            messageId,
            now,
            maxNotes: notesMax,
            onWarn,
          });
          for (const log of result.logs) appendLog(story, log, storyEvents);
          if (result.ending) endingTriggered = true;
          break;
        }
      }
    }

    // 6. 清理过期注记、裁剪日志
    cleanupExpiredNotes(story);
    if (story.log.length > logMax) {
      story.log = story.log.slice(-logMax);
    }

    return {
      storyEvents,
      ended: Boolean(story.endingId),
      endingTriggered,
      story,
    };
  }

  async function upsertIndexSummary(playerId, session) {
    if (!store || typeof store.mutateIndex !== 'function') return;
    const summary = buildSessionSummary(session);
    await store.mutateIndex(playerId, (draft) => {
      if (!Array.isArray(draft.sessions)) draft.sessions = [];
      const position = draft.sessions.findIndex((item) => item && item.id === summary.id);
      if (position >= 0) draft.sessions[position] = summary;
      else draft.sessions.push(summary);
    });
  }

  async function persistSession(playerId, session) {
    await store.writeSession(playerId, session);
    await upsertIndexSummary(playerId, session);
  }

  /**
   * 处理一轮对话的剧情判定（在助手回复保存后调用）。
   * 永不抛出异常；失败时返回空事件，对话不受影响。
   * @returns {Promise<{ enabled: boolean, session: object|null, storyEvents: object[], ended: boolean }>}
   */
  async function processTurn({ playerId, sessionId, messageId = null, playerMessage = '', signal = null } = {}) {
    if (!enabled) {
      return { enabled: false, session: null, storyEvents: [], ended: false };
    }
    if (typeof playerId !== 'string' || !playerId || typeof sessionId !== 'string' || !sessionId) {
      return { enabled: true, session: null, storyEvents: [], ended: false };
    }

    try {
      const now = currentNow();

      // 第一阶段：读取会话、判定与执行效果；结局回合暂不落库
      const outcome = await store.withPlayerLock(playerId, async () => {
        const session = await store.readSession(playerId, sessionId);
        if (!session) return { kind: 'skip' };
        ensureSessionShape(session);
        if (session.status !== 'active') {
          return { kind: 'inactive', session };
        }
        const storyConfig =
          typeof configResolver === 'function' ? configResolver(session.characterId) : null;
        if (!storyConfig) {
          return { kind: 'no-config', session };
        }
        const character = getCharacter(session.characterId);
        const result = await runStoryTurn({
          session,
          config: storyConfig,
          character,
          messageId,
          playerMessage: resolvePlayerMessage(session, messageId, playerMessage),
          signal,
          now,
        });

        if (result.ended) {
          return {
            kind: 'ending',
            computedStory: clonePlain(result.story),
            storyEvents: result.storyEvents,
          };
        }

        session.updatedAt = now;
        await persistSession(playerId, session);
        return {
          kind: 'done',
          session,
          storyEvents: result.storyEvents,
          ended: false,
        };
      });

      if (outcome.kind === 'skip') {
        return { enabled: true, session: null, storyEvents: [], ended: false };
      }
      if (outcome.kind === 'inactive' || outcome.kind === 'no-config') {
        return {
          enabled: true,
          session: outcome.session,
          storyEvents: [],
          ended: outcome.session?.status === 'ended',
        };
      }
      if (outcome.kind === 'done') {
        return {
          enabled: true,
          session: outcome.session,
          storyEvents: outcome.storyEvents,
          ended: false,
        };
      }

      // 第二阶段：结局触发时，在会话仍为 active 时尽力完成最后一次记忆抽取
      if (memoryService && typeof memoryService.flushBeforeArchive === 'function') {
        try {
          await memoryService.flushBeforeArchive(playerId, sessionId, {
            timeoutMs: archiveFlushTimeoutMs,
          });
        } catch (error) {
          warnError('memory flush before ending failed', error, {
            sessionId,
            code: error?.code ?? null,
          });
        }
      }

      // 第三阶段：重新读取最新会话（保留抽取后的记忆），写入剧情状态并标记 ended
      const finalized = await store.withPlayerLock(playerId, async () => {
        const latest = await store.readSession(playerId, sessionId);
        if (!latest) return null;
        ensureSessionShape(latest);
        if (latest.status === 'active') {
          latest.story = outcome.computedStory;
          latest.status = 'ended';
          latest.updatedAt = currentNow();
          await persistSession(playerId, latest);
        }
        return latest;
      });

      return {
        enabled: true,
        session: finalized,
        storyEvents: outcome.storyEvents,
        ended: true,
      };
    } catch (error) {
      warnError('story turn failed', error, {
        sessionId,
      });
      return { enabled: true, session: null, storyEvents: [], ended: false };
    }
  }

  return {
    enabled,
    processTurn,
  };
}
