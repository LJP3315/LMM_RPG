<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import AmbientBackdrop from '@/components/AmbientBackdrop.vue';
import AppIcon from '@/components/AppIcon.vue';
import AppLogo from '@/components/AppLogo.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import ImportPreviewDialog from '@/components/ImportPreviewDialog.vue';
import LoadSaveDialog from '@/components/LoadSaveDialog.vue';
import RenameSaveDialog from '@/components/RenameSaveDialog.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { IMPORT_MAX_BYTES } from '@/config/constants';
import { chapterTitleOf, sessionStatusLabel } from '@/config/story';
import { toApiError } from '@/api/http';
import { getSave } from '@/api/saves';
import { useArchiveStore } from '@/stores/archive';
import { useCharacterStore } from '@/stores/characters';
import { useChatStore } from '@/stores/chat';
import { useToastStore } from '@/stores/toast';
import { IMPORT_TOO_LARGE_ERROR, parseImportFileText } from '@/utils/importPreview';
import { formatMonthDayTime } from '@/utils/saveFormat';

const router = useRouter();
const archiveStore = useArchiveStore();
const characterStore = useCharacterStore();
const chatStore = useChatStore();
const toast = useToastStore();

const FALLBACK_CHARACTERS = [
  { id: 'zhixia', name: '林知夏' },
  { id: 'baiye', name: '白夜' },
  { id: 'natsume', name: '夏目' },
];

const booted = ref(false);
const filterCharacterId = ref('');
const autoOpen = ref(false);

const fileInput = ref(null);
const dragActive = ref(false);
let dragDepth = 0;

const loadDialog = ref({ open: false, save: null });
const loadBusy = ref(false);
const loadError = ref('');

const renameDialog = ref({ open: false, saveId: '', saveName: '', note: '' });
const renameBusy = ref(false);
const renameError = ref('');
const renameFetching = ref(false);

const importDialog = ref({ open: false, preview: null });
const importBusy = ref(false);
const importError = ref('');

const confirmDialog = ref({
  open: false,
  type: '',
  saveId: null,
  title: '',
  message: '',
  confirmLabel: '确认',
  danger: false,
});
const confirmBusy = ref(false);

const theme = computed(() => getCharacterTheme(filterCharacterId.value));
const themeVars = computed(() => themeToCssVars(theme.value));

const filterCharacters = computed(() =>
  characterStore.list.length ? characterStore.list : FALLBACK_CHARACTERS,
);

const characterNames = computed(() => {
  const map = {};
  for (const item of FALLBACK_CHARACTERS) map[item.id] = item.name;
  for (const character of characterStore.list) {
    if (character && character.id && character.name) map[character.id] = character.name;
  }
  return map;
});

function characterNameOf(characterId) {
  if (!characterId) return '未知角色';
  return characterNames.value[characterId] || characterId;
}

function matchesFilter(item) {
  return !filterCharacterId.value || (item && item.characterId === filterCharacterId.value);
}

const filteredManualSaves = computed(() =>
  archiveStore.manualSaves.filter((save) => matchesFilter(save)),
);
const filteredAutoSaves = computed(() =>
  archiveStore.autoSaves.filter((save) => matchesFilter(save)),
);
const filteredSessions = computed(() =>
  archiveStore.sessions.filter((session) => matchesFilter(session)),
);
const filteredTotal = computed(
  () => filteredManualSaves.value.length + filteredAutoSaves.value.length + filteredSessions.value.length,
);
const totalSaves = computed(() => archiveStore.manualSaves.length + archiveStore.autoSaves.length);
const exportAllDisabled = computed(
  () => archiveStore.manualSaves.length === 0 || archiveStore.loading,
);
const exportAllTitle = computed(() =>
  archiveStore.manualSaves.length === 0 ? '还没有可导出的存档' : '导出全部手动存档',
);
const exportHintVisible = computed(
  () => booted.value && !archiveStore.error && archiveStore.manualSaves.length === 0,
);

