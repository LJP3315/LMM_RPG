<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AmbientBackdrop from '@/components/AmbientBackdrop.vue';
import AppIcon from '@/components/AppIcon.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import LoadSaveDialog from '@/components/LoadSaveDialog.vue';
import MessageBubble from '@/components/MessageBubble.vue';
import SaveDialog from '@/components/SaveDialog.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { MESSAGES_PAGE_SIZE } from '@/config/constants';
import {
  affinityBandOf,
  chapterTitleOf,
  endingTitleOf,
  factCategoryLabel,
  questTitleOf,
} from '@/config/story';
import { toApiError } from '@/api/http';
import { getSave, getSaveMessages } from '@/api/saves';
import { getSession, getSessionMessages, getSessionStory } from '@/api/sessions';
import { useArchiveStore } from '@/stores/archive';
import { useCharacterStore } from '@/stores/characters';
import { toSlotMessage, useChatStore } from '@/stores/chat';
import { useToastStore } from '@/stores/toast';
import { buildDefaultSaveName, formatMonthDayTime } from '@/utils/saveFormat';

const route = useRoute();
const router = useRouter();
const archiveStore = useArchiveStore();
const characterStore = useCharacterStore();
const chatStore = useChatStore();
const toast = useToastStore();

const FALLBACK_NAMES = { zhixia: '林知夏', baiye: '白夜', natsume: '夏目' };
const NOT_FOUND_CODES = new Set([
  'SESSION_NOT_FOUND',
  'SAVE_NOT_FOUND',
  'INVALID_SESSION_ID',
  'INVALID_SAVE_ID',
  'PLAYER_NOT_FOUND',
]);
const LOG_TYPE_LABELS = {
  event: '事件',
  quest_start: '任务开启',
  quest_complete: '任务完成',
  chapter_advance: '章节推进',
  ending: '结局',
};

const mode = computed(() => (route.name === 'archive-save' ? 'save' : 'session'));
const reviewId = computed(() => String(route.params.id || ''));

const loading = ref(true);
const notFound = ref(false);
const errorMessage = ref('');
const loadingMore = ref(false);
const loadMoreError = ref('');

const sessionData = ref(null);
const storyData = ref(null);
const saveData = ref(null);

const messages = ref([]);
const hasMore = ref(false);
const nextBefore = ref(null);
const totalCount = ref(0);
const scrollEl = ref(null);

const storyOpen = ref(true);
const memoryOpen = ref(false);

const loadOpen = ref(false);
const loadBusy = ref(false);
const loadError = ref('');

const confirmOpen = ref(false);
const confirmBusy = ref(false);

const saveDialogOpen = ref(false);
const saveBusy = ref(false);
const saveError = ref('');

/* ---------------- 派生数据 ---------------- */

const characterId = computed(
  () =>
    sessionData.value?.characterId ||
    saveData.value?.characterId ||
    saveData.value?.snapshot?.characterId ||
    '',
);

const character = computed(() => {
  if (mode.value === 'session' && sessionData.value?.character) return sessionData.value.character;
  const id = characterId.value;
  const fromStore = id ? characterStore.byId(id) : null;
  if (fromStore) return fromStore;
  return { id, name: FALLBACK_NAMES[id] || id || '未知角色', avatar: '' };
});

const theme = computed(() => getCharacterTheme(characterId.value));
const themeVars = computed(() => themeToCssVars(theme.value));

