import { randomBytes } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { validNativeId } from '../../../catalog.js'
import { object, rows, str, WriterBusy } from '../../../rpc.js'

// 只在独立的会话管理进程启用。端口只取自该进程的启动行，不读用户网关配置。
export function conversationGateway() {
  const password = randomBytes(32).toString('hex')
  let port = 0
  const change = async (id: string, workspace: string, action: { title: string } | { missingOnly: boolean }, validate: () => Promise<void>) => {
    if (!port || !validNativeId(id)) throw new Error()
    const base = 'http://127.0.0.1:' + port + '/api/v1/sessions'
    const query = '?cwd=' + encodeURIComponent(workspace)
    const request = (path: string, method = 'GET', body?: string) => fetch(base + path, {
      method, body, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + password, 'x-codebuddy-request': '1',
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
    })
    const history = async () => {
      const response = await request('/' + id + '/history')
      const body = object(await response.json())
      if (response.status === 404 && object(body.error).code === 'SESSION_NOT_FOUND') return false
      if (response.status !== 200 || object(body.data).sessionId !== id) throw new Error()
      return true
    }
    const list = await request(query)
    if (list.status !== 200) throw new Error()
    const sessions = object(object(await list.json()).data).sessions
    if (!Array.isArray(sessions)) throw new Error()
    const matches = rows(sessions).filter(row => row.id === id)
    if (!await history()) {
      if ('title' in action || matches.length) throw new Error()
      return
    }
    const row = matches[0]
    if ('missingOnly' in action && action.missingOnly) throw new WriterBusy()
    if (matches.length !== 1 || !row || !str(row.cwd) ||
        await realpath(str(row.cwd)) !== await realpath(workspace)) throw new Error()
    if (row.isCurrent !== false || row.status === 'running') throw new WriterBusy()
    await validate()
    if ('title' in action) {
      const result = await request('/' + id + '/rename' + query, 'POST', JSON.stringify({ name: action.title }))
      if (result.status !== 204) throw new Error()
      return
    }
    const result = await request('/' + id + query, 'DELETE')
    if (result.status !== 204 || await history()) throw new Error()
  }
  return {
    env: { CODEBUDDY_GATEWAY_PASSWORD: password },
    banner(line: string) {
      const match = /^\s*Endpoint\s+http:\/\/127\.0\.0\.1:(\d{1,5})\/?\s*$/.exec(line)
      if (!match) return
      if (port || !Number(match[1]) || Number(match[1]) > 65535) throw new Error()
      port = Number(match[1])
    },
    remove(id: string, workspace: string, missingOnly: boolean, validate: () => Promise<void>) {
      return change(id, workspace, { missingOnly }, validate)
    },
    rename(id: string, workspace: string, title: string, validate: () => Promise<void>) {
      return change(id, workspace, { title }, validate)
    },
  }
}
