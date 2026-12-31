import type { SubagentDialect } from './common.js'

/**
 * 子会话保留策略端口。
 * 自持事务：实现自行开启事务边界，调用方不得传入外层事务，否则会与在途 Run 竞态。
 */
export interface SubagentRetentionPort<TDb = unknown> {
  cleanupSubagentSessions(db: TDb, dialect: SubagentDialect): Promise<number>
}

/** 自建连接的保留策略工厂：实现自行创建并持有连接，不接受外层事务或连接。 */
export type SubagentRetentionFactory<TPool = unknown> = (pool: TPool) => () => Promise<number>
