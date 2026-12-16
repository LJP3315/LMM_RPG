<script setup>
import { DEFAULT_THEME } from '@/config/characterThemes';

defineProps({
  theme: { type: Object, default: () => DEFAULT_THEME },
});

// 确定性的星点分布：每次渲染位置一致，避免闪烁跳动
const particles = Array.from({ length: 10 }, (_, index) => {
  const seed = index + 1;
  const r1 = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const r2 = Math.abs(Math.sin(seed * 78.233) * 12345.6789) % 1;
  const r3 = Math.abs(Math.sin(seed * 39.425) * 5432.1) % 1;
  return {
    left: `${(r1 * 100).toFixed(2)}%`,
    top: `${(r2 * 100).toFixed(2)}%`,
    size: `${(1 + r3 * 1.6).toFixed(2)}px`,
    delay: `${(-r1 * 14).toFixed(2)}s`,
    duration: `${(9 + r2 * 9).toFixed(2)}s`,
    opacity: (0.18 + r3 * 0.32).toFixed(2),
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
  filter: blur(100px);
  will-change: transform;
  opacity: 0.55;
}

.ambient__orb--1 {
  width: 40vw;
  height: 40vw;
  max-width: 560px;
  max-height: 560px;
  top: -18%;
  left: -10%;
  background: var(--orb-1, rgba(124, 98, 230, 0.55));
  animation: orb-drift-1 28s ease-in-out infinite alternate;
}

.ambient__orb--2 {
  width: 34vw;
  height: 34vw;
  max-width: 460px;
  max-height: 460px;
  bottom: -18%;
  right: -8%;
  background: var(--orb-2, rgba(224, 124, 168, 0.32));
  animation: orb-drift-2 34s ease-in-out infinite alternate;
}

.ambient__orb--3 {
  width: 26vw;
  height: 26vw;
  max-width: 360px;
  max-height: 360px;
  top: 34%;
  left: 42%;
  background: var(--orb-3, rgba(110, 170, 240, 0.25));
  animation: orb-drift-3 38s ease-in-out infinite alternate;
}

.ambient__mist {
  position: absolute;
  inset: 0;
  background: radial-gradient(56% 38% at 50% 0%, rgba(170, 150, 230, 0.06), transparent 70%);
}

.ambient__stars {
  position: absolute;
  inset: 0;
}

.ambient__star {
  position: absolute;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 0 4px rgba(255, 255, 255, 0.35);
  opacity: 0;
  animation-name: star-twinkle;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
}

.ambient__vignette {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(120% 95% at 50% 40%, transparent 44%, rgba(5, 4, 12, 0.58) 100%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.02), transparent 16%, transparent 82%, rgba(4, 3, 10, 0.45));
}

@keyframes orb-drift-1 {
  from {
    transform: translate3d(-3%, -2%, 0) scale(1);
  }
  to {
    transform: translate3d(5%, 4%, 0) scale(1.06);
  }
}

@keyframes orb-drift-2 {
  from {
    transform: translate3d(3%, 3%, 0) scale(1.03);
  }
  to {
    transform: translate3d(-4%, -3%, 0) scale(0.98);
  }
}

@keyframes orb-drift-3 {
  from {
    transform: translate3d(-4%, 3%, 0) scale(0.98);
  }
  to {
    transform: translate3d(4%, -4%, 0) scale(1.05);
  }
}

@keyframes star-twinkle {
  0% {
    opacity: 0;
  }
  40% {
    opacity: var(--star-o, 0.4);
  }
  70% {
    opacity: calc(var(--star-o, 0.4) * 0.5);
  }
  100% {
    opacity: 0;
  }
}

@media (max-width: 768px) {
  .ambient__orb {
    filter: blur(72px);
    opacity: 0.5;
  }

  .ambient__orb--1 {
    width: 66vw;
    height: 66vw;
  }

  .ambient__orb--2 {
    width: 56vw;
    height: 56vw;
  }

  .ambient__orb--3 {
    width: 44vw;
    height: 44vw;
  }
}
</style>
