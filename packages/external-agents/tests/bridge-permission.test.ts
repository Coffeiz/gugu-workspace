import { expect, it } from 'vitest'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bridgePermission, interaction } from '../src/server/drivers/interaction.js'
import { sameCodexDirectory } from '../src/server/drivers/native.js'

const acp = 'session/request_permission'
const codex = 'mcpServer/elicitation/request'

it.each(['gugu_search_tools', 'gugu_call_tool'])('仅由咕咕审批已识别的 %s', name => {
  const args = { ServerName: 'gugu', ToolName: name, Arguments: {} }
  const toolCall = { args, kind: 'execute', rawInput: args }
  expect(bridgePermission('antigravity', acp, { toolCall })).toBe(true)
  expect(bridgePermission('antigravity', acp, { toolCall: { ...toolCall, args: { ...args, ServerName: 'other' } } })).toBe(false)
  const rawInput = { toolName: 'mcp__gugu__' + name, params: {} }
  expect(bridgePermission('workbuddy', acp, { toolCall: { rawInput } })).toBe(true)
  expect(bridgePermission('workbuddy', acp, { toolCall: { rawInput: { ...rawInput, command: name } } })).toBe(false)
  const form = {
    serverName: 'gugu', mode: 'form', requestedSchema: { properties: {} },
    _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: name },
  }
  expect(bridgePermission('codex', codex, form)).toBe(true)
  expect(bridgePermission('codex', codex, { ...form, serverName: 'other' })).toBe(false)
  expect(bridgePermission('codex', codex, { ...form, requestedSchema: { properties: { text: {} } } })).toBe(false)
  expect(bridgePermission('codex', codex, { ...form, _meta: {} })).toBe(false)
})

it('标题和第三方同名工具不获得授权，WorkBuddy 展示业务操作', () => {
  const title = 'MCP Tool gugu_call_tool'
  const rawInput = { toolName: 'mcp__gugu__gugu_call_tool', params: { tool_name: 'note_delete' } }
  expect(interaction(acp, { toolCall: { rawInput } })?.prompt.target).toContain('note_delete')
  for (const driver of ['workbuddy', 'antigravity']) {
    expect(bridgePermission(driver, acp, { toolCall: { title } })).toBe(false)
    expect(bridgePermission(driver, acp, { toolCall: { title, rawInput: { toolName: 'mcp__other__gugu_call_tool' } } })).toBe(false)
  }
})

it('Codex 接受同目录别名，拒绝不同或失效目录', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cwd-'))
  try {
    const alias = join(root, 'alias')
    await symlink(root, alias, 'junction')
    expect(await sameCodexDirectory(root, alias)).toBe(true)
    expect(await sameCodexDirectory(tmpdir(), alias)).toBe(false)
    expect(await sameCodexDirectory(root, join(root, 'missing'))).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
