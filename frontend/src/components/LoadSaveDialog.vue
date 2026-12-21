<script setup>
import { computed, ref, watch } from 'vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { formatMonthDayTime } from '@/utils/saveFormat';

const props = defineProps({
  open: { type: Boolean, default: false },
  // { name, characterName, chapterTitle, messageCount, createdAt }
  save: { type: Object, default: null },
  hasActiveSession: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

const emit = defineEmits(['confirm', 'cancel']);

const mode = ref('branch');
const confirmed = ref(false);

watch(
  () => props.open,
  (open) => {
    if (open) {
      mode.value = 'branch';
      confirmed.value = false;
    }
  },
);

watch(
  () => props.hasActiveSession,
  (hasActive) => {
    if (!hasActive) {
      mode.value = 'branch';
      confirmed.value = false;
    }
  },
);

const title = computed(() => `读取「${props.save?.name || ''}」`);

const metaLine = computed(() => {
  const save = props.save;
  if (!save) return '';
  const parts = [];
  if (save.characterName) parts.push(save.characterName);
  if (save.chapterTitle) parts.push(save.chapterTitle);
  return parts.join(' · ');
});

const timeLine = computed(() => {
  const save = props.save;
  if (!save) return '';
  const parts = [];
  parts.push(`${Number.isFinite(save.messageCount) ? save.messageCount : 0} 条对话`);
  const time = formatMonthDayTime(save.createdAt);
  if (time) parts.push(time);
  return parts.join(' · ');
});

const needsConfirm = computed(() => mode.value === 'overwrite' && props.hasActiveSession);
const canSubmit = computed(() => !props.busy && (!needsConfirm.value || confirmed.value));

function selectMode(value) {
  if (props.busy) return;
  if (value === 'overwrite' && !props.hasActiveSession) return;
  mode.value = value;
  if (value !== 'overwrite') confirmed.value = false;
}

function cancel() {
  if (props.busy) return;
  emit('cancel');
}

function submit() {
  if (!canSubmit.value) return;
  emit('confirm', mode.value);
}
</script>

<template>
  <ModalDialog :open="open" :title="title" icon="folder" size="wide" :busy="busy" @cancel="cancel">
    <div class="m-form">
      <div class="load-meta">
        <p v-if="metaLine" class="load-meta__line load-meta__line--main">{{ metaLine }}</p>
        <p v-if="timeLine" class="load-meta__line">{{ timeLine }}</p>
      </div>

      <div class="m-options" role="radiogroup" aria-label="读档方式">
        <label class="m-option" :class="{ 'is-selected': mode === 'branch' }">
          <input
            type="radio"
            name="load-save-mode"
            value="branch"
            :checked="mode === 'branch'"
            :disabled="busy"
            @change="selectMode('branch')"
          />
          <span class="m-option__text">
            <span class="m-option__title">从这里开新分支（推荐）</span>
            <span class="m-option__desc">当前进度会归档，随时可以回看</span>
          </span>
        </label>

        <label v-if="hasActiveSession" class="m-option" :class="{ 'is-selected': mode === 'overwrite' }">
          <input
            type="radio"
            name="load-save-mode"
            value="overwrite"
            :checked="mode === 'overwrite'"
            :disabled="busy"
            @change="selectMode('overwrite')"
          />
          <span class="m-option__text">
            <span class="m-option__title">覆盖当前进度</span>
            <span class="m-option__desc">会先自动备份，但仍可能打乱当前故事</span>
          </span>
        </label>
      </div>

      <label v-if="needsConfirm" class="m-check">
        <input v-model="confirmed" type="checkbox" :disabled="busy" />
        <span>这会覆盖当前进度。系统会先自动备份一份，但仍建议你先手动存档。确定继续吗？</span>
      </label>

      <p v-if="error" class="m-error" role="alert">{{ error }}</p>
    </div>
    <template #actions>
      <button type="button" class="m-btn m-btn--ghost" :disabled="busy" @click="cancel">取消</button>
      <button type="button" class="m-btn m-btn--primary" :disabled="!canSubmit" @click="submit">
        {{ busy ? '读取中…' : '读取' }}
      </button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.load-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.load-meta__line {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
  overflow-wrap: anywhere;
}

.load-meta__line--main {
  font-size: 14px;
  font-weight: 600;
  color: #f5effd;
}
</style>
