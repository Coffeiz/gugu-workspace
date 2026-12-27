# 图片搜索

`image_search` 查找已有图片和来源页。生成图片走 `generate_image`，查找网页走 `web_search`。三者独立配置、授权和执行。

## 当前能力

下表按咕咕对模型开放的能力列出。公网地址由宿主下载并校验，两家收到的都是图片字节的标准 Base64。

| 能力 | DeepSeek | 百度千帆 |
| --- | --- | --- |
| 适配器标识 | `deepseek` | `qianfan`，管理配置使用 `baidu_qianfan` |
| 请求 | POST `https://api.deepseek.com/v1/tools/search` | POST `https://qianfan.baidubce.com/v2/tools/image_similar_info` |
| 身份验证 | Bearer API Key | Bearer API Key |
| 以文搜图 | `text_to_image` | 不支持 |
| 以图搜图 | `image_to_image` | `image` |
| 图片加辅助文字 | 可选 `query` | 不支持 |
| 局部区域 | `image.region` | 不支持 |
| 参考图来源 | 授权路径、附件或公网 URL | 授权路径、附件或公网 URL |
| 结果上限 | 20 条 | 20 条 |
| 通用字段 | 标题、来源页、图片地址 | 标题、来源页、图片地址 |
| 额外字段 | 摘要 | 宽、高、相似度，按上游实际返回 |
| 连接测试 | 固定 PNG 搜图，取一条 | 固定 PNG 搜图，取一条 |

