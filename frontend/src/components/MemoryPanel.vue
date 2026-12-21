<script setup>
import { computed, ref, watch } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import {
  clearAfterstoryMemory,
  deleteAfterstoryMemoryFact,
  extractAfterstoryMemory,
  getAfterstoryMemory,
} from '@/api/afterstory';
import { toApiError } from '@/api/http';
import {
  clearSessionMemory,
  deleteSessionMemoryFact,
  extractSessionMemory,
  getSessionMemory,
} from '@/api/memory';
import { useToastStore } from '@/stores/toast';
import {
  clearMemoryView,
  groupFactsByCategory,
  hasMemoryContent,
  normalizeMemoryView,
  removeFactFromMemory,
} from '@/utils/memory';
import { formatMonthDayTime } from '@/utils/saveFormat';

const props = defineProps({
  open: { type: Boolean, default: false },
  sessionId: { type: String, default: '' },
  characterName: { type: String, default: '' },
  // session：普通会话；afterstory：后日谈临时记忆（只读写临时文件）
  mode: { type: String, default: 'session' },
  afterstoryId: { type: String, default: '' },
  // 已结束 / 已归档的会话不能再手动抽取，但仍可查看、忘记与清空
  readOnly: { type: Boolean, default: false },
  extractDisabledReason: { type: String, default: '' },
});

const emit = defineEmits(['close']);

const toast = useToastStore();

const loading = ref(false);
const loadError = ref('');
const actionError = ref('');
const memory = ref(null);
const busyAction = ref(''); // '' | 'extract' | 'forget' | 'clear'
const forgettingId = ref('');
const confirm = ref({ open: false, type: '', fact: null });
let loadToken = 0;

const isAfterstory = computed(() => props.mode === 'afterstory');
const targetId = computed(() => (isAfterstory.value ? props.afterstoryId : props.sessionId));
const title = computed(() =>
  isAfterstory.value ? 'TA 记得的你 · 仅本次后日谈有效' : 'TA 记得的你',
);
const who = computed(() => (props.characterName ? props.characterName : ' TA '));
const summary = computed(() => (memory.value?.summary || '').trim());
const groups = computed(() =>
  groupFactsByCategory(memory.value?.facts || []).map((group) => ({
    ...group,
    facts: group.facts.map((fact) => ({
      ...fact,
      updatedLabel: formatMonthDayTime(fact.updatedAt),
    })),
  })),
);
const hasContent = computed(() => hasMemoryContent(memory.value));
const canExtract = computed(() => !props.readOnly && Boolean(targetId.value));
const extractReason = computed(() => {
  if (!targetId.value) return '还没有可以查看的记忆';
  if (!props.readOnly) return '';
  return props.extractDisabledReason || '这段故事已经结束或归档，不能再让 TA 回想。';
});
const modalBusy = computed(() => confirm.value.open);
const emptyHint = computed(() => {
  if (props.readOnly) return '这段故事里的记忆已经是这样了。';
  return '多聊几轮，TA 会自然记住你提到的事；也可以点「让 TA 回想一下」。';
});
const confirmTitle = computed(() => {
  if (confirm.value.type === 'clear') return `清空${who.value}的记忆？`;
  return `让${who.value}忘记这件事？`;
});
const confirmMessage = computed(() => {
  if (confirm.value.type === 'clear') {
    return 'TA 会忘记你们之前聊过的一切，但对话记录仍保留。';
  }
  const fact = confirm.value.fact;
  if (!fact) return '';
  return `「${fact.key}：${fact.value}」会从记忆里移除，之后的回复不会再主动提起。`;
});
const confirmLabel = computed(() => (confirm.value.type === 'clear' ? '清空记忆' : '忘记'));

function targetApi() {
  if (isAfterstory.value) {
    return {
      get: () => getAfterstoryMemory(props.afterstoryId),
      extract: () => extractAfterstoryMemory(props.afterstoryId),
      forget: (factId) => deleteAfterstoryMemoryFact(props.afterstoryId, factId),
      clear: () => clearAfterstoryMemory(props.afterstoryId),
    };
  }
  return {
    get: () => getSessionMemory(props.sessionId),
    extract: () => extractSessionMemory(props.sessionId),
    forget: (factId) => deleteSessionMemoryFact(props.sessionId, factId),
    clear: () => clearSessionMemory(props.sessionId),
  };
}

function resetTransient() {
  loadError.value = '';
  actionError.value = '';
  busyAction.value = '';
  forgettingId.value = '';
  confirm.value = { open: false, type: '', fact: null };
}

async function loadMemory() {
  if (!props.open) return;
  if (!targetId.value) {
    memory.value = null;
    loading.value = false;
    loadError.value = '';
    return;
  }
  const token = ++loadToken;
  loading.value = true;
  loadError.value = '';
  actionError.value = '';
  try {
    const data = await targetApi().get();
    if (token !== loadToken) return;
    memory.value = normalizeMemoryView(data);
  } catch (error) {
    if (token !== loadToken) return;
    memory.value = null;
    loadError.value = toApiError(error).message;
  } finally {
    if (token === loadToken) loading.value = false;
  }
}

