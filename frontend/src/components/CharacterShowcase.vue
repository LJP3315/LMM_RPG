<script setup>
import { computed } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback } from '@/utils/avatar';
import {
  coreTraitsOf,
  countRealMessages,
  enterLabelOf,
  historyNoteOf,
} from '@/utils/characterSelect';

const props = defineProps({
  character: { type: Object, required: true },
  chapter: { type: String, required: true },
  selecting: { type: Boolean, default: false },
  conversation: { type: Object, default: null },
});

const emit = defineEmits(['enter']);

const themeVars = computed(() => themeToCssVars(getCharacterTheme(props.character.id)));
const coreTraits = computed(() => coreTraitsOf(props.character));
const started = computed(() => countRealMessages(props.conversation) > 0);
const enterLabel = computed(() =>
  enterLabelOf({ selecting: props.selecting, started: started.value }),
);
const historyNote = computed(() => historyNoteOf(props.conversation));
const enterAriaLabel = computed(() => {
  if (props.selecting) return '正在进入对话';
  return started.value
    ? `继续与${props.character.name}的故事`
    : `与${props.character.name}开始相遇`;
});

function onEnter() {
  if (props.selecting) return;
  emit('enter', props.character.id);
}
</script>

<template>
  <section class="showcase" :style="themeVars" :aria-label="`${character.name}的角色介绍`">
    <div :key="`text-${character.id}`" class="showcase__text" aria-live="polite">
      <p class="showcase__chapter">
        <span class="showcase__chapter-word">Chapter</span>
        <span class="showcase__chapter-num">{{ chapter }}</span>
        <span class="showcase__chapter-line" aria-hidden="true"></span>
      </p>

      <h1 class="showcase__name">{{ character.name }}</h1>

      <p class="showcase__meta">
        <span>{{ character.age }} 岁</span>
        <i aria-hidden="true"></i>
        <span>{{ character.identity }}</span>
      </p>

      <ul v-if="coreTraits.length" class="showcase__traits" aria-label="性格关键词">
        <li v-for="trait in coreTraits" :key="trait">{{ trait }}</li>
      </ul>

      <p class="showcase__desc">{{ character.description }}</p>

      <p v-if="character.quote" class="showcase__quote">{{ character.quote }}</p>

      <div class="showcase__actions">
        <button
          type="button"
          class="enter-btn"
          :class="{ 'is-entering': selecting }"
          :disabled="selecting"
          :aria-label="enterAriaLabel"
          @click="onEnter"
        >
          <span class="enter-btn__label">{{ enterLabel }}</span>
          <span class="enter-btn__icon" aria-hidden="true">
            <AppIcon :name="selecting ? 'sparkles' : 'arrow-right'" :size="16" />
          </span>
        </button>
        <p v-if="historyNote" class="showcase__history">{{ historyNote }}</p>
      </div>
    </div>

    <div :key="`art-${character.id}`" class="showcase__figure">
      <img
        class="showcase__art"
        :src="character.avatar || PLACEHOLDER_AVATAR"
        :alt="`${character.name}的全身立绘`"
        draggable="false"
        decoding="async"
        @error="applyAvatarFallback"
      />
    </div>
  </section>
</template>

<style scoped>
.showcase {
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
  color: var(--ink);
}

.showcase__text {
  grid-area: text;
  align-self: center;
  min-width: 0;
  animation: showcase-text-in 0.34s var(--ease-out) both;
}

/* ---------- 文字区 ---------- */
.showcase__chapter {
  display: flex;
  align-items: center;
  gap: 10px;
}

.showcase__chapter-word {
  font-size: 10.5px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--ink-faint);
}

.showcase__chapter-num {
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0.1em;
  color: rgba(var(--accent-rgb), 0.94);
  font-variant-numeric: tabular-nums;
}

.showcase__chapter-line {
  flex: 1;
  max-width: 52px;
  height: 1px;
  background: linear-gradient(90deg, rgba(var(--accent-rgb), 0.5), transparent);
}

.showcase__name {
  margin-top: clamp(10px, 1.6vh, 16px);
  font-family: var(--font-serif);
  font-size: clamp(46px, 4.6vw, 68px);
  font-weight: 700;
  line-height: 1.08;
  letter-spacing: 0.14em;
  color: #fdf8f3;
  text-shadow: 0 4px 28px rgba(0, 0, 0, 0.28);
}

