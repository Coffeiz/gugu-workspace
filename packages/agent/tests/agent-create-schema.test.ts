import assert from 'node:assert/strict'
import test from 'node:test'
import {
  collaborationDirectory,
  collaborationInputError,
  externalAgentTools,
  resolveAgentAction,
} from '../dist/tools/agents/directory.js'

const builtinInternal = [
  { name: 'agent_list', schema: {} },
  { name: 'agent_read', schema: {} },
  { name: 'agent_send', schema: {} },
  { name: 'agent_set', schema: { collaborationControl: true } },
  { name: 'agent_wait', schema: {} },
  { name: 'agent_message', schema: {} },
  { name: 'agent_inspect', schema: {} },
]

test('BUILTIN agent_create Schema 为扁平 3 分支 anyOf，顶层不含 properties 与虚假 type', () => {
  const tool = collaborationDirectory(builtinInternal).tools.find(t => t.name === 'agent_create')
  assert.ok(tool)
  const p = (tool.schema.function as { parameters: Record<string, unknown> }).parameters
  assert.equal(p.type, 'object')
  assert.equal(Object.hasOwn(p, 'properties'), false)
  const branches = p.anyOf as Array<Record<string, unknown>>
  assert.equal(Array.isArray(branches), true)
  assert.equal(branches.length, 3)
  for (const branch of branches) {
    assert.equal(Object.hasOwn(branch, 'anyOf'), false)
    assert.equal(branch.additionalProperties, false)
  }
  const typeConsts = branches.map(b => ((b.properties as Record<string, { const?: string }>).type?.const))
  assert.deepEqual(typeConsts, ['subagent', 'session', 'session'])
})

test('EXTERNAL agent_create Schema 为扁平 2 分支 anyOf，顶层不含 properties', () => {
  const tool = externalAgentTools(false).find(t => t.name === 'agent_create')
  assert.ok(tool)
  const p = (tool.schema.function as { parameters: Record<string, unknown> }).parameters
  assert.equal(p.type, 'object')
  assert.equal(Object.hasOwn(p, 'properties'), false)
  const branches = p.anyOf as Array<Record<string, unknown>>
  assert.equal(Array.isArray(branches), true)
  assert.equal(branches.length, 2)
  for (const branch of branches) {
    assert.equal(Object.hasOwn(branch, 'anyOf'), false)
    assert.equal(branch.additionalProperties, false)
  }
})

test('agent_create 混用 driver/title 与 items 时返回 usage_hint 和 example', () => {
  const { grants } = collaborationDirectory(builtinInternal)
  for (const bad of [
    { driver: 'codex', items: [{ title: '甲' }], type: 'session' },
    { items: [{ title: '甲' }], title: '总标题', type: 'session' },
  ]) {
    assert.equal(resolveAgentAction('agent_create', bad, grants, false), null)
    const err = collaborationInputError({ id: 'call-1', name: 'agent_create', input: bad }, grants)
    assert.ok(err)
    assert.match(String(err.value.usage_hint), /不能与 items 同时使用/)
    assert.ok(err.value.example && typeof err.value.example === 'object')
  }
})

test('agent_create 三种合法形态均通过运行时校验', () => {
  const { grants } = collaborationDirectory(builtinInternal)
  assert.equal(resolveAgentAction('agent_create', { type: 'session', driver: 'codex', title: '单条', task: '执行' }, grants, false)?.action, 'createSession')
  assert.equal(resolveAgentAction('agent_create', { type: 'session', items: [{ driver: 'codex', title: '批1', task: '执行1' }] }, grants, false)?.action, 'createSession')
  assert.equal(resolveAgentAction('agent_create', { type: 'subagent', agent_id: 'builtin:searcher', task: '查资料' }, grants, false)?.action, 'createSubagent')
})
