<script setup>
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback, resolveChatAvatar } from '@/utils/avatar';

defineProps({
  character: { type: Object, required: true },
});
</script>

<template>
  <div class="typing" role="status" aria-live="polite" :aria-label="`${character.name}正在组织语言`">
    <div class="typing__avatar" aria-hidden="true">
      <img
        :src="resolveChatAvatar(character)"
        :data-fallback-src="character.avatar || PLACEHOLDER_AVATAR"
        alt=""
        draggable="false"
        @error="applyAvatarFallback"
      />
    </div>
    <div class="typing__main">
      <div class="typing__meta">
        <span class="typing__name">{{ character.name }}</span>
        <span>正在组织语言…</span>
      </div>
      <div class="typing__bubble" aria-hidden="true">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.typing {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  animation: typing-in 0.3s ease both;
}

.typing__avatar {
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

.typing__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 16%;
}

.typing__main {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.typing__meta {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 4px;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--ink-faint);
}

.typing__name {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgba(255, 248, 242, 0.86);
}

.typing__bubble {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 15px 18px;
  border-radius: 20px;
  border-top-left-radius: 6px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.088), rgba(255, 255, 255, 0.045));
  border: 1px solid rgba(255, 255, 255, 0.11);
  box-shadow:
    0 12px 30px -20px rgba(0, 0, 0, 0.7),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.typing__bubble span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 10px rgba(var(--accent-rgb), 0.7);
  animation: typing-bounce 1.25s ease-in-out infinite;
}

.typing__bubble span:nth-child(2) {
  animation-delay: 0.16s;
}

.typing__bubble span:nth-child(3) {
  animation-delay: 0.32s;
}

@keyframes typing-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes typing-bounce {
  0%,
  60%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  30% {
    transform: translateY(-6px);
    opacity: 1;
  }
}

@media (max-width: 640px) {
  .typing {
    gap: 8px;
  }

  .typing__avatar {
    width: 40px;
    height: 40px;
    margin-top: 20px;
  }
}
</style>
