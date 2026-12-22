<script setup>
import { computed } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import { effectLabel, effectsOf, storyTypeMeta } from '@/config/story';

const props = defineProps({
  card: { type: Object, required: true },
});

const meta = computed(() => storyTypeMeta(props.card?.type));

const effects = computed(() =>
  effectsOf(props.card)
    .map((effect) => effectLabel(effect))
    .filter(Boolean),
);
</script>

<template>
  <article
    class="story-card"
    :class="`story-card--${card.type || 'event'}`"
    :aria-label="`${meta.label}${card.title ? `：${card.title}` : ''}`"
  >
    <header class="story-card__head">
      <span class="story-card__icon" aria-hidden="true">
        <AppIcon :name="meta.icon" :size="14" />
      </span>
      <span class="story-card__label">{{ meta.label }}</span>
      <span v-if="card.title" class="story-card__title">{{ card.title }}</span>
    </header>
    <p v-if="card.text" class="story-card__text">{{ card.text }}</p>
    <ul v-if="effects.length" class="story-card__effects">
      <li v-for="(label, index) in effects" :key="`${label}-${index}`" class="story-card__effect">
        {{ label }}
      </li>
    </ul>
  </article>
</template>

<style scoped>
.story-card {
  --story-tone: var(--accent, #b9a7ff);
  align-self: center;
  width: min(100%, 640px);
  margin: 0 auto;
  padding: 12px 18px 13px;
  border-radius: 16px;
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.26);
  background:
    linear-gradient(180deg, rgba(var(--accent-rgb, 185, 167, 255), 0.1), rgba(255, 255, 255, 0.025)),
    rgba(15, 12, 30, 0.55);
  box-shadow: 0 12px 28px -22px rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  user-select: text;
  animation: story-card-in 0.42s var(--ease-out, ease-out) both;
}

.story-card--quest_start {
  --story-tone: #8fd3ff;
  border-color: rgba(143, 211, 255, 0.28);
}

.story-card--quest_complete {
  --story-tone: #9fe3b0;
  border-color: rgba(159, 227, 176, 0.28);
}

.story-card--chapter_advance {
  --story-tone: var(--accent, #b9a7ff);
}

.story-card--ending {
  --story-tone: #ffd58a;
  border-color: rgba(255, 213, 138, 0.34);
  background:
    linear-gradient(180deg, rgba(255, 213, 138, 0.1), rgba(255, 255, 255, 0.025)),
    rgba(15, 12, 30, 0.6);
}

.story-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.story-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 999px;
  color: var(--story-tone);
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.story-card__label {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--story-tone);
}

.story-card__title {
  min-width: 0;
  font-family: var(--font-serif);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #fbf6ff;
  overflow-wrap: anywhere;
}

.story-card__text {
  margin-top: 7px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-soft);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.story-card__effects {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.story-card__effect {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--story-tone);
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.08);
  white-space: nowrap;
}

@keyframes story-card-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (max-width: 560px) {
  .story-card {
    padding: 11px 14px 12px;
    border-radius: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .story-card {
    animation: none;
  }
}
</style>
