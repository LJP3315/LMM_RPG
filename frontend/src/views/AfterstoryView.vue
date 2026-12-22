<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import AmbientBackdrop from '@/components/AmbientBackdrop.vue';
import AppIcon from '@/components/AppIcon.vue';
import ChatComposer from '@/components/ChatComposer.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import MemoryPanel from '@/components/MemoryPanel.vue';
import MessageBubble from '@/components/MessageBubble.vue';
import TypingIndicator from '@/components/TypingIndicator.vue';
import { toApiError } from '@/api/http';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { PLACEHOLDER_AVATAR, SITE_TITLE } from '@/config/constants';
import { affinityBandOf, endingTitleOf } from '@/config/story';
import {
  clearAfterstoryClue,
  readAfterstoryClue,
  resolveAfterstoryFallback,
  useAfterstoryStore,
} from '@/stores/afterstory';
import { useToastStore } from '@/stores/toast';
import { applyAvatarFallback, resolveChatAvatar } from '@/utils/avatar';

const route = useRoute();
const router = useRouter();
const store = useAfterstoryStore();
const toast = useToastStore();

/* ---------------- 角色与冻结状态 ---------------- */

const theme = computed(() => getCharacterTheme(store.characterId || 'default'));
const themeVars = computed(() => themeToCssVars(theme.value));

const character = computed(() => {
  const raw = store.character && typeof store.character === 'object' ? store.character : null;
  if (raw && typeof raw.name === 'string' && raw.name.trim()) return raw;
  return {
    id: store.characterId || 'afterstory',
    name: raw && typeof raw.name === 'string' ? raw.name : 'TA',
    identity: raw && typeof raw.identity === 'string' ? raw.identity : '',
    avatar: raw && typeof raw.avatar === 'string' ? raw.avatar : '',
    chatAvatar: raw && typeof raw.chatAvatar === 'string' ? raw.chatAvatar : '',
  };
});

const characterName = computed(() => character.value.name || 'TA');

function clampAffinity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.trunc(num)));
}

const affinity = computed(() => clampAffinity(store.state?.affinity));
const band = computed(() =>
  typeof store.state?.affinityBand === 'string' && store.state.affinityBand
    ? store.state.affinityBand
    : affinityBandOf(affinity.value),
);

const endingTitle = computed(() => {
  const ending = store.ending && typeof store.ending === 'object' ? store.ending : {};
  if (typeof ending.title === 'string' && ending.title.trim()) return ending.title.trim();
  const id =
    typeof ending.id === 'string' && ending.id
      ? ending.id
      : typeof store.state?.endingId === 'string'
        ? store.state.endingId
        : '';
  return endingTitleOf(store.characterId, id) || '后日谈';
});

/* ---------------- 消息展示 ---------------- */

const messages = computed(() => store.messages);
const pending = computed(() => store.pending);
const failed = computed(() => (!pending.value && store.failed) || null);
const streamingText = computed(() => (pending.value ? store.streamingText : ''));
const isStreaming = computed(() => pending.value && streamingText.value.length > 0);

const streamingMessage = computed(() =>
  isStreaming.value
    ? {
        id: '__afterstory_streaming__',
        role: 'assistant',
        content: streamingText.value,
        createdAt: Date.now(),
      }
    : null,
);

const statusText = computed(() => {
  if (pending.value) return isStreaming.value ? '正在回应…' : '正在组织语言…';
  if (failed.value) return failed.value.stopped ? '已停止生成' : '上一条回应未送达';
  return '这段对话不会保留';
});

/* ---------------- 滚动控制 ---------------- */

const scrollEl = ref(null);
const stickToBottom = ref(true);
const showScrollButton = ref(false);

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

let scrollFrameId = null;
let scrollFrameCancel = null;
let queuedScroll = null;
let unmounted = false;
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

watch(
  () => store.messages.length,
  (length, previous) => {
    if (length <= previous) return;
    const last = store.messages[length - 1];
    if (last && last.role === 'user') {
      stickToBottom.value = true;
      scheduleScroll({ smooth: true });
      return;
    }
    nextTick(() => {
      if (!unmounted && stickToBottom.value) scheduleScroll({ smooth: false });
    });
  },
);

watch([pending, () => Boolean(failed.value)], () => {
  nextTick(() => {
    if (!unmounted && stickToBottom.value) scheduleScroll({ smooth: false });
  });
});

