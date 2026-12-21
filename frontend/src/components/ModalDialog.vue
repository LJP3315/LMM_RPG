<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import AppIcon from '@/components/AppIcon.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  icon: { type: String, default: 'sparkles' },
  size: { type: String, default: 'normal' }, // normal | wide
  busy: { type: Boolean, default: false },
});

const emit = defineEmits(['cancel']);

const uid = useId();
const titleId = `${uid}-title`;

const dialogRef = ref(null);

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

function cancel() {
  if (props.busy) return;
  emit('cancel');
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
  const focusable = Array.from(root.querySelectorAll(FOCUSABLE));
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

async function activate() {
  if (typeof window === 'undefined') return;
  window.addEventListener('keydown', onWindowKeydown);
  await nextTick();
  const root = dialogRef.value;
  if (!root) return;
  const target = root.querySelector('[data-autofocus]') || root.querySelector(FOCUSABLE);
  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
    // 默认名称等输入框打开时全选，方便直接输入覆盖
    if (target.hasAttribute('data-select-on-open') && typeof target.select === 'function') {
      target.select();
    }
  }
}

function deactivate() {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onWindowKeydown);
}

watch(
  () => props.open,
  (open) => {
    if (open) activate();
    else deactivate();
  },
);

onMounted(() => {
  if (props.open) activate();
});

onBeforeUnmount(deactivate);
</script>

<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div v-if="open" class="dialog-root" role="presentation" @click.self="cancel">
        <div
          ref="dialogRef"
          class="dialog"
          :class="{ 'dialog--wide': size === 'wide' }"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          @keydown="onDialogKeydown"
        >
          <div class="dialog__head">
            <div class="dialog__icon" aria-hidden="true">
              <AppIcon :name="icon" :size="20" />
            </div>
            <h2 :id="titleId" class="dialog__title">{{ title }}</h2>
          </div>
          <div class="dialog__body">
            <slot />
          </div>
          <div class="dialog__actions">
            <slot name="actions" />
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
  overflow-y: auto;
}

.dialog {
  width: min(420px, 100%);
  max-height: calc(100dvh - 40px);
  overflow-y: auto;
  padding: 24px 26px 22px;
  border-radius: 26px;
  background: linear-gradient(175deg, rgba(36, 30, 64, 0.97), rgba(18, 15, 36, 0.98));
  border: 1px solid rgba(255, 255, 255, 0.13);
  box-shadow:
    0 34px 80px -24px rgba(0, 0, 0, 0.8),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
  outline: none;
}

.dialog--wide {
  width: min(480px, 100%);
}

.dialog__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.dialog__icon {
  flex: none;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--accent-strong, #e6ddff);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.16);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.34);
}

.dialog__title {
  min-width: 0;
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #fbf7ff;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.dialog__body {
  min-width: 0;
}

.dialog__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 20px;
}

/* 弹窗内共用表单与按钮样式（作用于各弹窗传入的插槽内容） */
.dialog__actions :slotted(.m-btn) {
  height: 44px;
  padding: 0 16px;
  border-radius: 14px;
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  font-family: inherit;
  cursor: pointer;
  transition:
    transform 0.2s var(--ease-out),
    background 0.2s ease,
    border-color 0.2s ease,
    filter 0.2s ease;
}

.dialog__actions :slotted(.m-btn:active:not(:disabled)) {
  transform: scale(0.97);
}

.dialog__actions :slotted(.m-btn:disabled) {
  opacity: 0.5;
  cursor: not-allowed;
}

.dialog__actions :slotted(.m-btn--ghost) {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.14);
  color: #f1ebfa;
}

.dialog__actions :slotted(.m-btn--ghost:hover:not(:disabled)) {
  background: rgba(255, 255, 255, 0.12);
}

