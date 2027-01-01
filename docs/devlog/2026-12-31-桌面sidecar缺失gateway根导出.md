# 桌面 sidecar 缺失 gateway 根导出

## 现象

桌面构建在 sidecar 冒烟这一步失败，错误码是兜底映射出来的 `storage_error`：

```
AssertionError: {"v":2,"event":"failed","error":{"code":"storage_error","message":"本地数据操作失败，请重读数据确认状态"}}
```

同一份代码用 `LocalRuntime` 直接跑 `projects.create` 却是正常的，说明问题只在自包含制品里。

## 根因

`@gugu/gateway` 的根入口在侧车里不存在。

侧车装配时只拷贝了 gateway 的 `dist/runtime/media`：

```ts
cpSync(join(gateway, 'dist/runtime/media'), join(media, 'dist/runtime/media'), { recursive: true })
```

而桌面 agent 运行时（`apps/desktop/.tools/agent/runtime.mjs`）里有一条根入口导入：

```js
import { imOutboundMediaLimits } from "@gugu/gateway";
```

这条导入来自 2026-12-30 的附件投递校验改动，当时新加了 `@gugu/gateway` 根入口引用，但侧车装配规则没有随之调整。制品里 `node_modules/@gugu/gateway/dist/` 只有 `runtime/media/` 一个子目录，`dist/index.js` 不存在，于是 worker 在装载 agent 运行时模块时抛 `ERR_MODULE_NOT_FOUND`，被外层 `catch` 兜成 `storage_error`。

## 排查方法

`storage_error` 是「本地数据操作失败」的兜底码，真实异常被吞掉了。定位过程：

1. 打一份 worker 的调试副本，在内外两层 catch 里加 `console.error`，拿到真实异常；
2. `ERR_MODULE_NOT_FOUND: @gugu/gateway/dist/index.js`；
3. 对比 `packages/gateway/package.json` 的 exports 与制品里实际存在的文件，确认缺根入口；
4. `git log -S"from '@gugu/gateway'"` 找到引入点（2026-12-30 的附件校验改动）。

## 修复

把 `imOutboundMediaLimits` 与它依赖的 QQ 常量下沉到一个自包含的模块，放到侧车已经打包的 media 子路径下，消费方改为从该子路径导入。

新增 `packages/gateway/src/runtime/media/limits.ts`：

```ts
export const QQ_ATTACHMENT_MAX_BYTES = 100 * 1024 * 1024
export const QQ_IMAGE_MAX_BYTES = 30 * 1024 * 1024

export const imOutboundMediaLimits = Object.freeze({
  qq: QQ_ATTACHMENT_MAX_BYTES,
  wechat: 20 * 1024 * 1024,
  telegram: 50_000_000,
  feishu: 100 * 1024 * 1024,
} satisfies Record<ImConversationScope['platform'], number>)
```

- `packages/gateway/package.json` 增加 `./media/limits` 子路径导出；
- `runtime/media/index.ts` 再导出 `limits.js`；
- `platforms/qq/media-upload.ts` 改为从 `limits.js` 取值并再导出，保持既有 `@gugu/gateway/qq` 导出面不变；
- `runtime/media-delivery.ts` 从 `limits.js` 引入并再导出 `imOutboundMediaLimits`，gateway 根入口的导出面不变；
- 两个消费方（桌面附件工具、Web Host IM 附件）改从 `@gugu/gateway/media/limits` 导入。

## 回归保护

- `packages/gateway/tests/media-limits.test.ts`：上限数值固定，且 `limits.js` 产物为自包含模块（没有 import 语句）。
- `apps/desktop/tests/gateway-media-boundary.test.ts`：agent 运行时引用的所有 `@gugu/gateway*` 出口，都必须解析到 `dist/runtime/media/` 下真实存在的文件。往 `runtime.mjs` 补一条根入口导入即可让该测试失败，已实测。

## 验证

- `pnpm --filter @gugu/gateway test`：92 项通过（含新增 2 项）
- 桌面端与 Web Host 类型检查通过
- `pnpm run prepare:sidecar` 重新装配后 `smoke-sidecar.ts` 通过
- 制品清单 `manifest.json` 已包含 `host/node_modules/@gugu/gateway/dist/runtime/media/limits.js`
