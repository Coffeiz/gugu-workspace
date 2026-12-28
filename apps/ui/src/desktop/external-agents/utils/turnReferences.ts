import { turnContextSuffix } from '@gugu/external-agents/contracts'
import type { ChatReference } from '@/components/common/gugu-chat/chatTypes'
import { isMindFileReference } from '@/composables/mind/fileReference'
import type { MindRefSuggestItem } from '@/services/api'
import { desktopData } from '../../bridge/bridge'
import { desktopSearchAccess } from '../../search/access'

export function validReference(ref: ChatReference) {
  if (!ref?.label || typeof ref.label !== 'string') return false
  if (ref.type === 'file' || ref.type === 'folder') return isMindFileReference(ref.id)
  return ['project', 'event', 'note', 'canvas_note'].includes(ref.type) && Number.isSafeInteger(ref.id) && Number(ref.id) > 0
}

export async function suggestReferences(query: string, signal: AbortSignal): Promise<MindRefSuggestItem[]> {
  if (!query) {
    const [projects, events, notes] = await Promise.all([desktopData.projects(), desktopData.calendar(), desktopData.notes()])
    return [
      ...projects.slice(0, 4).map(p => ({ type: 'project' as const, id: p.id, label: p.name })),
      ...events.slice(0, 4).map(e => ({ type: 'event' as const, id: e.id, label: e.title, subtitle: e.date })),
      ...notes.slice(0, 4).map(n => ({ type: 'note' as const, id: n.id, label: (n.title || n.contentMd || '').replace(/\s+/gu, ' ').trim().slice(0, 60) })),
    ].filter(validReference)
  }
  const { groups } = await desktopSearchAccess.query([query], signal)
  return groups.flatMap(group => group.items.map(item => ({
    type: group.type, id: Number(item.id), label: item.title.replace(/\s+/gu, ' '), subtitle: item.subtitle,
  }))).filter(validReference)
}

export async function turnReferences(refs: readonly ChatReference[]) {
  if (refs.length > 50 || !refs.every(validReference)) throw new Error()
  const files: string[] = []
  const context: unknown[] = []
  let notes: Awaited<ReturnType<typeof desktopData.notes>> | undefined
  let events: Awaited<ReturnType<typeof desktopData.calendar>> | undefined
  for (const ref of refs) {
    const selection = ref.selection
      ? {
          location: ref.selection.location,
          content: ref.selection.content,
          ...(ref.selection.unsaved !== undefined ? { unsaved: ref.selection.unsaved } : {}),
          ...(ref.selection.rendered !== undefined ? { rendered: ref.selection.rendered } : {}),
          ...(ref.selection.version !== undefined ? { version: ref.selection.version } : {}),
        }
      : undefined
    if (ref.type === 'file' || ref.type === 'folder') {
      const id = String(ref.id)
      files.push(id.startsWith('drop-') ? id : 'library:' + id)
      if (selection) context.push({ type: ref.type, targetId: id, label: ref.label, selection })
      continue
    }
    const id = Number(ref.id)
    if (ref.type === 'project') {
      const project = await desktopData.projectDetails(id)
      if (project.deletedAt) throw new Error()
      const { name, status, startDate, deadline, progress, currentStage, stages } = project
      context.push({ type: ref.type, targetId: id, label: ref.label, name, status, startDate, deadline, progress, currentStage, stages, ...(selection ? { selection } : {}) })
    } else if (ref.type === 'event') {
      events ??= await desktopData.calendar()
      const event = events.find(item => item.id === id)
      if (!event) throw new Error()
      const { title, date, time, endTime, description } = event
      context.push({ type: ref.type, targetId: id, label: ref.label, title, date, time, endTime, description, ...(selection ? { selection } : {}) })
    } else {
      let note
      if (ref.type === 'canvas_note') {
        const location = await desktopData.canvasNoteLocation(id)
        if (!location) throw new Error()
        const items = await desktopData.canvasItems(location.canvasId)
        note = items.find(item => item.nodeId === id && item.node.kind === 'canvas_note')?.node
      } else {
        notes ??= await desktopData.notes()
        note = notes.find(item => item.id === id)
      }
      if (!note) throw new Error()
      context.push({ type: ref.type, targetId: id, label: ref.label, title: note.title, content: note.contentMd, ...(selection ? { selection } : {}) })
    }
  }
  return { files, suffix: turnContextSuffix(context) }
}
