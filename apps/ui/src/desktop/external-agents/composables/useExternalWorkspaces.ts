import { computed, inject, ref } from 'vue'
import { label } from '../utils/locale'
import type { WorkspaceSelectOption } from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { localDirectoriesKey } from '@/views/Terminals/localPtyAccess'

export function useExternalWorkspaces() {
  const localDirectories = inject(localDirectoriesKey, null)

  const selectedDir = ref('personal')
  const loadingDirs = ref(false)
  const workspaceItems = ref<WorkspaceSelectOption[]>([])

  const personalOption: WorkspaceSelectOption = {
    value: 'personal',
    get label() {
      return label('个人文件')
    },
    icon: 'user.default',
  }

  const options = computed<WorkspaceSelectOption[]>(() => [personalOption, ...workspaceItems.value])

  const selectedOption = computed(
    () => options.value.find((item) => item.value === selectedDir.value) ?? personalOption,
  )

  async function loadDirectories() {
    loadingDirs.value = true
    try {
      const native = localDirectories ? await localDirectories().catch(() => null) : null
      const dirs = (native?.workspaces ?? []).map((w) => ({
        value: w.id,
        label: w.name,
        icon: 'file.folder-chart',
      }))
      workspaceItems.value = dirs
      if (!options.value.some((item) => item.value === selectedDir.value)) {
        selectedDir.value = 'personal'
      }
    } finally {
      loadingDirs.value = false
    }
  }

  async function handleWorkspaceAdded(picked: string) {
    await loadDirectories()
    selectedDir.value = picked
  }

  return { selectedDir, loadingDirs, options, selectedOption, loadDirectories, handleWorkspaceAdded }
}
