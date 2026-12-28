import { ref } from 'vue'

export function useFileViewMode() {
  return ref<'grid' | 'list'>('grid')
}
