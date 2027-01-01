<template>
  <PopupMenu :show="!creating && !sent" :anchor="anchor.parentElement ?? anchor" placement="auto" horizontal-align="end"
    :style="{ width: 'max-content', maxWidth: multiple ? 'min(var(--popup-anchor-width), 360px, 100vw - 12px)' : 'min(var(--popup-anchor-width), 260px, 100vw - 12px)' }">
    <div :key="String(selecting)" ref="menu" class="shell-targets">
      <template v-if="selecting">
        <button type="button" class="popup-menu-item" @click="selected = command.all">
          <Icon name="action.play" size="sm" />{{ t('terminalUi.runAll') }}
        </button>
        <small v-if="command.partial">{{ t('terminalUi.partialCommands') }}</small>
        <div v-if="command.lines.length" class="popup-menu-sep" role="separator" />
        <small v-if="command.lines.length">{{ t('terminalUi.selectCommand') }}</small>
        <button v-for="(line, index) in command.lines" :key="index" type="button"
          class="popup-menu-item shell-line" @click="selected = line">
          <span class="shell-number">{{ index + 1 }}</span><code dir="ltr">{{ line }}</code>
        </button>
      </template>
      <template v-else>
        <template v-if="multiple">
          <button type="button" class="popup-menu-item shell-back" @click="selected = ''">
            <Icon name="action.chevron-back" size="sm" />{{ t('terminalUi.selectCommand') }}
          </button>
          <code class="shell-preview" dir="ltr" tabindex="0">{{ selected }}</code>
          <div class="popup-menu-sep" role="separator" />
        </template>
        <button type="button" class="popup-menu-item shell-new" :disabled="!available" @click="create">
          <Icon name="action.add" size="sm" />{{ t('terminalUi.newTerminal') }}
        </button>
        <small v-if="loaded && !available">{{ t('terminalUi.ptyUnavailable') }}</small>
        <template v-if="available && choices.length">
          <div class="popup-menu-sep" role="separator" />
          <button v-for="item in choices" :key="item.id" type="button" class="popup-menu-item"
            :title="description(item)" :aria-label="description(item)" :disabled="!eligible(item)" @click="choose({ id: item.id, directory: directories.value(item) })">
            <Icon name="admin.terminal" size="sm" />
            <span class="shell-name">{{ item.name }}</span>
            <span class="terminal-status" :class="item.status" aria-hidden="true"></span>
          </button>
        </template>
      </template>
    </div>
  </PopupMenu>
  <ConfirmDialog :scope="dialog" teleport-to="body" :confirm-disabled="!available || !option || sent">
    <div class="shell-picker">
      <code dir="ltr">{{ selected }}</code>
      <div class="shell-directory">
        <span>{{ t('terminalUi.directory') }}</span>
        <WorkspaceSelectPopup :groups="directories.groups.value" :model-value="directory"
          :selected-label="option?.label" :placeholder="t('terminalUi.directory')" :aria-label="t('terminalUi.directory')"
          @update:model-value="directory = $event" @add-workspace="addDirectory"
          @add-error="showAppError(t('terminalUi.directoryError'))" />
      </div>
      <small v-if="directory.startsWith('project:')">{{ t('terminalUi.projectWarning') }}</small>
    </div>
  </ConfirmDialog>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import PopupMenu from '@/components/common/overlays/PopupMenu.vue'
import Icon from '@/components/common/icons/Icon.vue'
import ConfirmDialog from '@/components/common/overlays/ConfirmDialog.vue'
import WorkspaceSelectPopup from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { createConfirmDialogScope } from '@/composables/core/useConfirmDialog'
import { showAppError } from '@/composables/core/useAppToast'
import { terminalsApi, type TerminalItem } from '@/services/api'
import { localPtyAccessKey } from '../localPtyAccess'
import { useTerminalDirectories } from '../useTerminalDirectories'
import { desktopTerminals, openShellCommand, terminalInput, type ShellTarget, type ShellSelection } from '../shellCommand'

const props = defineProps<{ command: ShellSelection; anchor: HTMLButtonElement }>()
const multiple = computed(() => props.command.lines.length > 1 || props.command.all.includes('\n') || props.command.partial)
const selected = ref(multiple.value ? '' : props.command.all)
const selecting = computed(() => !selected.value)
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const router = useRouter()
const desktop = router.hasRoute('terminals')
const local = inject(localPtyAccessKey, null)
const rows = ref<TerminalItem[]>([])
const directories = useTerminalDirectories(desktop, rows, ref(null), () => {}, true)
const directory = ref('personal')
const option = computed(() => directories.options.value.find(entry => entry.value === directory.value))
const choices = computed(() => (desktopTerminals.get(router)?.() ?? rows.value).filter(item =>
  item.source === 'user' && item.mode === 'interactive-pty' && !item.sessionId && !item.runId))
