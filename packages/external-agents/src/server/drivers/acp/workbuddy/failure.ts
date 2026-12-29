import { constants } from 'node:fs'
import { open, readdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { classifyRunFailure } from '@gugu/model-gateway/run-failure'

// ACP 有时只返回 Internal error。仅识别本进程、本会话、本次 prompt 的固定诊断行。
export async function workBuddyFailure(root: string, pid: number, session: string, start: number, end: number) {
  if (!/^[\da-f-]{36}$/i.test(session) || !Number.isSafeInteger(pid) || end < start) return
  const date = new Date(end)
  const day = [date.getFullYear(), date.getMonth()+1, date.getDate()].map(v => String(v).padStart(2,'0')).join('-')
  const dir = resolve(root, 'logs', day)
  try {
    if (await realpath(dir) !== dir) return
    const files = (await readdir(dir, { withFileTypes: true })).filter(f => f.isFile() && f.name.endsWith('.log'))
    for (const file of files.slice(-16)) {
      const path = join(dir, file.name)
      if (await realpath(path) !== path) continue
      const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      try {
        const stat = await fd.stat()
        if (!stat.isFile() || stat.mtimeMs < start) continue
        const buf = Buffer.alloc(Math.min(stat.size, 65536))
        const {bytesRead} = await fd.read(buf, 0, buf.length, stat.size - buf.length)
        for (const line of buf.toString('utf8', 0, bytesRead).split(/\r?\n/)) {
          const match = /^\[(\d{4}\/\d{2}\/\d{2} \d\d:\d\d:\d\d\.\d{3})\] \[Warning\] \[pid=(\d+)\] \[cbc-kw=ACP\] Prompt failed: sessionId=([\da-f-]+), rpcCode=-32603, httpStatus=400, bizCode=11134, category=internal$/i.exec(line)
          if (!match || Number(match[2]) !== pid || match[3] !== session) continue
          const time = Date.parse(match[1]!.replaceAll('/', '-').replace(' ', 'T'))
          if (time >= start && time <= end) return classifyRunFailure({bizCode:11134})
        }
      } finally { await fd.close() }
    }
  } catch {
    // 诊断资料缺失或无权读取时保留协议错误，不推测具体原因。
    return
  }
}
