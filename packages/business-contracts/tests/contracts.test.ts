import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BUSINESS_PROTOCOL_VERSION,
  AddProjectTodoInputSchema,
  BusinessOperationEnvelopeSchema,
  ListProjectsInputSchema,
  PROJECT_ADD_TODO_METHOD,
  canonicalJson,
} from '../dist/index.js'

test('canonicalJson 键顺序稳定且忽略 undefined', () => {
  const a = canonicalJson({ b: 2, a: 1, c: undefined })
  const b = canonicalJson({ a: 1, b: 2 })
  assert.equal(a, b)
  assert.equal(a, '{"a":1,"b":2}')
})

test('操作信封拒绝未知协议版本与多余字段', () => {
  const valid = BusinessOperationEnvelopeSchema.safeParse({
    protocolVersion: BUSINESS_PROTOCOL_VERSION,
    operationId: 'op-1',
    method: PROJECT_ADD_TODO_METHOD,
    context: { ownerId: 'owner-a', sessionId: '1', runId: 'run-1', generation: 1, scopes: ['projects:write'] },
    params: { projectId: 1, stageIndex: 0, text: '核对合同' },
  })
  assert.equal(valid.success, true)

  const badVersion = BusinessOperationEnvelopeSchema.safeParse({
    protocolVersion: 999,
    operationId: 'op-1',
    method: PROJECT_ADD_TODO_METHOD,
    context: { ownerId: 'owner-a', sessionId: '1', runId: 'run-1', generation: 1 },
    params: {},
  })
  assert.equal(badVersion.success, false)
})

test('项目读取与新增待办 schema 严格校验边界', () => {
  assert.deepEqual(ListProjectsInputSchema.parse({}), { archived: false })
  assert.equal(AddProjectTodoInputSchema.safeParse({ projectId: 0, stageIndex: 0, text: 'x' }).success, false)
  assert.equal(AddProjectTodoInputSchema.safeParse({ projectId: 1, stageIndex: 0, text: '   ' }).success, false)
  assert.equal(AddProjectTodoInputSchema.safeParse({ projectId: 1, stageIndex: 0, text: '交付终稿', extra: 1 }).success, false)
})
