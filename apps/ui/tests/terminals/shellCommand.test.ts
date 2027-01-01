import { expect, it } from 'vitest'
import { shellCommands } from '@/views/Terminals/shellCommand'

it('仅接受显式平台语言和闭合单行，保留原始引号和空格', () => {
  const source = ['sh', 'bash', 'zsh', 'shell', 'cmd', 'js', ''].map(lang =>
    ['```' + lang, 'echo "' + lang + ' test"', '```'].join('\n')).join('\n')
  expect([...shellCommands(source, false)]).toEqual(['echo "sh test"', 'echo "bash test"', 'echo "zsh test"', 'echo "shell test"'])
  expect([...shellCommands(source, true)]).toEqual(['echo "cmd test"'])
})
it.each(['pwd\nid', 'pwd\rdate', 'echo \u202eabc', 'echo\u001b[2J', 'call_tool(background_task)', '$ pwd', '# 示例', 'a'.repeat(2049)])('拒绝非单行、不可见控制符和示例伪命令 %#', command => {
  expect(shellCommands(['```sh', command, '```'].join('\n'), false).size).toBe(0)
  expect(shellCommands('```sh\npwd', false).size).toBe(0)
})
