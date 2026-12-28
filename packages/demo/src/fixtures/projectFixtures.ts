import { previewText } from '../i18n'

export const BRAND_PROJECT_ID = 3
export const BRAND_PROJECT_DEADLINE = '2026-12-08'

const samples = [
  ['project.book', 'client.publisher', 'pending', '#a66e73', '2026-12-16', '2026-12-18', 0],
  ['project.podcast', 'client.radio', 'pending', '#65789a', '2026-12-21', '2026-12-22', 0],
  ['project.brand', 'client.cafe', 'active', '#7b7fb2', '2026-12-01', BRAND_PROJECT_DEADLINE, 2],
  ['project.website', 'client.personal', 'active', '#718a7e', '2026-12-03', '2026-12-10', 1],
  ['project.course', 'client.personal', 'done', '#a1896a', '2026-11-30', '2026-12-02', 3],
  ['project.column', 'client.publisher', 'pending', '#a66e73', '2026-12-24', '2026-12-28', 0],
  ['project.poster', 'client.radio', 'pending', '#718a7e', '2026-12-29', '2026-12-30', 0],
  ['project.manual', 'client.lin', 'active', '#65789a', '2026-11-27', '2026-12-05', 2],
  ['project.portfolio', 'client.personal', 'active', '#a1896a', '2026-12-02', '2026-12-14', 1],
  ['project.report', 'client.cafe', 'done', '#718a7e', '2026-11-25', '2026-11-30', 3],
  ['project.proof', 'client.publisher', 'done', '#7b7fb2', '2026-11-23', '2026-11-26', 3],
  ['project.rights', 'client.personal', 'done', '#65789a', '2026-11-18', '2026-11-20', 3],
] as const
const buildProjects = () => samples.map(([name, client, status, color, startDate, deadline, completed], index) => ({
  id: index + 1, name: previewText(name), client: previewText(client), status, color, startDate, deadline,
  // 看板列内按「优先级 → 截止日 → id」排序，演示项目保持在首屏视口内。
  priority: index === 2 || index === 0 ? 'high' : 'normal',
  doneAt: status === 'done' ? deadline : null,
  archived: false,
  version: 0,
  currentStage: ['plan', 'draft', 'review'][Math.min(completed, 2)],
  stages: ['plan', 'draft', 'review'].map((key, step) => ({
    key,
    label: previewText('stage.' + key),
    todos: [{ id: String(step), text: previewText('stage.' + key), done: step < completed }],
  })),
}))

function readOnly() {
  throw new Error(previewText('error.readOnly'))
}

export interface ProjectFixture {
  /** 注入上游 store 的项目接口。 */
  access: {
    storesProjectsLocally: boolean
    projectFilesEnabled: boolean
    list(archived?: boolean, deleted?: boolean): Promise<unknown[]>
    fileCounts(): Promise<unknown[]>
    get(id: number): Promise<unknown>
    create(...args: never[]): Promise<unknown>
    update(id: number, data: Record<string, unknown>): Promise<unknown>
    delete(...args: never[]): Promise<unknown>
    restore(...args: never[]): Promise<unknown>
  }
  /** 演示循环收尾：把某个示例项目还原成初始状态。 */
  restore(id: number): void
  /** 初始状态的项目副本，演示还原时直接覆盖 store 里的那份。 */
  original(id: number): Record<string, unknown> | undefined
}

/**
 * 每个挂载点一份独立夹具。演示会真实地改项目（拖拽走运行时的 move、指令走工具调用），
 * 共用一份数据的话，首屏演示改过的项目会出现在下面还没挂载的看板里。
 */
export function createProjectFixture(): ProjectFixture {
  const local = buildProjects()
  const originals = new Map(local.map(project => [project.id, structuredClone(project)]))

  /** 把上游 store 发来的更新落到本地夹具上，返回更新后的项目（wire 结构）。 */
  const applyUpdate = (id: number, data: Record<string, unknown>) => {
    const project = local.find(item => item.id === id)
    if (!project) throw new Error(previewText('error.projectMissing', { id }))
    Object.assign(project, data)
    project.version += 1
    return project
  }

  return {
    access: {
      storesProjectsLocally: true,
      // 项目编辑卡要带右栏文件区：ProjectModal 靠这个开关决定渲不渲染 ProjectDiskFiles。
      projectFilesEnabled: true,
      list: async (archived, deleted) => archived || deleted ? [] : structuredClone(local),
      fileCounts: async () => [],
      get: async id => structuredClone(local.find(project => project.id === id)),
      create: readOnly,
      // 演示要真的改数据：拖拽与指令都走 store 的更新链路，这里只把更新落到本地夹具，不连后端。
      update: async (id, data) => structuredClone(applyUpdate(id, data)),
      delete: readOnly,
      restore: readOnly,
    },
    restore(id) {
      const original = originals.get(id)
      const index = local.findIndex(item => item.id === id)
      if (original && index >= 0) local[index] = structuredClone(original)
    },
    original(id) {
      const original = originals.get(id)
      return original ? structuredClone(original) : undefined
    },
  }
}