.showcase__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 11px;
  margin-top: 14px;
  font-size: 13.5px;
  letter-spacing: 0.1em;
  color: rgba(246, 240, 251, 0.76);
}

.showcase__meta i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: rgba(var(--accent-rgb), 0.78);
}

.showcase__traits {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin-top: 18px;
}

.showcase__traits li {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.6;
  letter-spacing: 0.18em;
  color: var(--accent-strong);
}

.showcase__traits li::before {
  content: '';
  width: 14px;
  height: 1px;
  background: rgba(var(--accent-rgb), 0.8);
}

.showcase__desc {
  margin-top: 22px;
  max-width: 36em;
  min-height: calc(2.05em * 3);
  font-size: 14.5px;
  line-height: 2.05;
  letter-spacing: 0.04em;
  color: rgba(246, 240, 251, 0.8);
}

.showcase__quote {
  margin-top: 16px;
  min-height: 1.9em;
  font-family: var(--font-serif);
  font-size: 13.5px;
  line-height: 1.9;
  letter-spacing: 0.06em;
  color: rgba(var(--accent-rgb), 0.9);
}

.showcase__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  margin-top: clamp(24px, 3.4vh, 34px);
}

/* ---------- 进入对话按钮 ---------- */
.enter-btn {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  height: 52px;
  padding: 0 10px 0 26px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 999px;
  background-color: var(--accent);
  background-image: linear-gradient(180deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0) 58%);
  color: var(--accent-ink);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.18em;
  cursor: pointer;
  box-shadow: 0 16px 34px -20px rgba(var(--accent-rgb), 0.75);
  transition:
    background-color 0.35s ease,
    box-shadow 0.3s ease,
    transform 0.2s var(--ease-out),
    filter 0.2s ease;
}

.enter-btn__label {
  line-height: 1;
  white-space: nowrap;
}

.enter-btn__icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.12);
  transition: transform 0.25s var(--ease-out);
}

.enter-btn:hover:not(:disabled) {
  filter: brightness(1.06);
  box-shadow: 0 18px 38px -18px rgba(var(--accent-rgb), 0.85);
}

.enter-btn:hover:not(:disabled) .enter-btn__icon {
  transform: translateX(2px);
}

.enter-btn:active:not(:disabled) {
  transform: scale(0.975);
  filter: brightness(0.98);
}

.enter-btn:focus-visible {
  outline: 2px solid rgba(var(--accent-strong), 0.95);
  outline-offset: 3px;
}

.enter-btn:disabled {
  cursor: default;
}

.enter-btn.is-entering .enter-btn__icon {
  background: rgba(0, 0, 0, 0.08);
}

.showcase__history {
  font-size: 11.5px;
  line-height: 1.6;
  letter-spacing: 0.08em;
  color: var(--ink-faint);
}

/* ---------- 立绘区 ---------- */
.showcase__figure {
  grid-area: figure;
  position: relative;
  align-self: stretch;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  animation: showcase-art-in 0.38s var(--ease-out) both;
}

.showcase__figure::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  z-index: 0;
  width: min(62%, 360px);
  height: 22px;
  transform: translateX(-50%);
  background: radial-gradient(50% 50% at 50% 50%, rgba(4, 3, 10, 0.48), transparent 72%);
  filter: blur(4px);
  pointer-events: none;
}

.showcase__art {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  object-position: 50% 100%;
  user-select: none;
  pointer-events: none;
  filter: drop-shadow(0 26px 34px rgba(5, 4, 12, 0.4));
}

