import { defineStore } from 'pinia';
import { getSessionStory } from '@/api/sessions';
import {
  STORY_LOG_LIMIT,
  affinityBandOf,
  chapterOf,
  endingTitleOf,
  normalizeStoryCard,
  questOf,
  questTitleOf,
} from '@/config/story';

function clampAffinity(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.trunc(value)));
}

function defaultState(characterId) {
  return {
    chapterId: characterId ? `${characterId}-ch1` : '',
    affinity: 0,
    affinityBand: affinityBandOf(0),
    activeQuestId: null,
    completedQuestIds: [],
    endingId: null,
    totalUserTurns: 0,
  };
}

function normalizeLog(log) {
  if (!Array.isArray(log)) return [];
  return log
    .slice(-STORY_LOG_LIMIT)
    .map((entry, index) => normalizeStoryCard(entry, { index }));
}

function emptyEntry(characterId = '') {
  const state = defaultState(characterId);
  return {
    characterId,
    state,
    chapter: chapterOf(characterId, state.chapterId),
    quest: null,
    completedQuests: [],
    ending: null,
    log: [],
    cards: [],
    endingVisible: false,
    loading: false,
    error: '',
  };
}

function buildCompletedQuests(characterId, ids, fallback = []) {
  if (!Array.isArray(ids)) return [];
  const known = new Map();
  if (Array.isArray(fallback)) {
    for (const item of fallback) {
      if (item && typeof item.id === 'string') known.set(item.id, item.title || '');
    }
  }
  const seen = new Set();
  const list = [];
  for (const id of ids) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    list.push({ id, title: known.get(id) || questTitleOf(characterId, id) });
  }
  return list;
}

