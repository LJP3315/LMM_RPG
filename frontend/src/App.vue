<script setup>
import { RouterView, useRoute } from 'vue-router';
import { computed } from 'vue';
import AppToast from '@/components/AppToast.vue';

const route = useRoute();
// 在角色之间切换时复用同一个 ChatView 实例，只有离开 / 进入对话页才触发页面过渡
const viewKey = computed(() => (route.name === 'chat' ? 'chat' : route.path));
</script>

<template>
  <RouterView v-slot="{ Component }">
    <Transition name="page" mode="out-in">
      <component :is="Component" :key="viewKey" />
    </Transition>
  </RouterView>
  <AppToast />
</template>
