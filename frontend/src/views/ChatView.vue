<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AmbientBackdrop from '@/components/AmbientBackdrop.vue';
import AppIcon from '@/components/AppIcon.vue';
import CharacterNav from '@/components/CharacterNav.vue';
import CharacterStage from '@/components/CharacterStage.vue';
import ChatComposer from '@/components/ChatComposer.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import EndingOverlay from '@/components/EndingOverlay.vue';
import LoadSaveDialog from '@/components/LoadSaveDialog.vue';
import MemoryPanel from '@/components/MemoryPanel.vue';
import MessageBubble from '@/components/MessageBubble.vue';
import SaveDialog from '@/components/SaveDialog.vue';
import SavePickerDialog from '@/components/SavePickerDialog.vue';
import StoryCard from '@/components/StoryCard.vue';
import StoryPanel from '@/components/StoryPanel.vue';
import TypingIndicator from '@/components/TypingIndicator.vue';
import { toApiError } from '@/api/http';
import { getSession } from '@/api/sessions';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { SITE_TITLE, STAGE_COLLAPSED_KEY } from '@/config/constants';
import { chapterTitleOf, mergeStoryCardsIntoMessages } from '@/config/story';
import { useAfterstoryStore } from '@/stores/afterstory';
import { useArchiveStore } from '@/stores/archive';
import { useCharacterStore } from '@/stores/characters';
import { hasConversation, useChatStore } from '@/stores/chat';
import { useStoryStore } from '@/stores/story';
import { useToastStore } from '@/stores/toast';
import { buildDefaultSaveName } from '@/utils/saveFormat';

const route = useRoute();
const router = useRouter();
const characterStore = useCharacterStore();
const chatStore = useChatStore();
const storyStore = useStoryStore();
const archiveStore = useArchiveStore();
const afterstoryStore = useAfterstoryStore();
const toast = useToastStore();

const scrollEl = ref(null);
const composerRef = ref(null);
const stickToBottom = ref(true);
const showScrollButton = ref(false);
const dialog = ref({ open: false, type: '' });
const dialogBusy = ref(false);
const saveOpen = ref(false);
const saveBusy = ref(false);
const saveError = ref('');
const memoryOpen = ref(false);
const chapterBanner = ref(null);
const endingBusy = ref('');
const endingError = ref('');
const epilogueRequested = ref('');
const savePickerOpen = ref(false);
const endingLoadDialog = ref({ open: false, save: null });
const endingLoadBusy = ref(false);
const endingLoadError = ref('');
let chapterBannerTimer = null;

