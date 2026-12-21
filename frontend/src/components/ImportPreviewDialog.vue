<script setup>
import { computed } from 'vue';
import ModalDialog from '@/components/ModalDialog.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  // { filename, count, items: [{ name, characterName, messageCount, hasEnding }] }
  preview: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

const emit = defineEmits(['confirm', 'cancel']);

const count = computed(() => {
  if (!props.preview) return 0;
  return Number.isFinite(props.preview.count) ? props.preview.count : props.preview.items?.length || 0;
});

function cancel() {
  if (props.busy) return;
  emit('cancel');
}

function confirm() {
  if (props.busy) return;
  emit('confirm');
}
</script>

<template>
  <ModalDialog :open="open" title="导入存档" icon="upload" size="wide" :busy="busy" @cancel="cancel">
    <div v-if="preview" class="m-form">
      <div class="import-head">
        <p class="import-head__file">{{ preview.filename }}</p>
        <p class="import-head__count">共 {{ count }} 份存档</p>
      </div>

      <ul class="m-list import-list">
        <li v-for="(item, index) in preview.items" :key="index" class="m-list__item import-item">
          <span class="import-item__name">· {{ item.name }}</span>
          <span class="import-item__meta">
            {{ item.characterName }} · {{ item.messageCount }} 条 · {{ item.hasEnding ? '结局' : '无结局' }}
          </span>
        </li>
      </ul>

      <p class="m-hint">将占用 {{ count }} 个存档位</p>
      <p class="m-hint">导入后会作为新的手动存档保存，当前存档不受影响。</p>
      <p v-if="error" class="m-error" role="alert">{{ error }}</p>
    </div>
    <template #actions>
      <button type="button" class="m-btn m-btn--ghost" :disabled="busy" @click="cancel">取消</button>
      <button type="button" class="m-btn m-btn--primary" :disabled="busy || !preview" @click="confirm">
        {{ busy ? '导入中…' : `导入 ${count} 份` }}
      </button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.import-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.import-head__file {
  font-size: 13.5px;
  font-weight: 600;
  color: #f5effd;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.import-head__count {
  font-size: 12.5px;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}

.import-list {
  max-height: 220px;
  overflow-y: auto;
}

.import-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.import-item__name {
  color: #f5effd;
  font-weight: 600;
}

.import-item__meta {
  font-size: 12.5px;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}
</style>
