<script setup>
import AppIcon from '@/components/AppIcon.vue';
import { useToastStore } from '@/stores/toast';

const toastStore = useToastStore();

function iconOf(type) {
  if (type === 'success') return 'check';
  if (type === 'error') return 'alert';
  return 'sparkles';
}
</script>

<template>
  <Teleport to="body">
    <div class="toast-viewport" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="toast">
        <div
          v-for="item in toastStore.items"
          :key="item.id"
          class="toast"
          :class="`toast--${item.type}`"
          role="status"
        >
          <span class="toast__icon" aria-hidden="true">
            <AppIcon :name="iconOf(item.type)" :size="14" />
          </span>
          <span class="toast__text">{{ item.message }}</span>
          <button
            type="button"
            class="toast__close"
            aria-label="关闭提示"
            @click="toastStore.dismiss(item.id)"
          >
            <AppIcon name="close" :size="12" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-viewport {
  position: fixed;
  top: max(18px, env(safe-area-inset-top));
  left: 50%;
  z-index: 400;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: min(440px, calc(100vw - 32px));
  transform: translateX(-50%);
  pointer-events: none;
}

.toast {
  display: flex;
  align-items: center;
  gap: 9px;
  max-width: 100%;
  padding: 10px 12px 10px 14px;
  border-radius: 999px;
  background: linear-gradient(175deg, rgba(38, 32, 68, 0.96), rgba(20, 17, 40, 0.97));
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow:
    0 18px 44px -18px rgba(0, 0, 0, 0.8),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
  color: #f7f2fb;
  font-size: 13px;
  line-height: 1.45;
  letter-spacing: 0.02em;
  pointer-events: auto;
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
}

.toast__icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  color: #e6ddff;
  background: rgba(185, 167, 255, 0.16);
}

.toast--success .toast__icon {
  color: #c9f5dc;
  background: rgba(110, 220, 160, 0.18);
}

.toast--error .toast__icon {
  color: #ffc2ba;
  background: rgba(255, 120, 108, 0.18);
}

.toast__text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.toast__close {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: rgba(244, 238, 252, 0.6);
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease;
}

.toast__close:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.28s var(--ease-spring, cubic-bezier(0.22, 1, 0.36, 1));
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-10px) scale(0.96);
}

.toast-move {
  transition: transform 0.24s ease;
}
</style>
