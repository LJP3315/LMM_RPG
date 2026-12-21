<script setup>
import { ref, watch } from 'vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { SAVE_NAME_MAX_LENGTH, SAVE_NOTE_MAX_LENGTH } from '@/config/constants';

const props = defineProps({
  open: { type: Boolean, default: false },
  saveName: { type: String, default: '' },
  note: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});

const emit = defineEmits(['submit', 'cancel']);

const name = ref('');
const noteValue = ref('');
const localError = ref('');

watch(
  () => props.open,
  (open) => {
    if (open) {
      name.value = props.saveName || '';
      noteValue.value = props.note || '';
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
    note: noteValue.value.trim().slice(0, SAVE_NOTE_MAX_LENGTH),
  });
}
</script>

<template>
  <ModalDialog :open="open" title="重命名存档" icon="edit" size="wide" :busy="busy" @cancel="cancel">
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
          placeholder="存档名称"
          autocomplete="off"
          @input="localError = ''"
        />
      </label>
      <label class="m-field">
        <span class="m-field__label">备注（可选）</span>
        <textarea
          v-model="noteValue"
          class="m-textarea"
          :maxlength="SAVE_NOTE_MAX_LENGTH"
          :disabled="busy"
          placeholder="想记下的话"
        ></textarea>
      </label>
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