export const useStoryStore = defineStore('story', {
  state: () => ({
    bySession: {},
  }),

  getters: {
    entryOf: (state) => (sessionId) => (sessionId ? state.bySession[sessionId] || null : null),
  },

  actions: {
    _ensureEntry(sessionId, characterId = '') {
      if (!sessionId) return null;
      const existing = this.bySession[sessionId];
      if (existing) {
        if (characterId && !existing.characterId) {
          existing.characterId = characterId;
        }
        return existing;
      }
      const entry = emptyEntry(characterId);
      this.bySession = { ...this.bySession, [sessionId]: entry };
      return entry;
    },

    /**
     * 用服务端会话对象（GET /sessions/:id、创建会话、读档等）初始化剧情状态。
     * session.story 为原始剧情状态，currentChapter / activeQuest / ending 为服务端装饰后的展示字段。
     */
    hydrateFromSession(session) {
      if (!session || typeof session.id !== 'string' || !session.id) return null;
      const sessionId = session.id;
      const characterId = typeof session.characterId === 'string' ? session.characterId : '';
      const rawStory = session.story && typeof session.story === 'object' ? session.story : {};
      const state = defaultState(characterId);

      if (typeof rawStory.chapterId === 'string' && rawStory.chapterId) {
        state.chapterId = rawStory.chapterId;
      } else if (session.currentChapter?.id) {
        state.chapterId = session.currentChapter.id;
      }
      state.affinity = clampAffinity(
        Number.isFinite(rawStory.affinity) ? rawStory.affinity : 0,
      );
      state.affinityBand =
        typeof rawStory.affinityBand === 'string' && rawStory.affinityBand
          ? rawStory.affinityBand
          : affinityBandOf(state.affinity);
      state.activeQuestId =
        typeof rawStory.activeQuestId === 'string' ? rawStory.activeQuestId : null;
      state.completedQuestIds = Array.isArray(rawStory.completedQuestIds)
        ? rawStory.completedQuestIds.filter((id) => typeof id === 'string')
        : [];
      state.endingId = typeof rawStory.endingId === 'string' ? rawStory.endingId : null;
      state.totalUserTurns = Number.isFinite(rawStory.totalUserTurns)
        ? Math.max(0, Math.trunc(rawStory.totalUserTurns))
        : 0;

      const metaChapter = chapterOf(characterId, state.chapterId);
      const serverChapter = session.currentChapter;
      const chapter =
        serverChapter && typeof serverChapter === 'object'
          ? {
              id: state.chapterId,
              title: serverChapter.title || metaChapter?.title || state.chapterId,
              summary: serverChapter.summary || metaChapter?.summary || '',
            }
          : metaChapter
            ? { ...metaChapter }
            : null;

      const metaQuest = questOf(characterId, state.activeQuestId);
      const serverQuest = session.activeQuest;
      const quest = state.activeQuestId
        ? {
            id: state.activeQuestId,
            title:
              (serverQuest && serverQuest.id === state.activeQuestId && serverQuest.title) ||
              metaQuest?.title ||
              '未知任务',
            description:
              (serverQuest &&
                serverQuest.id === state.activeQuestId &&
                serverQuest.description) ||
              metaQuest?.description ||
              '',
          }
        : null;

      const ending =
        state.endingId &&
        session.ending &&
        typeof session.ending === 'object' &&
        session.ending.id === state.endingId
          ? {
              id: state.endingId,
              title: session.ending.title || endingTitleOf(characterId, state.endingId) || state.endingId,
              epilogue: typeof session.ending.epilogue === 'string' ? session.ending.epilogue : '',
            }
          : state.endingId
            ? {
                id: state.endingId,
                title: endingTitleOf(characterId, state.endingId) || state.endingId,
                epilogue: '',
              }
            : null;

      const previous = this.bySession[sessionId];
      const entry = {
        characterId,
        state,
        chapter,
        quest,
        completedQuests: buildCompletedQuests(characterId, state.completedQuestIds),
        ending,
        log: normalizeLog(rawStory.log),
        cards: [],
        endingVisible: Boolean(state.endingId),
        loading: false,
        error: '',
      };
      this.bySession = { ...this.bySession, [sessionId]: entry };
      return entry;
    },

    /** 应用 GET /sessions/:id/story 的响应 */
    applyStoryData(sessionId, data, { characterId } = {}) {
      if (!sessionId || !data || typeof data !== 'object') return null;
      const existing = this.bySession[sessionId];
      const resolvedCharacterId =
        characterId || existing?.characterId || data.characterId || '';
      const rawState = data.state && typeof data.state === 'object' ? data.state : {};
      const state = {
        ...defaultState(resolvedCharacterId),
        ...rawState,
      };
      state.chapterId =
        typeof rawState.chapterId === 'string' && rawState.chapterId
          ? rawState.chapterId
          : existing?.state?.chapterId || state.chapterId;
      state.affinity = clampAffinity(
        Number.isFinite(rawState.affinity) ? rawState.affinity : existing?.state?.affinity ?? 0,
      );
      state.affinityBand =
        typeof rawState.affinityBand === 'string' && rawState.affinityBand
          ? rawState.affinityBand
          : affinityBandOf(state.affinity);
      state.activeQuestId =
        typeof rawState.activeQuestId === 'string' ? rawState.activeQuestId : null;
      state.completedQuestIds = Array.isArray(rawState.completedQuestIds)
        ? rawState.completedQuestIds.filter((id) => typeof id === 'string')
        : [];
      state.endingId = typeof rawState.endingId === 'string' ? rawState.endingId : null;
      state.totalUserTurns = Number.isFinite(rawState.totalUserTurns)
        ? Math.max(0, Math.trunc(rawState.totalUserTurns))
        : 0;

      const metaChapter = chapterOf(resolvedCharacterId, state.chapterId);
      const chapter =
        data.chapter && typeof data.chapter === 'object'
          ? {
              id: data.chapter.id || state.chapterId,
              title: data.chapter.title || metaChapter?.title || state.chapterId,
              summary: data.chapter.summary || metaChapter?.summary || '',
            }
          : metaChapter
            ? { ...metaChapter }
            : null;

      const metaQuest = questOf(resolvedCharacterId, state.activeQuestId);
      const quest = state.activeQuestId
        ? data.quest && typeof data.quest === 'object' && data.quest.id === state.activeQuestId
          ? {
              id: state.activeQuestId,
              title: data.quest.title || metaQuest?.title || '未知任务',
              description: data.quest.description || metaQuest?.description || '',
            }
          : {
              id: state.activeQuestId,
              title: metaQuest?.title || '未知任务',
              description: metaQuest?.description || '',
            }
        : null;

      const ending =
        state.endingId
          ? data.ending && typeof data.ending === 'object' && data.ending.id === state.endingId
            ? {
                id: state.endingId,
                title: data.ending.title || endingTitleOf(resolvedCharacterId, state.endingId) || state.endingId,
                epilogue: typeof data.ending.epilogue === 'string' ? data.ending.epilogue : '',
              }
            : existing?.ending?.id === state.endingId
              ? existing.ending
              : {
                  id: state.endingId,
                  title: endingTitleOf(resolvedCharacterId, state.endingId) || state.endingId,
                  epilogue: '',
                }
          : null;

      const completedQuests = Array.isArray(data.completedQuests)
        ? buildCompletedQuests(
            resolvedCharacterId,
            data.completedQuests
              .map((item) => (typeof item === 'string' ? item : item?.id))
              .filter((id) => typeof id === 'string'),
            data.completedQuests,
          )
        : buildCompletedQuests(resolvedCharacterId, state.completedQuestIds);

      const entry = {
        characterId: resolvedCharacterId,
        state,
        chapter,
        quest,
        completedQuests,
        ending,
        log: normalizeLog(data.log),
        cards: [],
        endingVisible: Boolean(state.endingId),
        loading: false,
        error: '',
      };
      this.bySession = { ...this.bySession, [sessionId]: entry };
      return entry;
    },

    /**
     * 应用一次对话完成（done）后的剧情更新。
     * options: { characterId, messageId, storyEvents }
     * 优先使用 done.story；若为空则回退到 SSE story 事件。
     */
    applyDoneState(sessionId, done, options = {}) {
      if (!sessionId || !done || typeof done !== 'object') return null;
      const existing = this.bySession[sessionId];
      const characterId =
        options.characterId || existing?.characterId || done.characterId || '';
      if (!existing) this._ensureEntry(sessionId, characterId);
      const prev = this.bySession[sessionId] || emptyEntry(characterId);
      const prevState = prev.state || defaultState(characterId);
      const rawState =
        done.state && typeof done.state === 'object' ? done.state : {};

      const chapterId =
        typeof rawState.chapterId === 'string' && rawState.chapterId
          ? rawState.chapterId
          : prevState.chapterId || defaultState(characterId).chapterId;
      const metaChapter = chapterOf(characterId, chapterId);
      const prevChapter = prev.chapter;
      let chapter;
      if (prevChapter && prevChapter.id === chapterId) {
        chapter = {
          id: chapterId,
          title: rawState.chapterTitle || prevChapter.title || metaChapter?.title || chapterId,
          summary: prevChapter.summary || metaChapter?.summary || '',
        };
      } else {
        chapter = {
          id: chapterId,
          title: rawState.chapterTitle || metaChapter?.title || chapterId,
          summary: metaChapter?.summary || '',
        };
      }

      const affinity = clampAffinity(
        Number.isFinite(rawState.affinity)
          ? rawState.affinity
          : Number.isFinite(prevState.affinity)
            ? prevState.affinity
            : 0,
      );
      const affinityBand =
        typeof rawState.affinityBand === 'string' && rawState.affinityBand
          ? rawState.affinityBand
          : affinityBandOf(affinity);

      let activeQuestId;
      if (rawState.activeQuest !== undefined) {
        activeQuestId =
          rawState.activeQuest && typeof rawState.activeQuest.id === 'string'
            ? rawState.activeQuest.id
            : null;
      } else if (typeof rawState.activeQuestId === 'string') {
        activeQuestId = rawState.activeQuestId;
      } else {
        activeQuestId = prevState.activeQuestId || null;
      }

      let quest = null;
      if (activeQuestId) {
        const metaQuest = questOf(characterId, activeQuestId);
        const prevQuest = prev.quest && prev.quest.id === activeQuestId ? prev.quest : null;
        const stateQuest =
          rawState.activeQuest && rawState.activeQuest.id === activeQuestId
            ? rawState.activeQuest
            : null;
        quest = {
          id: activeQuestId,
          title: stateQuest?.title || prevQuest?.title || metaQuest?.title || '未知任务',
          description:
            stateQuest?.description || prevQuest?.description || metaQuest?.description || '',
        };
      }

      const completedQuestIds = Array.isArray(rawState.completedQuestIds)
        ? rawState.completedQuestIds.filter((id) => typeof id === 'string')
        : prevState.completedQuestIds || [];
      const completedQuests = buildCompletedQuests(characterId, completedQuestIds, prev.completedQuests);

      let endingId;
      if (rawState.endingId !== undefined) {
        endingId = typeof rawState.endingId === 'string' ? rawState.endingId : null;
      } else {
        endingId = prevState.endingId || null;
      }

      const messageId =
        options.messageId ||
        (typeof done.assistantMessageId === 'string' ? done.assistantMessageId : null) ||
        null;
      const at = typeof done.at === 'string' && done.at ? done.at : new Date().toISOString();
      const incomingEvents =
        Array.isArray(done.story) && done.story.length > 0
          ? done.story
          : Array.isArray(options.storyEvents)
            ? options.storyEvents
            : [];

      const seenIds = new Set((prev.log || []).map((item) => item.id));
      const newCards = [];
      incomingEvents.forEach((event, index) => {
        const card = normalizeStoryCard(event, { messageId, at, index });
        if (seenIds.has(card.id)) return;
        seenIds.add(card.id);
        newCards.push(card);
      });

      // 兜底：若事件里有结局但 done.state 未带 endingId，也补上
      if (!endingId) {
        const endingCard = newCards.find((card) => card.type === 'ending' && card.refId);
        if (endingCard) endingId = endingCard.refId;
      }

      const ending = endingId
        ? prev.ending && prev.ending.id === endingId
          ? prev.ending
          : {
              id: endingId,
              title: endingTitleOf(characterId, endingId) || endingId,
              epilogue: '',
            }
        : null;

      const log = [...(prev.log || []), ...newCards].slice(-STORY_LOG_LIMIT);

      const state = {
        ...prevState,
        chapterId,
        affinity,
        affinityBand,
        activeQuestId,
        completedQuestIds,
        endingId,
      };
      if (rawState.totalUserTurns !== undefined) {
        state.totalUserTurns = Number.isFinite(rawState.totalUserTurns)
          ? Math.max(0, Math.trunc(rawState.totalUserTurns))
          : prevState.totalUserTurns || 0;
      }

      const entry = {
        characterId,
        state,
        chapter,
        quest,
        completedQuests,
        ending,
        log,
        cards: newCards,
        endingVisible: Boolean(endingId),
        loading: prev.loading || false,
        error: '',
      };
      this.bySession = { ...this.bySession, [sessionId]: entry };
      return entry;
    },

    /** 更新结局展示信息（如后续拿到 epilogue） */
    setEnding(sessionId, ending) {
      if (!sessionId) return null;
      const prev = this.bySession[sessionId];
      if (!prev) return null;
      const nextEnding =
        ending && typeof ending === 'object' && ending.id
          ? {
              id: ending.id,
              title: ending.title || endingTitleOf(prev.characterId, ending.id) || ending.id,
              epilogue: typeof ending.epilogue === 'string' ? ending.epilogue : '',
            }
          : null;
      const entry = {
        ...prev,
        ending: nextEnding,
        endingVisible: Boolean(nextEnding),
      };
      this.bySession = { ...this.bySession, [sessionId]: entry };
      return entry;
    },

    /** 拉取完整剧情状态（章节、任务、结局后日谈、日志） */
    async fetchStory(sessionId, { characterId } = {}) {
      if (!sessionId) return null;
      this._ensureEntry(sessionId, characterId || '');
      const prev = this.bySession[sessionId];
      this.bySession = {
        ...this.bySession,
        [sessionId]: { ...prev, loading: true, error: '' },
      };
      try {
        const data = await getSessionStory(sessionId);
        this.applyStoryData(sessionId, data, { characterId });
        return data;
      } catch (error) {
        const current = this.bySession[sessionId];
        if (current) {
          this.bySession = {
            ...this.bySession,
            [sessionId]: {
              ...current,
              loading: false,
              error: error?.message || '剧情状态加载失败',
            },
          };
        }
        return null;
      }
    },

    clear(sessionId) {
      if (!sessionId || !this.bySession[sessionId]) return;
      const next = { ...this.bySession };
      delete next[sessionId];
      this.bySession = next;
    },

    clearAll() {
      this.bySession = {};
    },
  },
});
