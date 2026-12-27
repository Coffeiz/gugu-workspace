import { isFileReferenceId } from '@gugu/agent/shared/file-reference'

export function imagePreviewSource(args: Record<string, unknown> | undefined, value: Record<string, unknown>) {
  const attachId = args?.attach_id ?? value.previewAttachId
  if (typeof attachId === 'string' && /^(?:[a-f0-9]{16}|[a-f0-9]{32})$/u.test(attachId))
    return { attach_id: attachId, ...(!args?.attach_id && { cachedPreview: true }) }
  if (typeof value.previewReference === 'string' && isFileReferenceId(value.previewReference))
    return { reference: value.previewReference }
  const path = value.previewPath ?? args?.path
  if (typeof path === 'string' && /^\/(?:personal|workspace|project)\//u.test(path)
    && !/[\\\x00-\x1f]/u.test(path) && path.slice(1).split('/').every(part => part && part !== '.' && part !== '..'))
    return { file_path: path }
}