watch(
  () => [props.open, props.mode, props.sessionId, props.afterstoryId],
  ([open]) => {
    loadToken += 1;
    resetTransient();
    if (open) {
      loadMemory();
    } else {
      loading.value = false;
      memory.value = null;
    }
  },
  { immediate: true },
);

function requestClose() {
  if (confirm.value.open) return;
  emit('close');
}

async function onExtract() {
  if (!canExtract.value || busyAction.value || loading.value) return;
  const target = targetId.value;
  busyAction.value = 'extract';
  actionError.value = '';
  try {
    const data = await targetApi().extract();
    if (!props.open || target !== targetId.value) return;
    memory.value = normalizeMemoryView(data);
    toast.success('已整理好 TA 对你的记忆');
  } catch (error) {
    if (!props.open || target !== targetId.value) return;
    actionError.value = toApiError(error).message;
  } finally {
    if (busyAction.value === 'extract') busyAction.value = '';
  }
}

function askForget(fact) {
  if (!fact || busyAction.value || loading.value) return;
  confirm.value = { open: true, type: 'fact', fact };
}

function askClear() {
  if (!hasContent.value || busyAction.value || loading.value) return;
  confirm.value = { open: true, type: 'clear', fact: null };
}

function onConfirmCancel() {
  if (busyAction.value) return;
  confirm.value = { open: false, type: '', fact: null };
}

function onConfirm() {
  if (busyAction.value) return;
  if (confirm.value.type === 'clear') clearAll();
  else forgetFact();
}

async function forgetFact() {
  const fact = confirm.value.fact;
  if (!fact || busyAction.value) return;
  const target = targetId.value;
  forgettingId.value = fact.id;
  busyAction.value = 'forget';
  actionError.value = '';
  try {
    await targetApi().forget(fact.id);
    if (!props.open || target !== targetId.value) return;
    memory.value = removeFactFromMemory(memory.value, fact.id);
    confirm.value = { open: false, type: '', fact: null };
    toast.success('已忘记这条记忆');
  } catch (error) {
    if (!props.open || target !== targetId.value) return;
    confirm.value = { open: false, type: '', fact: null };
    const apiError = toApiError(error);
    if (apiError.code === 'MEMORY_FACT_NOT_FOUND') {
      memory.value = removeFactFromMemory(memory.value, fact.id);
      return;
    }
    actionError.value = apiError.message;
  } finally {
    forgettingId.value = '';
    if (busyAction.value === 'forget') busyAction.value = '';
  }
}

async function clearAll() {
  if (busyAction.value) return;
  const target = targetId.value;
  busyAction.value = 'clear';
  actionError.value = '';
  try {
    await targetApi().clear();
    if (!props.open || target !== targetId.value) return;
    memory.value = clearMemoryView(memory.value);
    confirm.value = { open: false, type: '', fact: null };
    toast.success('记忆已清空');
  } catch (error) {
    if (!props.open || target !== targetId.value) return;
    confirm.value = { open: false, type: '', fact: null };
    actionError.value = toApiError(error).message;
  } finally {
    if (busyAction.value === 'clear') busyAction.value = '';
  }
}
</script>

