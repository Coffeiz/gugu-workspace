# 桌面本机搜索

在「个人设置 → 能力配置 → 专项能力凭据」分别选择深度研究和图片搜索的服务，输入对应的 API Key 并保存。点击测试会调用所选服务，可能计费。选择「未启用」并确认删除可移除该项密钥。

本地账号无需连接咕咕服务器。查询、参考图等必要内容仍会通过网络发给所选厂商。登录服务器后使用远端配置，本机密钥留在原工作区。远端不可用时不会自动改用本机密钥。

## 支持范围

| 工具 | 服务 | 输入和结果 |
| --- | --- | --- |
| deep_research | You.com | basic 对应 lite，advanced 对应 deep，返回研究报告与来源 |
| deep_research | Tavily | 支持 basic 和 advanced，返回摘要与网页结果 |
| deep_research | 百度搜索 | 使用查询前 72 个字符，返回网页引用，不区分研究深度 |
| image_search | DeepSeek | 文字、图片、图文组合和局部区域 |
| image_search | 百度千帆 | 以图搜图 |

深度研究默认使用 basic，最多返回 5 条来源，可通过 max_results 指定 1 到 20 条。厂商返回的摘要和引用可能为空。图片输入限制见[图片搜索说明](../../../../../../../packages/model-gateway/src/providers/image-search/README.md)。

## 调用架构

```mermaid
flowchart TD
    UI[能力配置] --> Account[账号与工作区校验]
    Account -->|本机| Credentials[凭据管理]
    Account -->|已登录| Server[远端账号]
    Agent[Agent 工具] --> Host[桌面搜索路由]
    Host -->|已登录| Server
    Host -->|本机| Run[操作认领与核对]
    Run -->|已有操作| Journal[读取加密收据]
    Run -->|首次调用| Credentials
    Credentials -->|已授权调用| Gateway[共享厂商适配器]
    Gateway --> Network[桌面网络出口]
    Network --> Journal
```

- [credentials.ts](credentials.ts) 按能力限制厂商，管理凭据列表、测试、保存和删除。测试复用 Core 的凭据探测器。切换供应商必须重新填写密钥。
- [execution.ts](execution.ts) 对每项能力串行读写收据，网络请求不占用写入队列。执行前记录指纹，成功后写入结果，取消或异常时避免重发。每项能力保留最近 32 条结果正文，较早的操作仍保留指纹。
- [index.ts](index.ts) 负责能力发现、请求参数、指纹规则和厂商调用。传输由宿主注入，遵循桌面代理和网络安全策略。
- [paid-search-host.ts](../paid-search-host.ts) 在桌面主进程校验请求并选择本机或远端。工具调用与恢复入口见 [paid-search.ts](../tools/paid-search.ts)。

## 存储与恢复

| 能力 | 本机编号 | 凭据文件 | 收据文件 |
| --- | --- | --- | --- |
| 图片搜索 | 1 | image-search.enc | image-search-receipts.enc |
| 深度研究 | 2 | deep-research.enc | deep-research-receipts.enc |

文件由当前工作区的加密存储管理。文件名参与加密认证，升级时保留旧图片文件名、编号和指纹计算规则。已保存的密钥不会返回设置页面或模型。删除密钥后不再开放新调用，旧操作仍可只读核对。

同一能力下，操作编号和参数指纹一致时复用已有结果。指纹冲突、请求在途或丢失结果时返回 unknown。reconcile_only 不创建请求，也不向供应商重复提交。

## 验证

在仓库根目录执行以下命令。测试使用临时加密目录和可控网络响应。

```sh
corepack pnpm --filter ./apps/desktop exec vitest run tests/local-search.test.ts
corepack pnpm --filter ./apps/ui exec vitest run tests/profile/ProfileToolPermissionsPane.test.ts
```
