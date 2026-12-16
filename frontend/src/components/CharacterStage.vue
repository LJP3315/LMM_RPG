<script setup>
import { computed } from 'vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback } from '@/utils/avatar';

const props = defineProps({
  character: { type: Object, required: true },
  chapter: { type: String, required: true },
});

const themeVars = computed(() => themeToCssVars(getCharacterTheme(props.character.id)));
</script>

<template>
  <section class="stage" :style="themeVars" :aria-label="`${character.name}的角色介绍`">
    <div class="stage__visual">
      <div class="stage__glow" aria-hidden="true"></div>
      <div class="stage__halo" aria-hidden="true"></div>
      <span class="stage__chapter" aria-hidden="true">{{ chapter }}</span>

      <div class="stage__portrait">
        <img
          :src="character.avatar || PLACEHOLDER_AVATAR"
          :alt="`${character.name}的立绘`"
          draggable="false"
          @error="applyAvatarFallback"
        />
      </div>
    </div>

    <div class="stage__info">
      <p class="stage__eyebrow">
        <span class="stage__line" aria-hidden="true"></span>
        <span>{{ character.identity }} · {{ character.age }} 岁</span>
      </p>
      <h1 class="stage__name">{{ character.name }}</h1>
      <ul class="stage__tags" aria-label="性格标签">
        <li v-for="tag in character.personality" :key="tag">{{ tag }}</li>
      </ul>
      <p v-if="character.quote" class="stage__quote">{{ character.quote }}</p>
    </div>
  </section>
</template>

<style scoped>
.stage {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  border-radius: 28px;
  overflow: hidden;
  isolation: isolate;
  background: var(--stage-bg);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow:
    0 24px 60px -28px rgba(0, 0, 0, 0.62),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
}

/* ---------------- 立绘区 ---------------- */
.stage__visual {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.stage__glow {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background:
    radial-gradient(80% 70% at 50% 18%, rgba(255, 255, 255, 0.1), transparent 62%),
    linear-gradient(180deg, transparent 66%, rgba(8, 6, 16, 0.5) 100%);
}

.stage__halo {
  position: absolute;
  z-index: 1;
  left: 50%;
  top: 42%;
  width: min(88%, 300px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(var(--accent-rgb), 0.5) 0%,
    rgba(var(--accent-rgb), 0.16) 46%,
    transparent 70%
  );
  border: 1px solid rgba(var(--accent-rgb), 0.16);
  pointer-events: none;
}

.stage__chapter {
  position: absolute;
  left: 8px;
  bottom: -18px;
  z-index: 1;
  font-family: var(--font-serif);
  font-size: clamp(104px, 9vw, 156px);
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.05em;
  color: rgba(255, 255, 255, 0.07);
  pointer-events: none;
  user-select: none;
}

.stage__portrait {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  overflow: hidden;
  pointer-events: none;
}

.stage__portrait img {
  flex: none;
  height: 96%;
  width: auto;
  max-width: none;
  object-fit: contain;
  object-position: bottom center;
  filter: drop-shadow(0 18px 30px rgba(0, 0, 0, 0.42));
  animation: stage-float 6.5s ease-in-out infinite;
}

/* ---------------- 角色信息 ---------------- */
.stage__info {
  position: relative;
  z-index: 3;
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 14px 18px 18px;
  background: linear-gradient(180deg, rgba(10, 8, 20, 0.12), rgba(10, 8, 20, 0.5));
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.stage__eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 10.5px;
  letter-spacing: 0.14em;
  color: rgba(255, 248, 242, 0.74);
  white-space: nowrap;
}

.stage__line {
  width: 18px;
  height: 1px;
  flex: none;
  background: var(--accent);
  box-shadow: 0 0 10px rgba(var(--accent-rgb), 0.8);
}

.stage__name {
  font-family: var(--font-serif);
  font-size: clamp(28px, 2.5vw, 40px);
  font-weight: 700;
  letter-spacing: 0.1em;
  line-height: 1.15;
  color: #fffaf6;
  text-shadow: 0 4px 26px rgba(0, 0, 0, 0.4);
}

.stage__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.stage__tags li {
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  letter-spacing: 0.04em;
  line-height: 1.45;
  color: #fff7f0;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(var(--accent-rgb), 0.3);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.stage__quote {
  margin-top: 2px;
  font-family: var(--font-serif);
  font-size: 12.5px;
  line-height: 1.7;
  letter-spacing: 0.03em;
  color: rgba(255, 246, 238, 0.76);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

@keyframes stage-float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(6px);
  }
}

/* 面板变窄时略微缩小立绘，避免人物被两侧裁切 */
@media (max-width: 1280px) {
  .stage__portrait img {
    height: 90%;
  }
}

@media (max-width: 1120px) {
  .stage__portrait img {
    height: 82%;
  }
}

/* ---------------- 窄屏：横幅式角色介绍 ---------------- */
@media (max-width: 720px) {
  .stage {
    flex: none;
    height: clamp(148px, 21vh, 190px);
    border-radius: 22px;
  }

  .stage__visual {
    position: absolute;
    inset: 0;
  }

  .stage__portrait {
    left: auto;
    right: 2%;
    width: 42%;
    align-items: stretch;
    justify-content: flex-end;
  }

  .stage__portrait img {
    height: 100%;
    width: 100%;
    object-fit: cover;
    object-position: 50% 6%;
    animation: none;
  }

  .stage__halo {
    left: auto;
    right: 4%;
    top: 50%;
    width: 156px;
    transform: translateY(-50%);
  }

  .stage__chapter {
    font-size: 104px;
    bottom: -14px;
    left: 6px;
  }

  .stage__info {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 58%;
    justify-content: center;
    gap: 4px;
    padding: 12px 6px 12px 18px;
    background: none;
    border-top: none;
    pointer-events: none;
  }

  .stage__eyebrow {
    gap: 6px;
    font-size: 10px;
    letter-spacing: 0.1em;
  }

  .stage__line {
    width: 14px;
  }

  .stage__name {
    font-size: 29px;
  }

  .stage__tags li {
    padding: 2px 8px;
    font-size: 10px;
  }

  .stage__quote {
    display: none;
  }
}

@media (max-width: 360px) {
  .stage__tags li:nth-child(n + 3) {
    display: none;
  }
}
</style>