function readStageCollapsed() {
  try {
    return globalThis.localStorage?.getItem(STAGE_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

const stageCollapsed = ref(readStageCollapsed());

function toggleStage() {
  stageCollapsed.value = !stageCollapsed.value;
  try {
    globalThis.localStorage?.setItem(STAGE_COLLAPSED_KEY, stageCollapsed.value ? '1' : '0');
  } catch {
    // 本地存储不可用时仅保留本次会话内的状态
  }
  nextTick(() => {
    if (stickToBottom.value) scheduleScroll({ smooth: false });
  });
}

const characterId = computed(() => String(route.params.characterId || ''));
const character = computed(() => characterStore.byId(characterId.value));
const theme = computed(() => getCharacterTheme(characterId.value));
const themeVars = computed(() => themeToCssVars(theme.value));

const slot = computed(() => chatStore.slotOf(characterId.value));
const session = computed(() => chatStore.sessionOf(characterId.value));
const sessionStatus = computed(() => session.value?.status || 'active');
const readOnly = computed(
  () => sessionStatus.value === 'ended' || sessionStatus.value === 'archived',
);
const readOnlyTitle = computed(() =>
  sessionStatus.value === 'archived' ? '这段故事已归档，只能回顾。' : '这段故事已经落幕。',
);
const readOnlyHint = computed(() =>
  sessionStatus.value === 'archived'
    ? '这份会话已被新的进度取代，可以到故事档案里回顾。'
    : '可以到故事档案里回顾这段故事，或开始新的故事。',
);
const messages = computed(() => slot.value?.messages || []);
const pending = computed(() => Boolean(slot.value?.pending));
const failed = computed(() => (!pending.value && slot.value?.failed) || null);
const streamingText = computed(() => (pending.value ? slot.value?.streamingText || '' : ''));
const isStreaming = computed(() => pending.value && streamingText.value.length > 0);
const streamingMessage = computed(() =>
  isStreaming.value
    ? {
        id: '__streaming__',
        role: 'assistant',
        content: streamingText.value,
        createdAt: slot.value?.lastActiveTime || Date.now(),
      }
    : null,
);
const draft = computed(() => slot.value?.draft || '');
const hasReal = computed(() => hasConversation(slot.value));
const hasAny = computed(() => messages.value.length > 0);
const isGreetingOnly = computed(
  () => messages.value.length > 0 && messages.value.every((message) => message.isGreeting),
);
const starters = computed(() => (character.value?.starters || []).filter(Boolean));
const showSuggestions = computed(
  () =>
    !readOnly.value &&
    !pending.value &&
    !failed.value &&
    isGreetingOnly.value &&
    starters.value.length > 0,
);

const sessionId = computed(() => chatStore.sessionIdOf(characterId.value));
const canSave = computed(
  () =>
    chatStore.serverMode &&
    Boolean(sessionId.value) &&
    Boolean(session.value) &&
    !pending.value,
);
const saveDisabledReason = computed(() => {
  if (!chatStore.serverMode) return '当前为本地模式，剧情与云端存档不可用';
  if (pending.value) return '等待回复结束后再保存';
  if (!session.value || !sessionId.value) return '当前没有可保存的会话';
  return '';
});
const canMemory = computed(
  () => chatStore.serverMode && Boolean(sessionId.value) && Boolean(session.value),
);
const memoryDisabledReason = computed(() => {
  if (!chatStore.serverMode) return '当前为本地模式，记忆功能不可用';
  if (!session.value || !sessionId.value) return '还没有可以查看的记忆';
  return '';
});
const memoryExtractDisabledReason = computed(() => {
  if (sessionStatus.value === 'archived') return '这段故事已归档，不能再让 TA 回想。';
  if (sessionStatus.value === 'ended') {
    return '故事已经结束，不能再让 TA 回想；可以进入后日谈继续聊。';
  }
  return '';
});
const defaultSaveName = computed(() =>
  buildDefaultSaveName({
    characterName: character.value?.name || '',
    chapterTitle: session.value?.currentChapter?.title || '',
    endingTitle: session.value?.ending?.title || '',
    ended: sessionStatus.value === 'ended',
  }),
);
const saveMessageCount = computed(() => messages.value.length);
const warningText = computed(() => chatStore.storageWarning || chatStore.serverWarning);

/* ---------------- 剧情引擎 ---------------- */

const storyEntry = computed(() => storyStore.entryOf(sessionId.value));
const storyLog = computed(() =>
  chatStore.serverMode && storyEntry.value ? storyEntry.value.log || [] : [],
);
const timeline = computed(() => mergeStoryCardsIntoMessages(messages.value, storyLog.value));
const endingOverlay = computed(() => {
  if (sessionStatus.value !== 'ended') return null;
  const entryEnding = storyEntry.value?.ending;
  if (entryEnding?.id) return entryEnding;
  const sessionEnding = session.value?.ending;
  return sessionEnding?.id ? sessionEnding : null;
});
const endingAffinity = computed(() => {
  const raw = storyEntry.value?.state?.affinity ?? session.value?.story?.affinity;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.trunc(value))) : 0;
});
const endingQuestCount = computed(() => {
  const entry = storyEntry.value;
  if (entry?.completedQuests?.length) return entry.completedQuests.length;
  if (entry?.state?.completedQuestIds?.length) return entry.state.completedQuestIds.length;
  const ids = session.value?.story?.completedQuestIds;
  return Array.isArray(ids) ? ids.length : 0;
});
const endingDisplayError = computed(() => {
  if (endingError.value) return endingError.value;
  const entry = storyEntry.value;
  if (entry?.error && !entry.ending?.epilogue) return entry.error;
  return '';
});
const endingLoadDialogSave = computed(() => {
  const save = endingLoadDialog.value.save;
  if (!save) return null;
  return {
    name: save.name,
    characterName: character.value?.name || '',
    chapterTitle: chapterTitleOf(save.characterId || characterId.value, save.chapterId),
    messageCount: save.messageCount,
    createdAt: save.createdAt,
  };
});
const endingLoadHasActive = computed(() => sessionStatus.value === 'active');

const chapter = computed(() => {
  const index = characterStore.list.findIndex((item) => item.id === characterId.value);
  return String((index >= 0 ? index : 0) + 1).padStart(2, '0');
});

const showError = computed(
  () => !characterStore.loaded && !characterStore.loading && Boolean(characterStore.error),
);

const statusText = computed(() => {
  if (pending.value) return isStreaming.value ? '正在回应…' : '正在组织语言…';
  if (failed.value) return failed.value.stopped ? '已停止生成' : '上一条回应未送达';
  if (sessionStatus.value === 'archived') return '这段故事已归档';
  if (sessionStatus.value === 'ended') return '这段故事已经落幕';
  if (hasReal.value) return '正在倾听你的每一句话';
  return '等待你的第一句话';
});

const dialogContent = computed(() => {
  const name = character.value?.name || '';
  if (dialog.value.type === 'clear') {
    return {
      title: `清空与${name}的全部记录？`,
      message: `这会移除你和${name}之间的所有对话，包括最初的问候，且无法恢复。其他角色的记录不会受影响。`,
      confirmLabel: '清空记录',
      danger: true,
    };
  }
  if (dialog.value.type === 'new') {
    return {
      title: `与${name}重新开始？`,
      message: `当前这段对话会结束，${name}会回到最初与你打招呼的样子。其他角色的记录不会受影响。`,
      confirmLabel: '重新开始',
      danger: false,
    };
  }
  return { title: '', message: '', confirmLabel: '确认', danger: false };
});

/* ---------------- 滚动控制 ---------------- */

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// 所有滚动请求都经过同一个 rAF 调度器：同一帧内最多执行一次滚动
let scrollFrameId = null;
let scrollFrameCancel = null;
let queuedScroll = null;
let unmounted = false;
// 平滑滚动期间忽略中间位置的 scroll 事件，避免误判为用户向上滚动
let programmaticScroll = false;
let lastScrollTop = 0;

function cancelScheduledScroll() {
  if (scrollFrameId === null) {
    queuedScroll = null;
    return;
  }
  const cancel = scrollFrameCancel;
  scrollFrameId = null;
  scrollFrameCancel = null;
  queuedScroll = null;
  try {
    cancel?.();
  } catch {
    // 取消已执行或已失效的帧时忽略异常
  }
}

function performScroll(smooth) {
  if (unmounted) return;
  const el = scrollEl.value;
  if (!el) return;
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
  // 已经在底部时无需平滑动画，直接定位并结束程序化滚动状态
  const behavior = smooth && distance > 2 && !prefersReducedMotion() ? 'smooth' : 'auto';
  if (behavior === 'smooth') {
    lastScrollTop = el.scrollTop;
    programmaticScroll = true;
  } else {
    programmaticScroll = false;
  }
  el.scrollTo({ top: el.scrollHeight, behavior });
  if (behavior === 'auto') {
    stickToBottom.value = true;
    showScrollButton.value = false;
    lastScrollTop = el.scrollTop;
  }
}

function scheduleScroll({ smooth = false } = {}) {
  if (unmounted) return;
  if (queuedScroll) {
    // 同帧内既有平滑滚动又有流式 / 收尾的非平滑滚动时，以非平滑为准
    queuedScroll.smooth = queuedScroll.smooth && smooth;
  } else {
    queuedScroll = { smooth };
  }
  if (scrollFrameId !== null) return;
  const hasRaf =
    typeof globalThis.requestAnimationFrame === 'function' &&
    typeof globalThis.cancelAnimationFrame === 'function';
  const raf = hasRaf
    ? globalThis.requestAnimationFrame.bind(globalThis)
    : (callback) => setTimeout(callback, 16);
  const caf = hasRaf ? globalThis.cancelAnimationFrame.bind(globalThis) : clearTimeout;
  const id = raf(() => {
    scrollFrameId = null;
    scrollFrameCancel = null;
    const request = queuedScroll;
    queuedScroll = null;
    if (!request || !stickToBottom.value) return;
    performScroll(request.smooth);
  });
  scrollFrameId = id;
  scrollFrameCancel = () => caf(id);
}

function onScroll() {
  const el = scrollEl.value;
  if (!el) return;
  const top = el.scrollTop;
  const distance = el.scrollHeight - top - el.clientHeight;
  if (programmaticScroll) {
    // 平滑滚动到底部期间 scrollTop 只会增大；若减小说明用户主动向上滚动，立即交还给用户
    if (top < lastScrollTop - 1) {
      programmaticScroll = false;
    } else if (distance <= 2) {
      programmaticScroll = false;
    } else {
      lastScrollTop = top;
      return;
    }
  }
  lastScrollTop = top;
  stickToBottom.value = distance < 80;
  showScrollButton.value = distance > 160;
}

function jumpToBottom() {
  stickToBottom.value = true;
  showScrollButton.value = false;
  scheduleScroll({ smooth: true });
}

/* ---------------- 数据加载 ---------------- */

let restoringSession = false;

/**
 * 返回结局 / 读档后带 ?session= 回到对话页时，读取该会话并加载到当前角色槽位，
 * 让已结束的会话重新展示结局画面；完成后去掉 query，避免刷新重复加载。
 */
async function restoreEndedSessionFromQuery() {
  const requested = typeof route.query.session === 'string' ? route.query.session.trim() : '';
  if (!requested || restoringSession || unmounted) return;
  const cid = characterId.value;
  if (!cid) return;
  restoringSession = true;
  try {
    const restored = await getSession(requested);
    if (unmounted) return;
    if (
      restored &&
      typeof restored === 'object' &&
      typeof restored.id === 'string' &&
      restored.id &&
      (!restored.characterId || restored.characterId === cid)
    ) {
      chatStore.loadSession(restored);
      await nextTick();
      if (!unmounted && stickToBottom.value) scheduleScroll({ smooth: false });
    }
  } catch (error) {
    if (!unmounted) {
      toast.error(toApiError(error).message || '读取会话失败，请稍后再试。');
    }
  } finally {
    restoringSession = false;
    if (!unmounted && route.query.session) {
      try {
        await router.replace({ name: 'chat', params: { characterId: cid } });
      } catch {
        // 去掉 query 失败不影响当前展示
      }
    }
  }
}

function connectServerInBackground() {
  // 服务端连接在后台进行，不阻塞首屏；连接完成后恢复目标会话并滚到底部
  Promise.resolve(chatStore.initServer())
    .then(async (ok) => {
      if (!ok || unmounted) return;
      if (typeof route.query.session === 'string' && route.query.session) {
        await restoreEndedSessionFromQuery();
      }
      if (unmounted || !stickToBottom.value) return;
      nextTick(() => {
        if (!unmounted && stickToBottom.value) scheduleScroll({ smooth: false });
      });
    })
    .catch(() => {
      // initServer 内部已处理错误并回退本地模式
    });
}

async function init() {
  await characterStore.load();
  if (!characterStore.loaded) return;
  chatStore.hydrate(characterStore.list);
  if (!character.value) {
    router.replace({ name: 'select' });
    return;
  }
  await nextTick();
  stickToBottom.value = true;
  showScrollButton.value = false;
  scheduleScroll({ smooth: false });
  connectServerInBackground();
}

async function retryLoad() {
  await characterStore.load({ force: true });
  if (!characterStore.loaded) return;
  chatStore.hydrate(characterStore.list);
  if (!character.value) {
    router.replace({ name: 'select' });
    return;
  }
  await nextTick();
  stickToBottom.value = true;
  showScrollButton.value = false;
  scheduleScroll({ smooth: false });
  connectServerInBackground();
}

/* ---------------- 交互 ---------------- */

async function onSend(text) {
  const id = characterId.value;
  const current = slot.value;
  if (!id || !current || current.pending || readOnly.value) return;
  if (typeof text !== 'string' || !text.trim()) return;
  stickToBottom.value = true;
  await chatStore.send(id, text);
  composerRef.value?.focus();
}

function onDraft(text) {
  if (!characterId.value) return;
  chatStore.setDraft(characterId.value, text);
}

async function onRetry() {
  const id = characterId.value;
  if (!id || pending.value || readOnly.value || !slot.value?.failed) return;
  stickToBottom.value = true;
  await chatStore.retry(id);
  composerRef.value?.focus();
}

function onStop() {
  const id = characterId.value;
  if (!id || !pending.value) return;
  chatStore.stop(id);
}

function onSelect(id) {
  if (!id || id === characterId.value) return;
  router.push({ name: 'chat', params: { characterId: id } });
}

function goBack() {
  router.push({ name: 'select' });
}

function onArchive() {
  router.push({ name: 'archive' });
}

function openDialog(type) {
  if (!character.value || pending.value || dialogBusy.value) return;
  if (type === 'clear' && !hasAny.value) return;
  if (type === 'new' && !hasReal.value) return;
  dialog.value = { open: true, type };
}

function closeDialog() {
  if (dialogBusy.value) return;
  dialog.value = { open: false, type: '' };
}

async function confirmDialog() {
  const type = dialog.value.type;
  const id = characterId.value;
  if (!type || !id || pending.value || dialogBusy.value) return;
  dialogBusy.value = true;
  try {
    let ok;
    if (type === 'clear') ok = await chatStore.clear(id);
    else if (type === 'new') ok = await chatStore.startNew(id);
    if (ok === false) {
      toast.error(chatStore.serverWarning || '操作没有成功，请稍后再试。');
      return;
    }
    closeDialog();
    stickToBottom.value = true;
    await nextTick();
    scheduleScroll({ smooth: false });
    composerRef.value?.focus();
  } catch (error) {
    toast.error(toApiError(error).message);
  } finally {
    dialogBusy.value = false;
  }
}

function openSave() {
  if (!canSave.value) return;
  saveError.value = '';
  saveOpen.value = true;
}

function closeSave() {
  if (saveBusy.value) return;
  saveOpen.value = false;
  saveError.value = '';
}

function openMemory() {
  if (!canMemory.value) return;
  memoryOpen.value = true;
}

function closeMemory() {
  memoryOpen.value = false;
}

async function submitSave({ name, note }) {
  const id = characterId.value;
  if (!id || saveBusy.value) return;
  saveBusy.value = true;
  saveError.value = '';
  try {
    const summary = await chatStore.saveCurrent(id, name, note);
    toast.success(`已保存「${summary?.name || name}」`);
    saveOpen.value = false;
  } catch (error) {
    saveError.value = toApiError(error).message;
  } finally {
    saveBusy.value = false;
  }
}

/* ---------------- 结局与章节提示 ---------------- */

function clearChapterBanner() {
  if (chapterBannerTimer !== null) {
    clearTimeout(chapterBannerTimer);
    chapterBannerTimer = null;
  }
  chapterBanner.value = null;
}

function showChapterBanner(title, summary = '') {
  if (!title) return;
  clearChapterBanner();
  chapterBanner.value = { title, summary };
  chapterBannerTimer = setTimeout(() => {
    chapterBannerTimer = null;
    chapterBanner.value = null;
  }, 2000);
}

function resetEndingUi() {
  endingBusy.value = '';
  endingError.value = '';
  epilogueRequested.value = '';
  savePickerOpen.value = false;
  endingLoadDialog.value = { open: false, save: null };
  endingLoadBusy.value = false;
  endingLoadError.value = '';
  clearChapterBanner();
}

function resetLoadDialogState() {
  endingBusy.value = '';
  endingError.value = '';
  savePickerOpen.value = false;
  endingLoadDialog.value = { open: false, save: null };
  endingLoadBusy.value = false;
  endingLoadError.value = '';
}

async function onEndingAfterstory() {
  const sid = sessionId.value;
  if (!sid || endingBusy.value) return;
  endingBusy.value = 'afterstory';
  endingError.value = '';
  try {
    const afterstoryId = await afterstoryStore.enter(sid);
    const routeReady = typeof router.hasRoute === 'function' && router.hasRoute('afterstory');
    if (!afterstoryId || !routeReady) {
      endingError.value = '后日谈暂未开启，敬请期待。';
      toast.info('后日谈暂未开启');
      return;
    }
    await router.push({ name: 'afterstory', params: { afterstoryId } });
  } catch (error) {
    const apiError = toApiError(error);
    if (apiError.code === 'AFTERSTORY_UNAVAILABLE') {
      endingError.value = apiError.message || '该结局暂时无法进入后日谈。';
    } else if (apiError.code === 'SESSION_NOT_ENDED') {
      endingError.value = apiError.message || '只有已经结束的故事才能进入后日谈。';
    } else if (apiError.code === 'SESSION_BUSY') {
      endingError.value = apiError.message || '上一次的后日谈还在生成回复，请稍后再试。';
    } else if (
      apiError.status === 404 ||
      apiError.status === 405 ||
      apiError.status === 501 ||
      apiError.code === 'AFTERSTORY_DISABLED' ||
      apiError.code === 'AFTERSTORY_NOT_FOUND' ||
      apiError.code === 'NOT_FOUND'
    ) {
      endingError.value = '后日谈暂未开启，敬请期待。';
      toast.info('后日谈暂未开启');
    } else {
      endingError.value = apiError.message || '后日谈开启失败，请稍后再试。';
    }
  } finally {
    endingBusy.value = '';
  }
}

function onEndingReview() {
  if (!sessionId.value) return;
  router.push({ name: 'archive-session', params: { id: sessionId.value } });
}

function openEndingLoad() {
  if (endingBusy.value) return;
  endingError.value = '';
  endingLoadError.value = '';
  savePickerOpen.value = true;
}

function closeEndingLoadPicker() {
  if (endingLoadBusy.value) return;
  savePickerOpen.value = false;
}

function onEndingSaveSelected(save) {
  if (!save) return;
  savePickerOpen.value = false;
  endingLoadError.value = '';
  endingLoadDialog.value = { open: true, save };
}

function closeEndingLoadDialog() {
  if (endingLoadBusy.value) return;
  endingLoadDialog.value = { open: false, save: null };
  endingLoadError.value = '';
}

async function confirmEndingLoad(mode) {
  const save = endingLoadDialog.value.save;
  if (!save || endingLoadBusy.value) return;
  endingLoadBusy.value = true;
  endingLoadError.value = '';
  try {
    const result = await archiveStore.loadSave(save.id, mode);
    const loaded = result?.session || null;
    const name = loaded?.character?.name || character.value?.name || '';
    toast.success(`已读取「${save.name || '存档'}」${name ? ` · ${name}` : ''}`);
    endingLoadDialog.value = { open: false, save: null };
    savePickerOpen.value = false;
    endingError.value = '';
    stickToBottom.value = true;
    await nextTick();
    scheduleScroll({ smooth: false });
  } catch (error) {
    endingLoadError.value = toApiError(error).message || '读取存档失败，请稍后再试。';
  } finally {
    endingLoadBusy.value = false;
  }
}

async function onEndingNewStory() {
  const id = characterId.value;
  if (!id || endingBusy.value) return;
  endingBusy.value = 'new-story';
  endingError.value = '';
  try {
    const ok = await chatStore.startNew(id);
    if (ok === false) {
      endingError.value = chatStore.serverWarning || '开启新故事失败，请稍后再试。';
      toast.error(endingError.value);
      return;
    }
    endingError.value = '';
    stickToBottom.value = true;
    await nextTick();
    scheduleScroll({ smooth: false });
    composerRef.value?.focus();
  } catch (error) {
    endingError.value = toApiError(error).message || '开启新故事失败，请稍后再试。';
  } finally {
    endingBusy.value = '';
  }
}

/* ---------------- 监听 ---------------- */

watch(
  character,
  (next) => {
    if (!next) return;
    document.title = `${next.name} · ${SITE_TITLE}`;
    dialog.value = { open: false, type: '' };
    saveOpen.value = false;
    saveError.value = '';
    memoryOpen.value = false;
    resetEndingUi();
    // 切换角色时先刷新旧角色缓冲并取消上一角色的待执行滚动
    chatStore.flushStreaming();
    cancelScheduledScroll();
    programmaticScroll = false;
    stickToBottom.value = true;
    showScrollButton.value = false;
    nextTick(() => {
      if (stickToBottom.value) scheduleScroll({ smooth: false });
    });
  },
  { immediate: true },
);

watch([() => characterStore.loaded, characterId], () => {
  if (characterStore.loaded && !character.value) {
    router.replace({ name: 'select' });
  }
});

watch(
  () => messages.value.length,
  (len, prevLen) => {
    if (len <= prevLen) return;
    const last = messages.value[len - 1];
    if (last && last.role === 'user') stickToBottom.value = true;
    if (!stickToBottom.value) return;
    // 用户消息使用平滑滚动；模型回复 / 停止后的收尾消息直接定位到底部
    const smooth = last?.role === 'user';
    nextTick(() => {
      if (stickToBottom.value) scheduleScroll({ smooth });
    });
  },
);

watch([pending, () => Boolean(failed.value)], ([isPending], [wasPending]) => {
  if (!stickToBottom.value) return;
  const settled = Boolean(wasPending) && !isPending;
  // 生成结束、失败或停止后做最终定位，不使用平滑滚动以免追不上收尾布局
  nextTick(() => {
    if (stickToBottom.value) scheduleScroll({ smooth: !settled });
  });
});

watch(
  () => streamingText.value.length,
  () => {
    if (stickToBottom.value) scheduleScroll({ smooth: false });
  },
);

watch(sessionId, () => {
  resetLoadDialogState();
});

// 章节推进：仅当同一会话内章节发生变化时短暂展示横幅（初次载入 / 切换会话不展示）
watch(
  () => [sessionId.value, storyEntry.value?.state?.chapterId || ''],
  (next, prev) => {
    const sid = next?.[0] || '';
    const chapterId = next?.[1] || '';
    const prevSid = prev?.[0] || '';
    const prevChapterId = prev?.[1] || '';
    if (!sid) {
      clearChapterBanner();
      return;
    }
    if (sid !== prevSid || !prevChapterId) return;
    if (chapterId && chapterId !== prevChapterId) {
      const chapter = storyEntry.value?.chapter;
      showChapterBanner(
        chapter?.title || chapterTitleOf(characterId.value, chapterId),
        chapter?.summary || '',
      );
    }
  },
  { immediate: true },
);

// 结局已达成但装饰会话尚未携带 epilogue 时，补拉一次完整剧情状态
watch(
  () => {
    const ending = endingOverlay.value;
    if (!chatStore.serverMode || !sessionId.value || !ending?.id || ending.epilogue) return '';
    return `${sessionId.value}:${ending.id}`;
  },
  (key) => {
    if (!key || epilogueRequested.value === key) return;
    epilogueRequested.value = key;
    storyStore.fetchStory(sessionId.value, { characterId: characterId.value });
  },
  { immediate: true },
);

onMounted(() => {
  chatStore.resumeStreaming();
  init();
});

onUnmounted(() => {
  unmounted = true;
  clearChapterBanner();
  cancelScheduledScroll();
  programmaticScroll = false;
  // 卸载时暂停显示队列并清理定时器；未展示内容保留在队列中，重新挂载或 done 时继续处理
  chatStore.suspendStreaming();
});
</script>

<template>
  <div class="chat-page" :style="themeVars">
    <AmbientBackdrop :theme="theme" />

    <!-- 加载中 -->
    <div v-if="!character && !showError && !characterStore.loaded" class="chat-state">
      <div class="state-card" role="status" aria-live="polite">
        <span class="state-spinner" aria-hidden="true"></span>
        <p class="state-title">正在翻开故事…</p>
        <p class="state-text">正在寻找属于你的同行者。</p>
      </div>
    </div>

    <!-- 加载失败 -->
    <div v-else-if="showError" class="chat-state">
      <div class="state-card" role="alert">
        <span class="state-icon" aria-hidden="true">
          <AppIcon name="alert" :size="22" />
        </span>
        <p class="state-title">故事暂时打不开</p>
        <p class="state-text">{{ characterStore.error }}</p>
        <div class="state-actions">
          <button type="button" class="state-btn state-btn--primary" @click="retryLoad">
            <AppIcon name="retry" :size="15" />
            <span>重新加载</span>
          </button>
          <button type="button" class="state-btn" @click="goBack">
            <AppIcon name="back" :size="15" />
            <span>返回选角</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 角色不存在：等待跳转回选角 -->
    <div v-else-if="!character" class="chat-state">
      <div class="state-card" role="status" aria-live="polite">
        <p class="state-title">正在返回选角…</p>
      </div>
    </div>

    <!-- 对话界面 -->
    <div v-else class="chat-page__inner">
      <CharacterNav
        :characters="characterStore.list"
        :active-id="characterId"
        :conversations="chatStore.conversations"
        :memory-disabled="!canMemory"
        :memory-title="memoryDisabledReason || 'TA 记得的你'"
        @select="onSelect"
        @back="goBack"
        @archive="onArchive"
        @memory="openMemory"
      />

      <main class="chat-main" :class="{ 'is-stage-collapsed': stageCollapsed }">
        <CharacterStage v-if="!stageCollapsed" :character="character" :chapter="chapter" />

        <section class="dialogue" :aria-label="`与${character.name}的对话`">
          <header class="dialogue__head">
            <div class="dialogue__who">
              <span
                class="dialogue__status"
                :class="{ 'is-pending': pending, 'is-failed': Boolean(failed) }"
                aria-hidden="true"
              ></span>
              <div class="dialogue__names">
                <h2 class="dialogue__name">
                  <span class="dialogue__realname">{{ character.name }}</span>
                  <span class="dialogue__identity">{{ character.identity }}</span>
                </h2>
                <p class="dialogue__sub" aria-live="polite">{{ statusText }}</p>
              </div>
            </div>
            <div class="dialogue__head-right">
              <p class="dialogue__hint" aria-hidden="true">
                <kbd>Enter</kbd> 发送 <span>·</span> <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行
              </p>
              <div class="dialogue__tools">
                <button
                  type="button"
                  class="head-btn head-btn--toggle"
                  :aria-expanded="!stageCollapsed"
                  :aria-label="stageCollapsed ? '展开角色面板' : '收起角色面板'"
                  :title="stageCollapsed ? '展开角色面板' : '收起角色面板'"
                  @click="toggleStage"
                >
                  <AppIcon :name="stageCollapsed ? 'chevron-right' : 'chevron-left'" :size="14" />
                  <span>{{ stageCollapsed ? '展开角色' : '收起角色' }}</span>
                </button>
                <button
                  type="button"
                  class="head-btn head-btn--accent"
                  :disabled="!canSave"
                  aria-label="存档"
                  :title="canSave ? '把当前故事保存为手动存档' : saveDisabledReason"
                  @click="openSave"
                >
                  <AppIcon name="save" :size="14" />
                  <span>存档</span>
                </button>
                <button
                  type="button"
                  class="head-btn"
                  :disabled="pending || dialogBusy || !hasReal"
                  aria-label="新对话"
                  :title="hasReal ? '结束当前篇章，回到最初的问候' : '当前已经是新对话'"
                  @click="openDialog('new')"
                >
                  <AppIcon name="plus" :size="14" />
                  <span>新对话</span>
                </button>
                <button
                  type="button"
                  class="head-btn head-btn--danger"
                  :disabled="pending || dialogBusy || !hasAny"
                  aria-label="清空记录"
                  :title="hasAny ? '清空与该角色的全部记录' : '暂无可清空的记录'"
                  @click="openDialog('clear')"
                >
                  <AppIcon name="trash" :size="14" />
                  <span>清空记录</span>
                </button>
              </div>
            </div>
          </header>

          <p v-if="warningText" class="dialogue__warning" role="status">
            <AppIcon name="alert" :size="14" />
            <span>{{ warningText }}</span>
          </p>

          <StoryPanel
            v-if="chatStore.serverMode && storyEntry"
            :story="storyEntry"
            :character-id="characterId"
            :frozen="readOnly"
          />

          <Transition name="chapter-banner">
            <div v-if="chapterBanner" class="chapter-banner" role="status" aria-live="polite">
              <span class="chapter-banner__eyebrow">章节推进</span>
              <p class="chapter-banner__title">{{ chapterBanner.title }}</p>
            </div>
          </Transition>

          <div class="dialogue__body">
            <div ref="scrollEl" class="dialogue__scroll" @scroll.passive="onScroll">
              <div class="dialogue__messages" role="log" aria-live="polite" aria-relevant="additions text">
                <!-- 已清空：安静的空白 -->
                <div v-if="messages.length === 0" class="empty">
                  <span class="empty__icon" aria-hidden="true">
                    <AppIcon name="sparkles" :size="22" />
                  </span>
                  <h3 class="empty__title">这里暂时很安静</h3>
                  <p class="empty__text">
                    与{{ character.name }}的记录已经清空。想重新开始的话，先打个招呼吧。
                  </p>
                  <ul v-if="starters.length" class="starters" aria-label="开场话题">
                    <li v-for="starter in starters" :key="starter">
                      <button type="button" class="starter" :disabled="pending" @click="onSend(starter)">
                        {{ starter }}
                      </button>
                    </li>
                  </ul>
                </div>

                <template v-else>
                  <template v-for="item in timeline" :key="item.key">
                    <MessageBubble
                      v-if="item.kind === 'message'"
                      :message="item.message"
                      :character="character"
                    />
                    <StoryCard v-else :card="item.card" />
                  </template>

                  <MessageBubble
                    v-if="streamingMessage"
                    :key="streamingMessage.id"
                    :message="streamingMessage"
                    :character="character"
                    streaming
                  />

                  <TypingIndicator v-if="pending && !isStreaming" :character="character" />

                  <div v-if="failed" class="fail" role="alert">
                    <span class="fail__icon" aria-hidden="true">
                      <AppIcon name="alert" :size="16" />
                    </span>
                    <div class="fail__body">
                      <p class="fail__title">{{ failed.stopped ? '已停止生成' : '回应没能送达' }}</p>
                      <p class="fail__text">{{ failed.error }}</p>
                    </div>
                    <button
                      v-if="failed.retryable"
                      type="button"
                      class="fail__retry"
                      :disabled="pending"
                      @click="onRetry"
                    >
                      <AppIcon name="retry" :size="14" />
                      <span>重试</span>
                    </button>
                  </div>

                  <div v-if="showSuggestions" class="suggest">
                    <span class="suggest__label">不知道说什么？试试：</span>
                    <ul class="starters" aria-label="推荐话题">
                      <li v-for="starter in starters" :key="starter">
                        <button
                          type="button"
                          class="starter"
                          :disabled="pending"
                          @click="onSend(starter)"
                        >
                          {{ starter }}
                        </button>
                      </li>
                    </ul>
                  </div>
                </template>
              </div>
            </div>

            <Transition name="fade">
              <button
                v-if="showScrollButton"
                type="button"
                class="scroll-down"
                aria-label="回到最新消息"
                title="回到最新消息"
                @click="jumpToBottom"
              >
                <AppIcon name="arrow-down" :size="16" />
              </button>
            </Transition>
          </div>

          <div v-if="readOnly" class="readonly-bar" role="status">
            <div class="readonly-bar__info">
              <span class="readonly-bar__icon" aria-hidden="true">
                <AppIcon :name="sessionStatus === 'ended' ? 'sparkles' : 'archive'" :size="17" />
              </span>
              <div class="readonly-bar__text">
                <p class="readonly-bar__title">{{ readOnlyTitle }}</p>
                <p class="readonly-bar__hint">{{ readOnlyHint }}</p>
              </div>
            </div>
            <div class="readonly-bar__actions">
              <button type="button" class="state-btn" @click="onArchive">
                <AppIcon name="archive" :size="15" />
                <span>故事档案</span>
              </button>
              <button
                type="button"
                class="state-btn state-btn--primary"
                :disabled="dialogBusy || !hasReal"
                @click="openDialog('new')"
              >
                <AppIcon name="plus" :size="15" />
                <span>开始新故事</span>
              </button>
            </div>
          </div>
          <ChatComposer
            v-else
            ref="composerRef"
            :character="character"
            :draft="draft"
            :pending="pending"
            @update:draft="onDraft"
            @send="onSend"
            @stop="onStop"
          />

          <EndingOverlay
            v-if="endingOverlay && chatStore.serverMode"
            :ending="endingOverlay"
            :character-name="character.name"
            :character-id="characterId"
            :affinity="endingAffinity"
            :completed-quest-count="endingQuestCount"
            :busy="endingBusy"
            :error="endingDisplayError"
            :epilogue-loading="Boolean(storyEntry?.loading)"
            @afterstory="onEndingAfterstory"
            @review="onEndingReview"
            @load-save="openEndingLoad"
            @new-story="onEndingNewStory"
          />
        </section>
      </main>
    </div>

    <ConfirmDialog
      :open="dialog.open"
      :title="dialogContent.title"
      :message="dialogContent.message"
      :confirm-label="dialogContent.confirmLabel"
      :danger="dialogContent.danger"
      :busy="pending || dialogBusy"
      @confirm="confirmDialog"
      @cancel="closeDialog"
    />

    <SaveDialog
      :open="saveOpen"
      :default-name="defaultSaveName"
      :message-count="saveMessageCount"
      :busy="saveBusy"
      :error="saveError"
      @submit="submitSave"
      @cancel="closeSave"
    />

    <MemoryPanel
      :open="memoryOpen"
      :session-id="sessionId"
      :character-name="character?.name || ''"
      :read-only="readOnly"
      :extract-disabled-reason="memoryExtractDisabledReason"
      @close="closeMemory"
    />

    <SavePickerDialog
      :open="savePickerOpen"
      :character-id="characterId"
      :character-name="character?.name || ''"
      @select="onEndingSaveSelected"
      @cancel="closeEndingLoadPicker"
    />

    <LoadSaveDialog
      :open="endingLoadDialog.open"
      :save="endingLoadDialogSave"
      :has-active-session="endingLoadHasActive"
      :busy="endingLoadBusy"
      :error="endingLoadError"
      @confirm="confirmEndingLoad"
      @cancel="closeEndingLoadDialog"
    />
  </div>
</template>

<style scoped>
.chat-page {
  position: relative;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  color: var(--ink);
}

.chat-page__inner {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr);
  gap: 18px;
  width: 100%;
  max-width: 1720px;
  height: 100%;
  margin: 0 auto;
  padding: 18px;
}

