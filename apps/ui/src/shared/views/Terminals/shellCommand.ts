import type { TerminalItem } from '@/services/api'
import type { Router } from 'vue-router'

// 只接受原文中显式标记、已闭合的单行代码块。语言自动探测和 HTML 都不能授予运行入口。
export function shellCommands(source: string, windows: boolean): Set<string> {
  const commands = new Set<string>()
  const lines = source.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]!)
    if (!open) continue
    const fence = open[1]!
    const close = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}\\s*$')
    const start = ++i
    while (i < lines.length && !close.test(lines[i]!)) i++
    if (i >= lines.length || i !== start + 1) continue
    const language = open[2]!.trim().toLowerCase()
    if (!(windows ? /^(cmd|bat|batch)$/ : /^(sh|shell|bash|zsh)$/).test(language)) continue
    const command = lines[start]!
    if (command.length > 2048 || !command.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(command)) continue
    if (/^\s*(?:[#>]|\$\s|PS\s|call_tool\s*\()|[\\^|]\s*$/i.test(command)) continue
    commands.add(command)
  }
  return commands
}

// 路由仅携带一次性随机标识，命令不写入 URL、浏览器历史或终端配置。
export type ShellTarget = { directory: string; id?: string }
export const desktopTerminals = new WeakMap<Router, () => TerminalItem[]>()
export function canStart(item: TerminalItem) {
  return item.source === 'user' && item.mode === 'interactive-pty' && !item.sessionId && !item.runId
    && ['terminated', 'exited'].includes(item.status)
}
const drafts = new WeakMap<Router, { key: string; command: string; target: ShellTarget }>()
export async function openShellCommand(router: Router, command: string, target: ShellTarget) {
  const key = crypto.randomUUID()
  drafts.set(router, { key, command, target })
  try {
    const result = await router.push({ name: router.hasRoute('terminals') ? 'terminals' : 'Terminals', query: { shellDraft: key } })
    if (result || router.currentRoute.value.query.shellDraft !== key) throw new Error('终端未打开')
  } finally {
    if (drafts.get(router)?.key === key && router.currentRoute.value.query.shellDraft !== key) drafts.delete(router)
  }
}
export function takeShellCommand(router: Router, key: unknown) {
  const draft = drafts.get(router)
  if (!draft || draft.key !== key) return
  drafts.delete(router)
  return draft
}