.dialog__actions :slotted(.m-btn--primary) {
  background: var(--bubble-bg, linear-gradient(135deg, #c9baff, #9d8af0));
  color: var(--bubble-text, #1c1533);
  box-shadow: var(--user-bubble-shadow, 0 10px 26px rgba(124, 98, 230, 0.32));
}

.dialog__actions :slotted(.m-btn--primary:hover:not(:disabled)) {
  filter: brightness(1.06);
}

.dialog__actions :slotted(.m-btn--danger) {
  background: linear-gradient(135deg, #ffb3a8, #ef7a6c);
  color: #3c120d;
  box-shadow: 0 10px 26px rgba(239, 122, 108, 0.3);
}

.dialog__actions :slotted(.m-btn--danger:hover:not(:disabled)) {
  filter: brightness(1.06);
}

.dialog__body :slotted(.m-form) {
  display: flex;
  flex-direction: column;
  gap: 13px;
  text-align: left;
}

.dialog__body :slotted(.m-field) {
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
}

.dialog__body :slotted(.m-field__label) {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ink-soft, rgba(240, 233, 250, 0.74));
}

.dialog__body :slotted(.m-input),
.dialog__body :slotted(.m-textarea) {
  width: 100%;
  padding: 0 13px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(10, 8, 22, 0.55);
  color: #f7f2fb;
  font-size: 14px;
  font-family: inherit;
  line-height: 1.5;
  outline: none;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}

.dialog__body :slotted(.m-input) {
  height: 42px;
}

.dialog__body :slotted(.m-textarea) {
  min-height: 78px;
  padding: 10px 13px;
  resize: vertical;
}

.dialog__body :slotted(.m-input:focus),
.dialog__body :slotted(.m-textarea:focus) {
  border-color: rgba(var(--accent-rgb, 185, 167, 255), 0.75);
  box-shadow: 0 0 0 3px rgba(var(--accent-rgb, 185, 167, 255), 0.18);
}

.dialog__body :slotted(.m-input:disabled),
.dialog__body :slotted(.m-textarea:disabled) {
  opacity: 0.6;
  cursor: not-allowed;
}

.dialog__body :slotted(.m-input::placeholder),
.dialog__body :slotted(.m-textarea::placeholder) {
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}

.dialog__body :slotted(.m-hint) {
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}

.dialog__body :slotted(.m-info) {
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--ink-soft, rgba(240, 233, 250, 0.74));
}

.dialog__body :slotted(.m-error) {
  padding: 8px 11px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #ffb9b0;
  background: rgba(255, 120, 108, 0.12);
  border: 1px solid rgba(255, 130, 118, 0.28);
  overflow-wrap: anywhere;
}

.dialog__body :slotted(.m-options) {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dialog__body :slotted(.m-option) {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background 0.2s ease;
}

.dialog__body :slotted(.m-option:hover) {
  border-color: rgba(255, 255, 255, 0.24);
}

.dialog__body :slotted(.m-option.is-selected) {
  border-color: rgba(var(--accent-rgb, 185, 167, 255), 0.65);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.1);
}

.dialog__body :slotted(.m-option input) {
  margin-top: 3px;
  accent-color: #b9a7ff;
  flex: none;
}

.dialog__body :slotted(.m-option__text) {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dialog__body :slotted(.m-option__title) {
  font-size: 14px;
  font-weight: 600;
  color: #f7f2fb;
  line-height: 1.45;
}

.dialog__body :slotted(.m-option__desc) {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}

.dialog__body :slotted(.m-check) {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(255, 120, 108, 0.08);
  border: 1px solid rgba(255, 130, 118, 0.24);
  font-size: 13px;
  line-height: 1.65;
  color: #ffd7d2;
  cursor: pointer;
}

.dialog__body :slotted(.m-check input) {
  margin-top: 3px;
  accent-color: #ff9b8e;
  flex: none;
}

.dialog__body :slotted(.m-list) {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dialog__body :slotted(.m-list__item) {
  padding: 9px 11px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 13px;
  line-height: 1.6;
  color: var(--ink-soft, rgba(240, 233, 250, 0.74));
  overflow-wrap: anywhere;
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

@media (max-width: 480px) {
  .dialog-root {
    padding: 14px;
  }

  .dialog {
    padding: 20px 18px 18px;
    border-radius: 22px;
  }
}
</style>