const reviewStory = computed(() => {
  const id = characterId.value;
  if (mode.value === 'session') {
    const data = storyData.value || {};
    const state = data.state || sessionData.value?.story || {};
    const affinityRaw = Number(state.affinity);
    const affinity = Number.isFinite(affinityRaw) ? affinityRaw : 0;
    return {
      chapter: data.chapter || sessionData.value?.currentChapter || null,
      affinity,
      affinityBand: data.state?.affinityBand || affinityBandOf(affinity),
      activeQuest: data.quest || sessionData.value?.activeQuest || null,
      completedQuests: Array.isArray(data.completedQuests) ? data.completedQuests : [],
      ending: data.ending || sessionData.value?.ending || null,
      log: Array.isArray(data.log) ? data.log : [],
    };
  }
  const story = saveData.value?.snapshot?.story || {};
  const affinityRaw = Number(story.affinity);
  const affinity = Number.isFinite(affinityRaw) ? affinityRaw : 0;
  const chapterId = typeof story.chapterId === 'string' && story.chapterId ? story.chapterId : '';
  const chapter = chapterId ? { id: chapterId, title: chapterTitleOf(id, chapterId) } : null;
  const activeQuestId =
    typeof story.activeQuestId === 'string' && story.activeQuestId ? story.activeQuestId : '';
  const activeQuest = activeQuestId
    ? { id: activeQuestId, title: questTitleOf(id, activeQuestId) }
    : null;
  const completedQuests = (Array.isArray(story.completedQuestIds) ? story.completedQuestIds : [])
    .filter((questId) => typeof questId === 'string' && questId)
    .map((questId) => ({ id: questId, title: questTitleOf(id, questId) }));
  const endingId = typeof story.endingId === 'string' && story.endingId ? story.endingId : '';
  const ending = endingId
    ? { id: endingId, title: endingTitleOf(id, endingId) || endingId }
    : null;
  return {
    chapter,
    affinity,
    affinityBand: affinityBandOf(affinity),
    activeQuest,
    completedQuests,
    ending,
    log: Array.isArray(story.log) ? story.log : [],
  };
});

const affinityPercent = computed(() => {
  const value = Number(reviewStory.value.affinity);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
});

const memoryData = computed(() => {
  if (mode.value === 'session') return sessionData.value?.memory || null;
  return saveData.value?.snapshot?.memory || null;
});

const memorySummary = computed(() => {
  const summary = memoryData.value?.summary;
  return typeof summary === 'string' ? summary.trim() : '';
});

const memoryFacts = computed(() => {
  const facts = Array.isArray(memoryData.value?.facts) ? memoryData.value.facts : [];
  return facts.filter(
    (fact) =>
      fact &&
      typeof fact === 'object' &&
      fact.status === 'active' &&
      typeof fact.confidence === 'number' &&
      fact.confidence >= 0.6,
  );
});

const reviewTitle = computed(() => {
  if (mode.value === 'session') return sessionData.value?.title || '未命名会话';
  return saveData.value?.name || '未命名存档';
});

const reviewTime = computed(() => {
  if (mode.value === 'session') {
    return sessionData.value?.updatedAt || sessionData.value?.createdAt || '';
  }
  return saveData.value?.createdAt || '';
});

const reviewNote = computed(() => {
  if (mode.value !== 'save') return '';
  const note = saveData.value?.note;
  return typeof note === 'string' ? note.trim() : '';
});

const chapterTitle = computed(() => reviewStory.value.chapter?.title || '');

const metaLine = computed(() => {
  const parts = [character.value?.name || ''];
  if (chapterTitle.value) parts.push(chapterTitle.value);
  parts.push(`${totalCount.value} 条对话`);
  const timeLabel = formatMonthDayTime(reviewTime.value);
  if (timeLabel) parts.push(timeLabel);
  return parts.filter(Boolean).join(' · ');
});

const statusInfo = computed(() => {
  if (mode.value === 'session') {
    const status = sessionData.value?.status || 'active';
    if (status === 'archived') return { key: 'archived', text: '已归档' };
    if (status === 'ended') {
      const title = reviewStory.value.ending?.title || '';
      return { key: 'ended', text: title ? `已结束 · 结局：${title}` : '已结束' };
    }
    return { key: 'active', text: '进行中' };
  }
  const title = reviewStory.value.ending?.title || '';
  if (title) return { key: 'ended', text: `已结束 · 结局：${title}` };
  return { key: 'snapshot', text: '存档快照' };
});

const isActiveSession = computed(
  () => mode.value === 'session' && sessionData.value?.status === 'active',
);

const deleteTitle = computed(() => `删除「${saveData.value?.name || ''}」？`);

const loadDialogSave = computed(() => {
  const save = saveData.value;
  if (!save) return null;
  return {
    name: save.name,
    characterName: character.value?.name || '',
    chapterTitle: chapterTitle.value,
    messageCount: totalCount.value,
    createdAt: save.createdAt,
  };
});

const hasActiveSession = computed(
  () => Boolean(saveData.value && archiveStore.activeSessionIdByCharacter[characterId.value]),
);

const defaultSaveName = computed(() =>
  buildDefaultSaveName({
    characterName: character.value?.name || '',
    chapterTitle: chapterTitle.value,
    endingTitle: reviewStory.value.ending?.title || '',
    ended: sessionData.value?.status === 'ended',
  }),
);

