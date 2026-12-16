<script setup>
defineProps({
  compact: { type: Boolean, default: false },
});
</script>

<template>
  <RouterLink to="/" class="logo" :class="{ 'logo--compact': compact }" aria-label="Echoes 心语回响 · 返回选角">
    <span class="logo__mark" aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none">
        <defs>
          <linearGradient id="echoes-logo-gradient" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#ffe2c6" />
            <stop offset="0.5" stop-color="#cbb6ff" />
            <stop offset="1" stop-color="#9fd3ff" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r="17" stroke="url(#echoes-logo-gradient)" stroke-width="1.5" opacity="0.9" />
        <circle cx="20" cy="20" r="11.5" stroke="url(#echoes-logo-gradient)" stroke-width="1.1" opacity="0.42" />
        <path
          d="M9.5 20h4l2.4-6.2 3.6 12.4 2.8-8 1.8 3.8h6.4"
          stroke="url(#echoes-logo-gradient)"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
    <span class="logo__text">
      <span class="logo__en">Echoes</span>
      <span v-if="!compact" class="logo__cn">心语回响</span>
    </span>
  </RouterLink>
</template>

<style scoped>
.logo {
  display: inline-flex;
  align-items: center;
  gap: 11px;
  color: #fbf6ff;
  border-radius: 14px;
  transition: opacity 0.25s ease;
}

.logo:hover {
  opacity: 0.92;
}

.logo__mark {
  width: 38px;
  height: 38px;
  flex: none;
  filter: drop-shadow(0 0 14px rgba(190, 170, 255, 0.45));
  transition: transform 0.5s var(--ease-spring);
}

.logo:hover .logo__mark {
  transform: rotate(-8deg) scale(1.05);
}

.logo__mark svg {
  width: 100%;
  height: 100%;
  display: block;
}

.logo__text {
  display: inline-flex;
  align-items: baseline;
  gap: 11px;
  white-space: nowrap;
}

.logo__en {
  font-family: var(--font-serif);
  font-size: 23px;
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1;
}

.logo__cn {
  font-size: 12.5px;
  letter-spacing: 0.3em;
  color: var(--ink-soft);
  padding-left: 11px;
  border-left: 1px solid rgba(255, 255, 255, 0.22);
  line-height: 1;
}

.logo--compact {
  gap: 9px;
}

.logo--compact .logo__mark {
  width: 30px;
  height: 30px;
}

.logo--compact .logo__en {
  font-size: 19px;
}

@media (max-width: 520px) {
  .logo__cn {
    display: none;
  }
}
</style>