.chat-main {
  display: grid;
  grid-template-columns: clamp(240px, 24vw, 340px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
  min-height: 0;
}

.chat-main.is-stage-collapsed {
  grid-template-columns: minmax(0, 1fr);
}

/* ---------------- 对话面板 ---------------- */
.dialogue {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-radius: 28px;
  overflow: hidden;
  background: linear-gradient(180deg, rgba(20, 16, 38, 0.78), rgba(11, 9, 24, 0.72));
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(22px) saturate(1.2);
  -webkit-backdrop-filter: blur(22px) saturate(1.2);
}

.dialogue__head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 22px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}

.dialogue__who {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.dialogue__status {
  position: relative;
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 12px rgba(var(--accent-rgb), 0.9);
}

.dialogue__status.is-pending::after {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: 50%;
  border: 1px solid var(--accent);
  animation: status-ping 1.3s ease-out infinite;
}

.dialogue__status.is-failed {
  background: #ff9d8c;
  box-shadow: 0 0 12px rgba(255, 140, 120, 0.85);
}

.dialogue__names {
  min-width: 0;
}

.dialogue__name {
  display: flex;
  align-items: baseline;
  gap: 9px;
  min-width: 0;
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.06em;
  line-height: 1.3;
  color: #fbf6ff;
  white-space: nowrap;
}

.dialogue__identity {
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.06em;
  color: var(--ink-faint);
  overflow: hidden;
  text-overflow: ellipsis;
}

.dialogue__sub {
  margin-top: 2px;
  font-size: 11.5px;
  letter-spacing: 0.04em;
  color: var(--ink-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dialogue__head-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
  min-width: 0;
}

.dialogue__hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  font-size: 11px;
  letter-spacing: 0.03em;
  color: var(--ink-faint);
  white-space: nowrap;
}

.dialogue__hint kbd {
  font-family: inherit;
  font-size: 10px;
  line-height: 1.4;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.72);
}

