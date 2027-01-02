import { expect, it } from 'vitest'
import { shellCommands, terminalInput } from '@/views/Terminals/shellCommand'

it('仅接受显式平台语言和闭合围栏，保留原始引号和空格', () => {
  const source = ['sh', 'bash', 'zsh', 'shell', 'cmd', 'js', ''].map(lang =>
    ['```' + lang, 'echo "' + lang + ' test"', '```'].join('\n')).join('\n')
  expect([...shellCommands(source, false).keys()]).toEqual(['echo "sh test"', 'echo "bash test"', 'echo "zsh test"', 'echo "shell test"'])
  expect([...shellCommands(source, true).keys()]).toEqual(['echo "cmd test"'])
})
it.each(['call_tool(task)', 'pwd\rdate', 'echo \u202eabc', 'echo\u001b[2J', 'call_tool(background_task)', '$ pwd', '# 示例', 'a'.repeat(2049)])('拒绝不可见控制符和示例伪命令 %#', command => {
  expect(shellCommands(['```sh', command, '```'].join('\n'), false).size).toBe(0)
  expect(shellCommands('```sh\npwd', false).size).toBe(0)
})

function parse(body: string, windows = false) {
  return shellCommands(['```' + (windows ? 'cmd' : 'sh'), body, '```'].join('\n'), windows).get(body)
}

it('逐行选择或按序组合，保留引用中的井号、管道和命令替换，忽略注释', () => {
  const lines = ['pwd', 'echo "# ok"', 'df -h / | tail -1', 'echo $(date)', 'node -v; npm -v']
  const body = ['# 环境', '', ...lines.map(line => line + '  # 说明')].join('\n')
  expect(parse(body)).toMatchObject({ lines, all: body })
  expect(parse('rem 示例\ncd test\ndir', true)?.all).toBe('cd test & dir')
  expect(parse('# 说明\npwd')).toMatchObject({ lines: ['pwd'], all: '# 说明\npwd' })
})

it.each(['echo "a\nb"', 'pwd |\ncat', 'echo a \\\nb', 'if true; then\npwd\nfi',
  'echo $(\npwd\n)', 'for p in a b; do\n  printf "%s" "$p"\ndone'])('保留完整脚本边界，填入时不发送换行 %#', body => {
  expect(parse(body)).toEqual({ lines: [body], all: body, interpreter: 'sh' })
  expect(terminalInput(body)).not.toMatch(/[\r\n]/)
})

it('循环计时、管道、条件执行与退出码分别可选', () => {
  const lines = ['echo test | head -20', 'echo test | wc -l', 'command -v node && echo found',
    'test -d . && echo yes', 'echo $?', 'time (for i in $(seq 1 5); do echo ok; done)']
  expect(parse(lines.join('\n'))).toMatchObject({ lines, all: lines.join('\n') })
})

it.each(['call_tool(task)', 'if true; then\nls', 'echo "oops', 'cat <<EOF\na\nEOF', 'foo |'])('不完整或不支持的尾部仅保留完整前缀 %#', tail => {
  expect(parse('pwd\n' + tail)).toMatchObject({ lines: ['pwd'], partial: true, all: 'pwd\n' + tail })
})

it.each(['# 示例\ncall_tool(task)', 'pwd\n\x1b[2J', '# 仅注释\n# 示例',
  'x'.repeat(2047) + '\ny'])('不把脚本片段、伪命令或超限文本当作独立命令 %#', body => {
  expect(parse(body)).toBeUndefined()
})

it('同一段正文混用 Shell 和其他语言时不误授权', () => {
  const blocks = ['sh', 'text', 'bash'].map(lang => ['```' + lang, 'pwd', 'date', '```'].join('\n'))
  expect(shellCommands(blocks.join('\n'), false).size).toBe(0)
})

it('无法逐条拆分时仍提供完整原文，保留 here-doc 正文', () => {
  const source = 'cat <<EOF\na\nEOF'
  expect(parse(source)).toMatchObject({ lines: [], partial: true, all: source })
})
