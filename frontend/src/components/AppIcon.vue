<script setup>
import { computed } from 'vue';

const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 18 },
  strokeWidth: { type: [Number, String], default: 1.8 },
});

// 全部为内联 SVG 路径，不依赖外部图标库或字体
const ICONS = {
  send: '<path d="M20.5 3.5 10.5 13.5"/><path d="M20.5 3.5 14.2 20.5l-3.7-7-7-3.7L20.5 3.5Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash:
    '<path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l.9 12.5h9.2L17.5 7"/><path d="M10 11v5.2M14 11v5.2"/>',
  back: '<path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/>',
  retry:
    '<path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L20 9.5"/><path d="M20 4.5v5h-5"/><path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4 14.5"/><path d="M4 19.5v-5h5"/>',
  sparkles:
    '<path d="M12 3.5l1.9 4.9 4.9 1.9-4.9 1.9L12 17.1l-1.9-4.9-4.9-1.9 4.9-1.9L12 3.5Z"/><path d="M18.5 15.5l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9.9-2.2Z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<path d="M12 3.8 21.2 19.6H2.8L12 3.8Z"/><path d="M12 9.6v4.4M12 17.1h.01"/>',
  'arrow-right': '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  'arrow-down': '<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>',
  'chevron-left': '<path d="M14.5 6 8.5 12l6 6"/>',
  'chevron-right': '<path d="M9.5 6l6 6-6 6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
  save: '<path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1Z"/>',
  archive:
    '<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v15.5H7a2.5 2.5 0 0 0-2.5 2.5V5.5Z"/><path d="M4.5 21A2.5 2.5 0 0 1 7 18.5h12.5"/><path d="M9 7.5h6"/>',
  download: '<path d="M12 4v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/>',
  upload: '<path d="M12 15V4"/><path d="M7.5 8.5 12 4l4.5 4.5"/><path d="M5 19.5h14"/>',
  edit: '<path d="M4 20l4.2-1 10.6-10.6-3.2-3.2L5 15.8 4 20Z"/><path d="M13.8 7l3.2 3.2"/>',
  play: '<path d="M8 5.5v13l10.5-6.5L8 5.5Z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  'chevron-down': '<path d="M6 9.5l6 6 6-6"/>',
  folder:
    '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z"/>',
  memory:
    '<path d="M12 20.2c-1.7-1.1-7-4.9-7-9.4A4 4 0 0 1 12 8a4 4 0 0 1 7 2.8c0 4.5-5.3 8.3-7 9.4Z"/>',
  book:
    '<path d="M12 6.5c-2-1.3-4.8-1.6-8-1v12.5c3.2-.6 6-.3 8 1 2-1.3 4.8-1.6 8-1V5.5c-3.2-.6-6-.3-8 1Z"/><path d="M12 6.5v12.5"/>',
  flag: '<path d="M6 21V4"/><path d="M6 5h11l-2.2 3.8L17 12.5H6"/>',
  trophy:
    '<path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 5.5H5.5A2.5 2.5 0 0 0 8 9.5"/><path d="M16 5.5h2.5A2.5 2.5 0 0 1 16 9.5"/><path d="M12 13v3.5"/><path d="M9.5 16.5h5v3.5h-5z"/><path d="M8.5 20h7"/>',
  heart:
    '<path d="M12 20.2c-1.7-1.1-7-4.9-7-9.4A4 4 0 0 1 12 8a4 4 0 0 1 7 2.8c0 4.5-5.3 8.3-7 9.4Z" fill="currentColor"/>',
};

const markup = computed(() => ICONS[props.name] || '');
</script>

<template>
  <svg
    class="app-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <g v-html="markup" />
  </svg>
</template>

<style scoped>
.app-icon {
  display: block;
  flex: none;
}
</style>
