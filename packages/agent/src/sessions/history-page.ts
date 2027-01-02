/** 每个宿主选择稳定的游标，返回给客户端的消息一律按时间线正序。 */
export function projectAgentHistoryPage<Row, Cursor>(rows: readonly Row[],
  direction: 'asc' | 'desc', cursorOf: (row: Row) => Cursor) {
  const messages = direction === 'asc' ? [...rows] : [...rows].reverse()
  const first = messages[0]
  const last = messages.at(-1)
  return { messages, oldestId: first === undefined ? null : cursorOf(first),
    newestId: last === undefined ? null : cursorOf(last) }
}

export type HistoryPosition = { time: number; key: string }
type HistoryRow<T> = HistoryPosition & { item: T }

export function historyCursor(scope: string, position: HistoryPosition) {
  return Buffer.from(JSON.stringify([scope, position.time, position.key])).toString('base64url')
}

export function readHistoryCursor(scope: string, cursor?: string): HistoryPosition | null {
  if (!cursor) return null
  try {
    const [owner, time, key] = JSON.parse(Buffer.from(cursor, 'base64url').toString())
    if (owner === scope && Number.isSafeInteger(time) && typeof key === 'string' && key.length <= 320)
      return { time, key }
  } catch {
    // 无效游标走统一错误。
  }
  return null
}

export const invalidHistoryCursor = { code: 'invalid_cursor', error: '历史游标无效，请从最新一页重新读取' }

export function historyPage<T>(scope: string, rows: readonly HistoryRow<T>[], limit: number, cursor?: string) {
  let before = readHistoryCursor(scope, cursor)
  if (cursor && !before) return invalidHistoryCursor
  // 原生历史补载可能改变数组下标和时间戳，按同一会话内的消息或工具标识重新定位锚点。
  if (before && scope.startsWith('native:')) {
    const suffix = before.key.replace(/^\d{12}:/, '')
    const anchor = rows.find(row => row.key.slice(13) === suffix)
    if (!anchor) return invalidHistoryCursor
    before = anchor
  }
  const candidates = rows.filter(row => !before || row.time < before.time || (row.time === before.time && row.key < before.key))
    .sort((a, b) => a.time - b.time || (a.key < b.key ? -1 : a.key === b.key ? 0 : 1))
  const page = candidates.slice(-limit)
  return {
    items: page.map(row => row.item),
    next_cursor: candidates.length > limit ? historyCursor(scope, page[0]!) : null,
  }
}

export function historyMessage(role: string, content: string, metadata: Record<string, unknown> = {}, maxLength = 1200) {
  const characters = Array.from(content)
  return { type: 'message', ...metadata, role, content: characters.slice(0, maxLength).join(''),
    ...(characters.length > maxLength && { truncated: true }) }
}
