<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import AmbientBackdrop from '@/components/AmbientBackdrop.vue';
import AppIcon from '@/components/AppIcon.vue';
import AppLogo from '@/components/AppLogo.vue';
import CharacterCard from '@/components/CharacterCard.vue';
import { DEFAULT_THEME, themeToCssVars } from '@/config/characterThemes';
import { useCharacterStore } from '@/stores/characters';
import { useChatStore } from '@/stores/chat';

const router = useRouter();
const characterStore = useCharacterStore();
const chatStore = useChatStore();

const pageVars = themeToCssVars(DEFAULT_THEME);
const selectingId = ref('');

/** 进入对话前留给“选中”动画的时长（毫秒） */
const ENTER_DELAY_MS = 420;
let enterTimer = null;

const characters = computed(() => characterStore.list);
const showSkeleton = computed(() => characterStore.loading && characters.value.length === 0);
const showError = computed(
  () => !characterStore.loading && Boolean(characterStore.error) && characters.value.length === 0,
);

function chapterOf(index) {
  return String(index + 1).padStart(2, '0');
}

async function loadRoster(force = false) {
  const list = await characterStore.load({ force });
  if (characterStore.loaded && Array.isArray(list) && list.length > 0) {
    chatStore.hydrate(list);
  }
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function onSelect(characterId) {
  if (selectingId.value) return;
  selectingId.value = characterId;
  const delay = prefersReducedMotion() ? 0 : ENTER_DELAY_MS;
  enterTimer = window.setTimeout(() => {
    enterTimer = null;
    router.push({ name: 'chat', params: { characterId } });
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
    <AmbientBackdrop :theme="DEFAULT_THEME" />

    <div class="select-page__inner">
      <header class="select-header">
        <AppLogo />
        <div class="select-header__meta">
          <span class="select-header__pill">
            <AppIcon name="sparkles" :size="13" />
            <span>AI 角色互动小说</span>
          </span>
          <span class="select-header__vol">Vol. 01 · 三段相遇</span>
        </div>
      </header>

      <main class="select-main">
        <section class="select-hero">
          <p class="select-hero__eyebrow">
            <span class="select-hero__line" aria-hidden="true"></span>
            <span>三段相遇 · 三种心跳</span>
            <span class="select-hero__line" aria-hidden="true"></span>
          </p>
          <h1 class="select-hero__title">
            Echoes <span class="select-hero__dot" aria-hidden="true">·</span>
            <span class="select-hero__cn">心语回响</span>
          </h1>
          <p class="select-hero__lead">当话语落下，总有人在同一片夜色里回应你。</p>
          <p class="select-hero__sub">
            选一位同行者，推开属于你们的故事。每一次回应，都由角色真实的性格生长出来。
          </p>
        </section>

        <section class="roster" aria-label="选择同行者" :aria-busy="characterStore.loading ? 'true' : 'false'">
          <div v-if="showSkeleton" class="roster__grid" role="status" aria-live="polite">
            <span class="sr-only">正在加载角色档案…</span>
            <div v-for="index in 3" :key="index" class="skeleton-card" aria-hidden="true">
              <span class="skeleton-card__chapter"></span>
              <span class="skeleton-card__title"></span>
              <span class="skeleton-card__tag"></span>
              <span class="skeleton-card__line"></span>
              <span class="skeleton-card__line skeleton-card__line--short"></span>
              <span class="skeleton-card__pill"></span>
            </div>
          </div>

          <div v-else-if="showError" class="roster-error" role="alert">
            <span class="roster-error__icon" aria-hidden="true">
              <AppIcon name="alert" :size="22" />
            </span>
            <h2 class="roster-error__title">没能翻开角色档案</h2>
            <p class="roster-error__text">{{ characterStore.error }}</p>
            <button type="button" class="roster-error__retry" @click="loadRoster(true)">
              <AppIcon name="retry" :size="15" />
              <span>重新加载</span>
            </button>
          </div>

          <ul v-else class="roster__grid">
            <li v-for="(character, index) in characters" :key="character.id" class="roster__item">
              <CharacterCard
                :character="character"
                :chapter="chapterOf(index)"
                :selecting="selectingId === character.id"
                :dimmed="Boolean(selectingId) && selectingId !== character.id"
                :conversation="chatStore.conversations[character.id] || null"
                @select="onSelect"
              />
            </li>
          </ul>
        </section>
      </main>

      <footer class="select-footer">
        <span>Echoes · 心语回响</span>
        <i aria-hidden="true"></i>
        <span>对话记录仅保存在当前浏览器</span>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.select-page {
  position: relative;
  min-height: 100vh;
  min-height: 100dvh;
  overflow: hidden;
  color: var(--ink);
}

.select-page__inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 1480px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
  padding: clamp(16px, 2.4vw, 28px) clamp(18px, 4vw, 56px) clamp(14px, 2vh, 22px);
}

/* ---------- 顶栏 ---------- */
.select-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: none;
}

.select-header__meta {
  display: flex;
  align-items: center;
  gap: 14px;
}

.select-header__pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 13px;
  border-radius: 999px;
  font-size: 11.5px;
  letter-spacing: 0.14em;
  color: rgba(255, 248, 240, 0.86);
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  white-space: nowrap;
}

.select-header__pill :deep(svg) {
  color: #f5d9b8;
}

.select-header__vol {
  font-size: 11px;
  letter-spacing: 0.2em;
  color: var(--ink-faint);
  white-space: nowrap;
}

/* ---------- 主体 ---------- */
.select-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: clamp(20px, 3.4vh, 38px);
  padding: clamp(18px, 3.6vh, 40px) 0 clamp(16px, 2.4vh, 28px);
}

