<script setup>
import AppIcon from '@/components/AppIcon.vue';
import AppLogo from '@/components/AppLogo.vue';
import { getCharacterTheme, themeToCssVars } from '@/config/characterThemes';
import { PLACEHOLDER_AVATAR } from '@/config/constants';
import { applyAvatarFallback, resolveChatAvatar } from '@/utils/avatar';
import { chapterOf, coreTraitsOf } from '@/utils/characterSelect';

const props = defineProps({
  characters: { type: Array, required: true },
  activeId: { type: String, default: '' },
});

const emit = defineEmits(['select', 'archive']);

function traitLineOf(character) {
  return coreTraitsOf(character).join(' · ');
}

function onSelect(characterId) {
  if (characterId === props.activeId) return;
  emit('select', characterId);
}
</script>

<template>
  <aside class="char-sidebar" aria-label="角色选择">
    <div class="char-sidebar__brand">
      <AppLogo />
      <p class="char-sidebar__vol">Vol. 01 · 三段相遇</p>
      <button
        type="button"
        class="char-sidebar__archive"
        aria-label="故事档案"
        title="故事档案"
        @click="emit('archive')"
      >
        <AppIcon name="archive" :size="15" />
        <span>故事档案</span>
      </button>
    </div>

    <nav class="char-sidebar__nav" aria-label="选择同行者">
      <p class="char-sidebar__heading">同行者</p>
      <ul class="char-sidebar__list">
        <li v-for="(character, index) in characters" :key="character.id">
          <button
            type="button"
            class="char-tab"
            :class="{ 'is-active': character.id === activeId }"
            :style="themeToCssVars(getCharacterTheme(character.id))"
            :aria-pressed="character.id === activeId ? 'true' : 'false'"
            :aria-label="`${character.name}，${character.identity}，${traitLineOf(character)}`"
            @click="onSelect(character.id)"
          >
            <span class="char-tab__avatar" aria-hidden="true">
              <img
                :src="resolveChatAvatar(character)"
                :data-fallback-src="character.avatar || PLACEHOLDER_AVATAR"
                alt=""
                draggable="false"
                @error="applyAvatarFallback"
              />
            </span>
            <span class="char-tab__body">
              <span class="char-tab__row">
                <span class="char-tab__name">{{ character.name }}</span>
                <span class="char-tab__chapter" aria-hidden="true">{{ chapterOf(index) }}</span>
              </span>
              <span class="char-tab__trait">{{ traitLineOf(character) }}</span>
            </span>
            <span class="char-tab__marker" aria-hidden="true"></span>
          </button>
        </li>
      </ul>
    </nav>

    <p class="char-sidebar__note">对话与存档仅当前浏览器可访问，清除浏览器数据后将无法找回</p>
  </aside>
</template>

<style scoped>
.char-sidebar {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: clamp(22px, 3vh, 34px) 0 clamp(18px, 2.4vh, 26px);
  border-right: 1px solid rgba(255, 255, 255, 0.07);
  background: linear-gradient(
    180deg,
    rgba(9, 8, 17, 0.36) 0%,
    rgba(9, 8, 17, 0.14) 42%,
    rgba(9, 8, 17, 0.44) 100%
  );
}

.char-sidebar__brand {
  padding: 0 clamp(20px, 2.4vw, 30px);
}

.char-sidebar__vol {
  margin-top: 13px;
  font-size: 10.5px;
  letter-spacing: 0.22em;
  color: var(--ink-faint);
  white-space: nowrap;
}

.char-sidebar__archive {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  align-self: flex-start;
  height: 36px;
  margin-top: 16px;
  padding: 0 15px;
  border-radius: 999px;
  border: 1px solid rgba(var(--accent-rgb), 0.34);
  background: rgba(var(--accent-rgb), 0.1);
  color: var(--accent-strong);
  font-size: 12.5px;
  letter-spacing: 0.06em;
  cursor: pointer;
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    transform 0.25s var(--ease-out);
}

.char-sidebar__archive:hover {
  background: rgba(var(--accent-rgb), 0.18);
  border-color: rgba(var(--accent-rgb), 0.52);
}

.char-sidebar__archive:active {
  transform: scale(0.97);
}

.char-sidebar__nav {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 0;
  margin: 18px 0;
}

.char-sidebar__heading {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 clamp(20px, 2.4vw, 30px);
  margin-bottom: 12px;
  font-size: 11px;
  letter-spacing: 0.3em;
  color: var(--ink-faint);
}

.char-sidebar__heading::after {
  content: '';
  width: 26px;
  height: 1px;
  background: rgba(255, 255, 255, 0.16);
}

.char-sidebar__list {
  display: flex;
  flex-direction: column;
}

.char-sidebar__list li + li {
  border-top: 1px solid rgba(255, 255, 255, 0.055);
}

.char-tab {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px clamp(20px, 2.4vw, 30px);
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  outline: none;
  transition: background 0.32s ease;
}

.char-tab:hover {
  background: rgba(255, 255, 255, 0.035);
}

.char-tab.is-active {
  background: linear-gradient(
    90deg,
    rgba(var(--accent-rgb), 0.13) 0%,
    rgba(var(--accent-rgb), 0.035) 56%,
    transparent 100%
  );
}

.char-tab:focus-visible {
  outline: 2px solid rgba(var(--accent-rgb), 0.85);
  outline-offset: -2px;
}

/* 选中标记：左侧一条纤细的主题色竖线，不做发光 */
.char-tab__marker {
  position: absolute;
  left: 0;
  top: 18%;
  bottom: 18%;
  width: 2px;
  background: linear-gradient(
    180deg,
    transparent 0%,
    var(--accent) 22%,
    var(--accent) 78%,
    transparent 100%
  );
  transform: scaleY(0);
  transform-origin: center;
  transition: transform 0.32s var(--ease-out);
  pointer-events: none;
}

