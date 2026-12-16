<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import { MAX_MESSAGE_LENGTH } from '@/config/constants';

const props = defineProps({
  character: { type: Object, required: true },
  draft: { type: String, default: '' },
  pending: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
});

const emit = defineEmits(['update:draft', 'send', 'stop']);

const MAX_TEXTAREA_HEIGHT = 148;

const textareaEl = ref(null);
const isComposing = ref(false);

const draftLength = computed(() => (props.draft || '').length);

const canSend = computed(
  () =>
    !props.pending &&
    !props.disabled &&
    props.draft.trim().length > 0 &&
    props.draft.length <= MAX_MESSAGE_LENGTH,
);

const isNearLimit = computed(() => draftLength.value > MAX_MESSAGE_LENGTH - 200);

function resize() {
  const el = textareaEl.value;
  if (!el) return;
  el.style.height = 'auto';
  const nextHeight = Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT);
  el.style.height = `${nextHeight}px`;
  el.style.overflowY = el.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
}

function focus() {
  nextTick(() => textareaEl.value?.focus({ preventScroll: true }));
}

function onInput(event) {
  emit('update:draft', event.target.value);
}

function onCompositionStart() {
  isComposing.value = true;
}

function onCompositionEnd() {
  // 部分浏览器在 compositionend 之后才派发确认候选词的 Enter，用微任务稍作延迟
  nextTick(() => {
    isComposing.value = false;
  });
}

function onKeydown(event) {
  if (event.key !== 'Enter') return;
  if (event.shiftKey) return; // Shift + Enter 换行（浏览器默认行为）
  // 中文输入法选词时的 Enter 不触发发送
  if (isComposing.value || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  submit();
}

function submit() {
  if (!canSend.value) return;
  emit('send', props.draft);
  nextTick(resize);
}

function stop() {
  if (!props.pending) return;
  emit('stop');
}

watch(
  () => props.draft,
  () => nextTick(resize),
);

watch(
  () => props.character.id,
  () => nextTick(resize),
);

onMounted(() => {
  resize();
  // 桌面端进入对话后直接聚焦输入框；触屏设备不主动弹出键盘
  const finePointer =
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(pointer: fine)').matches;
  if (finePointer) focus();
});

defineExpose({ focus });
</script>

<template>
  <footer class="composer">
    <div class="composer__box" :class="{ 'is-pending': pending }">
      <textarea
        ref="textareaEl"
        class="composer__input"
        :value="draft"
        rows="1"
        :maxlength="MAX_MESSAGE_LENGTH"
        :placeholder="`对 ${character.name} 说点什么…`"
        :disabled="disabled"
        aria-label="输入消息"
        autocomplete="off"
        @input="onInput"
        @keydown="onKeydown"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
      ></textarea>
      <button
        v-if="pending"
        type="button"
        class="composer__send composer__stop"
        aria-label="停止生成"
        title="停止生成"
        @click="stop"
      >
        <AppIcon name="stop" :size="15" />
        <span class="composer__send-text">停止</span>
      </button>
      <button
        v-else
        type="button"
        class="composer__send"
        :disabled="!canSend"
        aria-label="发送消息"
        @click="submit"
      >
        <AppIcon name="send" :size="17" />
        <span class="composer__send-text">发送</span>
      </button>
    </div>
    <div class="composer__foot">
      <span class="composer__tip">
        <kbd>Enter</kbd> 发送 <span aria-hidden="true">·</span> <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行
      </span>
      <span class="composer__count" :class="{ 'is-warn': isNearLimit }">
        {{ draftLength }} / {{ MAX_MESSAGE_LENGTH }}
      </span>
    </div>
  </footer>
</template>

<style scoped>
.composer {
  flex: 0 0 auto;
  padding: 8px 18px 14px;
  background: linear-gradient(180deg, transparent, rgba(8, 6, 16, 0.32));
}

.composer__box {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  padding: 7px 8px 7px 18px;
  border-radius: 22px;
  background: rgba(9, 7, 20, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.05),
    0 10px 30px -18px rgba(0, 0, 0, 0.6);
  transition:
    border-color 0.25s ease,
    box-shadow 0.25s ease;
}

.composer__box:focus-within {
  border-color: rgba(var(--accent-rgb), 0.62);
  box-shadow:
    0 0 0 3px rgba(var(--accent-rgb), 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.composer__input {
  flex: 1;
  min-width: 0;
  min-height: 42px;
  max-height: 148px;
  padding: 9px 0;
  border: none;
  outline: none;
  background: transparent;
  resize: none;
  color: var(--ink);
  font-family: inherit;
  font-size: 15px;
  line-height: 1.6;
  overflow-y: hidden;
  scrollbar-width: thin;
}

.composer__input::placeholder {
  color: rgba(240, 235, 248, 0.36);
}

.composer__input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.composer__send {
  flex: none;
  height: 42px;
  padding: 0 16px 0 14px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: none;
  border-radius: 15px;
  background: var(--bubble-bg);
  color: var(--bubble-text);
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
  box-shadow: var(--user-bubble-shadow);
  transition:
    transform 0.2s var(--ease-out),
    filter 0.2s ease,
    opacity 0.2s ease,
    box-shadow 0.2s ease;
}

.composer__send:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.06);
}

.composer__send:active:not(:disabled) {
  transform: scale(0.97);
}

.composer__send:disabled {
  opacity: 0.42;
  cursor: not-allowed;
  filter: saturate(0.65);
  box-shadow: none;
}

.composer__send-text {
  line-height: 1;
  white-space: nowrap;
}

.composer__stop {
  background: rgba(255, 255, 255, 0.09);
  color: #f4eefc;
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow: none;
}

.composer__stop:hover:not(:disabled) {
  background: rgba(255, 140, 120, 0.2);
  border-color: rgba(255, 160, 140, 0.45);
  color: #ffe3da;
  filter: none;
}

.composer__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 8px 0 8px;
  font-size: 11px;
  letter-spacing: 0.03em;
  color: var(--ink-faint);
}

.composer__tip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.composer__tip kbd {
  font-family: inherit;
  font-size: 10px;
  line-height: 1.4;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.72);
}

.composer__count {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: color 0.2s ease;
}

.composer__count.is-warn {
  color: #ffb4a8;
}

@media (max-width: 640px) {
  .composer {
    padding: 6px 12px 12px;
  }

  .composer__box {
    padding: 6px 6px 6px 14px;
    border-radius: 20px;
  }

  .composer__input {
    font-size: 15px;
  }

  .composer__send {
    height: 40px;
    padding: 0 13px;
    border-radius: 14px;
  }

  .composer__tip {
    display: none;
  }

  .composer__foot {
    justify-content: flex-end;
    padding: 6px 6px 0;
  }
}
</style>
