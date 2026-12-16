<script setup>
import { computed } from 'vue';
import {
  DEFAULT_ATMOSPHERE,
  atmosphereToCssVars,
  getCharacterAtmosphere,
} from '@/config/characterThemes';

const props = defineProps({
  characters: { type: Array, default: () => [] },
  activeId: { type: String, default: '' },
});

const baseVars = computed(() => atmosphereToCssVars(DEFAULT_ATMOSPHERE));

// 每位角色一层氛围底色，切换时通过透明度交叉淡入淡出，避免渐变直接跳变
const layers = computed(() =>
  props.characters.map((character) => ({
    id: character.id,
    vars: atmosphereToCssVars(getCharacterAtmosphere(character.id)),
  })),
);
</script>

<template>
  <div class="story-backdrop" aria-hidden="true">
    <div class="story-backdrop__layer story-backdrop__layer--base" :style="baseVars"></div>
    <div
      v-for="layer in layers"
      :key="layer.id"
      class="story-backdrop__layer"
      :class="{ 'is-active': layer.id === activeId }"
      :style="layer.vars"
    ></div>
    <div class="story-backdrop__grain"></div>
    <div class="story-backdrop__vignette"></div>
  </div>
</template>

<style scoped>
.story-backdrop {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  background: #0c0a15;
}

.story-backdrop__layer {
  position: absolute;
  inset: 0;
  z-index: 0;
  opacity: 0;
  transition: opacity 0.55s ease;
  background:
    radial-gradient(58% 76% at 71% 42%, var(--atmo-light-1) 0%, transparent 66%),
    radial-gradient(52% 58% at 14% 88%, var(--atmo-light-2) 0%, transparent 72%),
    linear-gradient(156deg, var(--atmo-bg-1) 0%, var(--atmo-bg-2) 48%, var(--atmo-bg-3) 100%);
}

.story-backdrop__layer--base {
  opacity: 1;
}

.story-backdrop__layer.is-active {
  z-index: 1;
  opacity: 1;
}

/* 极淡的斜向天光 + 底部地面阴影，让立绘自然落地 */
.story-backdrop__layer::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    linear-gradient(114deg, transparent 44%, rgba(255, 255, 255, 0.035) 53%, transparent 63%),
    radial-gradient(72% 46% at 68% 106%, rgba(5, 4, 12, 0.62) 0%, transparent 72%);
}

/* 细腻的胶片颗粒：使用内联 SVG 噪声，不引入额外图片资源 */
.story-backdrop__grain {
  position: absolute;
  inset: 0;
  z-index: 2;
  opacity: 0.05;
  mix-blend-mode: overlay;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E");
  background-size: 160px 160px;
}

.story-backdrop__vignette {
  position: absolute;
  inset: 0;
  z-index: 3;
  background:
    linear-gradient(90deg, rgba(7, 6, 14, 0.52) 0%, rgba(7, 6, 14, 0.2) 21%, transparent 45%),
    linear-gradient(
      0deg,
      rgba(5, 4, 10, 0.5) 0%,
      transparent 26%,
      transparent 84%,
      rgba(5, 4, 10, 0.32) 100%
    ),
    radial-gradient(125% 100% at 60% 42%, transparent 48%, rgba(5, 4, 12, 0.55) 100%);
}

@media (max-width: 760px) {
  .story-backdrop__layer {
    background:
      radial-gradient(92% 52% at 50% 26%, var(--atmo-light-1) 0%, transparent 70%),
      radial-gradient(80% 44% at 10% 96%, var(--atmo-light-2) 0%, transparent 74%),
      linear-gradient(170deg, var(--atmo-bg-1) 0%, var(--atmo-bg-2) 52%, var(--atmo-bg-3) 100%);
  }

  .story-backdrop__layer::after {
    background:
      linear-gradient(114deg, transparent 46%, rgba(255, 255, 255, 0.03) 54%, transparent 64%),
      radial-gradient(90% 40% at 50% 40%, rgba(5, 4, 12, 0.42) 0%, transparent 74%);
  }

  .story-backdrop__vignette {
    background:
      linear-gradient(
        0deg,
        rgba(5, 4, 10, 0.52) 0%,
        transparent 30%,
        transparent 86%,
        rgba(5, 4, 10, 0.34) 100%
      ),
      radial-gradient(130% 90% at 50% 38%, transparent 50%, rgba(5, 4, 12, 0.5) 100%);
  }
}
</style>