function logTypeLabel(type) {
  return LOG_TYPE_LABELS[type] || '记录';
}

function effectLabel(effect) {
  if (!effect || typeof effect !== 'object') return '';
  if (effect.type === 'affinity' && Number.isFinite(Number(effect.delta))) {
    const delta = Number(effect.delta);
    return `好感 ${delta >= 0 ? '+' : ''}${delta}`;
  }
  if (effect.type === 'quest_start') {
    return effect.title ? `开启任务：${effect.title}` : '开启新任务';
  }
  if (effect.type === 'quest_complete') {
    return effect.title ? `完成任务：${effect.title}` : '完成任务';
  }
  if (effect.type === 'chapter_advance') {
    return effect.title ? `进入新章节：${effect.title}` : '进入新章节';
  }
  if (effect.type === 'ending') {
    return effect.title ? `抵达结局：${effect.title}` : '抵达结局';
  }
  return typeof effect.title === 'string' ? effect.title : '';
}

function effectsOf(entry) {
  if (!entry || !Array.isArray(entry.effects)) return [];
  return entry.effects.map(effectLabel).filter(Boolean);
}

/* ---------------- 数据加载 ---------------- */

function isNotFoundError(apiError) {
  return apiError.status === 404 || NOT_FOUND_CODES.has(apiError.code);
}

function fetchMessagePage({ before } = {}) {
  if (mode.value === 'save') {
    return getSaveMessages(reviewId.value, { limit: MESSAGES_PAGE_SIZE, before });
  }
  return getSessionMessages(reviewId.value, { limit: MESSAGES_PAGE_SIZE, before });
}

function applyFirstPage(page) {
  const list = Array.isArray(page?.messages) ? page.messages : [];
  messages.value = list.map(toSlotMessage).filter(Boolean);
  hasMore.value = Boolean(page?.hasMore);
  nextBefore.value = page?.nextBefore || null;
}

function scrollToBottom() {
  const el = scrollEl.value;
  if (!el) return;
  el.scrollTop = el.scrollHeight;
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  loadingMore.value = false;
  loadMoreError.value = '';
  messages.value = [];
  hasMore.value = false;
  nextBefore.value = null;
  totalCount.value = 0;
  sessionData.value = null;
  storyData.value = null;
  saveData.value = null;

  try {
    await characterStore.load();
    // 确保各角色的会话槽位已建立：从回顾页直接读档时，loadSession 需要对应槽位才能应用会话
    chatStore.hydrate(characterStore.list);
    if (mode.value === 'session') {
      const [session, story, page] = await Promise.all([
        getSession(reviewId.value),
        getSessionStory(reviewId.value),
        getSessionMessages(reviewId.value, { limit: MESSAGES_PAGE_SIZE }),
      ]);
      sessionData.value = session;
      storyData.value = story;
      totalCount.value = Array.isArray(session?.messages) ? session.messages.length : 0;
      applyFirstPage(page);
    } else {
      const [save, page] = await Promise.all([
        getSave(reviewId.value),
        getSaveMessages(reviewId.value, { limit: MESSAGES_PAGE_SIZE }),
        archiveStore.loadArchive(),
      ]);
      saveData.value = save;
      totalCount.value = Array.isArray(save?.snapshot?.messages)
        ? save.snapshot.messages.length
        : 0;
      applyFirstPage(page);
    }
    await nextTick();
    scrollToBottom();
  } catch (error) {
    const apiError = toApiError(error);
    if (isNotFoundError(apiError)) notFound.value = true;
    else errorMessage.value = apiError.message;
  } finally {
    loading.value = false;
  }
}

async function loadEarlier() {
  if (loadingMore.value || !hasMore.value || !nextBefore.value) return;
  loadingMore.value = true;
  loadMoreError.value = '';
  const el = scrollEl.value;
  const prevHeight = el ? el.scrollHeight : 0;
  const prevTop = el ? el.scrollTop : 0;
  try {
    const page = await fetchMessagePage({ before: nextBefore.value });
    const older = (Array.isArray(page?.messages) ? page.messages : [])
      .map(toSlotMessage)
      .filter(Boolean);
    const existingIds = new Set(messages.value.map((message) => message.id));
    const unique = older.filter((message) => !existingIds.has(message.id));
    messages.value = [...unique, ...messages.value];
    hasMore.value = Boolean(page?.hasMore);
    nextBefore.value = page?.nextBefore || null;
    await nextTick();
    const current = scrollEl.value;
    if (current) current.scrollTop = current.scrollHeight - prevHeight + prevTop;
  } catch (error) {
    const apiError = toApiError(error);
    if (isNotFoundError(apiError)) {
      notFound.value = true;
    } else {
      loadMoreError.value = apiError.message;
    }
  } finally {
    loadingMore.value = false;
  }
}