.select-hero {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.select-hero__eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  font-size: 11.5px;
  letter-spacing: 0.34em;
  text-indent: 0.34em;
  color: rgba(236, 226, 250, 0.72);
}

.select-hero__line {
  width: 34px;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(226, 208, 255, 0.6));
}

.select-hero__line:last-child {
  transform: scaleX(-1);
}

.select-hero__title {
  margin-top: 14px;
  font-family: var(--font-serif);
  font-size: clamp(38px, 4.7vw, 64px);
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: 0.03em;
  background: linear-gradient(102deg, #fff8ee 4%, #e3d2ff 46%, #b3d9ff 96%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 8px 34px rgba(150, 124, 255, 0.32));
  white-space: nowrap;
}

.select-hero__dot {
  display: inline-block;
  margin: 0 0.08em;
  color: #f2c8a4;
  -webkit-text-fill-color: #f2c8a4;
  transform: translateY(-0.04em);
}

.select-hero__cn {
  letter-spacing: 0.08em;
}

.select-hero__lead {
  margin-top: 16px;
  font-size: clamp(15px, 1.35vw, 18px);
  letter-spacing: 0.1em;
  color: rgba(250, 244, 255, 0.9);
}

.select-hero__sub {
  margin-top: 8px;
  max-width: 560px;
  font-size: 12.5px;
  line-height: 1.8;
  letter-spacing: 0.04em;
  color: var(--ink-faint);
}

/* ---------- 角色卡列表 ---------- */
.roster {
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
}

.roster__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: clamp(14px, 1.8vw, 24px);
  align-items: stretch;
}

.roster__item {
  height: clamp(400px, 52vh, 520px);
  min-width: 0;
}

/* 骨架屏 */
.skeleton-card {
  position: relative;
  height: clamp(400px, 52vh, 520px);
  border-radius: 30px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.1);
  padding: 28px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.skeleton-card::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 32%, rgba(255, 255, 255, 0.09) 48%, transparent 64%);
  transform: translateX(-100%);
  animation: skeleton-sweep 1.8s ease-in-out infinite;
}

.skeleton-card span {
  display: block;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.09);
}

.skeleton-card__chapter {
  width: 56px;
  height: 14px;
  margin-bottom: auto;
}

