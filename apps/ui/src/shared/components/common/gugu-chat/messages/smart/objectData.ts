import { projectFileDirectory } from '@gugu/core/project-file-paths'
import { inject, onScopeDispose } from 'vue'
import { accountBoundaryEpoch } from '@/utils/accountBoundary'
import { useI18n } from 'vue-i18n'
import { projectAccessKey } from '@/api/projects'
import { eventsApi } from '@/api/calendar'
import { mapProjectResponse } from '@/types/project'
import { projectDeadlinePresentation } from '@/composables/shared/useProjectCardBasics'
import { projectStatusLabelKey } from '@/utils/projectStages'
import { extractProjectAccent } from '@/utils/projectColors'
import { projectProgress } from '@/utils/projectProgress'
import { mindAccessKey } from '@/services/mindAccess'
import { splitMindTitleBody } from '@/composables/mind/useMindEditor'
import { mindPreviewText } from '@/utils/mindReferences'
import { useScheduleAccess } from '@/services/scheduleAccess'
import { cronLabel } from '@/views/Schedules/utils/scheduleCron'
import { skillAccessKey } from '@/services/resourceAccess'
import { userSkillsApi, workspaceDirectoriesApi, type PathFileRef } from '@/services/api'
import { usePathFileAccess } from '@/services/pathFileAccess'
import { decodeMindFileReference } from '@/composables/mind/fileReference'
import { chatCalendarEventsKey } from '../chatPresentationAccess'
import type { ChatFile } from '../../chatTypes'
import type { ObjectRef } from './objectBlock'

export interface ObjectData {
  name: string
  lines: string[]
  action?: { kind: string; id: string; canvasId?: number }
  project?: { color: string; progress: number; stage: string; due: ReturnType<typeof projectDeadlinePresentation>; deadline?: string | null }
  file?: ChatFile
}
function join(...parts: unknown[]) { return parts.filter(v => typeof v === 'string' && v.trim()).join(' · ') }
function excerpt(value: unknown) {
  if (typeof value !== 'string') return ''
  const text = mindPreviewText(value
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, '$1')
    .replace(/(?:https?|gugu):\/\/[^\s<>，。；]+/giu, ' '))
  return text.length > 160 ? text.slice(0,159) + '…' : text
}

// 同一条回复中的对象块共享只在本次消息有效的读取结果。账号、语言及资源版本由调用方隔离。
export function createObjectPool() {
  const cache = new Map<string, Promise<unknown>>()
  const queue: Array<() => void> = []
  let active = 0
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    cache.clear()
  })
  async function limit<T>(load: () => Promise<T>) {
    if (active >= 4) await new Promise<void>(resolve => queue.push(resolve))
    else active++
    try {
      if (disposed) throw new Error('消息已卸载')
      return await load()
    }
    finally {
      const next = queue.shift()
      if (next) next()
      else active--
    }
  }
  return { cache, limit }
}