function onScroll() {
  const el = scrollEl.value;
  if (!el) return;
  if (el.scrollTop <= 60) loadEarlier();
}

/* ---------------- 导航与操作 ---------------- */

function goBack() {
  router.push({ name: 'archive' });
}

function goArchive() {
  router.push({ name: 'archive' });
}

function goSelect() {
  router.push({ name: 'select' });
}

function goContinue() {
  if (!isActiveSession.value) return;
  router.push({ name: 'chat', params: { characterId: characterId.value } });
}

function openLoad() {
  if (!saveData.value) return;
  loadError.value = '';
  loadOpen.value = true;
}

function closeLoad() {
  if (loadBusy.value) return;
  loadOpen.value = false;
  loadError.value = '';
}

async function confirmLoad(loadMode) {
  const save = saveData.value;
  if (!save || loadBusy.value) return;
  loadBusy.value = true;
  loadError.value = '';
  try {
    const result = await archiveStore.loadSave(save.id, loadMode);
    const targetCharacterId = result?.session?.characterId || characterId.value;
    if (loadMode === 'branch' && result?.archivedSessionId) {
      toast.success(`已从「${save.name}」继续。原来的进度已归档，可在故事档案中查看。`);
    } else if (loadMode === 'branch') {
      toast.success(`已从「${save.name}」继续。`);
    } else {
      toast.success(`已读取「${save.name}」。`);
    }
    loadOpen.value = false;
    router.push({ name: 'chat', params: { characterId: targetCharacterId } });
  } catch (error) {
    loadError.value = toApiError(error).message;
  } finally {
    loadBusy.value = false;
  }
}

function askDelete() {
  if (!saveData.value) return;
  confirmOpen.value = true;
}

function closeDelete() {
  if (confirmBusy.value) return;
  confirmOpen.value = false;
}

async function runDelete() {
  const save = saveData.value;
  if (!save || confirmBusy.value) return;
  confirmBusy.value = true;
  try {
    await archiveStore.removeSave(save.id);
    toast.success(`已删除「${save.name}」。`);
    confirmOpen.value = false;
    router.replace({ name: 'archive' });
  } catch (error) {
    toast.error(toApiError(error).message);
    confirmOpen.value = false;
  } finally {
    confirmBusy.value = false;
  }
}

function openSaveAs() {
  if (saveBusy.value) return;
  saveError.value = '';
  saveDialogOpen.value = true;
}

function closeSaveAs() {
  if (saveBusy.value) return;
  saveDialogOpen.value = false;
  saveError.value = '';
}

async function submitSaveAs({ name, note }) {
  const session = sessionData.value;
  if (!session || saveBusy.value) return;
  saveBusy.value = true;
  saveError.value = '';
  try {
    const summary = await archiveStore.createSave(session.id, name, note);
    toast.success(`已保存「${summary?.name || name}」`);
    saveDialogOpen.value = false;
  } catch (error) {
    saveError.value = toApiError(error).message;
  } finally {
    saveBusy.value = false;
  }
}

function onWindowKeydown(event) {
  if (event.key !== 'Escape') return;
  if (loadOpen.value || confirmOpen.value || saveDialogOpen.value) return;
  event.preventDefault();
  goBack();
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
  load();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
});
</script>

