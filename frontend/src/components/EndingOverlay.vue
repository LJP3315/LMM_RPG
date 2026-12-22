<script setup>
import { computed } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import { endingPositionOf } from '@/config/story';

const props = defineProps({
  ending: { type: Object, required: true },
  characterName: { type: String, default: '' },
  characterId: { type: String, default: '' },
  affinity: { type: Number, default: 0 },
  completedQuestCount: { type: Number, default: 0 },
  busy: { type: String, default: '' },
  error: { type: String, default: '' },
  epilogueLoading: { type: Boolean, default: false },
});

const emit = defineEmits(['afterstory', 'review', 'load-save', 'new-story']);

const title = computed(() => props.ending?.title || '故事结局');

const position = computed(() => {
  const pos = endingPositionOf(props.characterId, props.ending?.id);
  if (!pos) return '';
  return `${props.characterName || ''}${props.characterName ? ' · ' : ''}结局 ${pos.index} / ${pos.total}`;
});

const paragraphs = computed(() => {
  const text = typeof props.ending?.epilogue === 'string' ? props.ending.epilogue.trim() : '';
  if (!text) return [];
  return text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
});

const affinityValue = computed(() => {
  const value = props.affinity;
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.trunc(value))) : 0;
});

const questCount = computed(() => {
  const value = props.completedQuestCount;
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
});

const anyBusy = computed(() => Boolean(props.busy));
</script>

<template>
  <div
    class="ending-overlay"
    role="dialog"
    aria-modal="true"
    :aria-label="`${title} · 故事结局`"
  >
    <div class="ending-overlay__veil" aria-hidden="true"></div>
    <div class="ending-overlay__card">
      <div class="ending-overlay__crest" aria-hidden="true">
        <AppIcon name="heart" :size="18" />
      </div>

      <p class="ending-overlay__eyebrow">故事已完结</p>
      <h2 class="ending-overlay__title">{{ title }}</h2>
      <p v-if="position" class="ending-overlay__sub">{{ position }}</p>

      <div class="ending-overlay__divider" aria-hidden="true"></div>

      <div class="ending-overlay__body">
        <template v-if="paragraphs.length">
          <p v-for="(part, index) in paragraphs" :key="index" class="ending-overlay__paragraph">
            {{ part }}
          </p>
        </template>
        <p v-else-if="epilogueLoading" class="ending-overlay__paragraph ending-overlay__paragraph--muted">
          结局回响加载中…
        </p>
        <p v-else class="ending-overlay__paragraph ending-overlay__paragraph--muted">
          故事在这里落下了句点。
        </p>
      </div>

      <p class="ending-overlay__stats">
        最终好感 {{ affinityValue }} · 完成 {{ questCount }} 个任务
      </p>

      <p v-if="error" class="ending-overlay__error" role="alert">{{ error }}</p>

      <div class="ending-overlay__actions">
        <button
          type="button"
          class="ending-overlay__btn ending-overlay__btn--primary"
          :disabled="anyBusy"
          @click="emit('afterstory')"
        >
          <AppIcon name="heart" :size="15" />
          <span>{{ busy === 'afterstory' ? '正在开启后日谈…' : '后日谈 · 再聊一会儿' }}</span>
        </button>
        <div class="ending-overlay__row">
          <button
            type="button"
            class="ending-overlay__btn"
            :disabled="anyBusy"
            @click="emit('review')"
          >
            <AppIcon name="book" :size="14" />
            <span>回顾这段故事</span>
          </button>
          <button
            type="button"
            class="ending-overlay__btn"
            :disabled="anyBusy"
            @click="emit('load-save')"
          >
            <AppIcon name="archive" :size="14" />
            <span>读取存档</span>
          </button>
          <button
            type="button"
            class="ending-overlay__btn"
            :disabled="anyBusy"
            @click="emit('new-story')"
          >
            <AppIcon name="plus" :size="14" />
            <span>{{ busy === 'new-story' ? '正在开启…' : '新故事' }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ending-overlay {
  position: absolute;
  inset: 0;
  z-index: 12;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px 22px;
  overflow-y: auto;
  border-radius: inherit;
}

.ending-overlay__veil {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(120% 90% at 50% 0%, rgba(var(--accent-rgb, 185, 167, 255), 0.2), transparent 62%),
    linear-gradient(180deg, rgba(9, 8, 16, 0.78), rgba(9, 8, 16, 0.92));
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.ending-overlay__card {
  position: relative;
  width: min(100%, 560px);
  padding: 32px 34px 30px;
  border-radius: 24px;
  text-align: center;
  color: #fbf6ff;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.075), rgba(255, 255, 255, 0.025)),
    rgba(18, 15, 30, 0.72);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.26);
  box-shadow:
    0 28px 70px rgba(0, 0, 0, 0.5),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  animation: ending-in 0.55s var(--ease-out, ease-out) both;
}

.ending-overlay__crest {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  margin-bottom: 12px;
  border-radius: 50%;
  color: var(--accent, #b9a7ff);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.14);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.3);
  box-shadow: 0 0 26px rgba(var(--accent-rgb, 185, 167, 255), 0.3);
}

.ending-overlay__eyebrow {
  font-size: 11px;
  letter-spacing: 0.32em;
  color: var(--ink-faint, rgba(235, 228, 255, 0.48));
}

.ending-overlay__title {
  margin-top: 10px;
  font-family: var(--font-serif, 'Noto Serif SC', serif);
  font-size: clamp(26px, 4.2vw, 34px);
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.3;
  color: #fff;
  text-shadow: 0 0 28px rgba(var(--accent-rgb, 185, 167, 255), 0.35);
}

.ending-overlay__sub {
  margin-top: 8px;
  font-size: 12px;
  letter-spacing: 0.14em;
  color: var(--ink-soft, rgba(235, 228, 255, 0.72));
}

.ending-overlay__divider {
  width: 72px;
  height: 1px;
  margin: 20px auto 18px;
  background: linear-gradient(90deg, transparent, rgba(var(--accent-rgb, 185, 167, 255), 0.7), transparent);
}

.ending-overlay__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(38vh, 320px);
  overflow-y: auto;
  padding: 0 6px;
  text-align: left;
}

.ending-overlay__paragraph {
  font-family: var(--font-serif, 'Noto Serif SC', serif);
  font-size: 14.5px;
  line-height: 1.95;
  letter-spacing: 0.03em;
  color: rgba(251, 246, 255, 0.92);
  white-space: pre-wrap;
}

.ending-overlay__paragraph--muted {
  text-align: center;
  color: var(--ink-faint, rgba(235, 228, 255, 0.48));
}

.ending-overlay__stats {
  margin-top: 20px;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--ink-soft, rgba(235, 228, 255, 0.72));
}

