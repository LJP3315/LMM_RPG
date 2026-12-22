<script setup>
import { ref, watch } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { listSaves } from '@/api/saves';
import { toApiError } from '@/api/http';
import { chapterTitleOf, endingTitleOf } from '@/config/story';
import { formatMonthDayTime } from '@/utils/saveFormat';

const props = defineProps({
  open: { type: Boolean, default: false },
  characterId: { type: String, default: '' },
  characterName: { type: String, default: '' },
});

const emit = defineEmits(['select', 'cancel']);

const saves = ref([]);
const loading = ref(false);
const error = ref('');
let requestSeq = 0;

function chapterOf(save) {
  return chapterTitleOf(save.characterId || props.characterId, save.chapterId);
}

function endingOf(save) {
  return save.endingId ? endingTitleOf(save.characterId || props.characterId, save.endingId) : '';
}

async function load() {
  const characterId = props.characterId;
  if (!characterId) {
    saves.value = [];
    loading.value = false;
    error.value = '';
    return;
  }
  const seq = ++requestSeq;
  loading.value = true;
  error.value = '';
  try {
    const result = await listSaves({ characterId });
    if (seq !== requestSeq) return;
    const list = Array.isArray(result?.saves)
      ? result.saves
      : Array.isArray(result)
        ? result
        : [];
    saves.value = list.filter((save) => save && typeof save.id === 'string');
  } catch (err) {
    if (seq !== requestSeq) return;
    saves.value = [];
    error.value = toApiError(err).message || '存档列表加载失败，请稍后再试。';
  } finally {
    if (seq === requestSeq) loading.value = false;
  }
}

function retry() {
  load();
}

function select(save) {
  if (!save || loading.value) return;
  emit('select', save);
}

function cancel() {
  emit('cancel');
}

watch(
  () => props.open,
  (open) => {
    if (open) load();
    else {
      requestSeq += 1;
      loading.value = false;
    }
  },
);

watch(
  () => props.characterId,
  () => {
    if (props.open) load();
  },
);
</script>

<template>
  <ModalDialog
    :open="open"
    :title="characterName ? `读取${characterName}的存档` : '读取存档'"
    icon="archive"
    size="wide"
    @cancel="cancel"
  >
    <div class="picker">
      <div v-if="loading" class="picker__state" role="status" aria-live="polite">
        <span class="picker__spinner" aria-hidden="true"></span>
        <p>正在翻找存档…</p>
      </div>

      <div v-else-if="error" class="picker__state picker__state--error" role="alert">
        <p class="picker__error-text">{{ error }}</p>
        <button type="button" class="picker__retry" @click="retry">
          <AppIcon name="retry" :size="13" />
          <span>重新加载</span>
        </button>
      </div>

      <div v-else-if="saves.length === 0" class="picker__state">
        <p>还没有与{{ characterName || '这位同行者' }}的存档。</p>
        <p class="picker__hint">在对话中点击“存档”，就能把此刻的故事留在这里。</p>
      </div>

      <ul v-else class="picker__list" aria-label="存档列表">
        <li v-for="save in saves" :key="save.id">
          <button type="button" class="picker__item" @click="select(save)">
            <span class="picker__item-head">
              <span class="picker__item-name">{{ save.name || '未命名存档' }}</span>
              <span v-if="save.endingId" class="picker__tag picker__tag--ending">结局</span>
              <span v-if="save.kind === 'auto'" class="picker__tag picker__tag--auto">自动</span>
            </span>
            <span class="picker__item-meta">
              <template v-if="chapterOf(save)">{{ chapterOf(save) }} · </template>
              {{ formatMonthDayTime(save.createdAt) }} · {{ save.messageCount ?? 0 }} 条对话
            </span>
            <span v-if="save.endingId && endingOf(save)" class="picker__item-ending">
              结局 · {{ endingOf(save) }}
            </span>
            <span v-if="save.note" class="picker__item-note">{{ save.note }}</span>
          </button>
        </li>
      </ul>
    </div>

    <template #actions>
      <button type="button" class="m-btn m-btn--ghost picker__cancel" @click="cancel">取消</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.picker {
  min-height: 96px;
}

.picker__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 22px 10px;
  text-align: center;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-soft);
}

.picker__spinner {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.14);
  border-top-color: var(--accent, #b9a7ff);
  animation: picker-spin 0.9s linear infinite;
}

.picker__state--error {
  color: #ffb9b0;
}

.picker__error-text {
  overflow-wrap: anywhere;
}

.picker__hint {
  font-size: 12px;
  color: var(--ink-faint);
}

.picker__retry {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.07);
  color: #f4eefc;
  font-size: 12px;
  cursor: pointer;
}

.picker__retry:hover {
  background: rgba(255, 255, 255, 0.13);
}

.picker__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: min(46vh, 360px);
  overflow-y: auto;
  margin: 0;
  padding: 2px;
  list-style: none;
  scrollbar-width: thin;
}

.picker__item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 11px 13px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  color: inherit;
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background 0.2s ease,
    transform 0.2s var(--ease-out);
}

.picker__item:hover {
  border-color: rgba(var(--accent-rgb, 185, 167, 255), 0.55);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.1);
}

.picker__item:active {
  transform: scale(0.99);
}

.picker__item-head {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.picker__item-name {
  min-width: 0;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: #f8f4ff;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker__tag {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  letter-spacing: 0.04em;
  line-height: 1.6;
}

.picker__tag--ending {
  color: #ffd9a8;
  background: rgba(255, 190, 120, 0.14);
  border: 1px solid rgba(255, 190, 120, 0.32);
}

.picker__tag--auto {
  color: var(--ink-faint);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.picker__item-meta {
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-faint);
}

.picker__item-ending {
  font-size: 12px;
  line-height: 1.55;
  color: var(--accent-strong, #e6ddff);
}

.picker__item-note {
  font-size: 12px;
  line-height: 1.6;
  color: var(--ink-soft);
  overflow-wrap: anywhere;
}

.picker__cancel {
  grid-column: 1 / -1;
}

@keyframes picker-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .picker__spinner {
    animation: none;
  }

  .picker__item {
    transition: none;
  }
}
</style>