<template>
  <div class="review-page" :style="themeVars">
    <AmbientBackdrop :theme="theme" />

    <header class="review-top">
      <button type="button" class="r-btn r-btn--back" @click="goBack">
        <AppIcon name="back" :size="16" />
        <span>返回故事档案</span>
      </button>
      <span class="review-top__hint"><kbd>Esc</kbd> 返回</span>
    </header>

    <div v-if="loading" class="review-shell review-shell--state">
      <div class="review-state review-state--loading" aria-busy="true">
        <span class="sr-only">正在加载回顾内容…</span>
        <div class="review-skeleton review-skeleton--title"></div>
        <div class="review-skeleton"></div>
        <div class="review-skeleton"></div>
        <div class="review-skeleton review-skeleton--short"></div>
      </div>
    </div>

    <div v-else-if="notFound" class="review-shell review-shell--state">
      <div class="review-state">
        <span class="review-state__icon" aria-hidden="true">
          <AppIcon name="alert" :size="26" />
        </span>
        <h1 class="review-state__title">故事数据已不存在</h1>
        <p class="review-state__text">
          这份故事可能已被删除，或者不属于当前浏览器。你可以返回故事档案，或去选角页开始新的会话。
        </p>
        <div class="review-state__actions">
          <button type="button" class="r-btn r-btn--primary" @click="goArchive">
            <AppIcon name="archive" :size="15" />
            <span>返回故事档案</span>
          </button>
          <button type="button" class="r-btn" @click="goSelect">
            <AppIcon name="arrow-right" :size="15" />
            <span>去选角页</span>
          </button>
        </div>
      </div>
    </div>

    <div v-else-if="errorMessage" class="review-shell review-shell--state">
      <div class="review-state" role="alert">
        <span class="review-state__icon" aria-hidden="true">
          <AppIcon name="alert" :size="26" />
        </span>
        <h1 class="review-state__title">回顾内容加载失败</h1>
        <p class="review-state__text">{{ errorMessage }}</p>
        <div class="review-state__actions">
          <button type="button" class="r-btn r-btn--primary" @click="load">
            <AppIcon name="retry" :size="15" />
            <span>重试</span>
          </button>
          <button type="button" class="r-btn" @click="goArchive">
            <span>返回故事档案</span>
          </button>
        </div>
      </div>
    </div>

    <div v-else class="review-shell">
      <main class="review-main">
        <header class="review-head">
          <p class="review-eyebrow">{{ mode === 'save' ? '存档回顾' : '会话回顾' }}</p>
          <h1 class="review-title">{{ reviewTitle }}</h1>
          <div class="review-head__meta">
            <span class="status-pill" :class="`status-pill--${statusInfo.key}`">
              {{ statusInfo.text }}
            </span>
            <span class="review-head__meta-text">{{ metaLine }}</span>
          </div>
          <p v-if="reviewNote" class="review-note">备注：{{ reviewNote }}</p>
        </header>

        <div ref="scrollEl" class="review-scroll" @scroll.passive="onScroll">
          <div class="review-messages">
            <div v-if="loadingMore" class="review-more">正在加载更早的消息…</div>
            <div v-else-if="hasMore" class="review-more">向上滚动加载更早的消息</div>
            <div v-if="loadMoreError" class="review-more review-more--error">
              <span>{{ loadMoreError }}</span>
              <button type="button" class="r-btn r-btn--sm" @click="loadEarlier">重试</button>
            </div>
            <div v-if="!hasMore && messages.length" class="review-start">
              <span>故事的开头</span>
            </div>
            <MessageBubble
              v-for="message in messages"
              :key="message.id"
              :message="message"
              :character="character"
            />
            <p v-if="!messages.length" class="review-empty">这段故事还没有留下对话。</p>
          </div>
        </div>

        <footer class="review-actions">
          <template v-if="mode === 'save'">
            <button type="button" class="r-btn" @click="askDelete">
              <AppIcon name="trash" :size="15" />
              <span>删除</span>
            </button>
            <button type="button" class="r-btn r-btn--primary" @click="openLoad">
              <AppIcon name="play" :size="15" />
              <span>读档</span>
            </button>
          </template>
          <template v-else>
            <button type="button" class="r-btn" @click="openSaveAs">
              <AppIcon name="save" :size="15" />
              <span>另存为存档</span>
            </button>
            <button
              v-if="isActiveSession"
              type="button"
              class="r-btn r-btn--primary"
              @click="goContinue"
            >
              <AppIcon name="arrow-right" :size="15" />
              <span>继续</span>
            </button>
          </template>
        </footer>
      </main>

      <aside class="review-side">
        <section class="side-panel">
          <button
            type="button"
            class="side-panel__head"
            :aria-expanded="storyOpen"
            @click="storyOpen = !storyOpen"
          >
            <span class="side-panel__title">
              <AppIcon name="sparkles" :size="15" />
              <span>剧情日志</span>
            </span>
            <AppIcon :name="storyOpen ? 'chevron-down' : 'chevron-right'" :size="15" />
          </button>
          <div v-show="storyOpen" class="side-panel__body">
            <template
              v-if="
                reviewStory.chapter ||
                reviewStory.ending ||
                reviewStory.activeQuest ||
                reviewStory.completedQuests.length ||
                reviewStory.log.length
              "
            >
              <div v-if="reviewStory.chapter" class="side-row">
                <span class="side-row__label">章节</span>
                <span class="side-row__value">{{ reviewStory.chapter.title }}</span>
              </div>

              <div class="side-row side-row--stack">
                <div class="side-row__line">
                  <span class="side-row__label">好感度</span>
                  <span class="side-row__value">
                    {{ reviewStory.affinity }} · {{ reviewStory.affinityBand }}
                  </span>
                </div>
                <div class="affinity-track" aria-hidden="true">
                  <span :style="{ width: `${affinityPercent}%` }"></span>
                </div>
              </div>

              <div v-if="reviewStory.activeQuest" class="side-row side-row--stack">
                <span class="side-row__label">当前任务</span>
                <span class="side-row__value">{{ reviewStory.activeQuest.title }}</span>
                <span v-if="reviewStory.activeQuest.description" class="side-row__desc">
                  {{ reviewStory.activeQuest.description }}
                </span>
              </div>

              <div v-if="reviewStory.completedQuests.length" class="side-row side-row--stack">
                <span class="side-row__label">已完成任务</span>
                <ul class="quest-list">
                  <li v-for="quest in reviewStory.completedQuests" :key="quest.id">
                    {{ quest.title }}
                  </li>
                </ul>
              </div>

              <div v-if="reviewStory.ending" class="side-row side-row--stack">
                <span class="side-row__label">结局</span>
                <span class="side-row__value side-row__value--accent">
                  {{ reviewStory.ending.title }}
                </span>
              </div>

              <div v-if="reviewStory.log.length" class="side-row side-row--stack">
                <span class="side-row__label">事件记录</span>
                <ol class="log-list">
                  <li
                    v-for="(entry, index) in reviewStory.log"
                    :key="entry.id || index"
                    class="log-item"
                  >
                    <div class="log-item__top">
                      <span class="log-item__title">
                        {{ entry.title || logTypeLabel(entry.type) }}
                      </span>
                      <time v-if="entry.at" class="log-item__time">
                        {{ formatMonthDayTime(entry.at) }}
                      </time>
                    </div>
                    <p v-if="entry.text" class="log-item__text">{{ entry.text }}</p>
                    <div v-if="effectsOf(entry).length" class="log-item__effects">
                      <span
                        v-for="(label, effectIndex) in effectsOf(entry)"
                        :key="effectIndex"
                        class="log-effect"
                      >
                        {{ label }}
                      </span>
                    </div>
                  </li>
                </ol>
              </div>
            </template>
            <p v-else class="side-empty">这段故事还没有触发剧情事件。</p>
          </div>
        </section>

        <section class="side-panel">
          <button
            type="button"
            class="side-panel__head"
            :aria-expanded="memoryOpen"
            @click="memoryOpen = !memoryOpen"
          >
            <span class="side-panel__title">
              <AppIcon name="sparkles" :size="15" />
              <span>那时 TA 记得的你</span>
            </span>
            <AppIcon :name="memoryOpen ? 'chevron-down' : 'chevron-right'" :size="15" />
          </button>
          <div v-show="memoryOpen" class="side-panel__body">
            <template v-if="memorySummary || memoryFacts.length">
              <p v-if="memorySummary" class="memory-summary">{{ memorySummary }}</p>
              <ul v-if="memoryFacts.length" class="fact-list">
                <li
                  v-for="(fact, index) in memoryFacts"
                  :key="fact.id || `${fact.key}-${index}`"
                  class="fact-item"
                >
                  <span class="fact-item__cat">{{ factCategoryLabel(fact.category) }}</span>
                  <div class="fact-item__body">
                    <p class="fact-item__main">
                      <strong>{{ fact.key }}</strong
                      ><template v-if="fact.value">：{{ fact.value }}</template>
                    </p>
                    <p v-if="fact.detail" class="fact-item__detail">{{ fact.detail }}</p>
                  </div>
                </li>
              </ul>
            </template>
            <p v-else class="side-empty">那时 TA 还没有记住关于你的事。</p>
          </div>
        </section>
      </aside>
    </div>

    <LoadSaveDialog
      v-if="mode === 'save'"
      :open="loadOpen"
      :save="loadDialogSave"
      :has-active-session="hasActiveSession"
      :busy="loadBusy"
      :error="loadError"
      @confirm="confirmLoad"
      @cancel="closeLoad"
    />

    <ConfirmDialog
      v-if="mode === 'save'"
      :open="confirmOpen"
      :title="deleteTitle"
      message="删除后无法恢复，来源会话不受影响。"
      confirm-label="删除"
      danger
      :busy="confirmBusy"
      @confirm="runDelete"
      @cancel="closeDelete"
    />

    <SaveDialog
      v-if="mode === 'session'"
      :open="saveDialogOpen"
      :default-name="defaultSaveName"
      :message-count="totalCount"
      :busy="saveBusy"
      :error="saveError"
      @submit="submitSaveAs"
      @cancel="closeSaveAs"
    />
  </div>
