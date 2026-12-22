<script setup>
import { computed, ref } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import { affinityBandOf, chapterTitleOf, questTitleOf } from '@/config/story';

const props = defineProps({
  story: { type: Object, default: null },
  characterId: { type: String, default: '' },
  frozen: { type: Boolean, default: false },
});

const open = ref(false);

const state = computed(() =>
  props.story && props.story.state && typeof props.story.state === 'object'
    ? props.story.state
    : {},
);

const affinity = computed(() => {
  const value = state.value.affinity;
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.trunc(value)));
});

const band = computed(() => state.value.affinityBand || affinityBandOf(affinity.value));

const chapterTitle = computed(() => {
  if (props.story?.chapter?.title) return props.story.chapter.title;
  const id = state.value.chapterId;
  return id ? chapterTitleOf(props.characterId, id) : '序章';
});

const chapterSummary = computed(() => props.story?.chapter?.summary || '');

const quest = computed(() => {
  if (props.story?.quest) return props.story.quest;
  const id = state.value.activeQuestId;
  if (!id) return null;
  return {
    id,
    title: questTitleOf(props.characterId, id),
    description: '',
  };
});

const completedQuests = computed(() => {
  const list = props.story?.completedQuests;
  if (Array.isArray(list) && list.length > 0) return list;
  const ids = Array.isArray(state.value.completedQuestIds) ? state.value.completedQuestIds : [];
  return ids.map((id) => ({ id, title: questTitleOf(props.characterId, id) }));
});

const completedCount = computed(() => completedQuests.value.length);
</script>

<template>
  <section
    v-if="story"
    class="story-panel"
    :class="{ 'is-open': open, 'is-frozen': frozen }"
    :aria-label="`${chapterTitle} · 剧情状态`"
  >
    <button
      type="button"
      class="story-panel__bar"
      :aria-expanded="open"
      :title="open ? '收起剧情面板' : '展开剧情面板'"
      @click="open = !open"
    >
      <span class="story-panel__chapter">
        <span class="story-panel__icon" aria-hidden="true">
          <AppIcon name="book" :size="15" />
        </span>
        <span class="story-panel__chapter-text">
          <span class="story-panel__eyebrow">当前章节</span>
          <span class="story-panel__chapter-title">{{ chapterTitle }}</span>
        </span>
      </span>
      <span class="story-panel__summary">
        <span class="story-panel__affinity">
          <span class="story-panel__affinity-label">关系</span>
          <span
            class="story-panel__meter"
            role="progressbar"
            aria-label="关系好感"
            :aria-valuenow="affinity"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuetext="`${affinity}/100 ${band}`"
          >
            <span class="story-panel__meter-fill" :style="{ width: `${affinity}%` }"></span>
          </span>
          <span class="story-panel__affinity-value">{{ affinity }}/100 · {{ band }}</span>
        </span>
        <span v-if="quest" class="story-panel__quest-chip" :title="`进行中的任务：${quest.title}`">
          <AppIcon name="flag" :size="12" />
          <span>{{ quest.title }}</span>
        </span>
        <span v-if="frozen" class="story-panel__frozen">已定格</span>
        <span class="story-panel__toggle" aria-hidden="true">
          <AppIcon :name="open ? 'chevron-down' : 'chevron-right'" :size="14" />
        </span>
      </span>
    </button>

    <div v-show="open" class="story-panel__details">
      <div class="story-panel__block">
        <p class="story-panel__block-label">当前章节</p>
        <p class="story-panel__chapter-name">{{ chapterTitle }}</p>
        <p v-if="chapterSummary" class="story-panel__desc">{{ chapterSummary }}</p>
      </div>

      <div class="story-panel__block">
        <p class="story-panel__block-label">关系</p>
        <div class="story-panel__affinity-row">
          <span class="story-panel__band">{{ band }}</span>
          <span class="story-panel__value">{{ affinity }}/100</span>
        </div>
        <div
          class="story-panel__track"
          role="progressbar"
          aria-label="关系好感"
          :aria-valuenow="affinity"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuetext="`${affinity}/100 ${band}`"
        >
          <span class="story-panel__fill" :style="{ width: `${affinity}%` }"></span>
        </div>
      </div>

      <div class="story-panel__block">
        <p class="story-panel__block-label">进行中的任务</p>
        <template v-if="quest">
          <p class="story-panel__quest-title">{{ quest.title }}</p>
          <p v-if="quest.description" class="story-panel__desc">{{ quest.description }}</p>
        </template>
        <p v-else class="story-panel__desc story-panel__desc--muted">暂时没有进行中的任务</p>
      </div>

      <div class="story-panel__block">
        <p class="story-panel__block-label">
          已完成<span v-if="completedCount"> · {{ completedCount }}</span>
        </p>
        <ul v-if="completedCount" class="story-panel__done-list">
          <li v-for="item in completedQuests" :key="item.id" class="story-panel__done-item">
            <AppIcon name="check" :size="13" />
            <span>{{ item.title }}</span>
          </li>
        </ul>
        <p v-else class="story-panel__desc story-panel__desc--muted">还没有完成的任务</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.story-panel {
  flex: none;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  background: linear-gradient(180deg, rgba(var(--accent-rgb, 185, 167, 255), 0.055), rgba(255, 255, 255, 0.012));
}