watch(
  () => streamingText.value.length,
  () => {
    if (!pending.value) return;
    nextTick(() => {
      if (!unmounted && stickToBottom.value) scheduleScroll({ smooth: false });
    });
  },
);

/* ---------------- 页面状态 ---------------- */

const composerRef = ref(null);
const loading = ref(false);
const loadError = ref('');
const missing = ref(false);
const memoryOpen = ref(false);
const confirmOpen = ref(false);
const pendingTarget = ref(null);
const allowNav = ref(false);
const localLeaving = ref(false);

function applyTitle() {
  const ending = store.ending && typeof store.ending === 'object' ? store.ending : null;
  const title = ending && typeof ending.title === 'string' ? ending.title.trim() : '';
  document.title = title ? `后日谈 · ${title} · ${SITE_TITLE}` : `后日谈 · ${SITE_TITLE}`;
}

function endingRoute() {
  const clue = readAfterstoryClue();
  const characterId = store.characterId || clue?.characterId || '';
  const sourceSessionId = store.sourceSessionId || clue?.sourceSessionId || '';
  const query = sourceSessionId ? { session: sourceSessionId } : {};
  if (characterId) {
    return { name: 'chat', params: { characterId }, query };
  }
  return { name: 'select' };
}

async function load() {
  const id = typeof route.params.afterstoryId === 'string' ? route.params.afterstoryId : '';
  loading.value = true;
  loadError.value = '';
  missing.value = false;
  try {
    await store.hydrate(id);
    if (unmounted) return;
    applyTitle();
    await nextTick();
    stickToBottom.value = true;
    showScrollButton.value = false;
    scheduleScroll({ smooth: false });
    window.setTimeout(() => composerRef.value?.focus?.(), 0);
  } catch (error) {
    if (unmounted) return;
    const apiError = toApiError(error);
    const status = apiError.status;
    if (
      apiError.code === 'AFTERSTORY_NOT_FOUND' ||
      apiError.code === 'INVALID_AFTERSTORY_ID' ||
      apiError.code === 'AFTERSTORY_DISABLED' ||
      status === 404 ||
      status === 400
    ) {
      await handleMissing(id);
      return;
    }
    loadError.value = apiError.message || '后日谈加载失败，请稍后再试。';
  } finally {
    loading.value = false;
  }
}

async function handleMissing(id) {
  const clue = readAfterstoryClue();
  const fallback = resolveAfterstoryFallback(clue, id);
  if (fallback && fallback.characterId) {
    toast.info('后日谈已结束，已为你返回结局。');
    allowNav.value = true;
    await router.replace({
      name: 'chat',
      params: { characterId: fallback.characterId },
      query: fallback.sourceSessionId ? { session: fallback.sourceSessionId } : {},
    });
    return;
  }
  missing.value = true;
  loadError.value = '后日谈不存在或已结束。';
}

async function goSelect() {
  if (allowNav.value) return;
  allowNav.value = true;
  try {
    store._resetState();
  } catch {
    // 状态清理失败不影响返回选角
  }
  clearAfterstoryClue();
  await router.replace({ name: 'select' }).catch(() => {});
}

function retryLoad() {
  load();
}

/* ---------------- 返回结局 ---------------- */

async function executeLeave(target) {
  if (localLeaving.value || store.leaving) return;
  const hasTarget =
    (typeof target === 'string' && Boolean(target)) ||
    (Boolean(target) && typeof target === 'object');
  // 先确定目的地：store.leave() 会清空角色、源会话与 sessionStorage 线索
  const destination = hasTarget ? target : endingRoute();
  localLeaving.value = true;
  try {
    const ok = await store.leave();
    if (ok === false) return;
    allowNav.value = true;
    await router.replace(destination);
  } catch (error) {
    localLeaving.value = false;
    toast.error(toApiError(error).message || '返回结局失败，请稍后再试。');
  }
}

async function requestLeave() {
  if (store.leaving || localLeaving.value) return;
  if (store.hasNewMessages) {
    pendingTarget.value = null;
    confirmOpen.value = true;
    return;
  }
  await executeLeave(null);
}

async function confirmLeave() {
  const target = pendingTarget.value;
  confirmOpen.value = false;
  pendingTarget.value = null;
  await executeLeave(target);
}

function cancelLeave() {
  if (localLeaving.value || store.leaving) return;
  confirmOpen.value = false;
  pendingTarget.value = null;
}

