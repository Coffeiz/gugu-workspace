import type { ImConversationScope } from '../../ir/inbound.js'

/** QQ 媒体上限：附件 100 MiB，图片 30 MiB（语音 20 MiB，仅本模块内部使用）。 */
export const QQ_ATTACHMENT_MAX_BYTES = 100 * 1024 * 1024
export const QQ_IMAGE_MAX_BYTES = 30 * 1024 * 1024

/**
 * 各 IM 平台单条出站媒体的体积上限。
 * 放在 media 子路径，供独立媒体运行时（桌面 sidecar 等）直接引用，无需解析网关根入口。
 */
export const imOutboundMediaLimits = Object.freeze({
  qq: QQ_ATTACHMENT_MAX_BYTES,
  wechat: 20 * 1024 * 1024,
  telegram: 50_000_000,
  feishu: 100 * 1024 * 1024,
} satisfies Record<ImConversationScope['platform'], number>)
