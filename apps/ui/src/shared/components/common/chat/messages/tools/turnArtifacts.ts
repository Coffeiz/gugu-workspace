import { viewedImage } from '@gugu/agent/sessions/tool-labels'
import type { ChatFile, ChatMessage } from '../../chatTypes'
import { isImageFile } from '../messageDisplay'
import { imageGenerationCallKey, toolActivityIdentity, toolImageGenerationAspectRatio, toolImageGenerationState } from './toolActivity'
export type TurnArtifactItem =
  | { kind: 'generated'; key: string; file: ChatFile & { reference?: string }; seed?: string }
  | { kind: 'generated_status'; key: string; state: NonNullable<ReturnType<typeof toolImageGenerationState>>; aspectRatio?: number; seed?: string }
  | { kind: 'viewed'; key: string; file: ChatFile & { reference?: string } }
  | { kind: 'file'; key: string; file: ChatFile }

export interface TurnArtifactRow {
  msg: ChatMessage
  tools?: ChatMessage[]
}

function collectSentPaths(input: unknown, result: unknown): string[] {
  if (!result || typeof result !== 'object' || !input || typeof input !== 'object') return []
  const status = (result as { delivery_status?: unknown }).delivery_status
  if (status !== 'sent' && status !== 'partial') return []
  const inputObj = input as { path?: unknown; items?: unknown }
  const results = (result as { results?: unknown }).results
  if (Array.isArray(inputObj.items) && Array.isArray(results)) {
    const out: string[] = []
    for (const entry of results) {
      if (!entry || typeof entry !== 'object') continue
      const row = entry as { index?: unknown; status?: unknown }
      if (row.status !== 'sent' || typeof row.index !== 'number' || !Number.isInteger(row.index) || row.index < 1) continue
      const item = inputObj.items[row.index - 1]
      if (item && typeof item === 'object' && typeof (item as { path?: unknown }).path === 'string') {
        out.push((item as { path: string }).path)
      }
    }
    return out
  }
  if (status === 'sent' && typeof inputObj.path === 'string') return [inputObj.path]
  return []
}

export function needsSentFileDetails(tool: ChatMessage): boolean {
  if (tool.toolStatus !== 'success' || tool.files?.length) return false
  const { name } = toolActivityIdentity(tool)
  if (name !== 'send_item' && name !== 'send_file') return false
  return tool.toolInput === undefined || tool.toolResult === undefined
}

export function extractTurnArtifacts(
  grouped: readonly TurnArtifactRow[],
): {
  artifacts: TurnArtifactItem[]
  artifactCardIds: Set<string>
} {
  const artifacts: TurnArtifactItem[] = []
  const artifactCardIds = new Set<string>()
  const seen = new Set<string>()
  const generatedSeeds = new Set<string>()
  const cardCalls = new Set(grouped.flatMap(({ msg }) =>
    msg.files?.flatMap(file => file.referenceId && file.sourceCallId ? [file.sourceCallId] : []) ?? []))
  const addFile = (file: ChatFile) => {
    const key = file.referenceId ? 'ref:' + file.referenceId : file.attach_id ? 'attachment:' + file.attach_id : 'path:' + file.file_path
    if (seen.has(key)) return
    seen.add(key)
    artifacts.push({ kind: 'file', key, file })
  }
  const pushFile = (kind: 'generated' | 'viewed', file: ChatFile & { reference?: string }, keyPrefix: string, seed?: string) => {
    const id = file.file_path || file.attach_id || file.reference || file.name
    if (!id) return
    const dedupeKey = `${kind}:${id}`
    if (seen.has(dedupeKey)) return
    seen.add(dedupeKey)
    if (kind === 'generated') {
      if (seed) generatedSeeds.add(seed)
      artifacts.push({ kind, key: `${keyPrefix}:${id}`, file, seed })
    }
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
    if (!sub.tools?.length && sub.msg.role === 'ai' && sub.msg.files?.length &&
        !sub.msg.text?.trim() && !sub.msg.html?.trim() &&
        sub.msg.files.every(file => file.referenceId && (file.kind === 'library_file' || file.kind === 'library_folder'))) {
      sub.msg.files.forEach(addFile)
      artifactCardIds.add(String(sub.msg.id))
    }
    if (sub.tools?.length) {
      for (const tool of sub.tools) {
        const { name, input } = toolActivityIdentity(tool)
        if (name === 'generate_image' && tool.toolStatus !== 'success') {
          const seed = imageGenerationCallKey(tool, tool.toolCallId)
          const statusKey = `gen-status:${seed || tool.id}`
          const state = toolImageGenerationState(tool, false)
          if (state && (!seed || !generatedSeeds.has(seed)) && !seen.has(statusKey)) {
            seen.add(statusKey)
            artifacts.push({ kind: 'generated_status', key: statusKey, state, aspectRatio: toolImageGenerationAspectRatio(tool), seed })
          }
          continue
        }
        if (tool.toolStatus !== 'success') continue
        if (name === 'view_media') {
          const viewed = tool.viewedImage ?? viewedImage(input, tool.toolResult)
          if (viewed) pushFile('viewed', viewed, String(tool.id))
        }
        if (name === 'generate_image') {
          const seed = imageGenerationCallKey(tool, tool.toolCallId)
          if (tool.viewedImage) pushFile('generated', tool.viewedImage, String(tool.id), seed)
          if (tool.files?.length) {
            for (const file of tool.files) {
              if (isImageFile(file)) pushFile('generated', file, String(tool.id), seed)
            }
          }
        }
        if (tool.files?.length && (name === 'view_media' || name === 'send_item' || name === 'send_file')) {
          for (const file of tool.files) {
            if (isImageFile(file)) pushFile('viewed', file, String(tool.id))
          }
        }
        if (name !== 'send_item' && name !== 'send_file') continue
        if (tool.toolCallId && cardCalls.has(tool.toolCallId)) continue
        if (tool.files?.length) {
          for (const file of tool.files) {
            if (!isImageFile(file) && file.kind !== 'voice' && (file.attach_id || file.file_path)) addFile(file)
          }
          continue
        }
        for (const raw of collectSentPaths(input, tool.toolResult)) {
          const path = raw.trim()
          const name = path.split(/[\\/]/).filter(Boolean).at(-1)
          if (name) addFile({ kind: 'sent_path', name, file_path: path })
        }
      }
    }
  }
  return { artifacts, artifactCardIds }
}
