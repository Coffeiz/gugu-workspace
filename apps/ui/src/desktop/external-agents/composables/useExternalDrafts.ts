import { validReference } from '../utils/turnReferences'
import { computed, shallowReactive, watch, type InjectionKey, type Ref } from 'vue'
import { isGuguSessionId } from '../guguService'
import type { ChatFile, ChatReference } from '@/components/common/chat/chatTypes'
import { deleteDesktopDraftAttachment } from '../../shell/agent-attachment-transport'

type Draft = { text: string; attachments: ChatFile[]; references: ChatReference[]; updatedAt?: string }
export const externalDraftKey: InjectionKey<ReturnType<typeof useExternalDrafts>> = Symbol('externalDraft')

const storageKey = 'gugu-external-agent-drafts'
const maxDrafts = 30

// 外部会话使用咕咕分配的绑定 ID，不能使用可能重复的标题或原生会话 ID。
export function useExternalDrafts(selected: Ref<string | null>) {
  const drafts = shallowReactive(new Map<string, Draft>())
  const editedTimes = shallowReactive(new Map<string, string>())
  let last: string | null = null
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (Array.isArray(saved?.drafts)) {
      for (const row of saved.drafts.slice(-maxDrafts)) {
        if (!Array.isArray(row) || typeof row[0] !== 'string') continue
        const value = typeof row[1] === 'string' ? { text: row[1], attachments: [], references: [] } : row[1]
        if (typeof value?.text !== 'string' || !Array.isArray(value.attachments) || !Array.isArray(value.references)
          || value.attachments.length > 8 || value.references.length > 50
          || !value.attachments.every((f: ChatFile) => typeof f?.attach_id === 'string' && typeof f.name === 'string')
          || !value.references.every(validReference)) continue
        drafts.set(row[0], value)
        if (typeof value.updatedAt === 'string') editedTimes.set(row[0], value.updatedAt)
      }
      if (drafts.has(saved.last)) last = saved.last
    }
    if (Array.isArray(saved?.editedTimes)) {
      for (const row of saved.editedTimes.slice(-maxDrafts)) {
        if (Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string') {
          editedTimes.set(row[0], row[1])
        }
      }
    }
  } catch { /* 存储不可用时仍允许在当前页面切换会话。 */ }

  function persist() {
    last = selected.value && drafts.has(selected.value) ? selected.value : null
    try {
      if (drafts.size || editedTimes.size) {
        localStorage.setItem(storageKey, JSON.stringify({ last, drafts: [...drafts], editedTimes: [...editedTimes] }))
      } else localStorage.removeItem(storageKey)
    } catch { /* 保留当前页面的内存草稿。 */ }
  }
  watch(selected, id => {
    if (last || (id && drafts.has(id))) persist()
  }, { flush: 'sync' })

  const read = (id: string) => drafts.get(id)

  function discard(id: string) {
    if (!isGuguSessionId(id)) {
      for (const file of read(id)?.attachments ?? []) {
        if (file.attach_id) void deleteDesktopDraftAttachment(file.attach_id).catch(() => {})
      }
    }
    return drafts.delete(id)
  }

  function patch(id: string, changes: Partial<Draft>) {
    const current = read(id)
    if (changes.text !== undefined && (current?.text ?? '') === changes.text && !changes.attachments && !changes.references) return
    const next = { text: '', attachments: [], references: [], ...current, ...changes }
    const timestamp = changes.updatedAt ?? new Date().toISOString()
    editedTimes.delete(id)
    editedTimes.set(id, timestamp)
    while (editedTimes.size > maxDrafts) editedTimes.delete(editedTimes.keys().next().value!)
    drafts.delete(id)
    if (next.text.trim() || next.attachments.length || next.references.length) {
      next.updatedAt = timestamp
      drafts.set(id, next)
    }
    if (drafts.size > maxDrafts) discard(drafts.keys().next().value!)
    persist()
  }

  const draftIds = computed(() => new Set(drafts.keys()))
  const draftTimes = computed(() => {
    const times: Record<string, string> = {}
    for (const [id, time] of editedTimes) {
      times[id] = time
    }
    return times
  })

  const draftText = computed({
    get: () => read(selected.value ?? '')?.text ?? '',
    set(text: string) {
      const id = selected.value
      if (id && read(id)?.text !== text) patch(id, { text })
    },
  })

  function clearDraft(id: string, sent?: Draft) {
    // 迟到的投递回执只能清理原会话中同一份输入。
    if (sent !== undefined && read(id) !== sent) return
    if (discard(id)) persist()
  }
  return { draftText, draftIds, draftTimes, read, patch, clearDraft, lastDraftSession: () => last }
}