function chapterOfSave(save) {
  return chapterTitleOf(save.characterId, save.chapterId);
}

function chapterOfSession(session) {
  if (session.chapterTitle) return session.chapterTitle;
  return chapterTitleOf(session.characterId, session.chapterId);
}

function setFilter(characterId) {
  filterCharacterId.value = characterId;
}

function goSelect() {
  router.push({ name: 'select' });
}

function openReviewSave(save) {
  router.push({ name: 'archive-save', params: { id: save.id } });
}

function openReviewSession(session) {
  router.push({ name: 'archive-session', params: { id: session.id } });
}

async function loadAll() {
  await Promise.all([characterStore.load(), archiveStore.loadArchive()]);
  if (characterStore.loaded && characterStore.list.length) {
    chatStore.hydrate(characterStore.list);
  }
}

onMounted(async () => {
  await loadAll();
  booted.value = true;
});

/* ---------------- 读档 ---------------- */

const loadDialogSave = computed(() => {
  const save = loadDialog.value.save;
  if (!save) return null;
  return {
    name: save.name,
    characterName: characterNameOf(save.characterId),
    chapterTitle: chapterOfSave(save),
    messageCount: save.messageCount,
    createdAt: save.createdAt,
  };
});

const loadDialogHasActive = computed(() => {
  const save = loadDialog.value.save;
  if (!save) return false;
  return Boolean(archiveStore.activeSessionIdByCharacter[save.characterId]);
});

function openLoad(save) {
  loadError.value = '';
  loadDialog.value = { open: true, save };
}

function closeLoad() {
  if (loadBusy.value) return;
  loadDialog.value = { open: false, save: null };
  loadError.value = '';
}

async function confirmLoad(mode) {
  const save = loadDialog.value.save;
  if (!save || loadBusy.value) return;
  loadBusy.value = true;
  loadError.value = '';
  try {
    const result = await archiveStore.loadSave(save.id, mode);
    const characterId = result?.session?.characterId || save.characterId;
    if (mode === 'branch' && result?.archivedSessionId) {
      toast.success(`已从「${save.name}」继续。原来的进度已归档，可在故事档案中查看。`);
    } else if (mode === 'branch') {
      toast.success(`已从「${save.name}」继续。`);
    } else {
      toast.success(`已读取「${save.name}」。`);
    }
    loadDialog.value = { open: false, save: null };
    router.push({ name: 'chat', params: { characterId } });
  } catch (error) {
    loadError.value = toApiError(error).message;
  } finally {
    loadBusy.value = false;
  }
}

/* ---------------- 重命名 ---------------- */

async function openRename(save) {
  if (renameFetching.value) return;
  renameFetching.value = true;
  try {
    const full = await getSave(save.id);
    renameError.value = '';
    renameDialog.value = {
      open: true,
      saveId: save.id,
      saveName: typeof full?.name === 'string' ? full.name : save.name,
      note: typeof full?.note === 'string' ? full.note : '',
    };
  } catch (error) {
    toast.error(toApiError(error).message);
  } finally {
    renameFetching.value = false;
  }
}

function closeRename() {
  if (renameBusy.value) return;
  renameDialog.value = { open: false, saveId: '', saveName: '', note: '' };
  renameError.value = '';
}

async function submitRename({ name, note }) {
  const saveId = renameDialog.value.saveId;
  if (!saveId || renameBusy.value) return;
  renameBusy.value = true;
  renameError.value = '';
  try {
    await archiveStore.renameSave(saveId, { name, note });
    toast.success('已重命名存档。');
    renameDialog.value = { open: false, saveId: '', saveName: '', note: '' };
  } catch (error) {
    renameError.value = toApiError(error).message;
  } finally {
    renameBusy.value = false;
  }
}

/* ---------------- 删除 / 导出确认 ---------------- */

function findSave(saveId) {
  return archiveStore.saves.find((item) => item.id === saveId) || null;
}