export function useObjectReader({cache:pool, limit}: ReturnType<typeof createObjectPool>) {
  const { t, locale } = useI18n()
  const projects = inject(projectAccessKey, null)
  const calendar = inject(chatCalendarEventsKey, null)
  const mind = inject(mindAccessKey, null)
  const schedules = useScheduleAccess()
  const skills = inject(skillAccessKey, null)?.api ?? userSkillsApi
  const files = usePathFileAccess()
  function format(value: unknown) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return ''
    return new Date(value).toLocaleString(locale.value, {dateStyle:'short', timeStyle:'short'})
  }
  return function read(ref: ObjectRef, version: string): Promise<ObjectData | undefined> {
    const epoch = accountBoundaryEpoch.value
    function checkAccount() {
      if (epoch !== accountBoundaryEpoch.value) throw new Error('账号已切换')
    }
    function once<T>(name: string, load: () => Promise<T>): Promise<T> {
      checkAccount()
      const cacheKey = version + ':' + name
      const pending = pool.get(cacheKey)
      if (pending) return pending as Promise<T>
      const result = load()
      if (pool.size >= 128) pool.delete(pool.keys().next().value!)
      pool.set(cacheKey, result)
      result.catch(() => { if (pool.get(cacheKey) === result) pool.delete(cacheKey) })
      return result
    }
    const { kind, key } = ref
    const id = Number(key)
    const action = { kind, id: String(key) }
    const getProject = (n: number) => once('project-data:' + n, async () => {
      if (!projects) return
      const p = mapProjectResponse(await projects.get(n))
      return p.id === n && !p.deletedAt ? p : undefined
    })
    return once<ObjectData | undefined>(kind + ':' + key, () => limit(async () => {
      checkAccount()
      switch (kind) {
        case 'project': {
          const p = await getProject(id)
          if (!p) return
          const stage = p.stages.find(s => s.key === p.currentStage)
          const done = p.status === 'done'
          const todo = !done && stage?.todos.find(item => !item.done)
          const due = projectDeadlinePresentation(p, undefined, (k,n) => k === 'deadlineInDays' ? t('smartView.dueIn',{count:n}) : t('projects.' + k,n))
          if (done) due.label = p.deadline ?? ''
          return { name:p.name, action, lines:[join(t(projectStatusLabelKey(p.status)),stage?.label), todo ? t('smartView.nextTodo',{text:excerpt(todo.text)}) : ''],
            project:{ stage:stage?.label ?? '', progress:done ? 100 : projectProgress(p), color:extractProjectAccent(p.color), deadline:p.deadline, due } }
        }
        case 'client': {
          const list = projects?.listContacts
          if (!list) return
          const person = (await once('contacts', () => list())).find(row => row.id === id)
          if (person) return { name:person.name, action, lines:[join(person.address,person.phone),person.email ?? '',excerpt(person.notes)] }
          return
        }
        case 'event': {
          const e = calendar ? (await once('calendar',calendar)).find(x => x.id === id) : await eventsApi.get(id)
          if (!e || e.id !== id) return
          checkAccount()
          const reminders = await schedules?.list(id).catch(() => undefined)
          const count = reminders?.tasks.filter(task => task.enabled !== false).length
          const time = [e.time,e.endTime].filter(Boolean).join('–') || t('smartView.allDay')
          return { name:e.title, action, lines:[join(e.date,time),excerpt('description' in e && e.description),
            count === undefined ? '' : count ? t('chatUi.eventCardReminders',{count}) : join(t('smartView.reminder'),t('chatUi.eventCardNoReminder'))] }
        }
        case 'canvas':
        case 'note':
        case 'sticky': {
          if (!mind) return
          const canvases = () => once('canvases', () => mind.listCanvases())
          const items = (n: number) => once('items:' + n, () => mind.listCanvasItems(n))
          if (kind === 'canvas') {
            const c = (await canvases()).find(row => row.id === id)
            if (!c) return
            const [nodes,edges] = await Promise.all([items(id),mind.listCanvasRelations(id)])
            return { name:c.title, action, lines:[join(t('chatUi.canvasCardNodes')+' '+nodes.length,t('chatUi.canvasCardRelations')+' '+edges.length),
              excerpt(nodes.slice(0,3).map(x=>mindPreviewText(splitMindTitleBody(x.node.contentMd).titleMarkdown)).filter(Boolean).join(' · ')),format(c.updatedAt)] }
          }
          const canvasId = kind === 'sticky' ? (await mind.canvasNoteLocation(id)).canvasId : undefined
          checkAccount()
          if (kind === 'sticky' && !canvasId) return
          const note = canvasId ? (await items(canvasId)).find(row=>row.nodeId === id && row.canvasId === canvasId)?.node : await mind.getNote(id)
          if (!note || note.deletedAt || note.id !== id) return
          const { titleMarkdown,body } = splitMindTitleBody(note.contentMd)
          const canvas = canvasId ? (await canvases()).find(c=>c.id===canvasId) : undefined
          const todos = body.match(/^\s*[-*] \[[ xX]\]/gm)
          const progress = todos?.length ? t('smartView.checks',{done:todos.filter(x=>/\[x\]/i.test(x)).length,total:todos.length}) : ''
          return { name:mindPreviewText(titleMarkdown) || note.title || t('mindUi.untitled'),
            action: canvasId ? { ...action, canvasId } : action,
            lines:[join(canvas?.title,format(note.updatedAt)),excerpt(body),progress] }
        }
        case 'scheduled-task': {
          if (!schedules) return
          const task = (await once('tasks',()=>schedules.list())).tasks.find(row=>Number(row.id)===id)
          if (!task) return
          const status = task.schedule_status === 'ended' || Date.parse(task.end_at) < Date.now() ? 'schedules.ended' : task.enabled ? 'scheduleUi.cardActive' : 'scheduleUi.cardPaused'
          const plan = task.schedule_kind === 'once' ? format(task.start_at) : task.schedule_kind === 'interval'
            ? t('schedules.everyMinutes',{minutes:task.interval_minutes}) : task.cron ? cronLabel(task.cron) : ''
          const last = format(task.last_run_at), next = format(task.next_run_at)
          return {name:task.name,action,lines:[join(t(status),plan),excerpt(task.payload),
            join(last && t('schedules.previousRun',{time:last}),next && t('smartView.nextRun',{time:next}))]}
        }
        case 'skill': {
          const builtin = /^S\d+$/.test(String(key))
          const skill = builtin ? __BUILTIN_SKILL_CARDS__[String(key)] : (await once('skills',()=>skills.list())).skills.find(row=>row.id===key)
          if (!skill) return
          if ('description_short' in skill) return {name:skill.name, action,
            lines:[join(skill.category,t(skill.enabled ? 'scheduleUi.cardActive':'scheduleUi.cardPaused')),excerpt(skill.description_short),excerpt(skill.description_long)]}
          return {name:skill.name,lines:[t('chatUi.objectCardTypes.skill'),excerpt(skill.description)]}
        }
        case 'file':
        case 'folder': {
          const path = String(key)
          let file: PathFileRef | null
          if (files.resolveLibraryLink) {
            const result = await files.resolveLibraryLink(path)
            if (!result || result.kind !== kind) return
            file = decodeMindFileReference(result.id)
          } else {
            const [,space,...parts] = path.split('/')
            if (space === 'personal') file = {directoryId:'personal',relativePath:parts.join('/')}
            else if (space === 'workspace') {
              const dir = (await once('workspaces',()=>workspaceDirectoriesApi.list())).find(dir=>dir.directoryName===parts[0])
              if (!dir) return
              file = {directoryId:dir.id,relativePath:parts.slice(1).join('/')}
            } else {
              const match = /^\/project\/(?:(\d{4}\/\d{2})\/)?([^/]+ #([1-9]\d*))(?:\/(.*))?$/u.exec(path)
              if (!match) return
              const p = await getProject(Number(match[3]))
              if (!p) return
              const directory = projectFileDirectory(p.name, p.id, p.startDate ?? p.createdAt ?? '').split('/').slice(1).join('/')
              if (directory !== [match[1],match[2]].filter(Boolean).join('/')) return
              file = {directoryId:`project:${p.id}`,relativePath:match[4] ?? ''}
            }
          }
          if (!file) return
          checkAccount()
          const target = await files.reference(file,kind)
          if (target.type !== kind) return
          const parent = file.relativePath.split('/').slice(0,-1).join('/')
          const entries = (folder: string) => once(JSON.stringify([file.directoryId,folder]),()=>files.entries(file.directoryId,folder))
          const children = kind === 'folder' ? await entries(file.relativePath).catch(()=>undefined) : undefined
          const entry = kind === 'file' ? (await entries(parent).catch(()=>undefined))?.find(e=>e.relativePath===file.relativePath) : undefined
          const name = target.label || path.split('/').at(-1)!
          return { name,lines:[],file:{name,referenceId:target.id,kind:kind==='file'?'library_file':'library_folder',size_bytes:entry?.size,folderCount:children?.length} }
        }
      }
    }))
  }
}