.char-tab.is-active .char-tab__marker {
  transform: scaleY(1);
}

.char-tab__avatar {
  flex: none;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.16);
  transition:
    border-color 0.32s ease,
    box-shadow 0.32s ease;
}

.char-tab__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 18%;
  filter: saturate(0.78) brightness(0.84);
  transition: filter 0.32s ease;
}

.char-tab:hover .char-tab__avatar img {
  filter: saturate(0.92) brightness(0.94);
}

.char-tab.is-active .char-tab__avatar {
  border-color: rgba(var(--accent-rgb), 0.78);
  box-shadow: 0 0 0 3px rgba(var(--accent-rgb), 0.13);
}

.char-tab.is-active .char-tab__avatar img {
  filter: none;
}

.char-tab__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.char-tab__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.char-tab__name {
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.1em;
  color: rgba(247, 242, 251, 0.82);
  white-space: nowrap;
  transition: color 0.32s ease;
}

.char-tab.is-active .char-tab__name {
  color: var(--accent-strong);
}

.char-tab__chapter {
  flex: none;
  font-family: var(--font-serif);
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgba(228, 220, 245, 0.36);
  font-variant-numeric: tabular-nums;
  transition: color 0.32s ease;
}

.char-tab.is-active .char-tab__chapter {
  color: rgba(var(--accent-rgb), 0.82);
}

.char-tab__trait {
  font-size: 11.5px;
  line-height: 1.5;
  letter-spacing: 0.05em;
  color: var(--ink-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.32s ease;
}

.char-tab.is-active .char-tab__trait {
  color: rgba(246, 240, 251, 0.74);
}

.char-sidebar__note {
  padding: 0 clamp(20px, 2.4vw, 30px);
  font-size: 10.5px;
  letter-spacing: 0.12em;
  color: rgba(226, 218, 242, 0.38);
}

/* ---------- 平板：收紧侧栏 ---------- */
@media (max-width: 1100px) and (min-width: 761px) {
  .char-sidebar__brand,
  .char-sidebar__heading,
  .char-sidebar__note {
    padding-left: 16px;
    padding-right: 16px;
  }

  .char-tab {
    gap: 11px;
    padding: 14px 14px;
  }

  .char-tab__avatar {
    width: 46px;
    height: 46px;
  }

  .char-tab__name {
    font-size: 17px;
  }

  .char-tab__trait {
    font-size: 10.5px;
    letter-spacing: 0.02em;
    line-height: 1.45;
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }
}

@media (max-width: 900px) and (min-width: 761px) {
  .char-sidebar__brand,
  .char-sidebar__heading,
  .char-sidebar__note {
    padding-left: 14px;
    padding-right: 14px;
  }

  .char-sidebar__vol {
    font-size: 9.5px;
    letter-spacing: 0.14em;
  }

  .char-tab {
    gap: 9px;
    padding: 12px 14px;
  }

  .char-tab__avatar {
    width: 42px;
    height: 42px;
  }

  .char-tab__name {
    font-size: 16px;
  }

  .char-tab__chapter {
    display: none;
  }

  .char-tab__trait {
    font-size: 10.5px;
    line-height: 1.45;
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }
}

/* ---------- 移动端：顶部横向角色列表 ---------- */
@media (max-width: 760px) {
  .char-sidebar {
    padding: 14px 0 0;
    border-right: 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: linear-gradient(180deg, rgba(9, 8, 17, 0.52) 0%, rgba(9, 8, 17, 0.08) 100%);
  }

  .char-sidebar__brand {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 18px;
  }

  .char-sidebar__vol {
    margin-top: 0;
    font-size: 10px;
    letter-spacing: 0.16em;
  }

  .char-sidebar__archive {
    flex: none;
    align-self: center;
    width: 36px;
    height: 36px;
    margin-top: 0;
    padding: 0;
  }

  .char-sidebar__archive span {
    display: none;
  }

  .char-sidebar__nav {
    margin: 12px 0 0;
  }

  .char-sidebar__heading,
  .char-sidebar__note {
    display: none;
  }

  .char-sidebar__list {
    flex-direction: row;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .char-sidebar__list li {
    min-width: 0;
  }

  .char-sidebar__list li + li {
    border-top: 0;
    border-left: 1px solid rgba(255, 255, 255, 0.055);
  }

  .char-tab {
    flex-direction: column;
    align-items: center;
    gap: 7px;
    padding: 10px 6px 13px;
    text-align: center;
  }

  .char-tab.is-active {
    background: linear-gradient(
      180deg,
      transparent 0%,
      rgba(var(--accent-rgb), 0.1) 100%
    );
  }

  .char-tab__marker {
    left: 22%;
    right: 22%;
    top: auto;
    bottom: 0;
    width: auto;
    height: 2px;
    background: var(--accent);
    transform: scaleX(0);
    transform-origin: center;
  }

  .char-tab.is-active .char-tab__marker {
    transform: scaleX(1);
  }

  .char-tab__avatar {
    width: 42px;
    height: 42px;
  }

  .char-tab__body {
    flex: none;
    align-items: center;
    gap: 2px;
    width: 100%;
  }

  .char-tab__row {
    justify-content: center;
    width: 100%;
  }

  .char-tab__name {
    font-size: 15px;
    letter-spacing: 0.08em;
  }

  .char-tab__chapter {
    display: none;
  }

  .char-tab__trait {
    max-width: 100%;
    font-size: 10px;
    letter-spacing: 0.02em;
  }
}
</style>