.story-panel__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  width: 100%;
  padding: 9px 22px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.2s ease;
}

.story-panel__bar:hover {
  background: rgba(255, 255, 255, 0.035);
}

.story-panel__chapter {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.story-panel__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 9px;
  color: var(--accent, #b9a7ff);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.14);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.22);
}

.story-panel__chapter-text {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.story-panel__eyebrow {
  flex: none;
  font-size: 10px;
  letter-spacing: 0.16em;
  color: var(--ink-faint);
}

.story-panel__chapter-title {
  font-family: var(--font-serif);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #fbf6ff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.story-panel__summary {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.story-panel__affinity {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.story-panel__affinity-label {
  font-size: 11px;
  color: var(--ink-faint);
  white-space: nowrap;
}

.story-panel__meter {
  position: relative;
  display: block;
  width: 84px;
  height: 5px;
  flex: none;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}

.story-panel__meter-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(var(--accent-rgb, 185, 167, 255), 0.55), var(--accent, #b9a7ff));
  transition: width 0.6s var(--ease-out, ease-out);
}

.story-panel__affinity-value {
  font-size: 11px;
  color: var(--ink-soft);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.story-panel__quest-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 180px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  color: var(--accent, #b9a7ff);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.12);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.story-panel__frozen {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  letter-spacing: 0.1em;
  color: var(--ink-soft);
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.story-panel__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex: none;
  color: var(--ink-faint);
  transition: transform 0.2s ease;
}

.story-panel__details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 24px;
  padding: 12px 22px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  animation: story-panel-in 0.24s var(--ease-out, ease-out) both;
}

.story-panel__block {
  min-width: 0;
}

.story-panel__block-label {
  font-size: 10px;
  letter-spacing: 0.16em;
  color: var(--ink-faint);
  margin-bottom: 5px;
}

.story-panel__chapter-name {
  font-family: var(--font-serif);
  font-size: 14px;
  font-weight: 600;
  color: #fbf6ff;
}

.story-panel__desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--ink-soft);
}

.story-panel__desc--muted {
  color: var(--ink-faint);
}

.story-panel__affinity-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
}

.story-panel__band {
  font-size: 13px;
  font-weight: 600;
  color: var(--accent, #b9a7ff);
}

.story-panel__value {
  font-size: 11px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.story-panel__track {
  position: relative;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
}

.story-panel__fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(var(--accent-rgb, 185, 167, 255), 0.5), var(--accent, #b9a7ff));
  box-shadow: 0 0 14px rgba(var(--accent-rgb, 185, 167, 255), 0.45);
  transition: width 0.6s var(--ease-out, ease-out);
}

.story-panel__quest-title {
  font-size: 13px;
  font-weight: 600;
  color: #fbf6ff;
}

.story-panel__done-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.story-panel__done-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-soft);
}

.story-panel__done-item :deep(.app-icon) {
  color: #9fe3b0;
}

@keyframes story-panel-in {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (max-width: 720px) {
  .story-panel__bar {
    padding: 8px 14px;
    gap: 8px;
  }

  .story-panel__eyebrow,
  .story-panel__affinity-label,
  .story-panel__affinity-value {
    display: none;
  }

  .story-panel__summary {
    gap: 8px;
  }

  .story-panel__meter {
    width: 56px;
  }

  .story-panel__quest-chip {
    max-width: 110px;
  }

  .story-panel__details {
    grid-template-columns: minmax(0, 1fr);
    padding: 10px 14px 14px;
  }
}

@media (max-width: 420px) {
  .story-panel__quest-chip {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .story-panel__details {
    animation: none;
  }

  .story-panel__meter-fill,
  .story-panel__fill {
    transition: none;
  }
}
</style>
