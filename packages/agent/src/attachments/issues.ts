import { ATTACHMENT_MAX_LABEL } from './limits.js'

const issues = {
  invalid_path: ['附件路径格式无效。', '请使用完整文件库路径，子任务和外部智能体使用工作区相对路径。'],
  file_unavailable: ['文件不存在或无权读取。', '核对文件路径和工作区授权。'],
  attachment_unavailable: ['该附件不在当前可访问范围内。', '请核对可用的附件 ID，草稿或无关会话的附件不可用。'],
  file_empty: ['附件为空。', '请先写入内容。'],
  attachment_too_large: [`附件超过 ${ATTACHMENT_MAX_LABEL}。`, '请减小文件或拆分批次。'],
  invalid_image: ['图片格式、尺寸或像素数据无效。', '请检查对应图片，重新导出可解码的 PNG、JPEG、GIF 或 WebP。'],
  image_check_failed: ['图片预检未完成。', '请检查图片处理服务。'],
  source_unavailable: ['当前运行的授权已失效。', '请核对当前运行和授权，不要沿用旧运行。'],
  target_unavailable: ['保存目录不可用。', '请核对目录、工作区绑定和写入权限。'],
  file_changed: ['附件内容已变化。', '请重新核对文件后操作。'],
  save_failed: ['附件保存失败。', '请核对目标目录和保存结果，勿重复保存成功项。'],
  list_failed: ['近期附件读取失败', '请核对当前会话及读取权限。'],
  media_unavailable: ['媒体不可读取。', '请核对媒体格式、大小和当前模型支持范围。'],
} as const

export type AttachmentCode = keyof typeof issues

// 只输出白名单原因，不能通过错误差异枚举其他会话中的资源。
export function attachmentIssue(code: AttachmentCode, message?: string) {
  const [error, next_action] = issues[code]
  return { code, error: message ?? error, next_action }
}

export function saveSizeIssue(size: number, limit: number) {
  if (!Number.isSafeInteger(size) || size < 0) return attachmentIssue('file_unavailable')
  if (size === 0) return attachmentIssue('file_empty')
  if (size > limit) return attachmentIssue('attachment_too_large', `附件超过当前保存上限 ${limit / 1024 ** 2} MiB。`)
}

export function saveFailure(code: AttachmentCode, message?: string) {
  return { kind: 'failed' as const, ...attachmentIssue(code, message) }
}

export function saveBatch(ids: readonly string[]) {
  const failed: Array<ReturnType<typeof attachmentIssue> & { index: number; attach_id: string }> = []
  const saved: Record<string, unknown>[] = []
  const batchEntry = (id: string, value: Record<string, unknown>) => ({
    ...value, attach_id: id, index: ids.indexOf(id) + 1,
  })
  return {
    save(id: string, value: Record<string, unknown>) {
      saved.push(batchEntry(id, value))
    },
    fail(id: string, code: AttachmentCode, message?: string) {
      failed.push({ index: ids.indexOf(id) + 1, attach_id: id, ...attachmentIssue(code, message) })
    },
    finish(batch: boolean, mutated: boolean) {
      if (!batch) {
        if (saved[0]) {
          const { index: _index, ...value } = saved[0]
          return { kind: 'saved' as const, value, mutated }
        }
        const first = failed[0]
        return saveFailure(first?.code ?? 'attachment_unavailable', first?.error)
      }
      const status = !failed.length ? 'success' : saved.length ? 'partial' : 'failed'
      return { kind: 'saved' as const, mutated, value: {
        success: !failed.length, status, saved_count: saved.length, failed_count: failed.length, saved, failed,
        ...(failed.length ? { next_action: '按 failed 中的 index 核对原因，仅处理失败项，勿重复保存成功项。' } : {}),
      } }
    },
  }
}