function askDelete(save) {
  confirmDialog.value = {
    open: true,
    type: 'delete',
    saveId: save.id,
    title: `删除「${save.name}」？`,
    message: '删除后无法恢复，来源会话不受影响。',
    confirmLabel: '删除',
    danger: true,
  };
}

function askExport(save) {
  confirmDialog.value = {
    open: true,
    type: 'export-one',
    saveId: save.id,
    title: `导出「${save.name}」？`,
    message: '导出文件包含完整对话与记忆，请妥善保管，不要分享给他人。',
    confirmLabel: '导出',
    danger: false,
  };
}

function askExportAll() {
  if (exportAllDisabled.value) return;
  confirmDialog.value = {
    open: true,
    type: 'export-all',
    saveId: null,
    title: '导出全部手动存档？',
    message: '导出文件包含完整对话与记忆，请妥善保管，不要分享给他人。',
    confirmLabel: '导出全部',
    danger: false,
  };
}

function closeConfirm() {
  if (confirmBusy.value) return;
  confirmDialog.value = {
    open: false,
    type: '',
    saveId: null,
    title: '',
    message: '',
    confirmLabel: '确认',
    danger: false,
  };
}

async function runConfirm() {
  if (confirmBusy.value) return;
  const { type, saveId } = confirmDialog.value;
  confirmBusy.value = true;
  try {
    if (type === 'delete') {
      const save = findSave(saveId);
      await archiveStore.removeSave(saveId);
      toast.success(save ? `已删除「${save.name}」。` : '已删除存档。');
    } else if (type === 'export-one') {
      const save = findSave(saveId);
      await archiveStore.exportSave(saveId);
      toast.success(save ? `已导出「${save.name}」。` : '已导出存档。');
    } else if (type === 'export-all') {
      const result = await archiveStore.exportAllSaves();
      if (result && result.empty) {
        toast.info('还没有可导出的存档');
      } else {
        toast.success(`已导出 ${result?.count ?? 0} 份存档。`);
      }
    }
    confirmDialog.value = {
      open: false,
      type: '',
      saveId: null,
      title: '',
      message: '',
      confirmLabel: '确认',
      danger: false,
    };
  } catch (error) {
    toast.error(toApiError(error).message);
  } finally {
    confirmBusy.value = false;
  }
}

/* ---------------- 导入 ---------------- */

function anyDialogOpen() {
  return (
    loadDialog.value.open ||
    renameDialog.value.open ||
    importDialog.value.open ||
    confirmDialog.value.open
  );
}

function openImportPicker() {
  if (archiveStore.loading || importBusy.value) return;
  const input = fileInput.value;
  if (!input) return;
  input.value = '';
  input.click();
}

function onFileChange(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';
  handleImportFile(file);
}

