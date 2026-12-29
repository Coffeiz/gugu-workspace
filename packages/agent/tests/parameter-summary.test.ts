import assert from 'node:assert/strict'
import test from 'node:test'
import { searchGrantedTools } from '../dist/tools/meta/tools.js'
import { parseExternalOperation } from '../dist/tools/meta/external.js'
import { invalidInputResult } from '../dist/tools/input-errors.js'
import { normalizeToolInput } from '../dist/tools/normalize-input.js'
import { formatToolResults, projectToolResult } from '../dist/providers/tool-result-format.js'

const status = { type: 'string', enum: ['pending', 'active', 'done'] }
const parameters = { type: 'object', properties: { status, limit: { type: 'integer', minimum: 1, maximum: 50 } },
  required: ['limit'], additionalProperties: false }
const tool = { name: 'list_projects', schema: { type: 'function', function: { name: 'list_projects', description: '查询', parameters } } }

test('按名和唯一命中返回完整原生定义，多项即使截断也只给候选', () => {
  const inputSchema = { ...parameters, oneOf: [{ required: ['status'] }, { required: ['limit'] }],
    'x-extra': { default: null, values: ['01', false, 0] } }
  const catalog = [{ name: tool.name, description: '查询', inputSchema }]
  const exact = { names: [tool.name] }
  for (const input of [exact, { query: '查询' }, exact]) {
    const result = searchGrantedTools(catalog, input)
    const projected = JSON.parse(projectToolResult('search_tools', result).text)
    assert.deepEqual(projected.results, [{ name: tool.name, description: '查询', parameters: inputSchema }])
    assert.deepEqual(result.results[0]?.schema?.function, projected.results[0])
    const wire = result.results[0]?.schema?.function
    assert.ok(wire && typeof wire === 'object' && !Array.isArray(wire))
    assert.notEqual(wire.parameters, inputSchema)
  }
  const choices = searchGrantedTools([...catalog, { ...catalog[0]!, name: 'get_project' }], { query: '查询', limit: 1 })
  assert.deepEqual(choices.results, [{ name: tool.name, description: '查询' }])
  assert.deepEqual(searchGrantedTools([], exact), { results: [], rejected: [tool.name] })
})

test('只去重同轮完全相同的事件，重复查询、历史事件与更新后的约束保留', () => {
  const content = JSON.stringify({ results: [tool] })
  const result = { role: 'tool' as const, name: 'search_tools', content }
  const event = { role: 'user' as const, content: [{ type: 'tool-schema', tool_name: tool.name, schema: tool.schema }] }
  const updated = structuredClone(event)
  updated.content[0]!.schema.function.parameters.properties.limit.maximum = 7
  const projected = formatToolResults([event, result, event, updated, result])
  assert.deepEqual(projected[0], event)
  assert.deepEqual(projected[3], updated)
  assert.equal(JSON.stringify(projected[2]).includes('maximum'), false)
  for (const i of [1, 4]) assert.deepEqual(JSON.parse(String(projected[i]?.content)).results, [tool.schema.function])
})

test('非标准声明和协议扩展保持原样，错误回执继续使用纠错格式', () => {
  const results = [
    { name: 'native', schema: { name: 'native', input_schema: parameters } },
    { ...tool, schema: { ...tool.schema, extension: { revision: 0, enabled: false } } },
    { ...tool, parameters: [{ name: '历史说明' }] },
  ]
  assert.deepEqual(JSON.parse(projectToolResult('search_tools', { results }).text), { results })
  const error = projectToolResult('search_tools', { error: 'tool_input_invalid', next_action: '核对参数' })
  assert.equal(error.isError, true)
  assert.match(error.text, /\[next_action\]核对参数/u)
})

test('仅对明确允许的查询单选做无歧义适配，拒绝扩大筛选、跨权限与写入转换', () => {
  assert.deepEqual(parseExternalOperation('get_project', { project_id: '76' }), { project_id: 76 })
  assert.throws(() => parseExternalOperation('get_project', { project_id: ['76', '77'] }))
  assert.throws(() => parseExternalOperation('get_project', { project_id: '9007199254740992' }))
  for (const value of ['ACTIVE', ['active'], ['ACTIVE']]) {
    assert.deepEqual(normalizeToolInput(tool, { status: value }), { status: 'active' })
    assert.deepEqual(parseExternalOperation(tool.name, { status: value }), { status: 'active' })
  }
  for (const value of [['active','done'], [], ['unknown'], 'all']) {
    assert.throws(() => parseExternalOperation(tool.name, { status: value }))
    assert.deepEqual(normalizeToolInput(tool, { status: value }), { status: value })
  }
  for (const name of ['agent_set','update_project','delete_project','mcp_demo_list'])
    assert.deepEqual(normalizeToolInput({ ...tool, name }, { status: ['ACTIVE'] }), { status: ['ACTIVE'] })
  assert.throws(() => parseExternalOperation(tool.name, { status: ['active'], owner_id: 'other' }))
})

test('纠错只报告公开路径、预期类型、实际类型和允许值', () => {
  const result = invalidInputResult(tool, { status: ['不可回显'], limit: 1 })
  assert.equal(result.executed, false)
  assert.ok(!JSON.stringify(result).includes('不可回显'))
  assert.deepEqual(result.value.issues, [{ path: 'status', rule: 'type', message: '字段类型应为 string',
    expected: 'string', received: 'array', allowed: status.enum }])
  assert.match(String(result.value.next_action), /分别查询/u)
})