.ending-overlay__error {
  margin-top: 10px;
  font-size: 12px;
  color: #ffb4b4;
}

.ending-overlay__actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin-top: 22px;
}

.ending-overlay__row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.ending-overlay__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 15px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.055);
  color: var(--ink, #f3edff);
  font-size: 12.5px;
  line-height: 1.2;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s ease;
}

.ending-overlay__btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(var(--accent-rgb, 185, 167, 255), 0.4);
  transform: translateY(-1px);
}

.ending-overlay__btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ending-overlay__btn--primary {
  padding: 11px 24px;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #17121f;
  border-color: transparent;
  background: linear-gradient(135deg, #fff 0%, var(--accent, #b9a7ff) 100%);
  box-shadow: 0 12px 30px rgba(var(--accent-rgb, 185, 167, 255), 0.32);
}

.ending-overlay__btn--primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #fff 0%, var(--accent-strong, #cabaff) 100%);
  border-color: transparent;
}

@keyframes ending-in {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@media (max-width: 560px) {
  .ending-overlay {
    padding: 16px 12px;
  }

  .ending-overlay__card {
    padding: 24px 18px 22px;
    border-radius: 20px;
  }

  .ending-overlay__body {
    max-height: 32vh;
    padding: 0;
  }

  .ending-overlay__paragraph {
    font-size: 13.5px;
    line-height: 1.85;
  }

  .ending-overlay__btn {
    padding: 8px 12px;
    font-size: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ending-overlay__card {
    animation: none;
  }

  .ending-overlay__btn {
    transition: none;
  }
}
</style>