onBeforeRouteLeave((to) => {
  if (allowNav.value) return true;
  if (!store.loaded || store.leaving || localLeaving.value) return false;
  if (store.hasNewMessages) {
    pendingTarget.value = to.fullPath;
    confirmOpen.value = true;
    return false;
  }
  void executeLeave(to.fullPath);
  return false;
});

/* ---------------- 消息操作 ---------------- */

async function onSend(text) {
  if (pending.value || store.atLimit || store.leaving) return;
  stickToBottom.value = true;
  await store.send(text);
  composerRef.value?.focus?.();
}

function onStop() {
  store.stop();
}

async function onRetry() {
  if (pending.value || store.atLimit || store.leaving) return;
  stickToBottom.value = true;
  await store.retry();
  composerRef.value?.focus?.();
}

function onDraft(text) {
  store.setDraft(text);
}

async function onLoadOlder() {
  if (store.loadingOlder || !store.hasMore || store.leaving) return;
  const el = scrollEl.value;
  const prevHeight = el?.scrollHeight || 0;
  const prevTop = el?.scrollTop || 0;
  const ok = await store.loadOlder();
  if (!ok || unmounted) return;
  await nextTick();
  if (scrollEl.value) {
    scrollEl.value.scrollTop = scrollEl.value.scrollHeight - prevHeight + prevTop;
  }
}

/* ---------------- 生命周期 ---------------- */

onMounted(() => {
  store.resumeStreaming();
  load();
});

onBeforeUnmount(() => {
  unmounted = true;
  cancelScheduledScroll();
  programmaticScroll = false;
  store.suspendStreaming();
});

watch(
  () => route.params.afterstoryId,
  (next, previous) => {
    if (next && next !== previous && !loading.value) load();
  },
);
</script>