.skeleton-card__title {
  width: 46%;
  height: 34px;
  border-radius: 12px !important;
}

.skeleton-card__tag {
  width: 62%;
  height: 20px;
  border-radius: 999px !important;
}

.skeleton-card__line {
  width: 92%;
  height: 12px;
}

.skeleton-card__line--short {
  width: 68%;
}

.skeleton-card__pill {
  width: 120px;
  height: 36px;
  margin-top: 14px;
  border-radius: 999px !important;
}

@keyframes skeleton-sweep {
  to {
    transform: translateX(100%);
  }
}

/* 加载失败 */
.roster-error {
  max-width: 480px;
  margin: 0 auto;
  padding: 34px 28px 30px;
  text-align: center;
  border-radius: 28px;
  background: rgba(22, 18, 42, 0.68);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  display: flex;
  flex-direction: column;
  align-items: center;
}

.roster-error__icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  color: #ffcfc2;
  background: rgba(255, 150, 130, 0.14);
  border: 1px solid rgba(255, 170, 150, 0.3);
}

.roster-error__title {
  margin-top: 16px;
  font-family: var(--font-serif);
  font-size: 21px;
  font-weight: 600;
  letter-spacing: 0.06em;
}

.roster-error__text {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--ink-soft);
}

.roster-error__retry {
  margin-top: 20px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  padding: 0 22px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: linear-gradient(135deg, #d9c9ff, #a48ff0);
  color: #1c1533;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  cursor: pointer;
  box-shadow: 0 12px 28px -12px rgba(140, 120, 230, 0.7);
  transition:
    transform 0.2s var(--ease-out),
    filter 0.2s ease;
}

.roster-error__retry:hover {
  transform: translateY(-1px);
  filter: brightness(1.05);
}

.roster-error__retry:active {
  transform: scale(0.97);
}

/* ---------- 页脚 ---------- */
.select-footer {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 11px;
  letter-spacing: 0.16em;
  color: rgba(226, 218, 242, 0.42);
  white-space: nowrap;
}

.select-footer i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
}

/* ---------- 响应式 ---------- */
@media (max-height: 820px) and (min-width: 901px) {
  .select-main {
    gap: 18px;
    padding: 12px 0 14px;
  }

  .select-hero__title {
    margin-top: 10px;
    font-size: clamp(34px, 4vw, 50px);
  }

  .select-hero__lead {
    margin-top: 10px;
  }

  .select-hero__sub {
    margin-top: 4px;
  }
}

@media (max-width: 1080px) {
  .roster {
    max-width: 980px;
  }

  .select-hero__sub {
    max-width: 500px;
  }
}

@media (max-width: 900px) {
  .select-header__vol {
    display: none;
  }

  .select-main {
    justify-content: flex-start;
    gap: 22px;
    padding-top: 26px;
  }

  .select-hero__title {
    font-size: clamp(32px, 8.6vw, 50px);
  }

  .select-hero__sub {
    font-size: 12px;
    padding: 0 6px;
  }

  .roster {
    max-width: 520px;
  }

  .roster__grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }

  .roster__item {
    height: clamp(380px, 62vh, 440px);
  }

  .skeleton-card {
    height: clamp(380px, 62vh, 440px);
  }

  .select-footer {
    margin-top: 22px;
    flex-wrap: wrap;
    row-gap: 4px;
  }
}

@media (max-width: 520px) {
  .select-page__inner {
    padding-left: 16px;
    padding-right: 16px;
  }

  .select-header__pill {
    padding: 5px 10px;
    font-size: 10.5px;
    letter-spacing: 0.08em;
  }

  .select-hero__eyebrow {
    font-size: 10.5px;
    letter-spacing: 0.26em;
    gap: 10px;
  }

  .select-hero__line {
    width: 20px;
  }

  .select-hero__lead {
    font-size: 14px;
    letter-spacing: 0.06em;
  }
}
</style>
