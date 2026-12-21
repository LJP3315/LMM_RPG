<script setup>
import { ref, watch } from 'vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { SAVE_NAME_MAX_LENGTH, SAVE_NOTE_MAX_LENGTH } from '@/config/constants';

const props = defineProps({
  open: { type: Boolean, default: false },
  defaultName: { type: String, default: '' },
  messageCount: { type: Number, default: 0 },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

const emit = defineEmits(['submit', 'cancel']);

const name = ref('');
const note = ref('');
const localError = ref('');

watch(
  () => props.open,
  (open) => {
    if (open) {
      name.value = props.defaultName || '';
      note.value = '';
      localError.value = '';
    }
  },
);

function cancel() {
  if (props.busy) return;
  emit('cancel');
}

function submit() {
  if (props.busy) return;
  const trimmed = name.value.trim();
  if (!trimmed) {
    localError.value = '请输入存档名称。';
    return;
  }
  localError.value = '';
  emit('submit', {
    name: trimmed.slice(0, SAVE_NAME_MAX_LENGTH),
    note: note.value.trim().slice(0, SAVE_NOTE_MAX_LENGTH),
  });
}
</script>

<template>
  <ModalDialog
    :open="open"
    title="保存这段故事"
    icon="save"
    size="wide"
    :busy="busy"
    @cancel="cancel"
  >
    <form class="m-form" @submit.prevent="submit">
      <label class="m-field">
        <span class="m-field__label">名称</span>
        <input
          v-model="name"
          data-autofocus
          data-select-on-open
          class="m-input"
          type="text"
          :maxlength="SAVE_NAME_MAX_LENGTH"
          :disabled="busy"
          placeholder="给这一刻起个名字"
          autocomplete="off"
          @input="localError = ''"
        />
      </label>
      <label class="m-field">
        <span class="m-field__label">备注（可选）</span>
        <input
          v-model="note"
          class="m-input"
          type="text"
          :maxlength="SAVE_NOTE_MAX_LENGTH"
          :disabled="busy"
          placeholder="想记下的话"
          autocomplete="off"
        />
      </label>
      <p class="m-hint">将保存 {{ messageCount }} 条对话、当前记忆和剧情进度</p>
      <p v-if="localError || error" class="m-error" role="alert">{{ localError || error }}</p>
    </form>
    <template #actions>
      <button type="button" class="m-btn m-btn--ghost" :disabled="busy" @click="cancel">取消</button>
      <button type="button" class="m-btn m-btn--primary" :disabled="busy" @click="submit">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </ModalDialog>
</template>
