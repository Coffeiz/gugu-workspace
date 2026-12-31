/** 宿主会话存储方言。端口方法上必须显式传递，实现不得隐式降级到某一端。 */
export type SubagentDialect = 'sqlite' | 'postgres'