.dialogue__tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.head-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(244, 238, 252, 0.82);
  font-size: 11.5px;
  letter-spacing: 0.03em;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease,
    transform 0.2s var(--ease-out);
}

.head-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.13);
  border-color: rgba(255, 255, 255, 0.26);
  color: #fff;
}

.head-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.head-btn:disabled {
  opacity: 0.36;
  cursor: not-allowed;
}

.head-btn--toggle {
  color: var(--accent-strong);
  border-color: rgba(var(--accent-rgb), 0.3);
  background: rgba(var(--accent-rgb), 0.1);
}

.head-btn--toggle:hover:not(:disabled) {
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.18);
  border-color: rgba(var(--accent-rgb), 0.5);
}

.head-btn--danger:hover:not(:disabled) {
  color: #ffd9d3;
  border-color: rgba(255, 150, 138, 0.5);
  background: rgba(120, 34, 30, 0.42);
}

.head-btn--accent {
  color: var(--accent-strong);
  border-color: rgba(var(--accent-rgb), 0.3);
  background: rgba(var(--accent-rgb), 0.1);
}

.head-btn--accent:hover:not(:disabled) {
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.18);
  border-color: rgba(var(--accent-rgb), 0.5);
}

.dialogue__warning {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 22px;
  font-size: 12px;
  line-height: 1.5;
  color: #ffd2c6;
  background: rgba(255, 140, 120, 0.12);
  border-bottom: 1px solid rgba(255, 160, 140, 0.18);
}