function readFileText(file) {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

async function handleImportFile(file) {
  if (!file || importBusy.value) return;
  if (Number.isFinite(file.size) && file.size > IMPORT_MAX_BYTES) {
    toast.error(IMPORT_TOO_LARGE_ERROR);
    return;
  }
  let text = '';
  try {
    text = await readFileText(file);
  } catch {
    toast.error('读取文件失败，请重试。');
    return;
  }
  const parsed = parseImportFileText(text, {
    filename: file.name || '',
    size: file.size,
    characterNames: characterNames.value,
  });
  if (!parsed.ok) {
    toast.error(parsed.error);
    return;
  }
  importError.value = '';
  importDialog.value = { open: true, preview: parsed.preview };
}

function closeImport() {
  if (importBusy.value) return;
  importDialog.value = { open: false, preview: null };
  importError.value = '';
}

async function confirmImport() {
  const preview = importDialog.value.preview;
  if (!preview || importBusy.value) return;
  importBusy.value = true;
  importError.value = '';
  try {
    const result = await archiveStore.importSaves(preview.envelope);
    toast.success(`已导入 ${result.imported} 份存档`);
    importDialog.value = { open: false, preview: null };
  } catch (error) {
    const apiError = toApiError(error);
    importError.value =
      apiError.code === 'SAVE_LIMIT_REACHED'
        ? '手动存档已达 20 份，请先删除旧存档再导入'
        : apiError.message;
  } finally {
    importBusy.value = false;
  }
}

function onDragEnter(event) {
  if (anyDialogOpen() || importBusy.value) return;
  const types = event.dataTransfer?.types;
  if (!types || !Array.from(types).includes('Files')) return;
  dragDepth += 1;
  dragActive.value = true;
}

function onDragLeave() {
  if (dragDepth > 0) dragDepth -= 1;
  if (dragDepth === 0) dragActive.value = false;
}

function onDrop(event) {
  dragDepth = 0;
  dragActive.value = false;
  if (anyDialogOpen() || importBusy.value) return;
  const file = event.dataTransfer?.files?.[0];
  if (file) handleImportFile(file);
}
</script>

<template>
  <div
    class="archive-page"
    :style="themeVars"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <AmbientBackdrop :theme="theme" />

    <div class="archive-shell">
      <header class="archive-top">
        <div class="archive-top__left">
          <AppLogo compact />
          <span class="archive-top__divider" aria-hidden="true"></span>
          <h1 class="archive-top__title">故事档案</h1>
        </div>
        <div class="archive-top__actions">
          <button
            type="button"
            class="a-btn a-btn--glass"
            :disabled="exportAllDisabled"
            :title="exportAllTitle"
            @click="askExportAll"
          >
            <AppIcon name="download" :size="15" />
            <span>导出全部</span>
          </button>
          <button
            type="button"
            class="a-btn a-btn--glass"
            :disabled="archiveStore.loading || importBusy"
            @click="openImportPicker"
          >
            <AppIcon name="upload" :size="15" />
            <span>导入存档</span>
          </button>
        </div>
      </header>

      <p v-if="exportHintVisible" class="archive-export-hint">还没有可导出的存档</p>

      <nav class="archive-filters" aria-label="按角色筛选">
        <button
          type="button"
          class="filter-tab"
          :class="{ 'is-active': filterCharacterId === '' }"
          :aria-pressed="filterCharacterId === ''"
          @click="setFilter('')"
        >
          全部
        </button>
        <button
          v-for="character in filterCharacters"
          :key="character.id"
          type="button"
          class="filter-tab"
          :class="{ 'is-active': filterCharacterId === character.id }"
          :aria-pressed="filterCharacterId === character.id"
          @click="setFilter(character.id)"
        >
          {{ character.name }}
        </button>
      </nav>

      <div v-if="!booted" class="archive-loading" aria-busy="true">
        <span class="sr-only">正在加载故事档案…</span>
        <div v-for="n in 3" :key="n" class="archive-skeleton"></div>
      </div>

      <template v-else>
        <div v-if="archiveStore.error" class="archive-error" role="alert">
          <AppIcon name="alert" :size="18" />
          <p>{{ archiveStore.error }}</p>
          <button type="button" class="a-btn" @click="loadAll">
            <AppIcon name="retry" :size="14" />
            <span>重试</span>
          </button>
        </div>

        <template v-else>
          <div v-if="!totalSaves && !archiveStore.sessions.length" class="archive-empty">
            <span class="archive-empty__icon" aria-hidden="true">
              <AppIcon name="archive" :size="28" />
            </span>
            <p class="archive-empty__text">还没有存档。在对话页点击「存档」记录这一刻。</p>
            <button type="button" class="a-btn a-btn--primary" @click="goSelect">
              <AppIcon name="arrow-right" :size="15" />
              <span>去选一位同行者</span>
            </button>
          </div>

          <template v-else>
            <section class="archive-group" aria-labelledby="manual-saves-title">
              <h2 id="manual-saves-title" class="group-head">
                手动存档 <span class="group-count">({{ filteredManualSaves.length }})</span>
              </h2>
              <p v-if="filteredTotal === 0" class="archive-filter-empty">
                这个角色还没有存档或会话。
              </p>
              <p v-else-if="!filteredManualSaves.length" class="archive-empty-line">
                还没有存档。在对话页点击「存档」记录这一刻。
              </p>
              <div v-else class="save-list">
                <article v-for="save in filteredManualSaves" :key="save.id" class="save-card">
                  <div class="save-card__main">
                    <div class="save-card__top">
                      <h3 class="save-card__name">{{ save.name }}</h3>
                      <span v-if="save.endingId" class="tag tag--ending">结局</span>
                      <span class="save-card__meta">
                        {{ characterNameOf(save.characterId)
                        }}<template v-if="chapterOfSave(save)"> · {{ chapterOfSave(save) }}</template>
                      </span>
                    </div>
                    <p class="save-card__sub">
                      {{ formatMonthDayTime(save.createdAt) }} · {{ save.messageCount }} 条对话
                    </p>
                    <p v-if="save.preview" class="save-card__quote">“{{ save.preview }}”</p>
                  </div>
                  <div class="save-card__actions">
                    <button type="button" class="a-btn a-btn--sm" @click="openReviewSave(save)">
                      <AppIcon name="clock" :size="13" />
                      <span>回顾</span>
                    </button>
                    <button
                      type="button"
                      class="a-btn a-btn--sm a-btn--primary"
                      @click="openLoad(save)"
                    >
                      <AppIcon name="play" :size="13" />
                      <span>读档</span>
                    </button>
                    <button type="button" class="a-btn a-btn--sm" @click="askExport(save)">
                      <AppIcon name="download" :size="13" />
                      <span>导出</span>
                    </button>
                    <button
                      type="button"
                      class="a-btn a-btn--sm"
                      :disabled="renameFetching"
                      @click="openRename(save)"
                    >
                      <AppIcon name="edit" :size="13" />
                      <span>重命名</span>
                    </button>
                    <button
                      type="button"
                      class="a-btn a-btn--sm a-btn--danger"
                      @click="askDelete(save)"
                    >
                      <AppIcon name="trash" :size="13" />
                      <span>删除</span>
                    </button>
                  </div>
                </article>
              </div>
            </section>

            <section class="archive-group" aria-labelledby="auto-saves-title">
              <button
                type="button"
                class="group-head group-head--toggle"
                :aria-expanded="autoOpen"
                aria-controls="auto-saves-list"
                @click="autoOpen = !autoOpen"
              >
                <span id="auto-saves-title" class="group-head__label">
                  自动备份 <span class="group-count">({{ filteredAutoSaves.length }})</span>
                </span>
                <span class="group-head__toggle">
                  <AppIcon :name="autoOpen ? 'chevron-down' : 'chevron-right'" :size="14" />
                  <span>{{ autoOpen ? '收起' : '展开' }}</span>
                </span>
              </button>
              <div v-if="autoOpen" id="auto-saves-list" class="save-list">
                <p v-if="!filteredAutoSaves.length" class="archive-empty-line">
                  还没有自动备份。覆盖读档前会自动留一份。
                </p>
                <article
                  v-for="save in filteredAutoSaves"
                  :key="save.id"
                  class="save-card save-card--auto"
                >
                  <div class="save-card__main">
                    <div class="save-card__top">
                      <h3 class="save-card__name">{{ save.name }}</h3>
                      <span class="tag tag--auto">自动</span>
                      <span class="save-card__meta">
                        {{ characterNameOf(save.characterId)
                        }}<template v-if="chapterOfSave(save)"> · {{ chapterOfSave(save) }}</template>
                      </span>
                    </div>
                    <p class="save-card__sub">
                      {{ formatMonthDayTime(save.createdAt) }} · {{ save.messageCount }} 条对话
                    </p>
                    <p v-if="save.preview" class="save-card__quote">“{{ save.preview }}”</p>
                  </div>
                  <div class="save-card__actions">
                    <button type="button" class="a-btn a-btn--sm" @click="openReviewSave(save)">
                      <AppIcon name="clock" :size="13" />
                      <span>回顾</span>
                    </button>
                    <button
                      type="button"
                      class="a-btn a-btn--sm a-btn--primary"
                      @click="openLoad(save)"
                    >
                      <AppIcon name="play" :size="13" />
                      <span>读档</span>
                    </button>
                    <button type="button" class="a-btn a-btn--sm" @click="askExport(save)">
                      <AppIcon name="download" :size="13" />
                      <span>导出</span>
                    </button>
                    <button
                      type="button"
                      class="a-btn a-btn--sm a-btn--danger"
                      @click="askDelete(save)"
                    >
                      <AppIcon name="trash" :size="13" />
                      <span>删除</span>
                    </button>
                  </div>
                </article>
              </div>
            </section>

            <section class="archive-group" aria-labelledby="history-sessions-title">
              <h2 id="history-sessions-title" class="group-head">
                历史会话 <span class="group-count">({{ filteredSessions.length }})</span>
              </h2>
              <p v-if="!filteredSessions.length" class="archive-empty-line">还没有历史会话。</p>
              <div v-else class="session-list">
                <article
                  v-for="session in filteredSessions"
                  :key="session.id"
                  class="session-card"
                >
                  <div class="session-card__main">
                    <div class="session-card__top">
                      <h3 class="session-card__name">{{ session.title }}</h3>
                      <span class="status-pill" :class="`status-pill--${session.status}`">
                        {{ sessionStatusLabel(session.status) }}
                      </span>
                    </div>
                    <p class="session-card__sub">
                      {{ characterNameOf(session.characterId)
                      }}<template v-if="chapterOfSession(session)">
                        · {{ chapterOfSession(session) }}</template
                      >
                      · {{ session.messageCount }} 条对话
                    </p>
                    <p class="session-card__time">
                      {{ formatMonthDayTime(session.updatedAt || session.createdAt) }}
                    </p>
                  </div>
                  <div class="session-card__actions">
                    <button type="button" class="a-btn a-btn--sm" @click="openReviewSession(session)">
                      <AppIcon name="clock" :size="13" />
                      <span>回顾</span>
                    </button>
                  </div>
                </article>
              </div>
            </section>
          </template>
        </template>
      </template>
    </div>

    <div v-if="dragActive" class="archive-drop" aria-hidden="true">
      <div class="archive-drop__card">
        <AppIcon name="upload" :size="26" />
        <p>释放以导入存档</p>
      </div>
    </div>

    <LoadSaveDialog
      :open="loadDialog.open"
      :save="loadDialogSave"
      :has-active-session="loadDialogHasActive"
      :busy="loadBusy"
      :error="loadError"
      @confirm="confirmLoad"
      @cancel="closeLoad"
    />

    <RenameSaveDialog
      :open="renameDialog.open"
      :save-name="renameDialog.saveName"
      :note="renameDialog.note"
      :busy="renameBusy"
      :error="renameError"
      @submit="submitRename"
      @cancel="closeRename"
    />

    <ImportPreviewDialog
      :open="importDialog.open"
      :preview="importDialog.preview"
      :busy="importBusy"
      :error="importError"
      @confirm="confirmImport"
      @cancel="closeImport"
    />

    <ConfirmDialog
      :open="confirmDialog.open"
      :title="confirmDialog.title"
      :message="confirmDialog.message"
      :confirm-label="confirmDialog.confirmLabel"
      :danger="confirmDialog.danger"
      :busy="confirmBusy"
      @confirm="runConfirm"
      @cancel="closeConfirm"
    />

    <input
      ref="fileInput"
      class="sr-only"
      type="file"
      accept=".json,application/json"
      tabindex="-1"
      aria-hidden="true"
      @change="onFileChange"
    />
  </div>
</template>

<style scoped>
.archive-page {
  position: relative;
  min-height: 100dvh;
  overflow-x: hidden;
  isolation: isolate;
  padding: clamp(18px, 3vw, 34px) clamp(14px, 3vw, 34px) 56px;
}

.archive-shell {
  position: relative;
  z-index: 1;
  width: min(1080px, 100%);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.archive-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.archive-top__left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.archive-top__divider {
  width: 1px;
  height: 24px;
  background: rgba(255, 255, 255, 0.18);
}

.archive-top__title {
  font-family: var(--font-serif);
  font-size: clamp(21px, 2.4vw, 27px);
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--ink);
  white-space: nowrap;
}

.archive-top__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.archive-export-hint {
  margin: -8px 0 0;
  text-align: right;
  font-size: 12.5px;
  color: var(--ink-faint);
}

/* 按钮 */
.a-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s var(--ease-out),
    opacity 0.2s ease;
}

