# @gugu/subagent-store

子 Agent 与跨会话协作的持久化实现，持有数据库依赖（`kysely`、`@gugu/database` 表结构）。

## 边界

- 契约、运行编排、端口声明与工具定义在 [`@gugu/agent`](../agent/README.md)，不依赖数据库。
- 本包只实现 `@gugu/agent` 声明的端口：交付存储、收件箱、后台与外部等待、唤醒锚点、清理，以及跨会话附件传输落库、守护函数（`ports.ts`、`service.ts`）在编译期校验实现满足端口。
- 表结构与迁移在 [`@gugu/database`](../database/README.md)；本包不新增迁移、不改表结构。
- 桌面（SQLite）与 Web Host（PostgreSQL）都通过本包的工厂装配实现，不各自持有 SQL。
