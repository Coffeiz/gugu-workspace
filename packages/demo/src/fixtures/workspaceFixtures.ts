import { previewText } from '../i18n'
import { reactive, type InjectionKey } from 'vue'
import type { MindCanvasItem, MindNote, MindRelation } from '@/services/api'
import type { RelationAnchorSides } from '@/composables/mind/useMindCanvas'
import { BRAND_PROJECT_DEADLINE, BRAND_PROJECT_ID } from './projectFixtures'

const timestamp = '2026-12-03T02:00:00.000Z'
const clone = value => structuredClone(value)
export async function readOnly(): Promise<never> {
  throw new Error(previewText('error.readOnly'))
}

export const demoReferences = () => [
  { type: 'project', id: BRAND_PROJECT_ID, label: previewText('project.brand'), section: 'projects' },
  { type: 'event', id: 2, label: previewText('event.review'), section: 'calendar' },
  { type: 'canvas_note', id: 102, label: previewText('canvas.title'), section: 'canvases' },
  { type: 'scheduled_task', id: 2, label: previewText('schedule.week'), section: 'schedules' },
]

function buildNotes() {
  const [projectRef, eventRef, canvasRef, scheduleRef] = demoReferences()
  const mention = (ref: typeof projectRef) => `[[${ref.type}:${ref.id}|${ref.label}]]`
  const refs = {
    project: mention(projectRef), event: mention(eventRef), canvas: mention(canvasRef), schedule: mention(scheduleRef),
  }
  return [
    ['brand', 'project:lavender', '2026-12-03T02:00:00.000Z'],
    ['feedback', 'project:sage', '2026-12-02T07:20:00.000Z'],
    ['review', 'project:amber', '2026-12-01T06:15:00.000Z'],
    ['week', 'project:sky', '2026-11-30T09:00:00.000Z'],
    ['references', 'project:rose', '2026-11-28T03:30:00.000Z'],
  ].map(([key, color, capturedAt], index) => ({
    id: index + 1, kind: 'note' as const, title: previewText(`note.${key}`),
    contentMd: previewText(`note.${key}Body`, refs), color, capturedAt,
    createdAt: capturedAt, updatedAt: capturedAt, version: 1,
  }))
}
const treeAnchor = { srcSide: 'right', dstSide: 'left' } as const
const treeEdges = [[101, 102], [101, 103], [102, 104], [102, 105], [103, 106], [103, 107]]
const anchors = Object.fromEntries(treeEdges.map((_, index) => [index + 1, treeAnchor])) satisfies Record<string, RelationAnchorSides>

const buildCanvas = () => ({
  id: 1, title: previewText('canvas.title'), projectId: null,
  data: { relationAnchors: anchors },
  createdAt: timestamp, updatedAt: timestamp,
})