.a-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  color: var(--ink);
  border-color: rgba(var(--accent-rgb), 0.45);
}

.a-btn:active:not(:disabled) {
  transform: translateY(1px);
}

.a-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.a-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.a-btn--glass {
  height: 38px;
  background: var(--glass);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border-color: var(--glass-border);
  color: var(--ink);
}

.a-btn--primary {
  background: linear-gradient(135deg, var(--accent), var(--accent-deep));
  border-color: transparent;
  color: var(--accent-ink);
  font-weight: 600;
}

.a-btn--primary:hover:not(:disabled) {
  background: linear-gradient(135deg, var(--accent-strong), var(--accent));
  color: var(--accent-ink);
  border-color: transparent;
}

.a-btn--danger {
  color: #ffb3b3;
}

.a-btn--danger:hover:not(:disabled) {
  background: rgba(255, 99, 99, 0.16);
  border-color: rgba(255, 130, 130, 0.45);
  color: #ffd0d0;
}

.a-btn--sm {
  height: 30px;
  padding: 0 11px;
  font-size: 12.5px;
  gap: 5px;
}

/* 筛选 */
.archive-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.filter-tab {
  height: 34px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  color: var(--ink-soft);
  font-size: 13px;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease;
}

.filter-tab:hover {
  background: rgba(255, 255, 255, 0.09);
  color: var(--ink);
}