[DeepSeek 官方协议](https://api-docs.deepseek.com/zh-cn/guides/search/#image-search)允许更大的输入和更多格式。咕咕统一接收 JPEG 或 PNG，最多 4 MiB、1600 万像素。DeepSeek 还要求单边在 10 到 8192 像素之间。图片链接可能过期，请优先保留来源页。搜索结果不代表已获转载许可。

## 目录与职责

```text
image-search/
├── README.md       接入与验收说明
├── contracts.ts    供应商名称归一化和内部输入类型
├── index.ts        分派、参数校验、连通性探测和用户错误提示
├── input.ts        公网流式下载、体积上限和图片头校验
├── encoding.ts     标准 Base64 编码
├── deepseek.ts     模式选择、请求及来源页、图片、摘要解析
└── qianfan.ts      千帆请求及嵌套结果解析
```

复用相邻的 `../deepseek/search.ts` 端点常量、`../search/http.ts` 响应读取和 `../search/limits.ts` 结果裁剪。新增厂商时先补契约与能力判断，再写独立适配器，最后接通配置、探测和测试。每家复用同一个工具名。

## 调用架构

```mermaid
flowchart TD
    Web[Web 和授权 IM] --> Core[共享工具校验]
    Desktop[桌面会话] --> Core
    Core -->|path| Reader[共享媒体读取与外发确认]
    Reader -->|Web 文件| Host
    Reader -->|桌面分片| Main
    Core -->|Web 其他输入| Host[Web Host]
    Core -->|桌面其他输入| Main[桌面主进程]
    Main -->|登录服务器| Host
    Main -->|纯本地| Local[工作区加密存储]
    Host --> Remote[用户凭据或管理员配置]
    Remote --> Guard[授权、操作认领和图片检查]
    Local --> Guard
    Guard --> API[searchImages]
    API --> DS[DeepSeek]
    API --> QF[百度千帆]
    DS --> Result[结果裁剪与收据落盘]
    QF --> Result
    Result --> Model[模型可见字段]
```

1. 宿主查询当前身份可用的配置。个人启用的凭据优先。未配置时才读管理员配置。个人密钥失效、供应商未知或请求失败不会触发其他密钥重试。
2. [Core 工具](../../../../core/src/search/agent-tools.ts)按能力生成参数定义，缺少附件读取能力时隐藏 `attach_id`。调用时复验参数，模型无权指定厂商、密钥或 API 地址。
3. [Web Host](../../../../../apps/web-host/src/modules/agent/tools/search.ts)校验用户、运行授权和附件归属，管理持久收据与搜索用量。[桌面主进程](../../../../../apps/desktop/src/main/modules/agent/paid-search-host.ts)按账号状态选择远端或[本机配置](../../../../../apps/desktop/src/main/modules/agent/local-search/README.md)。供应商适配器只接触本次请求需要的密钥和数据。
4. 网络请求经注入的 Provider Transport。宿主负责阻止私网、未经校验的重定向和无权访问的附件。取消信号贯穿下载和外呼。禁止把原图、查询原文、凭据和上游错误体写进日志。
5. 空结果为成功。鉴权、限流和协议错误分别映射。已发出但无法确认的请求只核对原操作，不自动重发。本机只保留最近 32 条结果正文，旧指纹继续防重。服务端沿用原有收据标识，避免升级后重复外呼。

## 工作区参考图

```json
{"path":"/personal/poster.png","max_results":3}
```

上例可用于两家服务。路径由工具所在的宿主解释。Web 读取服务器工作区，桌面读取本机已授权文件。桌面连接远端时只提交图片内容和搜索参数，服务器无须访问桌面文件系统。

- [媒体来源](../../../../agent/src/tools/files/media-source.ts)把路径和附件分派给宿主授权读取器。`view_media` 保留流式消费，生图和搜图通过同一限长读取函数取得字节。生图的多张参考图仍按原顺序处理。搜图附件保留原有归属校验，公网下载走安全网络出口。
- [路径搜图](../../../../agent/src/tools/files/search-image.ts)检查图片和权限。请求确认时显示目标服务，批准后重新读取并核对图片摘要和目标。自动模式仍检查权限。无确认能力且未开启自动模式时拒绝外发。
- 桌面进程间用专用分片传递图片。内部字段 `expected_provider` 只核对已确认的目标，不参与选路。恢复时按操作编号和图片摘要核对收据，不重新上传。普通群成员不开放路径，受信任的 IM 主人仍受文件和工具权限约束。

桌面端的图片搜索和深度研究使用[同一套本机搜索模块](../../../../../apps/desktop/src/main/modules/agent/local-search/README.md)。图片搜索保留原凭据和收据格式，两种能力不共用密钥。

## 配置与调用

管理员在图片搜索卡片选择供应商，分别配置 `search.image_search_deepseek_api_key` 或 `search.baidu_qianfan_api_key`。默认结果数、超时和每日次数分别使用 `image_search_default_count`、`image_search_timeout_seconds` 和 `image_search_limit_daily`。个人在能力配置中选择供应商并填入对应密钥。测试连接会请求供应商，可能产生费用。

纯文字只需提供非空 `query`，最多 2000 字符。指定图片时 `path`、`image_url`、`attach_id` 三选一。区域坐标以左上角为原点，四个值都在 0 到 1 之间，最小值必须小于最大值。

```json
{"query":"极简风格海报","max_results":5}
```

```json
{
  "image_url":"https://example.invalid/poster.png",
  "query":"相同构图",
  "region":{"x_min":0.2,"y_min":0.1,"x_max":0.8,"y_max":0.9},
  "max_results":3
}
```

示例域名只用于说明格式。千帆请求去掉第二例中的 `query` 和 `region`。DeepSeek 将来源页取自 `url`，图片优先取 `image.originurl`，缺失时使用 `image.url`。模型输出由[共享格式化器](../../../../agent/src/providers/tool-result-format.ts)生成，省略缺失字段、供应商请求 ID 和全文。

## 验收与升级

- 先升级服务端，完成 PostgreSQL 迁移 `0095_image_search`，再升级桌面端。旧工具名只用于历史权限、调用及收据兼容。旧桌面请求仍能使用原图片路由。
- 协议测试见 [Provider 策略](../../../../core/tests/agent/providers/policies.test.ts)和 [工具校验](../../../../core/tests/agent/tools/web.test.ts)。主机测试见 [Web Host 搜索](../../../../../apps/web-host/tests/agent/tools/search.test.ts)和[桌面本地凭据](../../../../../apps/desktop/tests/local-search.test.ts)。
- 实网验收使用隔离账号和各自的有效密钥。分别测试文字、工作区路径、附件、网址、局部区域和空结果，核对来源页。切换到千帆后确认文字和区域参数消失。断开连接后核对原操作，确认供应商未收到第二次请求。
