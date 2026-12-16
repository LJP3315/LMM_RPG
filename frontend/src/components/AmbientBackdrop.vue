<script setup>
import { DEFAULT_THEME } from '@/config/characterThemes';

defineProps({
  theme: { type: Object, default: () => DEFAULT_THEME },
});

// 确定性的星点分布：每次渲染位置一致，避免闪烁跳动
const particles = Array.from({ length: 22 }, (_, index) => {
  const seed = index + 1;
  const r1 = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const r2 = Math.abs(Math.sin(seed * 78.233) * 12345.6789) % 1;
  const r3 = Math.abs(Math.sin(seed * 39.425) * 5432.1) % 1;
  return {
    left: `${(r1 * 100).toFixed(2)}%`,
    top: `${(r2 * 100).toFixed(2)}%`,
    size: `${(1.4 + r3 * 2.4).toFixed(2)}px`,
    delay: `${(-r1 * 11).toFixed(2)}s`,
    duration: `${(6 + r2 * 8).toFixed(2)}s`,
    opacity: (0.3 + r3 * 0.5).toFixed(2),
  };
});
</script>

<template>
  <div class="ambient" aria-hidden="true">
    <div class="ambient__orb ambient__orb--1"></div>
    <div class="ambient__orb ambient__orb--2"></div>
    <div class="ambient__orb ambient__orb--3"></div>
    <div class="ambient__mist"></div>
    <div class="ambient__stars">
      <span
        v-for="(particle, index) in particles"
        :key="index"
        class="ambient__star"
        :style="{
          left: particle.left,
          top: particle.top,
          width: particle.size,
          height: particle.size,
          animationDelay: particle.delay,
          animationDuration: particle.duration,
          '--star-o': particle.opacity,
        }"
      ></span>
    </div>
    <div class="ambient__vignette"></div>
  </div>
</template>

<style scoped>
.ambient {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  background: linear-gradient(160deg, var(--bg-1, #17132e) 0%, var(--bg-2, #241b45) 46%, var(--bg-3, #0c0a1a) 100%);
  transition: background 0.6s ease;
}

.ambient__orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(90px);
  will-change: transform;
  opacity: 0.92;
}

.ambient__orb--1 {
  width: 54vw;
  height: 54vw;
  max-width: 780px;
  max-height: 780px;
  top: -20%;
  left: -12%;
  background: var(--orb-1, rgba(124, 98, 230, 0.55));
  animation: orb-drift-1 22s ease-in-out infinite alternate;
}

.ambient__orb--2 {
  width: 46vw;
  height: 46vw;
  max-width: 660px;
  max-height: 660px;
  bottom: -20%;
  right: -10%;
  background: var(--orb-2, rgba(224, 124, 168, 0.32));
  animation: orb-drift-2 27s ease-in-out infinite alternate;
}

.ambient__orb--3 {
  width: 36vw;
  height: 36vw;
  max-width: 500px;
  max-height: 500px;
  top: 30%;
  left: 40%;
  background: var(--orb-3, rgba(110, 170, 240, 0.25));
  animation: orb-drift-3 31s ease-in-out infinite alternate;
}

.ambient__mist {
  position: absolute;
  inset: 0;
  background: radial-gradient(62% 44% at 50% 0%, rgba(255, 255, 255, 0.09), transparent 70%);
}

.ambient__stars {
  position: absolute;
  inset: 0;
}

.ambient__star {
  position: absolute;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 0 8px rgba(255, 255, 255, 0.85);
  opacity: 0;
  animation-name: star-twinkle;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
}

.ambient__vignette {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(120% 95% at 50% 40%, transparent 42%, rgba(5, 4, 12, 0.55) 100%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.04), transparent 16%, transparent 82%, rgba(4, 3, 10, 0.45));
}

@keyframes orb-drift-1 {
  from {
    transform: translate3d(-4%, -3%, 0) scale(1);
  }
  to {
    transform: translate3d(7%, 6%, 0) scale(1.12);
  }
}

@keyframes orb-drift-2 {
  from {
    transform: translate3d(4%, 4%, 0) scale(1.06);
  }
  to {
    transform: translate3d(-6%, -5%, 0) scale(0.96);
  }
}

@keyframes orb-drift-3 {
  from {
    transform: translate3d(-5%, 4%, 0) scale(0.95);
  }
  to {
    transform: translate3d(6%, -6%, 0) scale(1.1);
  }
}

@keyframes star-twinkle {
  0% {
    opacity: 0;
    transform: translateY(6px) scale(0.7);
  }
  35% {
    opacity: var(--star-o, 0.6);
  }
  70% {
    opacity: calc(var(--star-o, 0.6) * 0.45);
  }
  100% {
    opacity: 0;
    transform: translateY(-24px) scale(1.05);
  }
}

@media (max-width: 768px) {
  .ambient__orb {
    filter: blur(64px);
  }

  .ambient__orb--1 {
    width: 88vw;
    height: 88vw;
  }

  .ambient__orb--2 {
    width: 76vw;
    height: 76vw;
  }

  .ambient__orb--3 {
    width: 60vw;
    height: 60vw;
  }
}
</style>