.dialogue__body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}

.dialogue__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px 22px 10px;
  scrollbar-width: thin;
}

.dialogue__messages {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  max-width: 920px;
  min-height: 100%;
  margin: 0 auto;
}

/* 滚动到底部按钮 */
.scroll-down {
  position: absolute;
  right: 22px;
  bottom: 14px;
  z-index: 3;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(20, 16, 38, 0.88);
  color: var(--accent-strong);
  box-shadow: 0 10px 24px -10px rgba(0, 0, 0, 0.7);
  cursor: pointer;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  transition:
    transform 0.2s var(--ease-out),
    background 0.2s ease;
}

.scroll-down:hover {
  transform: translateY(-2px);
  background: rgba(34, 27, 60, 0.94);
}

.fade-enter-active,
.fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

/* ---------------- 空状态 / 推荐话题 ---------------- */
.empty {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  max-width: 540px;
  padding: 20px 8px;
}

.empty__icon {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.12);
  border: 1px solid rgba(var(--accent-rgb), 0.3);
  box-shadow: 0 0 34px -8px rgba(var(--accent-rgb), 0.5);
}

.empty__title {
  margin-top: 14px;
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: #fbf6ff;
}

.empty__text {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--ink-soft);
}

.starters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.empty .starters {
  margin-top: 18px;
  justify-content: center;
}