<template>
  <ModalDialog
    :open="open"
    :title="title"
    icon="memory"
    size="wide"
    :busy="modalBusy"
    @cancel="requestClose"
  >
    <div class="memory">
      <p v-if="isAfterstory" class="memory__banner" role="note">
        返回结局后，这里的记忆会回到结局时的状态。
      </p>

      <div v-if="loading" class="memory__state" role="status" aria-live="polite">
        <span class="memory__spinner" aria-hidden="true"></span>
        <p>正在翻看 TA 的记忆…</p>
      </div>

      <div v-else-if="loadError" class="memory__state memory__state--error" role="alert">
        <p class="m-error">{{ loadError }}</p>
        <button type="button" class="memory__retry" @click="loadMemory">
          <AppIcon name="retry" :size="14" />
          <span>重新加载</span>
        </button>
      </div>

      <template v-else>
        <section v-if="summary" class="memory__summary" aria-label="较早的经过">
          <h3 class="memory__heading">较早的经过</h3>
          <p class="memory__summary-text">{{ summary }}</p>
        </section>

        <section
          v-for="group in groups"
          :key="group.category"
          class="memory__group"
          :aria-label="group.label"
        >
          <h3 class="memory__heading">{{ group.label }}</h3>
          <ul class="memory__list">
            <li v-for="fact in group.facts" :key="fact.id" class="memory__fact">
              <div class="memory__fact-text">
                <p class="memory__fact-main">
                  <span class="memory__fact-key">{{ fact.key }}</span>：{{ fact.value }}
                </p>
                <p v-if="fact.detail || fact.updatedLabel" class="memory__fact-meta">
                  <span v-if="fact.detail">{{ fact.detail }}</span>
                  <span v-if="fact.detail && fact.updatedLabel" aria-hidden="true"> · </span>
                  <span v-if="fact.updatedLabel">更新于 {{ fact.updatedLabel }}</span>
                </p>
              </div>
              <button
                type="button"
                class="memory__forget"
                :disabled="busyAction !== '' || loading"
                :aria-label="`忘记：${fact.key}`"
                @click="askForget(fact)"
              >
                {{ forgettingId === fact.id ? '忘记中…' : '忘记' }}
              </button>
            </li>
          </ul>
        </section>

        <div v-if="!hasContent" class="memory__empty">
          <span class="memory__empty-icon" aria-hidden="true">
            <AppIcon name="memory" :size="20" />
          </span>
          <p class="memory__empty-title">TA 还没记住关于你的事</p>
          <p class="memory__empty-text">{{ emptyHint }}</p>
        </div>

        <p class="memory__note">记忆只影响角色回复，不影响对话记录和剧情进度。</p>
        <p v-if="readOnly" class="memory__note memory__note--warn">{{ extractReason }}</p>
        <p v-if="actionError" class="m-error" role="alert">{{ actionError }}</p>
      </template>
    </div>

    <template #actions>
      <button
        type="button"
        class="m-btn m-btn--primary memory__action"
        :disabled="!canExtract || busyAction !== '' || loading"
        :title="extractReason || undefined"
        @click="onExtract"
      >
        <AppIcon name="sparkles" :size="15" />
        <span>{{ busyAction === 'extract' ? '正在回想…' : '让 TA 回想一下' }}</span>
      </button>
      <button
        type="button"
        class="m-btn m-btn--ghost memory__action"
        :disabled="!hasContent || busyAction !== '' || loading"
        @click="askClear"
      >
        清空记忆
      </button>
      <button type="button" class="m-btn m-btn--ghost memory__close" @click="requestClose">
        关闭
      </button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    :open="confirm.open"
    :title="confirmTitle"
    :message="confirmMessage"
    :confirm-label="confirmLabel"
    danger
    :busy="busyAction === 'forget' || busyAction === 'clear'"
    @confirm="onConfirm"
    @cancel="onConfirmCancel"
  />
</template>

<style scoped>
.memory {
  display: flex;
  flex-direction: column;
  gap: 14px;
  text-align: left;
}

.memory__banner {
  padding: 9px 12px;
  border-radius: 12px;
  font-size: 12.5px;
  line-height: 1.65;
  color: #ffe7b8;
  background: rgba(255, 200, 110, 0.1);
  border: 1px solid rgba(255, 200, 110, 0.24);
}

.memory__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 26px 10px;
  text-align: center;
  font-size: 13px;
  color: var(--ink-soft, rgba(240, 233, 250, 0.74));
}

.memory__state--error {
  gap: 12px;
}

.memory__state .m-error {
  width: 100%;
}

.memory__spinner {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2.5px solid rgba(255, 255, 255, 0.14);
  border-top-color: var(--accent, #b9a7ff);
  animation: memory-spin 0.9s linear infinite;
}

.memory__retry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.07);
  color: #f4eefc;
  font-size: 12.5px;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease;
}

.memory__retry:hover {
  background: rgba(255, 255, 255, 0.13);
  border-color: rgba(255, 255, 255, 0.26);
}

.memory__heading {
  margin: 0 0 6px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: var(--accent-strong, #e6ddff);
}

.memory__summary-text {
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft, rgba(240, 233, 250, 0.78));
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.memory__list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.memory__fact {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.memory__fact-text {
  flex: 1;
  min-width: 0;
}

.memory__fact-main {
  font-size: 13.5px;
  line-height: 1.6;
  color: #f6f0fd;
  overflow-wrap: anywhere;
}

.memory__fact-key {
  font-weight: 600;
  color: #ffffff;
}

.memory__fact-meta {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-faint, rgba(228, 220, 245, 0.55));
  overflow-wrap: anywhere;
}

.memory__forget {
  flex: none;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(244, 238, 252, 0.8);
  font-size: 11.5px;
  letter-spacing: 0.03em;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease;
}

.memory__forget:hover:not(:disabled) {
  color: #ffd9d3;
  border-color: rgba(255, 150, 138, 0.45);
  background: rgba(120, 34, 30, 0.36);
}

.memory__forget:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.memory__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 22px 10px 12px;
  text-align: center;
}

.memory__empty-icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  color: var(--accent-strong, #e6ddff);
  background: rgba(var(--accent-rgb, 185, 167, 255), 0.12);
  border: 1px solid rgba(var(--accent-rgb, 185, 167, 255), 0.3);
}

.memory__empty-title {
  margin-top: 8px;
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: #fbf6ff;
}

.memory__empty-text {
  max-width: 320px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}

.memory__note {
  font-size: 12px;
  line-height: 1.65;
  color: var(--ink-faint, rgba(228, 220, 245, 0.52));
}

.memory__note--warn {
  color: #ffcfc2;
}

.memory__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.memory__close {
  grid-column: 1 / -1;
}

@keyframes memory-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 480px) {
  .memory__fact {
    gap: 8px;
  }
}
</style>
