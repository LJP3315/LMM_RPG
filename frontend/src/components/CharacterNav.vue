<script setup>
import AppIcon from '@/components/AppIcon.vue';
import AppLogo from '@/components/AppLogo.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback, resolveChatAvatar } from '@/utils/avatar';
import { relativeTime, truncate } from '@/utils/message';

const props = defineProps({
  characters: { type: Array, required: true },
  activeId: { type: String, required: true },
  conversations: { type: Object, default: () => ({}) },
  memoryDisabled: { type: Boolean, default: false },
  memoryTitle: { type: String, default: '' },
});

const emit = defineEmits(['select', 'back', 'archive', 'memory']);

function previewOf(character) {
  const slot = props.conversations[character.id];
  if (!slot) return '故事尚未开始';
  if (slot.pending) return '正在输入…';
  if (slot.failed) return '回应未送达 · 可重试';
  const hasReal = (slot.messages || []).some((message) => !message.isGreeting);
  if (!hasReal) return '故事尚未开始';
  return truncate(slot.lastMessage || '', 34);
}

function timeOf(character) {
  const slot = props.conversations[character.id];
  if (!slot || !Number.isFinite(slot.lastActiveTime)) return '';
  return relativeTime(slot.lastActiveTime);
}

function onSelect(characterId) {
  if (characterId === props.activeId) return;
  emit('select', characterId);
}
</script>

<template>
  <aside class="char-nav" aria-label="角色导航">
    <div class="char-nav__brand">
      <AppLogo compact />
      <span class="char-nav__vol">Vol. 01</span>
    </div>

    <p class="char-nav__heading">同行者</p>

    <ul class="char-nav__list">
      <li v-for="character in characters" :key="character.id">
        <button
          type="button"
          class="nav-item"
          :class="{ 'is-active': character.id === activeId }"
          :style="themeToCssVars(getCharacterTheme(character.id))"
          :aria-current="character.id === activeId ? 'page' : undefined"
          :aria-label="`切换到${character.name}`"
          @click="onSelect(character.id)"
        >
          <span class="nav-item__avatar">
            <img
              :src="resolveChatAvatar(character)"
              :data-fallback-src="character.avatar || PLACEHOLDER_AVATAR"
              alt=""
              draggable="false"
              @error="applyAvatarFallback"
            />
            <span class="nav-item__dot" aria-hidden="true"></span>
          </span>
          <span class="nav-item__body">
            <span class="nav-item__top">
              <span class="nav-item__name">{{ character.name }}</span>
              <span v-if="character.id === activeId" class="nav-item__now">对话中</span>
            </span>
            <span class="nav-item__identity">{{ character.identity }}</span>
            <span class="nav-item__preview">{{ previewOf(character) }}</span>
            <span v-if="timeOf(character)" class="nav-item__time">{{ timeOf(character) }}</span>
          </span>
        </button>
      </li>
    </ul>

    <div class="char-nav__spacer"></div>

    <div class="char-nav__note">
      <AppIcon name="sparkles" :size="14" />
      <span>对话与存档仅当前浏览器可访问，清除浏览器数据后将无法找回。</span>
    </div>

    <button
      type="button"
      class="char-nav__memory"
      :disabled="memoryDisabled"
      :aria-label="memoryTitle || 'TA 记得的你'"
      :title="memoryTitle || 'TA 记得的你'"
      @click="emit('memory')"
    >
      <AppIcon name="memory" :size="17" />
      <span>TA 记得的你</span>
    </button>

    <button
      type="button"
      class="char-nav__archive"
      aria-label="故事档案"
      title="故事档案"
      @click="emit('archive')"
    >
      <AppIcon name="archive" :size="17" />
      <span>故事档案</span>
    </button>

    <button type="button" class="char-nav__back" aria-label="返回选角" title="返回选角" @click="emit('back')">
      <AppIcon name="back" :size="17" />
      <span>返回选角</span>
    </button>
  </aside>
</template>

<style scoped>
.char-nav {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 20px 14px 16px;
  border-radius: 28px;
  background: linear-gradient(180deg, rgba(24, 20, 44, 0.74), rgba(13, 11, 27, 0.64));
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(22px) saturate(1.2);
  -webkit-backdrop-filter: blur(22px) saturate(1.2);
}

.char-nav__brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 8px 0;
}

.char-nav__vol {
  font-size: 10px;
  letter-spacing: 0.16em;
  color: var(--ink-faint);
  text-transform: uppercase;
  white-space: nowrap;
}

.char-nav__heading {
  margin: 22px 10px 10px;
  font-size: 11px;
  letter-spacing: 0.26em;
  color: var(--ink-faint);
}

.char-nav__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.char-nav__list::-webkit-scrollbar {
  display: none;
}