.filter-tab.is-active {
  background: rgba(var(--accent-rgb), 0.2);
  border-color: rgba(var(--accent-rgb), 0.65);
  color: var(--accent-strong);
  font-weight: 600;
}

.filter-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* 分组 */
.archive-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin: 0;
  padding: 4px 2px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ink-soft);
  text-align: left;
}

.group-head--toggle {
  border: none;
  background: transparent;
  cursor: pointer;
  border-radius: 10px;
  transition: color 0.2s ease;
}

.group-head--toggle:hover {
  color: var(--ink);
}

.group-head--toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.group-head__label {
  display: inline-flex;
  align-items: center;
}

.group-head__toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-faint);
}

.group-count {
  color: var(--ink-faint);
  font-weight: 500;
}

.save-list,
.session-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 存档卡片 */
.save-card,
.session-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 18px 20px;
  border-radius: var(--radius-md);
  background: var(--glass);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  transition:
    border-color 0.25s ease,
    transform 0.25s var(--ease-out);
}

.save-card:hover,
.session-card:hover {
  border-color: rgba(var(--accent-rgb), 0.42);
}

.save-card--auto {
  background: rgba(255, 255, 255, 0.035);
}

.save-card__main,
.session-card__main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.save-card__top,
.session-card__top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.save-card__name,
.session-card__name {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.save-card__meta {
  margin-left: auto;
  font-size: 12.5px;
  color: var(--ink-faint);
  white-space: nowrap;
}

.save-card__sub,
.session-card__sub,
.session-card__time {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-faint);
  line-height: 1.5;
}

