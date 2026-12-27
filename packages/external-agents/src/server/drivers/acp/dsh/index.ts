import { homedir } from 'node:os'
import { join } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { LoginRequired } from '../../../codex-home.js'
import type { AgentMessage } from '../../../../shared/ir.js'
import { runDshPlugin } from './plugin.js'
import { readWallet } from './usage.js'
import type { AcpProvider } from '../providers.js'

export const dsh: AcpProvider = {
  requireReplay: false,
  deferCreation: true,
  permission: 'once',
  async listModels(command) {
    const choices = await runDshPlugin('catalog', {}, args => command(args, 30000))
    if (!Array.isArray(choices)) throw new Error()
    return choices
  },
  async renameSession(sessionId, workspace, title, command) {
    const encoded = Buffer.from(title).toString('hex')
    const result = await runDshPlugin('rename', { sessionId, workspace, encoded }, args => command(args, 30000))
    if (typeof result !== 'string' || !result.trim()) throw new Error()
    return result.trim()
  },
  async removeSession(sessionId, workspace, command) {
    const removed = await runDshPlugin('conversations', { sessionId, workspace }, args => command(args, 30000))
    if (removed !== true) throw new Error()
  },
  usage: (version, command) => readWallet(version, args => command(args, 20000)),
  async history(sessionId, workspace, command) {
    const items = await runDshPlugin('history', { sessionId, workspace },
      args => command(args, 30000, 32 * 1024 * 1024))
    if (!Array.isArray(items)) throw new Error()
    return items as AgentMessage[]
  },
  args: () => ['--profile', 'acp'],
  async identity() {
    // ACP 不返回云端账号。使用本机默认配置目录的身份，不读取模型凭据。
    const root = join(homedir(), '.dsh')
    const info = await stat(root, { bigint: true })
    if (!info.isDirectory()) throw new LoginRequired()
    return JSON.stringify([await realpath(root), String(info.dev), String(info.ino), String(info.birthtimeNs)])
  },
}
