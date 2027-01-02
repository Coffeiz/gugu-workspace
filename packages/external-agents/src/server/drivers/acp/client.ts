import { resolve } from 'node:path'
import { ACP_PROTOCOL_VERSION, CLIENT_METHODS as methods } from './protocol.js'
import { object, str, type Rpc } from '../../rpc.js'
import type { McpBridge } from '../../mcp.js'
import type { SessionModels } from '../models.js'

export class Unsupported extends Error {}

// load 回放历史，resume 只恢复上下文。未声明恢复能力时不能创建咕咕无法继续的会话。
export class AcpClient {
  canSetTitle = false
  canDelete = false
  private restore?: string
  constructor(private rpc: Pick<Rpc, 'call' | 'write'>, private models: SessionModels) {}
  get replay() { return this.restore === methods.sessionLoad }

  async initialize(requireReplay: boolean) {
    const info = await this.rpc.call(methods.initialize, {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { elicitation: {} },
      clientInfo: { name: 'gugu', version: '2.0.0' },
    })
    const caps = object(info.agentCapabilities)
    const prompt = object(caps.promptCapabilities)
    const { resume, title, delete: deletion } = object(caps.sessionCapabilities)
    this.canSetTitle = !!title && typeof title === 'object' && !Array.isArray(title)
    this.canDelete = !!deletion && typeof deletion === 'object' && !Array.isArray(deletion)
    if (info.protocolVersion !== ACP_PROTOCOL_VERSION) throw new Unsupported()
    if (caps.loadSession === true) this.restore = methods.sessionLoad
    else if (!requireReplay && resume && typeof resume === 'object' && !Array.isArray(resume))
      this.restore = methods.sessionResume
    else throw new Unsupported()
    this.models.image = prompt.image === true
    this.models.audio = prompt.audio === true
  }

  async setTitle(sessionId: string, title: string) {
    if (!this.canSetTitle || !sessionId) throw new Unsupported()
    const result = await this.rpc.call(methods.sessionSetTitle, { sessionId, title })
    if (!str(result.title).trim()) throw new Error()
    return str(result.title).trim()
  }
  async remove(sessionId: string) {
    if (!this.canDelete || !sessionId) throw new Unsupported()
    await this.rpc.call(methods.sessionDelete, { sessionId })
  }
  async open(cwd: string, sessionId?: string, bridge?: McpBridge, mode?: string, configPermission?: { configId: string; value?: string }) {
    if (!this.restore) throw new Unsupported()
    const data = await this.rpc.call(sessionId ? this.restore : methods.sessionNew, {
      cwd, sessionId,
      mcpServers: bridge ? [{
        name: 'gugu', command: bridge.command, args: bridge.args,
        env: Object.entries(bridge.env).map(([name, value]) => ({ name, value })),
      }] : [],
    })
    if (sessionId && data.sessionId !== undefined && data.sessionId !== sessionId)
      throw new Error('原生会话不匹配')
    if (data.cwd !== undefined && resolve(str(data.cwd)) !== resolve(cwd)) throw new Error()
    const id = sessionId || str(data.sessionId)
    if (!id) throw new Error()
    const modes = object(data.modes)
    if (mode && modes.currentModeId !== mode) {
      if (!Array.isArray(modes.availableModes) || !modes.availableModes.some(m => object(m).id === mode))
        throw new Unsupported()
      await this.rpc.call(methods.sessionSetMode, { sessionId: id, modeId: mode })
    }
    if (configPermission?.value) {
      const options = Array.isArray(data.configOptions) ? data.configOptions : []
      const entry = options.map(object).find(item => item.id === configPermission.configId)
      if (!entry) throw new Unsupported()
      if (entry.currentValue !== configPermission.value) {
        const choices = Array.isArray(entry.options) ? entry.options : []
        if (!choices.some(choice => object(choice).value === configPermission.value)) throw new Unsupported()
        await this.rpc.call(methods.sessionSetConfigOption, {
          sessionId: id, configId: configPermission.configId, value: configPermission.value,
        })
      }
    }
    await this.models.load(this.rpc, true, data)
    return id
  }

  prompt(sessionId: string, prompt: readonly unknown[]) {
    return this.rpc.call(methods.sessionPrompt, { sessionId, prompt }, 3600000)
  }
  cancel(sessionId: string) {
    this.rpc.write({ method: methods.sessionCancel, params: { sessionId } })
  }
}
