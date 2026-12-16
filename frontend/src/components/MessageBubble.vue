<script setup>
import { computed } from 'vue';
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback, resolveChatAvatar } from '@/utils/avatar';
import {
  formatDateTime,
  formatTime,
  parseMessageContent,
  parseStreamingContent,
} from '@/utils/message';

const props = defineProps({
  message: { type: Object, required: true },
  character: { type: Object, required: true },
  streaming: { type: Boolean, default: false },
});

const isUser = computed(() => props.message.role === 'user');
// 流式过程中只做轻量线性扫描（换行 + 动作描写），不调用完整 parseMessageContent；
// 生成完成后（streaming=false）自动恢复完整解析。
const segments = computed(() =>
  props.streaming
    ? parseStreamingContent(props.message.content)
    : parseMessageContent(props.message.content),
);
const timeLabel = computed(() => formatTime(props.message.createdAt));
const dateTime = computed(() => formatDateTime(props.message.createdAt));
</script>

<template>
  <article
    class="msg"
    :class="[isUser ? 'msg--user' : 'msg--assistant', { 'is-streaming': streaming }]"
  >
    <div v-if="!isUser" class="msg__avatar" aria-hidden="true">
      <img
        :src="resolveChatAvatar(character)"
        :data-fallback-src="character.avatar || PLACEHOLDER_AVATAR"
        alt=""
        draggable="false"
        @error="applyAvatarFallback"
      />
    </div>
    <div class="msg__main">
      <div class="msg__meta">
        <span v-if="message.isGreeting && !isUser" class="msg__badge">初见</span>
        <span v-if="message.stopped && !isUser" class="msg__badge msg__badge--muted">已停止</span>
        <span class="msg__name">{{ isUser ? '你' : character.name }}</span>
        <time class="msg__time" :datetime="dateTime">{{ timeLabel }}</time>
      </div>
      <div class="msg__bubble" :aria-busy="streaming ? 'true' : undefined">
        <template v-for="(segment, index) in segments" :key="index">
          <br v-if="segment.type === 'break'" />
          <span v-else-if="segment.type === 'action'" class="msg__action">{{ segment.text }}</span>
          <span v-else class="msg__text">{{ segment.text }}</span>
        </template>
        <span v-if="streaming" class="msg__caret" aria-hidden="true"></span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.msg {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  animation: msg-in 0.38s var(--ease-out) both;
}

.msg--user {
  flex-direction: row-reverse;
}

.msg__avatar {
  flex: none;
  width: 48px;
  height: 48px;
  margin-top: 20px;
  border-radius: 50%;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(var(--accent-rgb), 0.42);
  box-shadow: 0 6px 18px -8px rgba(0, 0, 0, 0.6);
}

.msg__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 16%;
}

.msg__main {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  max-width: min(78%, 680px);
}

.msg--user .msg__main {
  align-items: flex-end;
  max-width: min(76%, 600px);
}

.msg__meta {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 4px;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--ink-faint);
}

.msg--user .msg__meta {
  flex-direction: row-reverse;
}

.msg__name {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgba(255, 248, 242, 0.86);
}

.msg__badge {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  letter-spacing: 0.08em;
  line-height: 1.5;
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.16);
  border: 1px solid rgba(var(--accent-rgb), 0.34);
}

.msg__badge--muted {
  color: var(--ink-faint);
  background: rgba(255, 255, 255, 0.07);
  border-color: rgba(255, 255, 255, 0.16);
}

.msg__time {
  font-variant-numeric: tabular-nums;
}

.msg__bubble {
  padding: 12px 16px;
  border-radius: 20px;
  font-size: 15px;
  line-height: 1.82;
  letter-spacing: 0.01em;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.msg--assistant .msg__bubble {
  color: #f8f2fc;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.088), rgba(255, 255, 255, 0.045));
  border: 1px solid rgba(255, 255, 255, 0.11);
  border-top-left-radius: 6px;
  box-shadow:
    0 12px 30px -20px rgba(0, 0, 0, 0.7),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.msg--user .msg__bubble {
  color: var(--bubble-text);
  background: var(--bubble-bg);
  border: 1px solid var(--bubble-border);
  border-top-right-radius: 6px;
  box-shadow: var(--user-bubble-shadow);
}

.msg__action {
  font-style: italic;
  font-size: 0.95em;
  letter-spacing: 0.02em;
  color: var(--accent-strong);
  opacity: 0.84;
}

.msg--user .msg__action {
  color: var(--bubble-text);
  opacity: 0.66;
}

/* 流式生成中的闪烁光标 */
.msg__caret {
  display: inline-block;
  width: 2px;
  height: 1.05em;
  margin-left: 3px;
  vertical-align: -0.16em;
  border-radius: 1px;
  background: var(--accent-strong);
  animation: msg-caret-blink 1s steps(2, start) infinite;
}

@keyframes msg-caret-blink {
  0%,
  49% {
    opacity: 1;
  }
  50%,
  100% {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .msg__caret {
    animation: none;
    opacity: 0.7;
  }
}

@keyframes msg-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (max-width: 640px) {
  .msg {
    gap: 8px;
  }

  .msg__avatar {
    width: 40px;
    height: 40px;
    margin-top: 20px;
  }

  .msg__main,
  .msg--user .msg__main {
    max-width: calc(100% - 52px);
  }

  .msg__bubble {
    padding: 10px 13px;
    font-size: 14.5px;
    line-height: 1.78;
    border-radius: 17px;
  }

  .msg--assistant .msg__bubble {
    border-top-left-radius: 6px;
  }

  .msg--user .msg__bubble {
    border-top-right-radius: 6px;
  }
}
</style>
