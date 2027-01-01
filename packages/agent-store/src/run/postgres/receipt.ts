import type { PoolClient } from 'pg'
import { withBorrowedAgentPostgres } from '@gugu/database/postgres/borrowed'
import { readAgentChatReceipt, writeAgentChatReceipt } from '../receipt.js'
export { agentChatReceiptKey, readAgentChatReceipt, writeAgentChatReceipt } from '../receipt.js'

type Key = Parameters<typeof readAgentChatReceipt>[1]
/** Web 使用已取得的事务连接，共用与 SQLite 相同的收件读写。 */
export function postgresAgentChatReceipts(client: PoolClient) {
  return {
    read: (key: Key) => withBorrowedAgentPostgres(client, db => readAgentChatReceipt(db, key)),
    write: (key: Key, result: Parameters<typeof writeAgentChatReceipt>[2]) =>
      withBorrowedAgentPostgres(client, db => writeAgentChatReceipt(db, key, result)),
  }
}