</template>

<style scoped>
.review-page {
  position: relative;
  height: 100dvh;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px clamp(12px, 2.6vw, 28px) 18px;
}

.review-top {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: min(1320px, 100%);
  margin: 0 auto;
}

.review-top__hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-faint);
}

.review-top__hint kbd {
  font-family: inherit;
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
  color: var(--ink-soft);
}

/* 按钮 */
.r-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 15px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s var(--ease-out),
    opacity 0.2s ease;
}

.r-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  color: var(--ink);
  border-color: rgba(var(--accent-rgb), 0.45);
}

.r-btn:active:not(:disabled) {
  transform: translateY(1px);
}

.r-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.r-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.r-btn--back {
  background: var(--glass);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border-color: var(--glass-border);
  color: var(--ink);
}

.r-btn--primary {
  background: linear-gradient(135deg, var(--accent), var(--accent-deep));
  border-color: transparent;
  color: var(--accent-ink);
  font-weight: 600;
}

.r-btn--primary:hover:not(:disabled) {
  background: linear-gradient(135deg, var(--accent-strong), var(--accent));
  color: var(--accent-ink);
  border-color: transparent;
}

.r-btn--sm {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
}

/* 布局 */
.review-shell {
  position: relative;
  z-index: 1;
  flex: 1;
  min-height: 0;
  width: min(1320px, 100%);
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(272px, 328px);
  gap: 16px;
}

