import { defineStore } from 'pinia';
import { fetchCharacters } from '@/api/characters';
import { toApiError } from '@/api/http';

export const useCharacterStore = defineStore('characters', {
  state: () => ({
    list: [],
    loading: false,
    loaded: false,
    error: '',
  }),
  getters: {
    byId: (state) => (characterId) => state.list.find((item) => item.id === characterId) || null,
  },
  actions: {
    /** 加载角色公开档案；已加载时默认复用缓存，force 可强制刷新 */
    async load({ force = false } = {}) {
      if (this.loading) return this.list;
      if (this.loaded && !force) return this.list;
      this.loading = true;
      this.error = '';
      try {
        const list = await fetchCharacters();
        this.list = list;
        this.loaded = true;
        return list;
      } catch (error) {
        this.error = toApiError(error).message;
        return this.list;
      } finally {
        this.loading = false;
      }
    },
  },
});