.starter {
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(var(--accent-rgb), 0.32);
  background: rgba(var(--accent-rgb), 0.1);
  color: var(--accent-strong);
  font-size: 12.5px;
  letter-spacing: 0.02em;
  line-height: 1.4;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s var(--ease-out);
}

.starter:hover:not(:disabled) {
  background: rgba(var(--accent-rgb), 0.2);
  border-color: rgba(var(--accent-rgb), 0.55);
  transform: translateY(-1px);
}

.starter:active:not(:disabled) {
  transform: scale(0.97);
}

.starter:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.suggest {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding-left: 50px;
}

.suggest__label {
  font-size: 11.5px;
  letter-spacing: 0.04em;
  color: var(--ink-faint);
}

/* ---------------- 失败重试 ---------------- */
.fail {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-left: 50px;
  padding: 12px 14px;
  border-radius: 18px;
  background: rgba(255, 130, 110, 0.1);
  border: 1px solid rgba(255, 150, 130, 0.26);
  animation: fail-in 0.3s var(--ease-out) both;
}

.fail__icon {
  flex: none;
  margin-top: 1px;
  color: #ffb3a3;
}

.fail__body {
  flex: 1;
  min-width: 0;
}

.fail__title {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #ffd9cf;
}

.fail__text {
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.65;
  color: rgba(255, 228, 220, 0.82);
  overflow-wrap: anywhere;
}