<template>
  <div class="afterstory-page chat-page" :style="themeVars">
    <AmbientBackdrop :theme="theme" />

    <!-- 加载中 -->
    <div v-if="!store.loaded && loading && !missing && !loadError" class="chat-state">
      <div class="state-card">
        <div class="state-spinner" aria-hidden="true"></div>
        <h1 class="state-title">正在回到结局之后…</h1>
        <p class="state-text">这一次的故事，不会留在原来的结局里。</p>
      </div>
    </div>

    <!-- 加载失败 / 后日谈已结束 -->
    <div v-else-if="!store.loaded && (loadError || missing)" class="chat-state">
      <div class="state-card">
        <div class="state-icon" aria-hidden="true">
          <AppIcon name="alert" :size="26" />
        </div>
        <h1 class="state-title">{{ missing ? '后日谈已结束' : '后日谈暂时打不开' }}</h1>
        <p class="state-text">{{ loadError }}</p>
        <div class="state-actions">
          <button
            v-if="!missing"
            type="button"
            class="state-btn state-btn--primary"
            :disabled="loading"
            @click="retryLoad"
          >
            <AppIcon name="retry" :size="16" />
            <span>重新加载</span>
          </button>
          <button type="button" class="state-btn" @click="goSelect">
            <AppIcon name="back" :size="16" />
            <span>返回选角</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 正常对话 -->
    <template v-else>
      <div class="afterstory-page__shell">
        <header class="afterstory-banner">
          <div class="afterstory-banner__main">
            <h1 class="afterstory-banner__title">
              <AppIcon name="sparkles" :size="17" />
              <span>后日谈 · {{ endingTitle }}</span>
            </h1>
            <p class="afterstory-banner__hint">本次对话与记忆不会保留</p>
          </div>
          <button
            type="button"
            class="afterstory-banner__action"
            :disabled="store.leaving || localLeaving"
            @click="requestLeave"
          >
            <AppIcon name="back" :size="15" />
            <span>{{ store.leaving || localLeaving ? '正在返回…' : '返回结局' }}</span>
          </button>
        </header>

        <div class="afterstory-page__inner">
          <section class="dialogue">
            <header class="dialogue__head">
              <div class="dialogue__who">
                <span
                  class="dialogue__status"
                  :class="{ 'is-pending': pending, 'is-failed': Boolean(failed) }"
                  aria-hidden="true"
                ></span>
                <div class="dialogue__names">
                  <div class="dialogue__name">
                    <span>{{ character.name }}</span>
                    <span class="dialogue__identity">{{ character.identity }}</span>
                  </div>
                  <div class="dialogue__sub">{{ statusText }}</div>
                </div>
              </div>
              <div class="dialogue__head-right">
                <span class="afterstory-progress">
                  已聊 {{ store.limits.usedMessages }} / {{ store.limits.maxMessages }}
                </span>
              </div>
            </header>

            <div class="dialogue__body">
              <div ref="scrollEl" class="dialogue__scroll" @scroll.passive="onScroll">
                <div class="dialogue__messages" role="log" aria-live="polite">
                  <button
                    v-if="store.hasMore"
                    type="button"
                    class="older-btn"
                    :disabled="store.loadingOlder"
                    @click="onLoadOlder"
                  >
                    {{ store.loadingOlder ? '正在加载…' : '加载更早的消息' }}
                  </button>
                  <p v-if="store.olderError" class="older-error">{{ store.olderError }}</p>

                  <MessageBubble
                    v-for="message in messages"
                    :key="message.id"
                    :message="message"
                    :character="character"
                  />
                  <MessageBubble
                    v-if="streamingMessage"
                    :key="streamingMessage.id"
                    :message="streamingMessage"
                    :character="character"
                    streaming
                  />
                  <TypingIndicator v-if="pending && !isStreaming" :character="character" />

                  <div v-if="failed" class="fail" role="alert">
                    <AppIcon name="alert" :size="17" class="fail__icon" />
                    <div class="fail__body">
                      <div class="fail__title">
                        {{ failed.stopped ? '已停止生成' : '回应没能送达' }}
                      </div>
                      <div class="fail__text">{{ failed.error }}</div>
                    </div>
                    <button
                      v-if="failed.retryable"
                      type="button"
                      class="fail__retry"
                      :disabled="pending || store.leaving"
                      @click="onRetry"
                    >
                      <AppIcon name="retry" :size="14" />
                      <span>重试</span>
                    </button>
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
                    <AppIcon name="arrow-down" :size="18" />
                  </button>
                </Transition>
              </div>

              <!-- 移动端：横幅固定在输入框上方 -->
              <header class="afterstory-banner afterstory-banner--mobile">
                <div class="afterstory-banner__main">
                  <div class="afterstory-banner__title">
                    <AppIcon name="sparkles" :size="17" />
                    <span>后日谈 · {{ endingTitle }}</span>
                  </div>
                  <p class="afterstory-banner__hint">本次对话与记忆不会保留</p>
                </div>
                <button
                  type="button"
                  class="afterstory-banner__action"
                  :disabled="store.leaving || localLeaving"
                  @click="requestLeave"
                >
                  <AppIcon name="back" :size="15" />
                  <span>{{ store.leaving || localLeaving ? '正在返回…' : '返回结局' }}</span>
                </button>
              </header>

              <div v-if="store.atLimit" class="readonly-bar" role="status">
                <div class="readonly-bar__info">
                  <span class="readonly-bar__icon">
                    <AppIcon name="clock" :size="18" />
                  </span>
                  <div class="readonly-bar__text">
                    <div class="readonly-bar__title">本次后日谈已达上限，请返回结局。</div>
                    <div class="readonly-bar__hint">这段对话是一次性的，不会保留原来的结局。</div>
                  </div>
                </div>
                <div class="readonly-bar__actions">
                  <button
                    type="button"
                    class="state-btn state-btn--primary"
                    :disabled="store.leaving || localLeaving"
                    @click="requestLeave"
                  >
                    <AppIcon name="back" :size="15" />
                    <span>返回结局</span>
                  </button>
                </div>
              </div>
              <ChatComposer
                v-else
                ref="composerRef"
                :character="character"
                :draft="store.draft"
                :pending="pending"
                :disabled="store.atLimit || store.leaving"
                @update:draft="onDraft"
                @send="onSend"
                @stop="onStop"
              />
            </div>
          </section>

          <aside class="afterstory-side">
            <div class="afterstory-side__card">
              <div class="afterstory-side__avatar">
                <img
                  :src="resolveChatAvatar(character)"
                  :data-fallback-src="character.avatar || PLACEHOLDER_AVATAR"
                  :alt="character.name"
                  draggable="false"
                  @error="applyAvatarFallback"
                />
              </div>
              <div class="afterstory-side__who">
                <div class="afterstory-side__name">{{ character.name }}</div>
                <div v-if="character.identity" class="afterstory-side__identity">
                  {{ character.identity }}
                </div>
              </div>
              <span class="afterstory-side__badge">已定格</span>

              <div class="afterstory-side__section">
                <div class="afterstory-side__label">好感</div>
                <div class="afterstory-side__affinity">
                  <span class="afterstory-side__affinity-value">{{ affinity }}</span>
                  <span class="afterstory-side__affinity-total">/ 100</span>
                </div>
                <span class="afterstory-side__band">{{ band }}</span>
              </div>

              <div class="afterstory-side__ending">
                <span class="afterstory-side__label">结局</span>
                <span class="afterstory-side__ending-title">{{ endingTitle }}</span>
              </div>

              <p class="afterstory-side__note">本次对话与记忆不会保留</p>

              <button
                type="button"
                class="afterstory-side__memory"
                :disabled="store.leaving"
                @click="memoryOpen = true"
              >
                <AppIcon name="memory" :size="16" />
                <span>TA 记得的你</span>
              </button>
            </div>
          </aside>
        </div>
      </div>

      <MemoryPanel
        :open="memoryOpen"
        mode="afterstory"
        :afterstory-id="store.afterstoryId"
        :character-name="characterName"
        :read-only="false"
        extract-disabled-reason=""
        @close="memoryOpen = false"
      />

      <ConfirmDialog
        :open="confirmOpen"
        title="返回结局？"
        message="返回结局后，本次后日谈的对话与记忆都不会保留。确定返回吗？"
        confirm-label="返回结局"
        cancel-label="再想想"
        :busy="localLeaving || store.leaving"
        @confirm="confirmLeave"
        @cancel="cancelLeave"
      />
    </template>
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

