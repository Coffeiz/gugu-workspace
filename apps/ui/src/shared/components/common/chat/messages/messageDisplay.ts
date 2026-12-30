import { effectiveTimezone } from '@/utils/userTimezone'
import { isPreviewable } from '@/stores/preview'
import { i18n } from '@/i18n'
import type { ChatFile, ChatMessage } from '../chatTypes'
import { toolActivityLabel } from './tools/toolActivity'

// 图片附件缩略图（与文件库共用 useThumbCache）
export const IMG_EXTS = new Set(['jpg','jpeg','png','gif','webp','avif','bmp','svg','heic','heif'])

// 缩略图来源优先级：本地 _thumbUrl（刚发的，即时）> file_path（文件库路径）
// > attach_id（刷新后历史里的暂存图，走 /agent/attachment 端点，6h 内有效）；都没有则 ext 角标
export function isImageFile(f: ChatFile & { reference?: string }) {
  if (f._thumbUrl) return true
  const isImg = IMG_EXTS.has((f.ext || '').toLowerCase()) || f.kind === 'image'
  return isImg && (!!f.file_path || !!f.attach_id || !!f.reference)
}

// 虚拟行卸载后仍可复用历史附件的尺寸，附件释放时一并回收。
const measuredImages = new WeakMap<ChatFile, { width: number; height: number }>()

export function rememberImageSize(file: ChatFile, event: Event) {
  const image = event.target
  if (image instanceof HTMLImageElement && image.naturalWidth && image.naturalHeight)
    measuredImages.set(file, { width: image.naturalWidth, height: image.naturalHeight })
}

export function attachmentImageStyle(file: ChatFile) {
  const measured = measuredImages.get(file)
  const known = file.img_width && file.img_height && file.img_width > 0 && file.img_height > 0
  const width = known ? file.img_width : measured?.width
  const height = known ? file.img_height : measured?.height
  if (!width || !height || width <= 0 || height <= 0) return
  const limit = file.qq_face ? 128 : 260
  return {
    '--attachment-fit': '100%',
    inlineSize: Math.min(width, limit * width / height) + 'px',
    aspectRatio: width + ' / ' + height,
  }
}

export function isAnimatedImageFile(f: ChatFile) {
  const mime = (f.mime || '').toLowerCase()
  return (['gif', 'webp'].includes((f.ext || '').toLowerCase()) || mime === 'image/gif' || mime === 'image/webp')
    && (!!f.file_path || !!f.attach_id)
}

export function attachmentName(file: ChatFile) {
  const name = file.name || i18n.global.t('mindUi.unnamedFile')
  const ext = file.ext ? `.${file.ext}` : ''
  return ext && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name
}

export function canPreview(f: ChatFile & { reference?: string }) {
  return (!!f.file_path || !!f.attach_id || !!f.reference) && (f.kind === 'image' || isPreviewable(f.ext, f.mime))
}

export function fmtSize(b?: number) {
  if (!b) return ''
  if (b < 1024) return b + ' B'
  if (b < 1048576) return (b / 1024).toFixed(1) + ' KB'
  return (b / 1048576).toFixed(1) + ' MB'
}

const _WAVE = [50, 80, 38, 95, 60, 72, 44, 88, 56, 68, 42, 84, 52]   // 装饰性波形高度
export function voiceBar(n: number) { return _WAVE[(n - 1) % _WAVE.length] + '%' }

export function fmtDur(sec?: number) {
  const s = Math.round(sec || 0)
  if (!s) return i18n.global.t('chatUi.voice')
  return s < 60 ? s + '″' : Math.floor(s / 60) + "'" + String(s % 60).padStart(2, '0')
}

// 兼容历史消息：旧记录可能还保存着 QQ 的内部表情协议串。
export function displayQQFaces(text: string): string {
  if (!text || !text.includes('<faceType=')) return text || ''
  return text.replace(
    /<faceType=[^,>]+,faceId="[^"]*",ext="([^"]*)">/g,
    (_match, encoded: string) => {
      if (encoded) {
        try {
          const padded = encoded + '='.repeat((4 - encoded.length % 4) % 4)
          const bytes = Uint8Array.from(atob(padded), char => char.charCodeAt(0))
          const payload = JSON.parse(new TextDecoder().decode(bytes))
          if (typeof payload.text === 'string' && payload.text.trim()) return payload.text
        } catch { /* 历史协议串不完整时显示统一占位 */ }
      }
      return i18n.global.t('chatUi.qqFace')
    },
  )
}

export function localizedToolStatusLabel(event: { name?: string; label?: string; custom?: string; input?: unknown; shellDescription?: string; shellActivity?: ChatMessage['shellActivity'] }): string {
  return toolActivityLabel({ toolName: event.name, toolLabel: event.label, toolLabelOverride: event.custom, toolInput: event.input, shellDescription: event.shellDescription, shellActivity: event.shellActivity },
    (key, values) => values ? i18n.global.t(key, values) : i18n.global.t(key), key => i18n.global.te(key))
}

let clock: Intl.DateTimeFormat | undefined
let clockZone = ''
export function displayTime(createdAt: string): string {
  if (!createdAt) return ''
  const ms = Date.parse(createdAt)
  if (!Number.isFinite(ms)) return ''
  const timeZone = effectiveTimezone()
  if (!clock || clockZone !== timeZone) {
    clock = new Intl.DateTimeFormat('zh', { hour: '2-digit', minute: '2-digit', timeZone })
    clockZone = timeZone
  }
  return clock.format(ms)
}
