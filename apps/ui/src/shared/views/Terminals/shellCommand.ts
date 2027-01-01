import { parse, forEachChild, type SyntaxNode } from 'unbash'
import type { TerminalItem } from '@/services/api'
import type { Router } from 'vue-router'

type Interpreter = 'sh' | 'bash' | 'zsh'
export type ShellSelection = { lines: string[]; all: string; interpreter?: Interpreter; partial?: boolean }

// 原文用于预览。多行脚本用固定解释器和逐行单引号参数传递，只有用户提交后才还原换行。
export function terminalInput(source: string, interpreter: Interpreter = 'sh') {
  if (!source.includes('\n')) return source
  const args = source.split('\n').map(line => "'" + line.replaceAll("'", "'\\''") + "'")
  return `${interpreter} -c "$(printf '%s\\n' ${args.join(' ')})"`
}

function unsupported(node: SyntaxNode): boolean {
  // HereDoc 正文不在 Statement 的位置范围内，不能将正文拆为单独的命令。
  if (node.type === 'HereDoc' || (node.type === 'Script' && node.errors?.length)) return true
  let invalid = false
  forEachChild(node, child => { if (!invalid) invalid = unsupported(child) })
  return invalid
}

function recognizeStatements(source: string) {
  const tree = parse(source)
  const groups: { start: number; end: number }[] = []
  // 容错树可能包含语法错误后的游离片段，只取出错语句之前已完整结束的组。
  const firstError = tree.errors?.[0]?.pos
  let complete = firstError === undefined
  let previousEnd = 0
  for (const statement of tree.commands) {
    const { pos, end } = statement
    const gap = source.slice(previousEnd, pos)
    if (end <= pos || unsupported(statement) || (firstError !== undefined && pos >= firstError)) {
      complete = false
      break
    }
    if (gap.split('\n').some(part => !/^ *(?:; *)?(?:#.*)?$/.test(part))) {
      complete = false
      break
    }
    const last = groups.at(-1)
    if (last && !gap.includes('\n')) last.end = end
    else groups.push({ start: pos, end })
    previousEnd = end
  }
  const lines: string[] = []
  for (const { start, end } of groups) {
    const line = source.slice(start, end)
    const tail = source.slice(end).split('\n', 1)[0]!
    if ((firstError !== undefined && firstError <= end + tail.length) ||
        !/^ *(?:; *)?(?:#.*)?$/.test(tail) || /[\\|]$/.test(line) ||
        /^ *(?:>|\$ |PS |call_tool\s*\()/im.test(line)) {
      complete = false
      break
    }
    lines.push(line)
  }
  return { lines, complete }
}

// 整块运行直接取围栏原文，不能用识别出来的子集替代，也不以语法解析成功作为前提。
function unixSelection(source: string, interpreter: Interpreter): ShellSelection | undefined {
  const content = source.split('\n').filter(line => line.trim() && !/^ *#/.test(line))
  if (!content.length || content.every(line => /^ *(?:>|\$ |PS |call_tool\s*\()/i.test(line))) return
  if (terminalInput(source, interpreter).length > 4096) return
  const selection: ShellSelection = { all: source, lines: [], interpreter }
  try {
    const { lines, complete } = recognizeStatements(source)
    selection.lines = lines
    if (!complete || !lines.length) selection.partial = true
  } catch {
    // 解析器无法处理时不尝试按物理行拆分。
    selection.partial = true
  }
  return selection
}

// CMD 只支持独立命令行，不能套用 Bash 的分组和转义规则。
function windowsSelection(body: string[]): ShellSelection | undefined {
  const lines = body.map(line => line.trim()).filter(line => line && !/^(?:rem(?: |$)|::)/i.test(line))
  if (!lines.length || lines.some(line => /^(?:[#>:(]|\$ |PS |call_tool\s*\(|(?:if|for|goto|setlocal|endlocal)\b)|[\^|&<>]$/i.test(line)
      || line.includes('(') || line.includes(')') || line.split('"').length % 2 === 0)) return
  const all = lines.join(' & ')
  return all.length <= 2048 ? { lines, all } : undefined
}

// 只接受原文中显式标记、已闭合的代码块。自动探测和 HTML 都不能授予运行入口。
export function shellCommands(source: string, windows: boolean): Map<string, ShellSelection> {
  const commands = new Map<string, ShellSelection>()
  // 入口按原文匹配渲染结果。相同正文同时出现于非 Shell 围栏时，不能凭内容授予运行入口。
  const ambiguous = new Set<string>()
  const lines = source.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]!)
    if (!open) continue
    const fence = open[1]!
    const close = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}\\s*$')
    const start = ++i
    while (i < lines.length && !close.test(lines[i]!)) i++
    if (i >= lines.length || i === start) continue
    const language = open[2]!.trim().toLowerCase()
    const body = lines.slice(start, i)
    const sourceText = body.join('\n')
    if (!(windows ? /^(cmd|bat|batch)$/ : /^(sh|shell|bash|zsh)$/).test(language)) {
      ambiguous.add(sourceText)
      commands.delete(sourceText)
      continue
    }
    if (ambiguous.has(sourceText) || sourceText.length > 2048 || body.some(line => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line))) continue
    const selection = windows ? windowsSelection(body)
      : unixSelection(sourceText, language === 'bash' || language === 'zsh' ? language : 'sh')
    if (selection) commands.set(sourceText, selection)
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
