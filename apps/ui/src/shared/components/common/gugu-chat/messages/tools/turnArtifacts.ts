import { viewedImage } from '@gugu/agent/sessions/tool-labels'
import type { ChatFile, ChatMessage } from '../../chatTypes'
import { isImageFile } from '../messageDisplay'
import { renderMd } from '../markdown'
import { imageGenerationCallKey, toolActivityIdentity } from './toolActivity'
import type { TurnArtifactItem } from './TurnArtifacts.vue'

export interface TurnArtifactRow {
  msg: ChatMessage
  tools?: ChatMessage[]
}

export function isPureFileCardsMessage(msg: ChatMessage): boolean {
  if (msg.role !== 'ai' || typeof document === 'undefined') return false
  const html = msg.html ?? (msg.text?.trim() ? renderMd(msg.text) : '')
  if (!html.includes('class="chat-object-cards')) return false
  const content = document.createElement('template')
  content.innerHTML = html
  const blocks = [...content.content.childNodes].filter(node => node.nodeType === Node.ELEMENT_NODE || node.textContent?.trim())
  return blocks.length > 0 && blocks.every(node => node instanceof Element && node.classList.contains('chat-object-cards'))
}

export function extractTurnArtifacts(grouped: readonly TurnArtifactRow[]): {
  artifacts: TurnArtifactItem[]
  artifactCardIds: Set<string>
} {
  const artifacts: TurnArtifactItem[] = []
  const artifactCardIds = new Set<string>()
  const seen = new Set<string>()
  const pushFile = (kind: 'generated' | 'viewed', file: ChatFile & { reference?: string }, keyPrefix: string, seed?: string) => {
    const id = file.file_path || file.attach_id || file.reference || file.name
    if (!id) return
    const dedupeKey = `${kind}:${id}`
    if (seen.has(dedupeKey)) return
    seen.add(dedupeKey)
    if (kind === 'generated') artifacts.push({ kind, key: `${keyPrefix}:${id}`, file, seed })
    else artifacts.push({ kind, key: `${keyPrefix}:${id}`, file })
  }
  for (const sub of grouped) {
    if (sub.msg.generatedImageToolCallId && sub.msg.files?.length) {
      const seed = imageGenerationCallKey(sub.msg, sub.msg.generatedImageToolCallId)
      const hasGeneratedImage = sub.msg.files.some(file => isImageFile(file))
      for (const file of sub.msg.files) {
        if (isImageFile(file)) pushFile('generated', file, String(sub.msg.id), seed)
      }
      if (hasGeneratedImage && !sub.msg.text?.trim() && !sub.msg.html?.trim()) {
        artifactCardIds.add(String(sub.msg.id))
      }
    }
    if (!sub.tools?.length && isPureFileCardsMessage(sub.msg)) {
      const key = String(sub.msg.id)
      artifactCardIds.add(key)
      artifacts.push({ kind: 'cards', key: `cards:${key}`, msg: sub.msg })
    }
    if (sub.tools?.length) {
      for (const tool of sub.tools) {
        if (tool.toolStatus !== 'success') continue
        const { name, input } = toolActivityIdentity(tool)
        if (name === 'view_media') {
          const viewed = tool.viewedImage ?? viewedImage(input, tool.toolResult)
          if (viewed) pushFile('viewed', viewed, String(tool.id))
        }
        if (tool.files?.length && (name === 'view_media' || name === 'send_item' || name === 'send_file')) {
          for (const file of tool.files) {
            if (isImageFile(file)) pushFile('viewed', file, String(tool.id))
          }
        }
      }
    }
  }
  return { artifacts, artifactCardIds }
}
