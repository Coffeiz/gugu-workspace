import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PROJECT_ADD_TODO_METHOD,
  canonicalJson,
  type BusinessExecutionContext,
  type ProjectBusinessPort,
} from '@gugu/business-contracts'
import { createAgentRuntime } from '../dist/index.js'

function makeInMemoryProjectPort(): ProjectBusinessPort & { todos: Map<string, string[]>; setMinGeneration(gen: number): void } {
  const projects = [
    { id: 1, ownerId: 'owner-a', name: '插画交付', status: 'active' as const, color: 'blue', deadline: null, startDate: null, version: 1, stagesDone: 0, stagesTotal: 2 },
    { id: 2, ownerId: 'owner-b', name: '他人项目', status: 'active' as const, color: 'green', deadline: null, startDate: null, version: 1, stagesDone: 0, stagesTotal: 1 },
  ]
  const todos = new Map<string, string[]>()
  const receipts = new Map<string, { method: string; fingerprint: string; value: { projectId: number; stageIndex: number; todoId: string; text: string; projectVersion: number } }>()
  let minGeneration = 1

  return {
    todos,
    setMinGeneration(gen: number) {
      minGeneration = gen
    },
    async listProjects(context, input) {
      const items = projects
        .filter(p => p.ownerId === context.ownerId && (!input.status || p.status === input.status))
        .map(({ ownerId: _ignored, ...rest }) => rest)
      return { ok: true, replayed: false, value: { projects: items } }
    },
    async addProjectTodo(context, input, options) {
      if (context.generation < minGeneration) {
        return { ok: false, error: { code: 'stale_generation', message: '旧代次请求已拒绝', retryable: false } }
      }
      const receiptKey = `${context.ownerId}:${options.operationId}`
      const fingerprint = canonicalJson({ projectId: input.projectId, stageIndex: input.stageIndex, text: input.text })
      const existing = receipts.get(receiptKey)
      if (existing) {
        if (existing.method !== PROJECT_ADD_TODO_METHOD || existing.fingerprint !== fingerprint) {
          return { ok: false, error: { code: 'conflict', message: '操作 ID 冲突：请求参数与原记录不一致', retryable: false } }
        }
        return { ok: true, replayed: true, value: existing.value, receiptId: options.operationId }
      }
      const project = projects.find(p => p.id === input.projectId && p.ownerId === context.ownerId)
      if (!project) {
        return { ok: false, error: { code: 'not_found', message: '项目不存在或不属于当前账号', retryable: false } }
      }
      if (input.expectedVersion !== undefined && project.version !== input.expectedVersion) {
        return { ok: false, error: { code: 'conflict', message: '项目版本已变更', retryable: false } }
      }
      project.version += 1
      const list = todos.get(`${project.id}:${input.stageIndex}`) ?? []
      const todoId = `todo-${list.length + 1}`
      list.push(input.text)
      todos.set(`${project.id}:${input.stageIndex}`, list)
      const value = {
        projectId: project.id,
        stageIndex: input.stageIndex,
        todoId,
        text: input.text,
        projectVersion: project.version,
      }
      receipts.set(receiptKey, { method: PROJECT_ADD_TODO_METHOD, fingerprint, value })
      return { ok: true, replayed: false, value, receiptId: options.operationId }
    },
  }
}

test('项目读写垂直切片：owner 隔离、幂等重放、参数冲突与旧代次拒绝', async () => {
  const port = makeInMemoryProjectPort()
  const runtime = createAgentRuntime({ projects: port })
  const listTool = runtime.tools.get('list_projects')!
  const addTodoTool = runtime.tools.get('add_project_todo')!

  const ctxA: BusinessExecutionContext = { ownerId: 'owner-a', sessionId: '1', runId: 'run-a', generation: 2, scopes: ['projects:read', 'projects:write'] }

  // 1. owner-a 只能看到自己的项目
  const listed = await listTool.execute(ctxA, {}, { operationId: 'op-list' })
  assert.equal(listed.ok, true)
  if (listed.ok) {
    assert.deepEqual((listed.value as { projects: Array<{ id: number }> }).projects.map(p => p.id), [1])
  }

  // 2. 禁止写入他人项目
  const crossOwner = await addTodoTool.execute(ctxA, { projectId: 2, stageIndex: 0, text: '越权待办' }, { operationId: 'op-cross' })
  assert.equal(crossOwner.ok, false)
  if (!crossOwner.ok) assert.equal(crossOwner.error.code, 'not_found')

  // 3. 首次写入成功
  const first = await addTodoTool.execute(ctxA, { projectId: 1, stageIndex: 0, text: '确认线稿' }, { operationId: 'op-todo-1' })
  assert.equal(first.ok, true)
  if (first.ok) assert.equal(first.replayed, false)
  assert.deepEqual(port.todos.get('1:0'), ['确认线稿'])

  // 4. 相同 operationId + 相同参数重放返回原收据且只写入一条
  const replay = await addTodoTool.execute(ctxA, { projectId: 1, stageIndex: 0, text: '确认线稿' }, { operationId: 'op-todo-1' })
  assert.equal(replay.ok, true)
  if (replay.ok) assert.equal(replay.replayed, true)
  assert.deepEqual(port.todos.get('1:0'), ['确认线稿'])

  // 5. 相同 operationId + 不同参数被拒绝冲突
  const conflict = await addTodoTool.execute(ctxA, { projectId: 1, stageIndex: 0, text: '篡改内容' }, { operationId: 'op-todo-1' })
  assert.equal(conflict.ok, false)
  if (!conflict.ok) assert.equal(conflict.error.code, 'conflict')

  // 6. 旧代次被拒绝
  port.setMinGeneration(3)
  const stale = await addTodoTool.execute(ctxA, { projectId: 1, stageIndex: 0, text: '迟到写入' }, { operationId: 'op-todo-2' })
  assert.equal(stale.ok, false)
  if (!stale.ok) assert.equal(stale.error.code, 'stale_generation')
})