.afterstory-page {
  --afterstory-max: 1720px;
}

.afterstory-page__shell {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-width: var(--afterstory-max);
  margin: 0 auto;
  padding: 14px;
  gap: 10px;
}

.afterstory-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 20px;
  border-radius: 20px;
  background: linear-gradient(135deg, rgba(124, 98, 230, 0.2), rgba(224, 124, 168, 0.14));
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
}

.afterstory-banner__main {
  min-width: 0;
}

.afterstory-banner__title {
  display: flex;
  align-items: center;
  gap: 9px;
  font-family: var(--font-serif);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: #fbf6ff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.afterstory-banner__title svg {
  color: var(--accent-strong);
  flex: none;
}

.afterstory-banner__hint {
  margin-top: 3px;
  font-size: 11.5px;
  letter-spacing: 0.04em;
  color: var(--ink-faint);
}

.afterstory-banner__action {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 15px;
  border-radius: 999px;
  border: 1px solid rgba(var(--accent-rgb), 0.34);
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent-strong);
  font-size: 12.5px;
  letter-spacing: 0.04em;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s var(--ease-out);
}

.afterstory-banner__action:hover:not(:disabled) {
  background: rgba(var(--accent-rgb), 0.2);
  border-color: rgba(var(--accent-rgb), 0.55);
  transform: translateY(-1px);
}

.afterstory-banner__action:active:not(:disabled) {
  transform: scale(0.97);
}

.afterstory-banner__action:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.afterstory-banner--mobile {
  display: none;
}

.afterstory-page__inner {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 272px;
  gap: 16px;
  width: 100%;
  flex: 1;
  min-height: 0;
}

/* ---------------- 对话面板（沿用 ChatView 样式） ---------------- */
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

.afterstory-progress {
  flex: none;
  font-size: 11.5px;
  letter-spacing: 0.04em;
  color: var(--ink-faint);
  white-space: nowrap;
}

.dialogue__body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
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

.older-btn {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(var(--accent-rgb), 0.3);
  background: rgba(var(--accent-rgb), 0.08);
  color: var(--accent-strong);
  font-size: 12px;
  letter-spacing: 0.03em;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s var(--ease-out);
}

.older-btn:hover:not(:disabled) {
  background: rgba(var(--accent-rgb), 0.16);
  border-color: rgba(var(--accent-rgb), 0.5);
  transform: translateY(-1px);
}

.older-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.older-error {
  align-self: center;
  margin: 0;
  font-size: 12px;
  color: var(--ink-faint);
  text-align: center;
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

/* ---------------- 只读状态（已达上限） ---------------- */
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

.state-btn--primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #e2d5ff, #b09df5);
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

@keyframes state-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---------------- 冻结侧栏 ---------------- */
.afterstory-side {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.afterstory-side__card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 18px;
  border-radius: 24px;
  background: linear-gradient(180deg, rgba(22, 18, 42, 0.72), rgba(13, 11, 26, 0.68));
  border: 1px solid rgba(255, 255, 255, 0.11);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(20px) saturate(1.15);
  -webkit-backdrop-filter: blur(20px) saturate(1.15);
}

.afterstory-side__avatar {
  width: 92px;
  height: 92px;
  margin: 4px auto 2px;
  border-radius: 50%;
  overflow: hidden;
  border: 2px solid rgba(var(--accent-rgb), 0.4);
  box-shadow: 0 14px 34px -16px rgba(0, 0, 0, 0.8);
}

.afterstory-side__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 16%;
}

