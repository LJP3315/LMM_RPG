<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppIcon from '@/components/AppIcon.vue';
import CharacterShowcase from '@/components/CharacterShowcase.vue';
import CharacterSidebar from '@/components/CharacterSidebar.vue';
import StoryBackdrop from '@/components/StoryBackdrop.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { useCharacterStore } from '@/stores/characters';
import { useChatStore } from '@/stores/chat';
import { chapterOf } from '@/utils/characterSelect';

const router = useRouter();
const characterStore = useCharacterStore();
const chatStore = useChatStore();

const selectedId = ref('');
const selectingId = ref('');

/** 进入对话前留给“开始相遇”反馈的时长（毫秒） */
const ENTER_DELAY_MS = 420;
let enterTimer = null;

const characters = computed(() => characterStore.list);
const showSkeleton = computed(
  () =>
    characters.value.length === 0 &&
    !characterStore.error &&
    (characterStore.loading || !characterStore.loaded),
);
const showError = computed(
  () => characters.value.length === 0 && !characterStore.loading && Boolean(characterStore.error),
);

const selected = computed(() => {
  const list = characters.value;
  if (!list.length) return null;
  return list.find((item) => item.id === selectedId.value) || list[0];
});
const selectedIndex = computed(() => {
  const current = selected.value;
  if (!current) return -1;
  return characters.value.findIndex((item) => item.id === current.id);
});
const selectedChapter = computed(() => chapterOf(Math.max(selectedIndex.value, 0)));
const selectedConversation = computed(() => {
  const current = selected.value;
  if (!current) return null;
  return chatStore.conversations[current.id] || null;
});
const isEntering = computed(
  () => Boolean(selectingId.value) && selectingId.value === selected.value?.id,
);
const pageVars = computed(() => themeToCssVars(getCharacterTheme(selected.value?.id)));
const warningText = computed(() => chatStore.storageWarning || chatStore.serverWarning);

watch(
  characters,
  (list) => {
    if (!Array.isArray(list) || list.length === 0) {
      selectedId.value = '';
      return;
    }
    if (!list.some((item) => item.id === selectedId.value)) {
      selectedId.value = list[0].id;
    }
  },
  { immediate: true },
);

function preloadArt(list) {
  if (typeof window === 'undefined' || typeof window.Image !== 'function') return;
  list.forEach((character) => {
    if (!character || !character.avatar) return;
    const image = new window.Image();
    image.decoding = 'async';
    image.src = character.avatar;
  });
}

async function loadRoster(force = false) {
  const list = await characterStore.load({ force });
  if (characterStore.loaded && Array.isArray(list) && list.length > 0) {
    chatStore.hydrate(list);
    preloadArt(list);
    // 后台连接服务端并拉取会话摘要；失败时 store 会回退到本地模式并给出警告
    Promise.resolve(chatStore.initServer()).catch(() => {});
  }
}

