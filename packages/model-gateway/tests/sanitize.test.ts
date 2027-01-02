import test from 'node:test'
import assert from 'node:assert/strict'
import { ProviderStreamSanitizer, stripPseudoToolCalls, stripThinking } from '../dist/providers/sanitize.js'

test('stripPseudoToolCalls 剥离完整的 <invoke> 伪工具调用块，保留普通正文', () => {
  const input = [
    'minimax-m3.1-flash 这个 model_id 不被接受。先查可用模型，同时用默认模型测主路径。',
    '<invoke name="agent_set"><target>session:671</target><list_models>true</list_models></invoke>',
    '<invoke name="agent_create"><driver>gugu</driver><task>契约验收 A</task><title>验收-A</title><type>session</type></invoke>',
    '<invoke name="agent_create"><items><item><task>契约验收 B1</task></item><item><task>契约验收 B2</task></item></items></invoke>',
  ].join('\n')
  const actual = stripPseudoToolCalls(input).trim()
  assert.equal(actual, 'minimax-m3.1-flash 这个 model_id 不被接受。先查可用模型，同时用默认模型测主路径。')
})

test('ProviderStreamSanitizer 支持跨 chunk 流式截断 <invoke> 且不留残骸', () => {
  const input = '前置说明\n<inv' + 'oke na' + 'me="agent_set"><target>s:1</target></inv' + 'oke>\n后置说明'
  const sanitizer = new ProviderStreamSanitizer([']<]minimax'])
  let out = ''
  for (const ch of input) out += sanitizer.feed(ch)
  out += sanitizer.flush()
  assert.equal(out, '前置说明\n后置说明')
  assert.equal(sanitizer.sawPseudoToolCall, true)
})

test('stripPseudoToolCalls 保留围栏代码块和行内代码中的 XML 示例', () => {
  const fenced = '示例：\n```xml\n<invoke name="demo"><x>1</x></invoke>\n```\n完成'
  assert.equal(stripPseudoToolCalls(fenced), fenced)

  const inline = '请勿直接输出 `<invoke name="demo"></invoke>` 标签。'
  assert.equal(stripPseudoToolCalls(inline), inline)

  const clean = new ProviderStreamSanitizer([']<]minimax'])
  assert.equal(clean.feed(fenced) + clean.flush(), fenced)
  assert.equal(clean.sawPseudoToolCall, false)
})

test('stripPseudoToolCalls 支持自闭合标签与未闭合尾块清理，不误伤普通标签', () => {
  assert.equal(stripPseudoToolCalls('前<invoke name="ping" />后'), '前后')
  assert.equal(stripPseudoToolCalls('开始\n<invoke name="cut"><arg>1'), '开始\n')
  assert.equal(stripPseudoToolCalls('<div><invoke>无name</invoke></div>'), '<div><invoke>无name</invoke></div>')
})

test('stripThinking 与 ProviderStreamSanitizer 同时剥离 <think> 与 <invoke>', () => {
  const input = '<think>内部思考</think>正文\n<invoke name="agent_create"><task>x</task></invoke>'
  assert.equal(stripThinking(input).trim(), '正文')
  const sanitizer = new ProviderStreamSanitizer([']<]minimax'])
  assert.equal((sanitizer.feed(input) + sanitizer.flush()).trim(), '正文')
})

test('ProviderStreamSanitizer 遇到厂商尾标记截断时保留代码块收尾围栏 ```', () => {
  const input = '示例：\n```ts\nconst a = 1\n```]<]minimax-tail'
  const sanitizer = new ProviderStreamSanitizer([']<]minimax'])
  let out = ''
  for (const ch of input) out += sanitizer.feed(ch)
  out += sanitizer.flush()
  assert.equal(out, '示例：\n```ts\nconst a = 1\n```')
})