.afterstory-side__who {
  text-align: center;
}

.afterstory-side__name {
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: #fbf6ff;
}

.afterstory-side__identity {
  margin-top: 3px;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--ink-faint);
}

.afterstory-side__badge {
  align-self: center;
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.12);
  border: 1px solid rgba(var(--accent-rgb), 0.32);
}

.afterstory-side__section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.afterstory-side__label {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--ink-faint);
}

.afterstory-side__affinity {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.afterstory-side__affinity-value {
  font-family: var(--font-serif);
  font-size: 34px;
  font-weight: 600;
  line-height: 1;
  color: var(--accent-strong);
}

.afterstory-side__affinity-total {
  font-size: 13px;
  color: var(--ink-faint);
}

.afterstory-side__band {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.1);
  border: 1px solid rgba(var(--accent-rgb), 0.26);
}

.afterstory-side__ending {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.afterstory-side__ending-title {
  font-family: var(--font-serif);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #fbf6ff;
}

.afterstory-side__note {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--ink-faint);
}

.afterstory-side__memory {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  border-radius: 14px;
  border: 1px solid rgba(var(--accent-rgb), 0.32);
  background: rgba(var(--accent-rgb), 0.1);
  color: var(--accent-strong);
  font-size: 13px;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s var(--ease-out);
}

.afterstory-side__memory:hover:not(:disabled) {
  background: rgba(var(--accent-rgb), 0.18);
  border-color: rgba(var(--accent-rgb), 0.52);
  transform: translateY(-1px);
}

.afterstory-side__memory:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* ---------------- 响应式 ---------------- */
@media (max-width: 1180px) {
  .afterstory-page__inner {
    grid-template-columns: minmax(0, 1fr) 244px;
    gap: 12px;
  }

  .afterstory-page__shell {
    padding: 12px;
  }
}

@media (max-width: 960px) {
  .afterstory-page__shell {
    padding: 8px 10px max(8px, env(safe-area-inset-bottom));
    gap: 8px;
  }

  .afterstory-page__inner {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    gap: 8px;
  }

  .afterstory-page__shell > .afterstory-banner {
    display: none;
  }

  .afterstory-banner--mobile {
    display: flex;
    margin: 0 10px 8px;
    padding: 9px 12px;
    border-radius: 16px;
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

  .afterstory-side {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex: none;
  }

  .afterstory-side__card {
    flex-direction: row;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    padding: 10px 14px;
  }

  .afterstory-side__avatar {
    width: 52px;
    height: 52px;
    margin: 0;
    flex: none;
  }

  .afterstory-side__who {
    text-align: left;
  }

  .afterstory-side__badge {
    align-self: center;
  }

  .afterstory-side__section {
    flex-direction: row;
    align-items: baseline;
    gap: 8px;
  }

  .afterstory-side__affinity-value {
    font-size: 22px;
  }

  .afterstory-side__band {
    align-self: center;
  }

  .afterstory-side__ending {
    padding-top: 0;
    border-top: 0;
    flex-direction: row;
    align-items: baseline;
    gap: 6px;
  }

  .afterstory-side__note {
    display: none;
  }

  .afterstory-side__memory {
    width: 100%;
    height: 34px;
    font-size: 12px;
  }

  .dialogue__scroll {
    padding: 14px 12px 8px;
  }

  .dialogue__messages {
    gap: 14px;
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

  .readonly-bar {
    padding: 12px 14px;
    gap: 10px;
  }

  .readonly-bar__actions .state-btn {
    height: 34px;
    padding: 0 13px;
  }
}

@media (max-width: 560px) {
  .afterstory-banner {
    padding: 10px 14px;
  }

  .afterstory-banner__title {
    font-size: 14px;
  }

  .afterstory-banner__action {
    height: 30px;
    padding: 0 12px;
    font-size: 12px;
  }

  .afterstory-progress {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
}
</style>