const dialog = createConfirmDialogScope()
const loaded = ref(false)
const available = ref(false)
const sent = ref(false)
const creating = ref(false)
const menu = ref<HTMLElement>()
function outside(event: Event) {
  if (!creating.value && !menu.value?.contains(event.target as Node) && !props.anchor.contains(event.target as Node)) emit('close')
}
function escape(event: KeyboardEvent) {
  if (!creating.value && event.key === 'Escape') {
    emit('close')
    props.anchor.focus()
  }
}
let disposed = false

function description(item: TerminalItem) {
  return [item.name, directories.label(item), t('terminals.statuses.' + item.status)].join(' · ')
}
function eligible(item: TerminalItem) {
  return ['idle', 'running', 'terminated', 'exited'].includes(item.status)
    && directories.options.value.some(entry => entry.value === directories.value(item))
}
async function addDirectory(id: string) {
  await directories.refresh()
  directory.value = id
}
async function choose(target: ShellTarget) {
  if (disposed || sent.value || !available.value) return
  sent.value = true
  dialog.cancelAll()
  try { await openShellCommand(router, terminalInput(selected.value, props.command.interpreter), target) }
  catch { showAppError(t('terminalUi.startFailed')) }
  finally { emit('close') }
}
function create() {
  creating.value = true
  void dialog.confirm({ title: t('terminalUi.newTerminal'), message: t('terminalUi.runWarning'),
    tone: 'warning', confirmText: t('terminalUi.confirmRun') }).then(ok => {
    if (ok && option.value) void choose({ directory: option.value.value })
    else if (!sent.value) emit('close')
  })
}
onMounted(async () => {
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('keydown', escape)
  try {
    await directories.refresh()
    if (desktop) available.value = Boolean(local)
    else {
      const list = await terminalsApi.list()
      rows.value = list.items
      available.value = list.enabled && list.ptyEnabled
    }
  } catch { showAppError(t('terminalUi.readError')) }
  finally { loaded.value = true }
})
onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('keydown', escape)
  dialog.cancelAll()
})
</script>

<style scoped src="../terminal-status.css"></style>
<style scoped>
.shell-picker { display:grid; gap:var(--space-sm); min-width:0; }
.shell-picker code { white-space:pre-wrap; overflow-wrap:anywhere; max-height:20vh; overflow:auto; background:var(--surface-soft); border-radius:var(--radius-compact); padding:var(--space-sm); }
:global(.confirm-dialog:has(.shell-picker)) { --confirm-dialog-action-gap:var(--space-xs); }
.shell-directory { display:flex; align-items:center; justify-content:space-between; gap:var(--space-xs); }
.shell-directory > span { flex:none; }
.shell-directory :deep(.select-popup) { min-width:0; }
.shell-directory :deep(.select-popup-trigger) {
  min-width:0; min-height:var(--control-height-sm); padding-inline:var(--space-sm);
  gap:var(--space-xs); border-radius:var(--radius-xs);
}
.shell-directory :deep(.workspace-select-trigger-main) { gap:var(--space-xs); }
.shell-picker small { color:var(--content-secondary); }
.shell-targets { min-width:min(120px, var(--popup-anchor-width) - 2 * var(--popup-surface-padding) - 2px, 100vw - 14px - 2 * var(--popup-surface-padding)); max-height:60vh; overflow:auto; }
.shell-targets .popup-menu-item { justify-content:flex-start; gap:var(--space-xs); }

.shell-targets small { color:var(--content-secondary); font-size:var(--font-size-xs); flex:none; }
.shell-targets > small { display:block; padding:var(--space-xs) var(--space-sm); }
.shell-targets .shell-back { color:var(--content-secondary); }
.shell-preview, .shell-line code { font:var(--font-size-sm)/var(--line-height-ui) var(--font-mono); }
.shell-preview {
  display:block; margin:var(--space-xs); padding:var(--space-sm);
  max-height:14vh; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere;
  background:var(--surface-soft); border-radius:var(--radius-compact);
}
.shell-number { min-width:2ch; font-size:var(--font-size-xs); color:var(--content-secondary); font-variant-numeric:tabular-nums; }
.shell-targets .shell-line { padding-block:var(--space-sm); align-items:baseline; }
.shell-line code { white-space:pre-wrap; overflow-wrap:anywhere; text-align:left; min-width:0; }
.shell-name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
</style>