function fileSnapshot(filename: string): MindNote['refSnapshot'] {
  const path = JSON.stringify({ directoryId: `project:${BRAND_PROJECT_ID}`, relativePath: filename, identity: '1.0.1' })
  const bytes = new TextEncoder().encode(path)
  return { fileReferenceId: 'path-' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
}

function buildCanvasItems(mobile = false): MindCanvasItem[] {
  const review = { date: '2026-12-04', time: '15:00', endTime: '16:00', description: previewText('event.reviewBody') }
  const nodes: Array<{
    id: number; column: number; y: number; title: string; body?: string; color?: string
    refType?: MindNote['refType']; refId?: number; refSnapshot?: MindNote['refSnapshot']
  }> = [
    { id: 101, column: 0, y: 203, title: previewText('project.brand'), refType: 'project', refId: BRAND_PROJECT_ID },
    { id: 102, column: 1, y: 66, title: previewText('canvas.direction'), body: previewText('canvas.directionBody'), color: 'project:lavender' },
    { id: 103, column: 1, y: 330, title: previewText('canvas.materials'), body: previewText('canvas.materialsBody'), color: 'project:sage' },
    { id: 104, column: 2, y: 0, title: previewText('canvas.client'), body: previewText('canvas.clientBody'), color: 'project:amber' },
    { id: 105, column: 2, y: 128, title: previewText('file.brief'), refType: 'file', refSnapshot: fileSnapshot(previewText('file.brief')) },
    { id: 106, column: 2, y: 276, title: previewText('file.meeting'), refType: 'file', refSnapshot: fileSnapshot(previewText('file.meeting')) },
    { id: 107, column: 2, y: 424, title: previewText('event.review'), refType: 'event', refId: 2,
      refSnapshot: review },
  ]
  return nodes.map(({ id, column, y, title, body, color, refType, refId, refSnapshot }, index) => ({
    id, canvasId: 1, nodeId: id,
    // 完整的活动引用让画布直接显示样例，不再读取用户日历。
    refData: refType === 'event' ? review : undefined,
    node: {
      id, title, kind: refType ? 'ref' : 'canvas_note',
      contentMd: body ? `# ${title}\n\n${body}` : '', color: color ?? null, refType, refId, refSnapshot,
      version: 1, capturedAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
    },
    x: column * (mobile ? 224 : 286), y,
    w: refType === 'file' ? 156 : mobile ? 188 : 226,
    h: refType === 'project' ? 100 : 112, z: index + 1,
    collapsed: false, data: {}, createdAt: timestamp, updatedAt: timestamp,
  }))
}

const relations: MindRelation[] = treeEdges.map(([srcNodeId, dstNodeId], index) => ({
  id: index + 1, canvasId: 1, srcNodeId, dstNodeId,
  relType: 'related', origin: 'user', status: 'confirmed', createdAt: timestamp, updatedAt: timestamp,
}))

export const mobileCanvasPreview = () => ({ items: buildCanvasItems(true), relations, anchors })

export const mindAccess = {
  listNotes: async (limit?: number, offset = 0) => buildNotes().slice(offset, limit === undefined ? undefined : offset + limit),
  getNote: async id => buildNotes().find(note => note.id === id),
  refSuggest: async () => [],
  listCanvases: async () => [buildCanvas()],
  listCanvasItems: async id => id === 1 ? buildCanvasItems() : [],
  listCanvasRelations: async id => clone(id === 1 ? relations : []),
  createNote: readOnly, updateNote: readOnly, deleteNote: readOnly, canvasNoteLocation: readOnly,
  createCanvas: readOnly, updateCanvas: readOnly, deleteCanvas: readOnly,
  addCanvasItem: readOnly, addFileReferenceToCanvas: readOnly, createCanvasNote: readOnly,
  updateCanvasNote: readOnly, updateCanvasItem: readOnly, bringCanvasItemToFront: readOnly,
  removeCanvasItem: readOnly, createRelation: readOnly, deleteRelation: readOnly, createRefNode: readOnly,
}

export const scheduleAccess = {
  storesSchedulesLocally: true,
  create: readOnly, update: readOnly, delete: readOnly, run: readOnly,
  list: async () => ({
    tasks: [
      { id: 1, name: previewText('schedule.today'), cron: '0 9 * * *', execution_mode: 'instruction', enabled: true, channels: [], payload: previewText('schedule.todayBody') },
      { id: 2, name: previewText('schedule.week'), cron: '0 17 * * 5', execution_mode: 'instruction', enabled: true, channels: [], payload: previewText('schedule.weekBody') },
      { id: 3, name: previewText('schedule.month'), cron: '0 10 1 * *', execution_mode: 'reminder', enabled: false, channels: [], payload: previewText('schedule.monthBody') },
    ],
  }),
}

export interface CalendarEventFixture {
  id: number
  title: string
  time: string
  endTime: string
  description: string
  date: string
  version: number
}

function offsetDate(offset: number) {
  const day = new Date()
  day.setDate(day.getDate() + offset)
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-')
}

const CALENDAR_SEED: Array<[string, string, string, number]> = [
  ['event.morning', '09:30', '10:00', 0],
  ['event.review', '15:00', '16:00', 1],
  ['note.week', '16:30', '17:00', 2],
]

/** 日历夹具：每个挂载点一份，首屏演示新增的日程不会串到下面的局部特写里。 */
export interface CalendarFixture {
  events: CalendarEventFixture[]
  /** 演示用：新增一条日程，真实日历界面会跟着多出一张事件片。 */
  add: (event: Omit<CalendarEventFixture, 'id' | 'version' | 'description'> & { description?: string }) => CalendarEventFixture
  /** 演示收尾：把新增的那条撤掉。 */
  remove: (id: number) => void
}

export const calendarEventsKey: InjectionKey<CalendarEventFixture[]> = Symbol('site-calendar-events')

export function createCalendarFixture(): CalendarFixture {
  const events = reactive<CalendarEventFixture[]>(CALENDAR_SEED.map(([title, time, endTime, offset], index) => ({
    id: index + 1, title: previewText(title), time, endTime, date: offsetDate(offset), description: '', version: 1,
  })))
  return {
    events,
    add(event) {
      const id = events.reduce((max, item) => Math.max(max, item.id), 0) + 1
      const created = { id, description: '', version: 1, ...event }
      events.push(created)
      return created
    },
    remove(id) {
      const index = events.findIndex(item => item.id === id)
      if (index >= 0) events.splice(index, 1)
    },
  }
}

/** 没有注入时的兜底：模块级一份，行为与注入的一致。 */
export const calendarEvents = createCalendarFixture().events

/**
 * 评审留在当月，避开项目原截止日，让日历和看板都能显示变化。
 */
export function demoEventDate() {
  const today = new Date()
  const left = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate()
  const offset = Math.min(4, left)
  const date = offsetDate(offset)
  return date === BRAND_PROJECT_DEADLINE ? offsetDate(offset + 1) : date
}