.save-card__quote {
  margin: 4px 0 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-soft);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.save-card__actions,
.session-card__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 7px;
  flex: none;
  max-width: 320px;
}

.tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.tag--ending {
  background: rgba(var(--accent-rgb), 0.18);
  color: var(--accent-strong);
  border: 1px solid rgba(var(--accent-rgb), 0.4);
}

.tag--auto {
  background: rgba(255, 255, 255, 0.08);
  color: var(--ink-faint);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.status-pill {
  display: inline-flex;
  align-items: center;
  height: 21px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  border: 1px solid transparent;
}

.status-pill--active {
  background: rgba(126, 224, 168, 0.14);
  color: #a9f0c9;
  border-color: rgba(126, 224, 168, 0.35);
}

.status-pill--ended {
  background: rgba(var(--accent-rgb), 0.16);
  color: var(--accent-strong);
  border-color: rgba(var(--accent-rgb), 0.38);
}

.status-pill--archived {
  background: rgba(255, 255, 255, 0.07);
  color: var(--ink-faint);
  border-color: rgba(255, 255, 255, 0.14);
}

/* 空状态与提示 */
.archive-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: clamp(38px, 7vw, 70px) 24px;
  border-radius: var(--radius-lg);
  background: var(--glass);
  border: 1px solid var(--glass-border);
  text-align: center;
}