@keyframes showcase-text-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes showcase-art-in {
  from {
    opacity: 0;
    transform: translateX(10px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

/* ---------- 平板 ---------- */
@media (max-width: 1120px) {
  .showcase {
    grid-template-columns: minmax(230px, 286px) minmax(0, 1fr);
    gap: clamp(18px, 2.8vw, 36px);
    padding: clamp(18px, 2.8vh, 30px) clamp(18px, 2.6vw, 36px) clamp(16px, 2.4vh, 26px)
      clamp(22px, 3vw, 40px);
  }

  .showcase__name {
    font-size: clamp(40px, 4.4vw, 56px);
  }

  .showcase__meta {
    font-size: 12.5px;
  }

  .showcase__traits li {
    font-size: 12px;
  }

  .showcase__desc {
    font-size: 13.5px;
    line-height: 1.95;
    min-height: calc(1.95em * 3);
  }

  .showcase__quote {
    font-size: 12.5px;
  }
}

@media (max-width: 900px) and (min-width: 761px) {
  .showcase {
    grid-template-columns: minmax(184px, 204px) minmax(0, 1fr);
    gap: 14px;
    padding: 16px 14px 16px 18px;
  }

  .showcase__name {
    font-size: 36px;
    letter-spacing: 0.1em;
  }

  .showcase__meta {
    gap: 6px 8px;
    margin-top: 10px;
    font-size: 11.5px;
    letter-spacing: 0.06em;
  }

  .showcase__traits {
    margin-top: 12px;
    gap: 4px 12px;
  }

  .showcase__traits li {
    font-size: 11px;
    letter-spacing: 0.12em;
  }

  .showcase__desc {
    margin-top: 14px;
    font-size: 12.5px;
    line-height: 1.9;
    min-height: calc(1.9em * 4);
  }

  .showcase__quote {
    margin-top: 10px;
    min-height: calc(1.9em * 2);
    font-size: 12px;
  }

  .showcase__actions {
    gap: 8px 12px;
    margin-top: 18px;
  }

  .enter-btn {
    height: 46px;
    gap: 8px;
    padding: 0 7px 0 17px;
    font-size: 12.5px;
    letter-spacing: 0.12em;
  }

  .enter-btn__icon {
    width: 28px;
    height: 28px;
  }

  .showcase__history {
    font-size: 10.5px;
  }
}

/* 竖屏平板：立绘相对文字垂直居中，避免顶部出现大片空白 */
@media (max-width: 900px) and (min-width: 761px) and (orientation: portrait) {
  .showcase__figure::after {
    display: none;
  }

  .showcase__art {
    object-position: 50% 50%;
  }
}

/* 矮屏笔记本：收紧纵向留白 */
@media (max-height: 680px) and (min-width: 761px) {
  .showcase {
    padding-top: 14px;
    padding-bottom: 14px;
  }

  .showcase__name {
    margin-top: 8px;
    font-size: clamp(36px, 4vw, 52px);
  }

  .showcase__meta {
    margin-top: 8px;
  }

  .showcase__traits {
    margin-top: 12px;
  }

  .showcase__desc {
    margin-top: 14px;
    min-height: calc(1.85em * 3);
    font-size: 13px;
    line-height: 1.85;
  }

  .showcase__quote {
    margin-top: 10px;
    font-size: 12.5px;
  }

  .showcase__actions {
    margin-top: 18px;
  }

  .enter-btn {
    height: 46px;
  }
}

/* ---------- 移动端：立绘在上，信息在下 ---------- */
@media (max-width: 760px) {
  .showcase {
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

  .showcase__figure {
    align-self: auto;
    width: 100%;
    height: clamp(300px, 46vh, 460px);
  }

  .showcase__figure::after {
    width: min(56%, 240px);
    height: 16px;
  }

  .showcase__text {
    align-self: auto;
    width: 100%;
  }

  .showcase__name {
    margin-top: 10px;
    font-size: clamp(36px, 10vw, 48px);
  }

  .showcase__meta {
    margin-top: 12px;
    gap: 7px 9px;
    font-size: 12.5px;
  }

  .showcase__traits {
    margin-top: 14px;
    gap: 4px 14px;
  }

  .showcase__traits li {
    font-size: 12px;
  }

  .showcase__desc {
    margin-top: 16px;
    min-height: 0;
    font-size: 14px;
    line-height: 1.95;
  }

  .showcase__quote {
    margin-top: 12px;
    min-height: 0;
    font-size: 12.5px;
  }

  .showcase__actions {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    margin-top: 22px;
  }

  .enter-btn {
    justify-content: center;
    width: 100%;
    height: 52px;
    padding: 0 18px;
    font-size: 14px;
  }

  .enter-btn__icon {
    width: 30px;
    height: 30px;
  }

  .showcase__history {
    text-align: center;
  }
}

@media (max-width: 380px) {
  .showcase {
    padding-left: 16px;
    padding-right: 16px;
  }
}
</style>
