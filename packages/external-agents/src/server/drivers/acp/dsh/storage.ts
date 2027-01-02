// 在 DSH 进程内核实实际挂载的服务。仅检查补丁内容无法发现用户替换的存储后端。
import { writeFileSync } from 'node:fs'

export const inject = ['sessionPersistence']

export function verifyStorage(service: object, root: string | undefined) {
  if (!root || !('persistenceId' in service) || service.persistenceId !== JSON.stringify(['jsonl', root]))
    throw new Error('未启用独立会话存储')
}

export function apply(ctx: { sessionPersistence: object }, config: { root: string; receipt: string }) {
  try {
    verifyStorage(ctx.sessionPersistence, config.root)
    writeFileSync(config.receipt, 'ready', { flag: 'wx', mode: 0o600 })
  } catch { process.exit(1) }
}
