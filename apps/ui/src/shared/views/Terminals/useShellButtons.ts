import { getCurrentInstance, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { showAppError } from '@/composables/core/useAppToast'
import { openShellCommand, shellCommands } from './shellCommand'

export function useShellButtons(root: Ref<HTMLElement | undefined>, markup: Ref<unknown>, props: { text: string; presenting: boolean }) {
  const router = getCurrentInstance()?.appContext.config.globalProperties.$router
  const { t, locale } = useI18n()
  if (!router?.hasRoute || document.documentElement.dataset.desktopChatPanel === 'true') return
  const desktop = router.hasRoute('terminals')
  if (!desktop && !router.hasRoute('Terminals')) return
  watch([markup, () => props.presenting, () => props.text, () => locale.value], (_, __, cleanup) => {
    if (!root.value || props.presenting || !props.text.includes('```') && !props.text.includes('~~~')) return
    const commands = shellCommands(props.text, desktop && /^Win/i.test(navigator.platform))
    const buttons: HTMLButtonElement[] = []
    for (const block of root.value.querySelectorAll('.md-code-block')) {
      const command = block.querySelector(':scope > pre > code')?.textContent
      const copy = block.querySelector(':scope > .md-code-header > .md-copy-btn')
      if (!copy || !command || !commands.has(command)) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'md-run-btn'
      button.textContent = t('terminalUi.runCode')
      button.title = t('terminalUi.reviewCode')
      button.onclick = async event => {
        event.stopPropagation()
        if (button.disabled || props.presenting || !root.value?.contains(button)) return
        button.disabled = true
        try { await openShellCommand(router, command) }
        catch { showAppError(t('terminalUi.startFailed')) }
        finally { button.disabled = false }
      }
      copy.before(button)
      buttons.push(button)
    }
    cleanup(() => buttons.forEach(button => button.remove()))
  }, { flush: 'post' })
}
