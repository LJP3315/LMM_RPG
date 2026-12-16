<script setup>
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import AppIcon from '@/components/AppIcon.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  message: { type: String, default: '' },
  confirmLabel: { type: String, default: '确认' },
  cancelLabel: { type: String, default: '再想想' },
  danger: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
});

const emit = defineEmits(['confirm', 'cancel']);

const uid = useId();
const titleId = `${uid}-title`;
const descId = `${uid}-desc`;

const dialogRef = ref(null);
const cancelBtn = ref(null);

function cancel() {
  if (props.busy) return;
  emit('cancel');
}

function confirm() {
  if (props.busy) return;
  emit('confirm');
}

function onWindowKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    cancel();
  }
}

function onDialogKeydown(event) {
  if (event.key !== 'Tab') return;
  const root = dialogRef.value;
  if (!root) return;
  const focusable = Array.from(root.querySelectorAll('button:not(:disabled)'));
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

watch(
  () => props.open,
  async (open) => {
    if (typeof window === 'undefined') return;
    if (open) {
      window.addEventListener('keydown', onWindowKeydown);
      await nextTick();
      cancelBtn.value?.focus({ preventScroll: true });
    } else {
      window.removeEventListener('keydown', onWindowKeydown);
    }
  },
);

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onWindowKeydown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div v-if="open" class="dialog-root" role="presentation" @click.self="cancel">
        <div
          ref="dialogRef"
          class="dialog"
          role="alertdialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-describedby="descId"
          @keydown="onDialogKeydown"
        >
          <div class="dialog__icon" :class="{ 'is-danger': danger }" aria-hidden="true">
            <AppIcon :name="danger ? 'trash' : 'sparkles'" :size="22" />
          </div>
          <h2 :id="titleId" class="dialog__title">{{ title }}</h2>
          <p :id="descId" class="dialog__message">{{ message }}</p>
          <div class="dialog__actions">
            <button ref="cancelBtn" type="button" class="dialog__btn dialog__btn--ghost" :disabled="busy" @click="cancel">
              {{ cancelLabel }}
            </button>
            <button
              type="button"
              class="dialog__btn"
              :class="danger ? 'dialog__btn--danger' : 'dialog__btn--primary'"
              :disabled="busy"
              @click="confirm"
            >
              {{ confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dialog-root {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(6, 5, 14, 0.68);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.dialog {
  width: min(420px, 100%);
  padding: 26px 26px 22px;
  border-radius: 26px;
  background: linear-gradient(175deg, rgba(36, 30, 64, 0.96), rgba(18, 15, 36, 0.97));
  border: 1px solid rgba(255, 255, 255, 0.13);
  box-shadow:
    0 34px 80px -24px rgba(0, 0, 0, 0.8),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
  text-align: center;
  outline: none;
}

.dialog__icon {
  width: 52px;
  height: 52px;
  margin: 0 auto 14px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--accent-strong, #e6ddff);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.16);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.34);
}

.dialog__icon.is-danger {
  color: #ffc2ba;
  background: rgba(255, 120, 108, 0.14);
  border-color: rgba(255, 130, 118, 0.34);
}

.dialog__title {
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #fbf7ff;
  line-height: 1.4;
}

.dialog__message {
  margin-top: 10px;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--ink-soft);
}

.dialog__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 22px;
}

.dialog__btn {
  height: 44px;
  padding: 0 16px;
  border-radius: 14px;
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition:
    transform 0.2s var(--ease-out),
    background 0.2s ease,
    border-color 0.2s ease,
    filter 0.2s ease;
}

.dialog__btn:active:not(:disabled) {
  transform: scale(0.97);
}

.dialog__btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dialog__btn--ghost {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.14);
  color: #f1ebfa;
}

.dialog__btn--ghost:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
}

.dialog__btn--primary {
  background: var(--bubble-bg, linear-gradient(135deg, #c9baff, #9d8af0));
  color: var(--bubble-text, #1c1533);
  box-shadow: var(--user-bubble-shadow, 0 10px 26px rgba(124, 98, 230, 0.32));
}

.dialog__btn--primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.dialog__btn--danger {
  background: linear-gradient(135deg, #ffb3a8, #ef7a6c);
  color: #3c120d;
  box-shadow: 0 10px 26px rgba(239, 122, 108, 0.3);
}

.dialog__btn--danger:hover:not(:disabled) {
  filter: brightness(1.06);
}

.dialog-enter-active,
.dialog-leave-active {
  transition: opacity 0.22s ease;
}

.dialog-enter-active .dialog,
.dialog-leave-active .dialog {
  transition:
    transform 0.3s var(--ease-spring),
    opacity 0.22s ease;
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}

.dialog-enter-from .dialog,
.dialog-leave-to .dialog {
  opacity: 0;
  transform: translateY(14px) scale(0.95);
}
</style>
