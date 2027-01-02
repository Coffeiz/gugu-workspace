import { object, str } from '../../../rpc.js'
import { validNativeId, type Presence } from '../../../catalog.js'
import type { AcpProvider, Command } from '../providers.js'

export function agyCatalog(ids: ReadonlySet<string>, output: string) {
  const count = /^Saved conversations:\s+(\d+)\b/u.exec(output)
  const rows = output.split('\n').map(line => line.trim().split(/\s+/, 1)[0]!).filter(validNativeId)
  if (!count || new Set(rows).size !== Number(count[1])) throw new Error('原生目录不完整')
  return new Map(rows.filter(id => ids.has(id)).map(id => [id, 'exists' as Presence]))
}

// 仅接受原生命令针对完整 ID 的明确缺失响应。鉴权、超时与空输出都不能说明已删除。
export function missingConversation(id: string, error: unknown) {
  const failure = object(error)
  return failure.code === 1 && !failure.signal && !failure.killed && !str(failure.stdout).trim() &&
    str(failure.stderr).trim() === 'Error: conversation "' + id + '" not found'
}

async function clean(id: string, flag: '--dry-run' | '--yes', command: Command) {
  if (!validNativeId(id)) throw new Error()
  try {
    return (await command(['conversations', 'clean', flag, id], 30000)).stdout
  } catch (error) {
    if (missingConversation(id, error)) return null
    throw error
  }
}

export const conversations: NonNullable<AcpProvider['conversations']> = {
  async list(ids, command) {
    return agyCatalog(ids, (await command(['conversations', 'list', '--limit', '0'])).stdout)
  },
  async inspect(id, command) {
    const preview = await clean(id, '--dry-run', command)
    if (preview === null) return 'missing'
    return /^Matched 1 conversation\(s\) to delete/m.test(preview) &&
      preview.split('\n').some(line => line.trim().split(/\s+/)[0] === id) ? 'exists' : 'unknown'
  },
  async remove(id, command) {
    const result = await clean(id, '--yes', command)
    if (result !== null && !/^Deleted 1 conversation\(s\)/m.test(result)) throw new Error()
  },
}