.fail__retry {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 13px;
  border-radius: 999px;
  border: 1px solid rgba(255, 180, 165, 0.45);
  background: rgba(255, 170, 150, 0.16);
  color: #ffe3da;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition:
    background 0.2s ease,
    transform 0.2s var(--ease-out);
}

.fail__retry:hover:not(:disabled) {
  background: rgba(255, 170, 150, 0.28);
  transform: translateY(-1px);
}

.fail__retry:active:not(:disabled) {
  transform: scale(0.96);
}

.fail__retry:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@keyframes fail-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes status-ping {
  0% {
    transform: scale(0.7);
    opacity: 0.9;
  }
  100% {
    transform: scale(1.9);
    opacity: 0;
  }
}

/* ---------------- 加载 / 错误状态 ---------------- */
.chat-state {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 24px;
}

.state-card {
  width: min(420px, 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 34px 28px;
  border-radius: 28px;
  background: rgba(22, 18, 42, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
}

.state-spinner {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 2.5px solid rgba(255, 255, 255, 0.14);
  border-top-color: var(--accent);
  animation: state-spin 0.9s linear infinite;
}

.state-icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  color: #ffcfc2;
  background: rgba(255, 150, 130, 0.14);
  border: 1px solid rgba(255, 170, 150, 0.3);
}

.state-title {
  margin-top: 16px;
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: #fbf6ff;
}

.state-text {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-soft);
}

