import type { SqlDataRuntime } from '../../data/runtime.js'
import { createKyselyCalendarReadPort } from '../../calendar/read-store.js'
import { createSqlMindNoteReader } from '../../mind/note-read.js'
import { createSqlMindCanvasReader } from '../../mind/canvas-read.js'
import { createKyselyScheduledTaskRagReader } from '../../tasks/task-list.js'
import { createCalendarRagSource } from '@gugu/agent/rag/calendar-source'
import { createCanvasRagSource } from '@gugu/agent/rag/canvas-source'
import { createNoteRagSource } from '@gugu/agent/rag/note-source'
import { createProjectRagSource } from '@gugu/agent/rag/project-source'
import { createScheduledTaskRagSource } from '@gugu/agent/rag/scheduled-task-source'
import { createSessionRagSource } from './session-index-source.js'

/** 数据库中的领域资料使用同一组读取器。知识文件与记忆范围由宿主按当前授权注入。 */
export function createHostRagSources(core: SqlDataRuntime) {
  return {
    project: createProjectRagSource(core),
    calendar: createCalendarRagSource(createKyselyCalendarReadPort(core.db, core.backend)),
    note: createNoteRagSource(createSqlMindNoteReader(core.db, core.backend)),
    scheduled_task: createScheduledTaskRagSource(createKyselyScheduledTaskRagReader(core.db, core.backend)),
    conversation: createSessionRagSource(core.db, core.backend),
    canvas: createCanvasRagSource(createSqlMindCanvasReader(core.db, core.backend)),
  }
}
