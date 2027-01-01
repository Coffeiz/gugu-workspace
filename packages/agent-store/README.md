# @gugu/agent-store

内置 Agent 运行、交互、上下文与子 Agent 协作的持久化实现，持有数据库依赖（`kysely`、`@gugu/database` 表结构）。

[SQLite](src/run/sqlite/store.ts) 与 [PostgreSQL](src/run/postgres/store.ts) 按同一 RunStore 契约核对归属、版本和租约。在同一事务中写入历史、交互消费记录、检查点和事件。业务副作用通过绑定传入，禁止额外打开数据库连接替代调用方事务。修改两端前先检查[共享提交入口](../agent/src/harness/persistence/commit.ts)。

## 边界

- 契约、运行编排、端口声明与工具定义在 [`@gugu/agent`](../agent/README.md)，不依赖数据库。
- [状态端口](../agent/src/subagent/state/)使用独立的公共类型。[端口装配](src/subagent/ports.ts)向宿主公开等待、唤醒和清理能力。交付与收件箱工厂绑定数据库与密钥。
- SQLite 与 PostgreSQL 显式传入方言。后台等待开关只控制能力暴露。两端的运行登记回调在子执行落库事务内执行，SQLite 的通用运行登记由 [登记端口](src/run/sqlite/register.ts) 提供。
- 父检查点事务负责调用等待登记、交付消费、收件箱消费和终态写入。批量消费返回失败时，调用方必须回滚。PostgreSQL 保留等待截止时间与批量更新，SQLite 保留逐条匹配和原有事务边界。
- 宿主负责调度、租约和跨表选取。表结构与迁移归 [数据库包](../database/README.md)。