.state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 20px;
}

.state-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 40px;
  padding: 0 18px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.07);
  color: #f4eefc;
  font-size: 13px;
  letter-spacing: 0.05em;
  cursor: pointer;
  transition:
    transform 0.2s var(--ease-out),
    background 0.2s ease;
}

.state-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  background: rgba(255, 255, 255, 0.12);
}

.state-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* ---------------- 只读状态（已结束 / 已归档） ---------------- */
.readonly-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding: 14px 22px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(10, 8, 20, 0.28);
}

.readonly-bar__info {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.readonly-bar__icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.12);
  border: 1px solid rgba(var(--accent-rgb), 0.3);
}

.readonly-bar__text {
  min-width: 0;
}

.readonly-bar__title {
  font-family: var(--font-serif);
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: #fbf6ff;
}

.readonly-bar__hint {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-faint);
}

.readonly-bar__actions {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.readonly-bar__actions .state-btn {
  height: 36px;
  padding: 0 15px;
  font-size: 12.5px;
}

.state-btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #d9c9ff, #a48ff0);
  color: #1c1533;
  font-weight: 600;
  box-shadow: 0 12px 28px -12px rgba(140, 120, 230, 0.7);
}

.state-btn--primary:hover {
  background: linear-gradient(135deg, #e2d5ff, #b09df5);
}

@keyframes state-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---------------- 章节推进横幅 ---------------- */
.chapter-banner {
  position: absolute;
  top: 64px;
  left: 50%;
  z-index: 11;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  max-width: min(78%, 380px);
  padding: 10px 24px 11px;
  border-radius: 16px;
  text-align: center;
  background: linear-gradient(160deg, rgba(38, 30, 68, 0.94), rgba(18, 14, 36, 0.94));
  border: 1px solid rgba(var(--accent-rgb), 0.42);
  box-shadow:
    0 18px 42px -18px rgba(0, 0, 0, 0.8),
    0 0 26px -12px rgba(var(--accent-rgb), 0.7);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  pointer-events: none;
}

.chapter-banner__eyebrow {
  font-size: 10px;
  letter-spacing: 0.22em;
  color: var(--accent-strong);
  text-transform: uppercase;
}

.chapter-banner__title {
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.1em;
  line-height: 1.4;
  color: #fbf6ff;
  overflow-wrap: anywhere;
}

.chapter-banner-enter-active,
.chapter-banner-leave-active {
  transition:
    opacity 0.4s ease,
    transform 0.4s var(--ease-out);
}

.chapter-banner-enter-from,
.chapter-banner-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(-10px);
}

/* ---------------- 响应式 ---------------- */
@media (max-width: 1180px) {
  .chat-page__inner {
    grid-template-columns: 244px minmax(0, 1fr);
    gap: 14px;
    padding: 14px;
  }

  .chat-main {
    gap: 12px;
  }
}

@media (max-width: 1440px) {
  .dialogue__hint {
    display: none;
  }
}

@media (max-width: 720px) {
  .chat-main {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .dialogue {
    flex: 1 1 auto;
  }
}

@media (max-width: 560px) {
  .head-btn {
    width: 30px;
    padding: 0;
  }

  .head-btn span {
    display: none;
  }

  .dialogue__head-right {
    gap: 8px;
  }
}

@media (max-width: 960px) {
  .chat-page__inner {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 8px;
    max-width: 780px;
    padding: 8px 10px max(8px, env(safe-area-inset-bottom));
  }

  .chat-main {
    gap: 8px;
  }

  .dialogue {
    border-radius: 22px;
  }

  .dialogue__head {
    padding: 9px 14px 8px;
  }

  .dialogue__name {
    font-size: 15px;
    gap: 7px;
  }

  .dialogue__identity {
    display: none;
  }

  .dialogue__warning {
    padding: 7px 14px;
    font-size: 11.5px;
  }

  .readonly-bar {
    padding: 12px 14px;
    gap: 10px;
  }

  .readonly-bar__actions .state-btn {
    height: 34px;
    padding: 0 13px;
  }

  .dialogue__scroll {
    padding: 14px 12px 8px;
  }

  .dialogue__messages {
    gap: 14px;
  }

  .suggest {
    padding-left: 42px;
  }

  .fail {
    margin-left: 0;
    flex-wrap: wrap;
  }

  .scroll-down {
    right: 14px;
    bottom: 10px;
    width: 36px;
    height: 36px;
  }
}

@media (max-width: 420px) {
  .chat-page__inner {
    padding-left: 8px;
    padding-right: 8px;
  }

  .dialogue__head {
    padding: 8px 12px 7px;
  }

  .starter {
    padding: 7px 12px;
    font-size: 12px;
  }

  .fail__retry {
    margin-left: 26px;
  }
}

@media (max-width: 960px) {
  .chapter-banner {
    top: 54px;
    padding: 8px 18px 9px;
  }

  .chapter-banner__title {
    font-size: 15px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .chapter-banner-enter-active,
  .chapter-banner-leave-active {
    transition: none;
  }
}
</style>
