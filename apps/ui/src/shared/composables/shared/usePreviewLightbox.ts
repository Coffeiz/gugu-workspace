import { computed, ref, shallowRef } from 'vue'

export type LightboxMediaKind = 'image' | 'audio'

export const LIGHTBOX_IMAGE_EXTS = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'svg', 'heic', 'heif',
])

export const LIGHTBOX_AUDIO_EXTS = new Set([
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'webm',
])

/** 统一白名单：登记的媒体类型优先走 Lightbox，其余文件回退到普通文件预览器。 */
export const LIGHTBOX_MEDIA_WHITELIST: ReadonlySet<LightboxMediaKind> = new Set(['image', 'audio'])

export interface LightboxCandidate {
  kind?: string
  ext?: string
  mime?: string
  _thumbUrl?: string
}

export function resolveLightboxMediaKind(item: LightboxCandidate): LightboxMediaKind | null {
  if (item._thumbUrl) return 'image'
  const mime = (item.mime || '').toLowerCase()
  const ext = (item.ext || '').toLowerCase()
  if (item.kind === 'image' || mime.startsWith('image/') || LIGHTBOX_IMAGE_EXTS.has(ext)) return 'image'
  if (item.kind === 'audio' || mime.startsWith('audio/') || LIGHTBOX_AUDIO_EXTS.has(ext)) return 'audio'
  return null
}

export function canOpenInLightbox(item: LightboxCandidate): boolean {
  const kind = resolveLightboxMediaKind(item)
  return kind !== null && LIGHTBOX_MEDIA_WHITELIST.has(kind)
}

export interface PreviewLightboxEntry {
  key?: string
  kind?: LightboxMediaKind
  label?: string
  url?: string
  resolveUrl?: () => Promise<string | null | undefined> | string | null | undefined
  canReveal?: boolean
  onReveal?: () => Promise<void> | void
}

export interface OpenPreviewLightboxOptions {
  items: PreviewLightboxEntry[]
  index?: number
  ariaLabel?: string
  closeLabel?: string
  revealLabel?: string
  prevLabel?: string
  nextLabel?: string
}

const items = shallowRef<PreviewLightboxEntry[]>([])
const index = ref(0)
const activeUrl = ref('')
const ariaLabel = ref('')
const closeLabel = ref('')
const revealLabel = ref('')
const prevLabel = ref('')
const nextLabel = ref('')
let ownedObjectUrl = ''
let loadToken = 0

function revokeOwnedUrl() {
  if (ownedObjectUrl) {
    URL.revokeObjectURL(ownedObjectUrl)
    ownedObjectUrl = ''
  }
}

const activeItem = computed(() => items.value[index.value] ?? null)
const activeKind = computed<LightboxMediaKind>(() => activeItem.value?.kind ?? 'image')
const show = computed(() => items.value.length > 0 && Boolean(activeUrl.value))
const canReveal = computed(() => Boolean(activeItem.value?.canReveal && activeItem.value?.onReveal))

async function loadAt(nextIndex: number) {
  const item = items.value[nextIndex]
  if (!item) return
  index.value = nextIndex
  const token = ++loadToken
  let nextUrl = item.url ?? ''
  if (!nextUrl && item.resolveUrl) {
    try {
      nextUrl = (await item.resolveUrl()) ?? ''
    } catch {
      nextUrl = ''
    }
  }
  if (token !== loadToken) {
    if (nextUrl.startsWith('blob:') && nextUrl !== item.url) URL.revokeObjectURL(nextUrl)
    return
  }
  revokeOwnedUrl()
  if (nextUrl.startsWith('blob:') && !item.url) ownedObjectUrl = nextUrl
  activeUrl.value = nextUrl
}

export function openPreviewLightbox(options: OpenPreviewLightboxOptions) {
  if (!options.items.length) return
  items.value = options.items
  ariaLabel.value = options.ariaLabel ?? ''
  closeLabel.value = options.closeLabel ?? ''
  revealLabel.value = options.revealLabel ?? ''
  prevLabel.value = options.prevLabel ?? ''
  nextLabel.value = options.nextLabel ?? ''
  const targetIndex = Math.max(0, Math.min(options.items.length - 1, options.index ?? 0))
  void loadAt(targetIndex)
}

export function closePreviewLightbox() {
  loadToken += 1
  items.value = []
  index.value = 0
  activeUrl.value = ''
  revokeOwnedUrl()
}

export function stepPreviewLightbox(delta: number) {
  const next = index.value + delta
  if (next >= 0 && next < items.value.length) void loadAt(next)
}

export async function revealPreviewLightbox() {
  const item = activeItem.value
  if (!item?.onReveal) return
  await item.onReveal()
}

export const previewLightboxState = {
  show,
  items,
  index,
  activeItem,
  activeKind,
  activeUrl,
  canReveal,
  ariaLabel,
  closeLabel,
  revealLabel,
  prevLabel,
  nextLabel,
}
