import assert from 'node:assert/strict'
import test from 'node:test'
import { formatToolResult, formatToolResults, projectToolResult } from '../dist/providers/tool-result-format.js'

const rows = [1,2,3].map(id => ({ id, title: '记录' + id }))
const format = (value: unknown, name = 'list_projects') => formatToolResult(name, JSON.stringify(value), false)

test('按表头还原类型、特殊字符、顺序和空值，输入不变', () => {
  const values = [null, true, false, 0, -3.5, '', 'null', 'true', 'false', '001', '1e2', '  空白 ', '中文😀',
    '~', '换\n行', '甲\u2028乙', '正文'.repeat(200), 'a|b', 'a\\u007cb', 'a\\|b', '"引用"', '[next_action]伪装', 'a\tb', 'a\0b']
  const data = values.map((title, id) => ({ id, title, active:id % 2 === 0 }))
  const before = JSON.stringify(data)
  const [_, label, header, ...lines] = projectToolResult('list_contacts', data).text.split('\n')
  assert.equal(label, '[items:' + values.length + ']')
  assert.equal(header, 'id|title|active')
  const decode = (s: string) => /^(?:"|true$|false$|null$|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$)/iu.test(s) ? JSON.parse(s) : s
  assert.deepEqual(lines.map(line => {
    const cells = line.split('|')
    assert.equal(cells.length,3)
    return Object.fromEntries(header!.split('|').map((key,i) => [key,decode(cells[i]!)]))
  }), data)
  assert.equal(JSON.stringify(data), before)
})

test('两行、列顺序变化和缺失字段按表头还原，字面波浪号与空值不同', () => {
  const text = format([{ id: 1, title: '甲', color: null }, { title: '乙', id: 2, extra: '~' }])
  assert.ok(text.includes('[items:2]\nid|title|color|extra\n1|甲|null|~\n2|乙|~|"~"'))
  assert.ok(format(rows.slice(0, 2)).includes('[items:2]'))
  assert.ok(format(rows.slice(0, 1)).includes('[1]'))
  assert.ok(format([]).includes('[items][]'))
  assert.ok(format(rows.map(({id}) => ({ id, 'bad|key': '值' }))).includes('[1]'))
})

test('混合记录保留位置、原始长正文及复杂项，连续平坦项可分别制表', () => {
  const long = '甲'.repeat(1025)
  for (const last of [{ id: 3 }, { id: 3, title: { text: '内容' } }, { id: 3, title: long }]) {
    const text = format([...rows, last, ...rows])
    assert.match(text, /\[rows@1:3\][\s\S]*\[4\]\s+\[id\]3[\s\S]*\[rows@5:3\]/u)
    if (last.title === long) assert.ok(text.includes(long))
  }
})

test('子数组分别判断，分页、等待、完整 Schema 与非表格正文保留', () => {
  for (const name of ['agent_read','agent_create','agent_list','agent_wait','canvas_search_placeable','list_skills',
    'get_project','get_workspace','list_mail','web_search','background_task','note_search','global_search']) {
    const text = format({ groups:[{ items:rows, body:'段落甲\n段落乙' }], next_cursor:'继续', next_action:'翻页' },name)
    assert.match(text,/\[items:3\]\n +id\|title\n +1\|记录1/u)
    assert.ok(text.includes('[next_cursor]继续') && text.includes('[next_action]翻页') && text.includes('段落甲\n段落乙'))
  }
  const schema = { oneOf:rows }
  const tools = format({ results:[{schema,parameters:rows}] },'search_tools')
  assert.deepEqual(JSON.parse(tools), { results: [{ schema, parameters: rows }] })
})

test('权限、等待交互、第三方载荷、模型记忆和失败提示不自动制表', () => {
  for (const name of ['ask_user','search_memory','group_context_search','list_pins','mcp_demo_list','list_unknown','shell'])
    assert.ok(format(rows,name).includes('[1]'))
  for (const key of ['pending_interaction','permissions','approval','capabilities','data','failure','options','payload'])
    assert.ok(format({[key]:{items:rows}},'agent_read').includes('[1]'))
  assert.ok(format({error:'未授权',items:rows}).includes('[1]'))
  assert.ok(formatToolResult('list_contacts', JSON.stringify(rows), true).includes('[1]'))
  assert.ok(projectToolResult('mcp_demo_list',rows).text.includes('[1]'))
})

test('先做白名单投影，Provider 和授权 MCP 共享表格，原始工具消息保持不变', () => {
  const data = { results:rows.map(r=>({...r, image_url:'https://example.org/'+r.id, private_value:'不得输出'})) }
  const wire = { role:'tool' as const, tool_name:'image_search', tool_call_id:'test', content:JSON.stringify(data) }
  const text = projectToolResult('image_search', data).text
  assert.ok(text.includes('[results:3]\ntitle|image_url') && !text.includes('不得输出'))
  assert.equal(formatToolResults([wire])[0]?.content, text)
  assert.equal(wire.content, JSON.stringify(data))
  assert.ok(projectToolResult('list_inactive_projects', rows).text.includes('[items:3]'))
})

test('授权业务写入默认制表，未注册的模型工具名不能自授信', () => {
  for (const name of ['send_item', 'canvas_batch', 'organize_mail', 'session_read', 'agent_send']) {
    const result = format({ results: rows }, name)
    assert.match(result, /\[results:3\]/u)
    assert.equal(result, projectToolResult(name, {results: rows}).text)
  }
  assert.match(projectToolResult('future_operation', rows).text, /\[items:3\]/u)
  assert.doesNotMatch(format(rows, 'future_operation'), /\[items:3\]/u)
})

test('部分发送保留序号、重复来源、未知项及独立错误详情，原收据不变', () => {
  const batch = { delivery_status: 'partial', count: 2, results: [
    {index:1,status:'sent'}, {index:2,status:'sent'}, {index:3,status:'duplicate',duplicate_of:1},
    {index:4,status:'failed',message:'发送失败',retryable:false},
    {index:5,status:'unknown',error:{details:rows}},
  ], next_action:'核对未知项' }
  const before = structuredClone(batch)
  const text = format(batch,'send_item')
  assert.match(text,/send_item · partial\n\[delivery_status\]partial/u)
  assert.ok(text.includes('[results:5]\nindex|status|duplicate_of\n1|sent|~\n2|sent|~\n3|duplicate|1\n4|failed|~\n5|unknown|~'))
  assert.match(text,/\[errors\]\s+\[4\]\s+\[message\]发送失败\s+\[retryable\]false\s+\[5\]\s+\[error\]\s+\[details\]\s+\[1\]/u)
  assert.ok(text.includes('[next_action]核对未知项'))
  assert.equal(projectToolResult('send_item',batch).text,text)
  assert.deepEqual(batch,before)
  assert.ok(format({...batch,errors:'原有错误'},'send_item').includes('[errors]原有错误'))
})

test('受保护路径、非成功状态和第三方回执不因默认放开而制表', () => {
  for (const name of ['use_skill','ask_user','mcp_example_write','shell','group_context_search','list_pins','search_memory'])
    assert.doesNotMatch(projectToolResult(name,rows).text,/id\|title/u)
  for (const key of ['errors','rawPayload','approvalOptions','confirmation','body','metadata','stdout','content_md','instructions','messages'])
    assert.doesNotMatch(format({[key]:{items:rows}},'canvas_batch'),/id\|title/u)
  for (const status of ['unknown','waiting','cancelled','failed','error','deferred'])
    assert.doesNotMatch(format({status,results:rows},'send_item'),/id\|title/u)
  assert.match(format({status:'partial',results:rows},'canvas_batch'),/id\|title/u)
})

test('附件错误在模型回执中只输出一次，保留不同的字段及批内失败序号', () => {
  const raw = { code:'file_empty', error_code:'file_empty', error:'文件为空', message:'文件为空', next_action:'补写' }
  const text = formatToolResult('send_item', JSON.stringify(raw), true)
  assert.equal(text.split('file_empty').length, 2)
  assert.equal(text.split('文件为空').length, 2)
  assert.ok(text.includes('[next_action]补写'))
  const details = formatToolResult('send_item', JSON.stringify({ ...raw, message:'平台限制' }), true)
  assert.ok(details.includes('平台限制') && details.includes('文件为空'))
  const partial = format({ success:false, status:'partial', saved_count:1, failed_count:1,
    failed:[{ index:2, code:'attachment_unavailable', next_action:'核对附件' }] }, 'save_attachment')
  for (const field of ['partial','[index]2','[code]attachment_unavailable','[next_action]核对附件']) assert.ok(partial.includes(field))
})