.archive-empty__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 62px;
  height: 62px;
  border-radius: 50%;
  background: rgba(var(--accent-rgb), 0.14);
  border: 1px solid rgba(var(--accent-rgb), 0.34);
  color: var(--accent-strong);
}

.archive-empty__text {
  margin: 0;
  font-size: 14.5px;
  color: var(--ink-soft);
  line-height: 1.7;
}

.archive-empty-line,
.archive-filter-empty {
  margin: 0;
  padding: 16px 18px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.035);
  border: 1px dashed rgba(255, 255, 255, 0.14);
  font-size: 13px;
  color: var(--ink-faint);
  line-height: 1.6;
}

.archive-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: rgba(255, 99, 99, 0.1);
  border: 1px solid rgba(255, 120, 120, 0.3);
  color: #ffd0d0;
  font-size: 13.5px;
}

.archive-error p {
  margin: 0;
  flex: 1;
  line-height: 1.5;
}

/* 骨架 */
.archive-loading {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.archive-skeleton {
  height: 104px;
  border-radius: var(--radius-md);
  background: linear-gradient(
    100deg,
    rgba(255, 255, 255, 0.045) 20%,
    rgba(255, 255, 255, 0.09) 40%,
    rgba(255, 255, 255, 0.045) 60%
  );
  background-size: 220% 100%;
  animation: archive-shimmer 1.6s ease-in-out infinite;
}

@keyframes archive-shimmer {
  0% {
    background-position: 120% 0;
  }
  100% {
    background-position: -80% 0;
  }
}

/* 拖拽导入覆盖层 */
.archive-drop {
  position: fixed;
  inset: 0;
  z-index: 150;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(8, 6, 18, 0.72);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  pointer-events: none;
}

.archive-drop__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 36px 48px;
  border-radius: var(--radius-lg);
  border: 1.5px dashed rgba(var(--accent-rgb), 0.7);
  background: rgba(var(--accent-rgb), 0.1);
  color: var(--accent-strong);
  font-size: 15px;
  font-weight: 600;
}

.archive-drop__card p {
  margin: 0;
}

@media (max-width: 760px) {
  .archive-top {
    align-items: flex-start;
  }

  .archive-top__actions {
    width: 100%;
  }

  .archive-export-hint {
    text-align: left;
    margin-top: -10px;
  }

  .save-card,
  .session-card {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
    padding: 16px;
  }

  .save-card__meta {
    margin-left: 0;
    white-space: normal;
    width: 100%;
  }

  .save-card__actions,
  .session-card__actions {
    justify-content: flex-start;
    max-width: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .archive-skeleton {
    animation: none;
  }

  .a-btn,
  .save-card,
  .session-card {
    transition: none;
  }
}
</style>
