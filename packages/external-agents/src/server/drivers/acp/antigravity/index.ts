import { pendingQuestion, replayQuestions } from './questions.js'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { object } from '../../../rpc.js'
import { agyUsage } from './usage.js'
import { conversations } from './conversations.js'
import { LoginRequired } from '../../../codex-home.js'
import type { AcpProvider, Command } from '../providers.js'

export const antigravity: AcpProvider = {
  pendingQuestion, replayQuestions,
  requireReplay: true,
  profile: () => join(homedir(), '.gemini', 'antigravity-cli'),
  conversations,
  async listModels(command) {
    const { stdout } = await command(['models'], 20000)
    return stdout.split(/\r?\n/).flatMap(line => {
      const [id, label] = line.trim().split('\t')
      if (!id || !label?.trim()) return []
      // 同时核对 ID 和显示名，保留 Orchestrator (Neon) 等独立型号。
      const variant = /\((minimal|low|medium|high|xhigh|max)\)$/i.exec(label)?.[1]?.toLowerCase()
      const model = { id, label: label.trim() }
      if (!variant || !id.endsWith('-' + variant)) return [model]
      return [{ ...model, family: id.slice(0, -variant.length - 1), variant }]
    })
  },
  async usage(_, command) {
    return agyUsage(object(JSON.parse((await command(['usage', '--json'], 20000)).stdout)))
  },
  permission: { confirm: 'default', smart: 'auto' },
  args: mode => mode === 'full' ? ['acp', '--sandbox', '--dangerously-skip-permissions'] : ['acp', '--sandbox'],
  identity: readAccount,
}

function signedOut(output: string) {
  return /^(?:Error:\s*)?(?:not signed in|not logged in|signed out)\b/im.test(output)
}

async function readAccount(command: Command) {
  const login = await command(['login', '--status']).catch((error: unknown) => {
    const failure = object(error)
    if (typeof failure.code === 'number' && !failure.signal && !failure.killed &&
        signedOut([failure.stdout, failure.stderr].join('\n'))) throw new LoginRequired()
    throw error
  })
  const output = login.stdout + '\n' + login.stderr
  const account = output.match(/^signed in as\s+(\S+)/im)?.[1]
  if (account) return account
  if (signedOut(output)) throw new LoginRequired()
  throw new Error('无法识别 Antigravity 登录状态')
}

// 未登录时 ACP 可能无法完成握手。只有用户主动点击时才启动原生浏览器授权。
export async function authorizeAgy(command: Command, login: boolean) {
  try { await readAccount(command) }
  catch (error) {
    if (!login || !(error instanceof LoginRequired)) throw error
    await command(['login'], 180000)
    await readAccount(command)
  }
}
