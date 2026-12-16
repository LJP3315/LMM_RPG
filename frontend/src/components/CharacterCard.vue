<script setup>
import { computed } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback } from '@/utils/avatar';
import { relativeTime } from '@/utils/message';

const props = defineProps({
  character: { type: Object, required: true },
  chapter: { type: String, required: true },
  selecting: { type: Boolean, default: false },
  dimmed: { type: Boolean, default: false },
  conversation: { type: Object, default: null },
});

const emit = defineEmits(['select']);

const themeVars = computed(() => themeToCssVars(getCharacterTheme(props.character.id)));

const realMessages = computed(() =>
  (props.conversation?.messages || []).filter((message) => !message.isGreeting),
);

const started = computed(() => realMessages.value.length > 0);

const timeLabel = computed(() => {
  if (!started.value) return '';
  const lastActiveTime = props.conversation?.lastActiveTime;
  return Number.isFinite(lastActiveTime) ? relativeTime(lastActiveTime) : '';
});

const ctaLabel = computed(() => {
  if (props.selecting) return '正在进入…';
  if (started.value) return `继续篇章 · ${realMessages.value.length} 条回响`;
  return '开启篇章';
});

function onActivate() {
  if (props.selecting || props.dimmed) return;
  emit('select', props.character.id);
}
</script>

<template>
  <article
    class="char-card"
    :class="{ 'is-selecting': selecting, 'is-dimmed': dimmed }"
    :style="themeVars"
    role="button"
    tabindex="0"
    :aria-label="`与${character.name}对话，${character.age} 岁，${character.identity}。${ctaLabel}`"
    :aria-disabled="selecting || dimmed ? 'true' : undefined"
    @click="onActivate"
    @keydown.enter.prevent="onActivate"
    @keydown.space.prevent="onActivate"
  >
    <div class="char-card__bg" aria-hidden="true"></div>
    <div class="char-card__halo" aria-hidden="true"></div>
    <span class="char-card__chapter" aria-hidden="true">{{ chapter }}</span>

    <div class="char-card__portrait" aria-hidden="true">
      <img
        :src="character.avatar || PLACEHOLDER_AVATAR"
        alt=""
        draggable="false"
        @error="applyAvatarFallback"
      />
    </div>

    <div class="char-card__shade" aria-hidden="true"></div>

    <div class="char-card__content">
      <p class="char-card__kicker">
        <span>Chapter {{ chapter }}</span>
        <i aria-hidden="true"></i>
        <span>{{ character.identity }}</span>
      </p>
      <div class="char-card__name-row">
        <h2 class="char-card__name">{{ character.name }}</h2>
        <span class="char-card__age">{{ character.age }} 岁</span>
      </div>
      <ul class="char-card__tags" aria-label="性格标签">
        <li v-for="tag in character.personality" :key="tag">{{ tag }}</li>
      </ul>
      <p class="char-card__desc">{{ character.description }}</p>
      <div class="char-card__foot">
        <span class="char-card__cta">
          <span>{{ ctaLabel }}</span>
          <AppIcon :name="selecting ? 'sparkles' : 'arrow-right'" :size="15" />
        </span>
        <span v-if="timeLabel" class="char-card__time">{{ timeLabel }}</span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.char-card {
  position: relative;
  height: 100%;
  border-radius: 30px;
  overflow: hidden;
  cursor: pointer;
  background: var(--card-bg);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow:
    0 26px 60px -24px rgba(0, 0, 0, 0.65),
    inset 0 1px 0 rgba(255, 255, 255, 0.25);
  isolation: isolate;
  user-select: none;
  outline: none;
  transition:
    transform 0.45s var(--ease-out),
    box-shadow 0.45s var(--ease-out),
    opacity 0.35s ease,
    border-color 0.35s ease,
    filter 0.35s ease;
}

.char-card::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  background: linear-gradient(115deg, transparent 36%, rgba(255, 255, 255, 0.24) 48%, transparent 60%);
  transform: translateX(-125%);
  transition: transform 0.95s var(--ease-out);
  mix-blend-mode: soft-light;
}

.char-card:hover::after,
.char-card:focus-visible::after,
.char-card.is-selecting::after {
  transform: translateX(125%);
}

.char-card:hover {
  transform: translateY(-10px);
  border-color: rgba(255, 255, 255, 0.36);
  box-shadow:
    0 38px 72px -24px rgba(0, 0, 0, 0.72),
    0 0 0 1px rgba(var(--accent-rgb), 0.5),
    0 20px 54px -18px rgba(var(--accent-rgb), 0.5);
}

.char-card:focus-visible {
  box-shadow:
    0 0 0 3px rgba(var(--accent-rgb), 0.85),
    0 26px 60px -24px rgba(0, 0, 0, 0.65);
}

.char-card.is-selecting {
  transform: translateY(-14px) scale(1.03);
  border-color: rgba(255, 255, 255, 0.7);
  box-shadow:
    0 0 0 2px rgba(var(--accent-rgb), 0.95),
    0 34px 84px -16px rgba(var(--accent-rgb), 0.6);
}

