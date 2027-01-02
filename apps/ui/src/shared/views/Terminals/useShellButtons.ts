import { getCurrentInstance, shallowRef, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { shellCommands, type ShellSelection } from './shellCommand'

export function useShellButtons(root: Ref<HTMLElement | undefined>, markup: Ref<unknown>, props: { text: string; presenting: boolean }) {
  const router = getCurrentInstance()?.appContext.config.globalProperties.$router
  const { t } = useI18n({ useScope: 'global' })
  const pending = shallowRef<{ command: ShellSelection; anchor: HTMLButtonElement }>()
  if (!router?.hasRoute || document.documentElement.dataset.desktopChatPanel === 'true') return pending
  const desktop = router.hasRoute('terminals')
  if (!desktop && !router.hasRoute('Terminals')) return pending
  watch([markup, () => props.presenting, () => props.text, () => t('terminalUi.runCode'), () => t('terminalUi.reviewCode')], (_, __, cleanup) => {
    if (!root.value || props.presenting || !props.text.includes('```') && !props.text.includes('~~~')) return
    const commands = shellCommands(props.text, desktop && /^Win/i.test(navigator.platform))
    const buttons: HTMLButtonElement[] = []
    for (const block of root.value.querySelectorAll('.md-code-block')) {
      const source = block.querySelector(':scope > pre > code')?.textContent
      const copy = block.querySelector(':scope > .md-code-header > .md-copy-btn')
      const command = source && commands.get(source)
      if (!copy || !command) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'md-run-btn'
      button.textContent = t('terminalUi.runCode')
      button.title = t('terminalUi.reviewCode')
      button.onclick = event => {
        event.stopPropagation()
        if (button.disabled || props.presenting || !root.value?.contains(button)) return
        pending.value = pending.value?.anchor === button ? undefined : { command, anchor: button }
      }
      copy.before(button)
      buttons.push(button)
    }
    cleanup(() => {
      pending.value = undefined
      buttons.forEach(button => button.remove())
    })
  }, { flush: 'post' })
  return pending
}