.review-shell--state {
  display: flex;
  align-items: center;
  justify-content: center;
}

.review-main {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  border-radius: var(--radius-lg);
  background: var(--glass);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  overflow: hidden;
}

.review-head {
  padding: 18px clamp(16px, 2.4vw, 26px) 15px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
}

.review-eyebrow {
  margin: 0;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: var(--ink-faint);
}

.review-title {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(19px, 2.2vw, 25px);
  font-weight: 700;
  line-height: 1.35;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.review-head__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.review-head__meta-text {
  font-size: 12.5px;
  color: var(--ink-faint);
  line-height: 1.5;
}

.review-note {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ink-soft);
  overflow-wrap: anywhere;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  border: 1px solid transparent;
  white-space: nowrap;
}

.status-pill--active {
  background: rgba(126, 224, 168, 0.14);
  color: #a9f0c9;
  border-color: rgba(126, 224, 168, 0.35);
}

.status-pill--ended {
  background: rgba(var(--accent-rgb), 0.16);
  color: var(--accent-strong);
  border-color: rgba(var(--accent-rgb), 0.38);
}

.status-pill--archived,
.status-pill--snapshot {
  background: rgba(255, 255, 255, 0.07);
  color: var(--ink-soft);
  border-color: rgba(255, 255, 255, 0.14);
}

.review-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px clamp(14px, 2.4vw, 24px) 22px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
}

.review-messages {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
}

.review-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 2px 0;
  font-size: 12px;
  color: var(--ink-faint);
}

.review-more--error {
  color: #ffc7c7;
}

.review-start {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 11.5px;
  letter-spacing: 0.08em;
  color: var(--ink-faint);
}

.review-start::before,
.review-start::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(255, 255, 255, 0.1);
}

.review-empty {
  margin: 30px 0;
  text-align: center;
  font-size: 13.5px;
  color: var(--ink-faint);
}

.review-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 13px clamp(14px, 2.4vw, 24px);
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(10, 8, 20, 0.22);
  flex: none;
}

