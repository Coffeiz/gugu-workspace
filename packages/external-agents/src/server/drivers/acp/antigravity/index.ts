import { homedir } from 'node:os'
import { join } from 'node:path'
import { object } from '../../../rpc.js'
import { agyUsage } from './usage.js'
import { conversations } from './conversations.js'
import { LoginRequired } from '../../../codex-home.js'
import type { AcpProvider } from '../providers.js'

export const antigravity: AcpProvider = {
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
  args: automatic => automatic ? ['acp', '--sandbox', '--dangerously-skip-permissions'] : ['acp', '--sandbox'],
  async identity(command) {
    const login = await command(['login', '--status']).catch(() => { throw new LoginRequired() })
    return (login.stdout + login.stderr).match(/signed in as\s+(\S+)/i)?.[1] ?? ''
  },
}