.char-card.is-selecting .char-card__portrait img {
  transform: scale(1.07) translateY(-8px);
}

.char-card.is-selecting .char-card__halo {
  transform: scale(1.12);
}

.char-card.is-dimmed {
  opacity: 0.4;
  transform: scale(0.97);
  filter: saturate(0.65);
  pointer-events: none;
}

.char-card__bg {
  position: absolute;
  inset: 0;
  z-index: 1;
  background:
    radial-gradient(120% 80% at 78% 16%, rgba(255, 255, 255, 0.34), transparent 55%),
    linear-gradient(180deg, transparent 40%, rgba(10, 7, 18, 0.2) 62%, rgba(8, 6, 16, 0.86) 100%);
}

.char-card__halo {
  position: absolute;
  z-index: 1;
  top: 7%;
  right: 4%;
  width: 62%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.34) 0%, rgba(255, 255, 255, 0.1) 38%, transparent 68%);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow:
    0 0 0 16px rgba(255, 255, 255, 0.05),
    0 0 0 17px rgba(255, 255, 255, 0.12);
  transition: transform 0.6s var(--ease-out);
}

.char-card:hover .char-card__halo {
  transform: scale(1.06);
}

.char-card__chapter {
  position: absolute;
  top: 6px;
  left: 20px;
  z-index: 2;
  font-family: var(--font-serif);
  font-size: clamp(84px, 8vw, 122px);
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.04em;
  color: rgba(255, 255, 255, 0.17);
  pointer-events: none;
}

.char-card__portrait {
  position: absolute;
  z-index: 2;
  right: -9%;
  bottom: -2%;
  height: 104%;
  aspect-ratio: 480 / 640;
  pointer-events: none;
}

.char-card__portrait img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: bottom center;
  filter: drop-shadow(0 18px 28px rgba(10, 6, 20, 0.42));
  transform-origin: 50% 100%;
  transition: transform 0.6s var(--ease-out);
}

.char-card:hover .char-card__portrait img {
  transform: scale(1.055) translateY(-6px) rotate(-0.6deg);
}

.char-card__shade {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    transparent 32%,
    rgba(12, 8, 22, 0.52) 55%,
    rgba(10, 7, 18, 0.9) 80%,
    rgba(8, 6, 14, 0.97) 100%
  );
}

.char-card__content {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 20px 22px 20px;
  color: #fff7f0;
}

.char-card__kicker {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  letter-spacing: 0.14em;
  color: rgba(255, 246, 238, 0.76);
  text-transform: uppercase;
  white-space: nowrap;
}

.char-card__kicker i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--accent-strong);
  box-shadow: 0 0 8px var(--accent);
  flex: none;
}

.char-card__name-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-top: 4px;
}

.char-card__name {
  font-family: var(--font-serif);
  font-size: clamp(36px, 3.2vw, 44px);
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.2;
  color: #fffaf5;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.4);
}

.char-card__age {
  font-size: 12.5px;
  letter-spacing: 0.06em;
  color: rgba(255, 246, 238, 0.66);
}

.char-card__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.char-card__tags li {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  letter-spacing: 0.06em;
  line-height: 1.4;
  color: #fff8f1;
  background: rgba(255, 255, 255, 0.13);
  border: 1px solid rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.char-card__desc {
  margin-top: 10px;
  font-size: 12.5px;
  line-height: 1.72;
  color: rgba(255, 246, 238, 0.82);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.char-card__foot {
  width: 100%;
  margin-top: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.char-card__cta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px 9px 16px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #fff;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  transition:
    background 0.3s ease,
    gap 0.3s var(--ease-out),
    border-color 0.3s ease;
}

.char-card__cta :deep(svg) {
  transition: transform 0.3s var(--ease-out);
}

.char-card:hover .char-card__cta,
.char-card.is-selecting .char-card__cta {
  gap: 12px;
  background: rgba(255, 255, 255, 0.22);
  border-color: rgba(255, 255, 255, 0.42);
}

.char-card:hover .char-card__cta :deep(svg) {
  transform: translateX(3px);
}

.char-card__time {
  font-size: 11px;
  letter-spacing: 0.04em;
  color: rgba(255, 246, 238, 0.55);
  white-space: nowrap;
}

@media (max-width: 1100px) {
  .char-card__name {
    font-size: 34px;
  }

  .char-card__chapter {
    font-size: 84px;
  }
}

@media (max-width: 900px) {
  .char-card {
    height: clamp(380px, 62vh, 440px);
  }

  .char-card__name {
    font-size: 38px;
  }

  .char-card__chapter {
    font-size: 104px;
  }
}

@media (max-width: 420px) {
  .char-card__content {
    padding: 18px 18px 18px;
  }

  .char-card__desc {
    font-size: 12px;
  }
}
</style>