.nav-item {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 11px;
  border-radius: 20px;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background 0.3s ease,
    border-color 0.3s ease,
    box-shadow 0.3s ease;
}

.nav-item:hover {
  background: rgba(255, 255, 255, 0.055);
}

.nav-item.is-active {
  background: linear-gradient(135deg, rgba(var(--accent-rgb), 0.22), rgba(var(--accent-rgb), 0.06));
  border-color: rgba(var(--accent-rgb), 0.42);
  box-shadow:
    0 12px 28px -18px rgba(var(--accent-rgb), 0.7),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.nav-item.is-active::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 24%;
  bottom: 24%;
  width: 3px;
  border-radius: 999px;
  background: var(--accent);
  box-shadow: 0 0 12px rgba(var(--accent-rgb), 0.9);
}

.nav-item__avatar {
  position: relative;
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  border: 1.5px solid rgba(255, 255, 255, 0.2);
  transition:
    border-color 0.3s ease,
    box-shadow 0.3s ease;
}

.nav-item.is-active .nav-item__avatar {
  border-color: rgba(var(--accent-rgb), 0.85);
  box-shadow: 0 0 0 3px rgba(var(--accent-rgb), 0.16);
}

.nav-item__avatar img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
  object-position: 50% 16%;
}

.nav-item__dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--accent);
  border: 2px solid #17132c;
}

.nav-item__body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  gap: 1px;
}

.nav-item__top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.nav-item__name {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: #f9f4ff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-item__now {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  letter-spacing: 0.04em;
  line-height: 1.5;
  color: var(--accent-strong);
  background: rgba(var(--accent-rgb), 0.18);
  border: 1px solid rgba(var(--accent-rgb), 0.34);
}

.nav-item__identity {
  font-size: 10.5px;
  color: var(--ink-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-item__preview {
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-item.is-active .nav-item__preview {
  color: rgba(255, 248, 242, 0.86);
}

.nav-item__time {
  font-size: 10px;
  color: var(--ink-faint);
}

.char-nav__spacer {
  flex: 1 1 12px;
  min-height: 8px;
}

.char-nav__note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 6px 12px;
  padding: 10px 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.06);
  font-size: 11px;
  line-height: 1.65;
  color: var(--ink-faint);
}

.char-nav__note :deep(svg) {
  margin-top: 2px;
  color: var(--accent);
}

.char-nav__memory,
.char-nav__archive {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 44px;
  margin-bottom: 8px;
  border-radius: 14px;
  border: 1px solid rgba(var(--accent-rgb), 0.36);
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent-strong);
  font-size: 13px;
  letter-spacing: 0.06em;
  cursor: pointer;
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    opacity 0.25s ease,
    transform 0.25s var(--ease-out);
}

.char-nav__memory:hover:not(:disabled),
.char-nav__archive:hover:not(:disabled) {
  background: rgba(var(--accent-rgb), 0.2);
  border-color: rgba(var(--accent-rgb), 0.55);
}

.char-nav__memory:active:not(:disabled),
.char-nav__archive:active:not(:disabled) {
  transform: scale(0.98);
}

.char-nav__memory:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.char-nav__back {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 44px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #f2ecfb;
  font-size: 13px;
  letter-spacing: 0.06em;
  cursor: pointer;
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    transform 0.25s var(--ease-out);
}

.char-nav__back:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(255, 255, 255, 0.24);
}

.char-nav__back:active {
  transform: scale(0.98);
}

@media (max-width: 960px) {
  .char-nav {
    flex-direction: row;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 20px;
  }

  .char-nav__brand,
  .char-nav__heading,
  .char-nav__spacer,
  .char-nav__note {
    display: none;
  }

  .char-nav__list {
    flex: 1;
    flex-direction: row;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
  }

  .char-nav__list li {
    flex: 0 0 auto;
  }

  .nav-item {
    width: auto;
    padding: 5px 11px 5px 6px;
    gap: 7px;
    border-radius: 15px;
  }

  .nav-item.is-active::before {
    left: 24%;
    right: 24%;
    top: auto;
    bottom: 2px;
    width: auto;
    height: 2px;
  }

  .nav-item__avatar {
    width: 40px;
    height: 40px;
  }

  .nav-item__dot {
    width: 9px;
    height: 9px;
    border-width: 1.5px;
  }

  .nav-item__identity,
  .nav-item__preview,
  .nav-item__time,
  .nav-item__now {
    display: none;
  }

  .nav-item__name {
    font-size: 13px;
  }

  .char-nav__memory,
  .char-nav__archive,
  .char-nav__back {
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border-radius: 13px;
  }

  .char-nav__memory,
  .char-nav__archive {
    margin-bottom: 0;
  }

  .char-nav__memory span,
  .char-nav__archive span,
  .char-nav__back span {
    display: none;
  }
}
</style>
