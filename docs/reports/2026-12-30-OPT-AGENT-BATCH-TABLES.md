# 工具回执默认制表与批量结果对照

## 测量方法

隔离测试环境中使用相同合成输入，分别加载改动前、后的共享格式化器，调用 `projectToolResult`。使用 `gpt-tokenizer@3.4.0` 的两套编码统计完整文本，包含工具标题。仅测回执文本，未调用模型，无法由此推算整轮费用或模型选择准确率。

| 合成回执 | o200k_base 前 → 后 | cl100k_base 前 → 后 |
|---|---:|---:|
| send_item 成功 10 项 | 181 → 67 | 181 → 67 |
| send_item 部分成功 4 项 | 100 → 66 | 100 → 66 |
| canvas_batch 更新 10 项 | 241 → 80 | 241 → 80 |
| 三项合计 | 522 → 213 | 522 → 213 |
| list_projects 对照 | 57 → 57 | 57 → 57 |
| shell 对照 | 170 → 170 | 170 → 170 |
| mcp_demo_write 对照 | 173 → 173 | 173 → 173 |

三份批量样本减少 59.2%。长错误、多层嵌套或数据稀疏时可能保持逐项格式。运行时按字符开销选择布局，不依赖分词器。

## 样本与复核

- 成功发送使用 count 10、delivery_status sent 和 results，每行依次为 index（1 至 10）、status sent。三个对照仅使用 items 包裹同一行数组。
- 画布使用 results，每行依次为 index（1 至 10）、node_id（index 加 100）、status updated。
- 部分成功使用下列文本对应的业务字段，原始 message 属于第四项。错误索引与原数组一致，未重排、未修改原对象。

```text
[tool_result]send_item · partial
[count]2
[delivery_status]partial
[results:4]
index|status|duplicate_of
1|sent|~
2|sent|~
3|duplicate|1
4|failed|~
[errors]
  [4]
    [message]文件发送失败
```

在仓库根目录运行 `cd packages/agent && node_modules/.bin/tsc && node --test tests/tool-table.test.ts` 可复核字段保真、受保护路径、混合数组、失败详情和授权入口边界。

## 隔离验收

Agent 35、Core 741、Desktop 15、外部 MCP 5、Web 文件 1、IM 文件 2 项通过，共 799 项。共享包边界、Agent 编译与脚本类型检查通过。IM 使用临时 PostgreSQL 和模拟平台，未发送真实消息。

当前 macOS 环境另有一项 Web 文件树测试仅支持 Linux，按原条件跳过。QQ 历史附件保存测试在 saved.successful 断言失败，加载改动前的两个格式化模块后仍在同一位置失败。此路径通过 openAnchoredLocalFile 使用 Linux 文件描述符锚定目录，需要在 Linux 环境复验。未修改文件访问边界或放宽断言。