function goArchive() {
  if (selectingId.value) cancelEnter();
  router.push({ name: 'archive' });
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function cancelEnter() {
  if (enterTimer !== null) {
    window.clearTimeout(enterTimer);
    enterTimer = null;
  }
  selectingId.value = '';
}

function selectCharacter(characterId) {
  if (!characterId || characterId === selected.value?.id) return;
  if (!characters.value.some((item) => item.id === characterId)) return;
  // 若上一次“进入对话”仍在等待跳转，切换角色会取消它，避免被旧角色带走
  if (selectingId.value) cancelEnter();
  selectedId.value = characterId;
}

function onEnter(characterId) {
  if (selectingId.value) return;
  const target = characterId || selected.value?.id;
  if (!target) return;
  selectingId.value = target;
  const delay = prefersReducedMotion() ? 0 : ENTER_DELAY_MS;
  enterTimer = window.setTimeout(() => {
    enterTimer = null;
    router.push({ name: 'chat', params: { characterId: target } });
  }, delay);
}

onMounted(() => {
  loadRoster();
});

onBeforeUnmount(() => {
  if (enterTimer !== null) {
    window.clearTimeout(enterTimer);
    enterTimer = null;
  }
});
</script>

<template>
  <div class="select-page" :style="pageVars">
    <StoryBackdrop :characters="characters" :active-id="selected?.id || ''" />

    <div class="select-shell">
      <CharacterSidebar
        v-if="characters.length"
        :characters="characters"
        :active-id="selected?.id || ''"
        @select="selectCharacter"
        @archive="goArchive"
      />

      <aside v-else class="sidebar-skeleton" aria-hidden="true">
        <div class="sidebar-skeleton__brand">
          <span class="sk-line sk-line--brand"></span>
          <span class="sk-line sk-line--vol"></span>
        </div>
        <div v-if="showSkeleton" class="sidebar-skeleton__nav">
          <span class="sk-line sk-line--heading"></span>
          <div v-for="n in 3" :key="n" class="sidebar-skeleton__tab">
            <span class="sk-dot"></span>
            <span class="sidebar-skeleton__rows">
              <span class="sk-line sk-line--name"></span>
              <span class="sk-line sk-line--trait"></span>
            </span>
          </div>
        </div>
      </aside>

      <main class="select-showcase" :aria-busy="showSkeleton ? 'true' : 'false'">
        <CharacterShowcase
          v-if="selected"
          :character="selected"
          :chapter="selectedChapter"
          :selecting="isEntering"
          :conversation="selectedConversation"
          @enter="onEnter"
        />

        <div v-else-if="showSkeleton" class="showcase-skeleton" role="status" aria-live="polite">
          <span class="sr-only">正在加载角色档案…</span>
          <div class="showcase-skeleton__text" aria-hidden="true">
            <span class="sk-line sk-line--chapter"></span>
            <span class="sk-line sk-line--title"></span>
            <span class="sk-line sk-line--meta"></span>
            <span class="sk-line sk-line--desc"></span>
            <span class="sk-line sk-line--desc"></span>
            <span class="sk-line sk-line--desc sk-line--short"></span>
            <span class="sk-line sk-line--btn"></span>
          </div>
          <div class="showcase-skeleton__figure" aria-hidden="true"></div>
        </div>

        <div v-else-if="showError" class="state-panel" role="alert">
          <span class="state-panel__icon" aria-hidden="true">
            <AppIcon name="alert" :size="22" />
          </span>
          <h1 class="state-panel__title">没能翻开角色档案</h1>
          <p class="state-panel__text">{{ characterStore.error }}</p>
          <button type="button" class="state-panel__retry" @click="loadRoster(true)">
            <AppIcon name="retry" :size="15" />
            <span>重新加载</span>
          </button>
        </div>

        <div v-else class="state-panel">
          <h1 class="state-panel__title">尚未有同行者登场</h1>
          <p class="state-panel__text">稍后再试，或许有人正在赶来的路上。</p>
          <button type="button" class="state-panel__retry" @click="loadRoster(true)">
            <AppIcon name="retry" :size="15" />
            <span>重新加载</span>
          </button>
        </div>
      </main>
    </div>

    <p v-if="warningText" class="select-warning" role="status">
      <AppIcon name="alert" :size="14" />
      <span>{{ warningText }}</span>
    </p>
  </div>
</template>

<style scoped>
.select-page {
  position: relative;
  min-height: 100vh;
  min-height: 100dvh;
  overflow-x: hidden;
  isolation: isolate;
  color: var(--ink);
}

.select-shell {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: clamp(248px, 20.5vw, 296px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  height: 100vh;
  height: 100dvh;
  min-height: 0;
}

.select-showcase {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

/* ---------- 本地模式 / 会话警告 ---------- */
.select-warning {
  position: fixed;
  left: 50%;
  bottom: 18px;
  z-index: 30;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: min(520px, calc(100vw - 32px));
  padding: 10px 16px;
  border-radius: 14px;
  border: 1px solid rgba(255, 196, 128, 0.32);
  background: rgba(38, 26, 16, 0.86);
  box-shadow: 0 16px 36px -20px rgba(0, 0, 0, 0.8);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #ffe2bd;
  font-size: 12px;
  line-height: 1.6;
  transform: translateX(-50%);
}

.select-warning :deep(svg) {
  flex: none;
  margin-top: 2px;
  color: #ffc47a;
}

/* ---------- 侧栏骨架屏 ---------- */
.sidebar-skeleton {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: clamp(22px, 3vh, 34px) 0 clamp(18px, 2.4vh, 26px);
  border-right: 1px solid rgba(255, 255, 255, 0.07);
  background: linear-gradient(
    180deg,
    rgba(9, 8, 17, 0.36) 0%,
    rgba(9, 8, 17, 0.14) 42%,
    rgba(9, 8, 17, 0.44) 100%
  );
}

.sidebar-skeleton__brand {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 clamp(20px, 2.4vw, 30px);
}

.sidebar-skeleton__nav {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  margin: 18px 0;
  padding: 0 clamp(20px, 2.4vw, 30px);
}

.sidebar-skeleton__tab {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
}

.sidebar-skeleton__rows {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.sk-line,
.sk-dot {
  display: block;
  background: rgba(255, 255, 255, 0.085);
  animation: sk-pulse 1.6s ease-in-out infinite;
}

.sk-line {
  border-radius: 6px;
}

.sk-dot {
  flex: none;
  width: 54px;
  height: 54px;
  border-radius: 50%;
}

.sk-line--brand {
  width: 128px;
  height: 28px;
}

.sk-line--vol {
  width: 112px;
  height: 10px;
}

.sk-line--heading {
  width: 64px;
  height: 11px;
  margin-bottom: 8px;
}

.sk-line--name {
  width: 58%;
  height: 18px;
}

.sk-line--trait {
  width: 82%;
  height: 10px;
}

/* ---------- 展示区骨架屏 ---------- */
.showcase-skeleton {
  display: grid;
  grid-template-columns: minmax(300px, 390px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  grid-template-areas: 'text figure';
  align-items: center;
  gap: clamp(24px, 3.6vw, 64px);
  width: 100%;
  max-width: 1400px;
  min-width: 0;
  min-height: 0;
  margin: 0 auto;
  padding: clamp(20px, 3.2vh, 36px) clamp(24px, 4vw, 64px) clamp(18px, 2.6vh, 30px)
    clamp(28px, 4.4vw, 72px);
}

.showcase-skeleton__text {
  grid-area: text;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.sk-line--chapter {
  width: 92px;
  height: 14px;
}

.sk-line--title {
  width: 62%;
  height: clamp(44px, 4.6vw, 62px);
  margin-top: 4px;
  border-radius: 10px;
}

.sk-line--meta {
  width: 58%;
  height: 14px;
  margin-bottom: 8px;
}

.sk-line--desc {
  width: 96%;
  height: 12px;
}

.sk-line--short {
  width: 66%;
}

.sk-line--btn {
  width: 164px;
  height: 52px;
  margin-top: 18px;
  border-radius: 999px;
}

.showcase-skeleton__figure {
  grid-area: figure;
  align-self: stretch;
  justify-self: center;
  width: 100%;
  max-width: 560px;
  min-height: 0;
  background: radial-gradient(42% 56% at 50% 54%, rgba(186, 172, 238, 0.11), transparent 72%);
  animation: sk-pulse 1.8s ease-in-out infinite;
}

@keyframes sk-pulse {
  0%,
  100% {
    opacity: 0.5;
  }
  50% {
    opacity: 0.95;
  }
}

/* ---------- 加载失败 / 空状态 ---------- */
.state-panel {
  align-self: center;
  justify-self: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  max-width: 420px;
  padding: 32px 24px;
  text-align: center;
}

.state-panel__icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  color: #ffd2c6;
  border: 1px solid rgba(255, 170, 150, 0.32);
  background: rgba(255, 150, 130, 0.1);
}

.state-panel__title {
  margin-top: 16px;
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--ink);
}

.state-panel__text {
  margin-top: 10px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft);
}

.state-panel__retry {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  margin-top: 22px;
  padding: 0 22px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  cursor: pointer;
  transition:
    transform 0.2s var(--ease-out),
    filter 0.2s ease;
}

.state-panel__retry:hover {
  filter: brightness(1.06);
}

.state-panel__retry:active {
  transform: scale(0.97);
}

.state-panel__retry:focus-visible {
  outline: 2px solid rgba(var(--accent-strong), 0.95);
  outline-offset: 3px;
}

/* ---------- 平板 ---------- */
@media (max-width: 1100px) {
  .select-shell {
    grid-template-columns: 216px minmax(0, 1fr);
  }

  .showcase-skeleton {
    grid-template-columns: minmax(230px, 286px) minmax(0, 1fr);
    gap: clamp(18px, 2.8vw, 36px);
    padding: clamp(18px, 2.8vh, 30px) clamp(18px, 2.6vw, 36px) clamp(16px, 2.4vh, 26px)
      clamp(22px, 3vw, 40px);
  }

  .sidebar-skeleton__brand,
  .sidebar-skeleton__nav {
    padding-left: 16px;
    padding-right: 16px;
  }

  .sidebar-skeleton__tab {
    gap: 11px;
    padding: 12px 0;
  }

  .sk-dot {
    width: 46px;
    height: 46px;
  }
}

@media (max-width: 900px) and (min-width: 761px) {
  .select-shell {
    grid-template-columns: 196px minmax(0, 1fr);
  }

  .showcase-skeleton {
    grid-template-columns: minmax(190px, 228px) minmax(0, 1fr);
    gap: 16px;
    padding: 18px 16px 18px 20px;
  }

  .sidebar-skeleton__brand,
  .sidebar-skeleton__nav {
    padding-left: 14px;
    padding-right: 14px;
  }

  .sk-dot {
    width: 42px;
    height: 42px;
  }

  .sk-line--brand {
    width: 104px;
    height: 24px;
  }

  .sk-line--title {
    height: 34px;
  }

  .sk-line--btn {
    width: 132px;
    height: 46px;
  }
}

/* ---------- 移动端：顶部横向列表 + 下方展示 ---------- */
@media (max-width: 760px) {
  .select-shell {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto;
    height: auto;
    min-height: 100vh;
    min-height: 100dvh;
  }

  .select-showcase {
    grid-template-rows: auto;
    align-content: start;
  }

  .sidebar-skeleton {
    padding: 14px 0 0;
    border-right: 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: linear-gradient(180deg, rgba(9, 8, 17, 0.52) 0%, rgba(9, 8, 17, 0.08) 100%);
  }

  .sidebar-skeleton__brand {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    padding: 0 18px;
  }

  .sk-line--brand {
    width: 112px;
    height: 24px;
  }

  .sk-line--vol {
    width: 96px;
  }

  .sidebar-skeleton__nav {
    flex: none;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0;
    margin: 14px 0 0;
    padding: 0;
  }

  .sk-line--heading {
    display: none;
  }

  .sidebar-skeleton__tab {
    flex-direction: column;
    gap: 7px;
    padding: 8px 6px 14px;
    border-top: 0;
  }

  .sidebar-skeleton__tab + .sidebar-skeleton__tab {
    border-left: 1px solid rgba(255, 255, 255, 0.055);
  }

  .sk-dot {
    width: 42px;
    height: 42px;
  }

  .sidebar-skeleton__rows {
    flex: none;
    align-items: center;
    gap: 6px;
    width: 100%;
  }

  .sk-line--name {
    width: 60%;
    height: 14px;
  }

  .sk-line--trait {
    width: 82%;
    height: 9px;
  }

  .showcase-skeleton {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto;
    grid-template-areas:
      'figure'
      'text';
    align-items: start;
    gap: 0;
    max-width: 560px;
    height: auto;
    padding: 4px 20px 30px;
  }

  .showcase-skeleton__figure {
    align-self: auto;
    height: clamp(300px, 46vh, 460px);
  }

  .sk-line--title {
    width: 48%;
    height: clamp(36px, 10vw, 48px);
  }

  .sk-line--meta {
    width: 52%;
  }

  .sk-line--desc {
    width: 100%;
  }

  .sk-line--short {
    width: 72%;
  }

  .sk-line--btn {
    width: 100%;
    height: 52px;
    margin-top: 12px;
  }
}
</style>