/* 侧栏 */
.review-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
}

.side-panel {
  flex: none;
  border-radius: var(--radius-md);
  background: var(--glass);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  overflow: hidden;
}

.side-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 13px 16px;
  border: none;
  background: transparent;
  color: var(--ink);
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  cursor: pointer;
  transition: background 0.2s ease;
}

.side-panel__head:hover {
  background: rgba(255, 255, 255, 0.04);
}

.side-panel__head:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.side-panel__title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--ink);
}

.side-panel__title :deep(svg) {
  color: var(--accent);
}

.side-panel__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 2px 16px 16px;
  font-size: 13px;
  line-height: 1.6;
}

.side-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.side-row--stack {
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
}

.side-row__line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.side-row__label {
  font-size: 12px;
  color: var(--ink-faint);
  flex: none;
}

.side-row__value {
  color: var(--ink);
  font-weight: 500;
  overflow-wrap: anywhere;
  text-align: right;
}

.side-row--stack .side-row__value {
  text-align: left;
}

.side-row__value--accent {
  color: var(--accent-strong);
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 700;
}

.side-row__desc {
  font-size: 12.5px;
  color: var(--ink-soft);
  line-height: 1.6;
}

.affinity-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
}

.affinity-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--accent-deep), var(--accent));
  transition: width 0.4s var(--ease-out);
}

.quest-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--ink-soft);
}

.log-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.log-item {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.log-item__top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.log-item__title {
  font-weight: 600;
  color: var(--ink);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}

.log-item__time {
  flex: none;
  font-size: 11px;
  color: var(--ink-faint);
}

.log-item__text {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-soft);
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.log-item__effects {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 2px;
}

.log-effect {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  background: rgba(var(--accent-rgb), 0.13);
  border: 1px solid rgba(var(--accent-rgb), 0.28);
  color: var(--accent-strong);
  font-size: 11px;
  font-weight: 500;
}

.memory-summary {
  margin: 0;
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.fact-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fact-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
}

.fact-item__cat {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--ink-soft);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.fact-item__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fact-item__main {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.fact-item__main strong {
  font-weight: 600;
}

.fact-item__detail {
  margin: 0;
  font-size: 12px;
  color: var(--ink-faint);
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.side-empty {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-faint);
  line-height: 1.6;
}

/* 状态页与骨架 */
.review-state {
  width: min(460px, 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: clamp(28px, 5vw, 46px) clamp(20px, 4vw, 36px);
  border-radius: var(--radius-lg);
  background: var(--glass);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  text-align: center;
}

.review-state__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: rgba(var(--accent-rgb), 0.14);
  border: 1px solid rgba(var(--accent-rgb), 0.34);
  color: var(--accent-strong);
}

.review-state__title {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 700;
  color: var(--ink);
}

.review-state__text {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--ink-soft);
}

.review-state__actions {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 6px;
}

.review-state--loading {
  align-items: stretch;
  gap: 10px;
  width: min(720px, 100%);
}

.review-skeleton {
  height: 58px;
  border-radius: var(--radius-sm);
  background: linear-gradient(
    100deg,
    rgba(255, 255, 255, 0.045) 20%,
    rgba(255, 255, 255, 0.09) 40%,
    rgba(255, 255, 255, 0.045) 60%
  );
  background-size: 220% 100%;
  animation: review-shimmer 1.6s ease-in-out infinite;
}

.review-skeleton--title {
  height: 26px;
  width: 46%;
  margin-bottom: 6px;
}

.review-skeleton--short {
  width: 68%;
}

@keyframes review-shimmer {
  0% {
    background-position: 120% 0;
  }
  100% {
    background-position: -80% 0;
  }
}

@media (max-width: 900px) {
  .review-page {
    height: auto;
    min-height: 100dvh;
    overflow: visible;
    padding-bottom: 30px;
  }

  .review-shell {
    grid-template-columns: minmax(0, 1fr);
    flex: none;
  }

  .review-shell--state {
    min-height: 60dvh;
  }

  .review-main {
    overflow: visible;
  }

  .review-scroll {
    flex: none;
    max-height: 58dvh;
    overflow-y: auto;
  }

  .review-side {
    overflow: visible;
  }

  .review-top__hint {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .review-skeleton {
    animation: none;
  }

  .r-btn,
  .affinity-track span {
    transition: none;
  }
}
</style>
