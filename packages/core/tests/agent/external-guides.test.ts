import { expect, it } from 'vitest'
import { externalBusinessCatalog, EXTERNAL_GUIDE_MODULES, externalGuideResources, readExternalGuideResource, searchExternalTools } from '../../src/host/external-business.js'

it('searchExternalTools 支持 view=guide 按模块读取指南，且默认仍返回工具摘要', () => {
  const sampleTools = [{ name: 'list_projects', description: '查询项目', inputSchema: { type: 'object' } }]
  for (const mod of EXTERNAL_GUIDE_MODULES) {
    const result = searchExternalTools(sampleTools, { module: mod, view: 'guide' }) as {
      module: string; view: string; guide: string
    }
    expect(result.module).toBe(mod)
    expect(result.view).toBe('guide')
    expect(result.guide.length).toBeGreaterThan(20)
  }
  const legacy = searchExternalTools(sampleTools, { module: 'project' }) as { results: { name: string }[] }
  expect(legacy.results.map(r => r.name)).toEqual(['list_projects'])
  const sessionAlias = searchExternalTools(sampleTools, { module: 'session', view: 'guide' }) as { guide: string }
  expect(sessionAlias.guide).toContain('agent_wait')
})

it('externalGuideResources 与 readExternalGuideResource 复用同一份模块指南', () => {
  const resources = externalGuideResources()
  expect(resources.map(r => r.uri)).toEqual(EXTERNAL_GUIDE_MODULES.map(m => `gugu://skills/${m}`))
  for (const res of resources) {
    expect(res.mimeType).toBe('text/markdown')
    const content = readExternalGuideResource(res.uri)
    expect(content?.uri).toBe(res.uri)
    expect(content?.mimeType).toBe('text/markdown')
    expect(content?.text.length).toBeGreaterThan(20)
  }
  expect(readExternalGuideResource('gugu://skills/unknown')).toBeUndefined()
  expect(readExternalGuideResource('gugu://other/agent')).toBeUndefined()
})

it('外部工具发现可在授权模块内按原名取定义或按关键词搜索', () => {
  const tools = externalBusinessCatalog([]).filter(t => ['agent_send', 'note_get'].includes(t.name))
  const names = ['agent_send']
  const result = searchExternalTools(tools, { module: 'agent', names })
  expect(result).toEqual(searchExternalTools(tools, { names }))
  expect(result).toMatchObject({ results: [{ schema: { function: { name: 'agent_send' } } }] })
  expect(searchExternalTools(tools, { module: 'agent', query: 'agent_send', limit: 1 }))
    .toMatchObject({ results: [{ name: 'agent_send' }] })
  expect(searchExternalTools(tools, { module: 'note', names }))
    .toMatchObject({ results: [], rejected: names })
  expect(searchExternalTools([], { module: 'agent', names }))
    .toMatchObject({ results: [], rejected: names })
})

it('无效发现参数返回可纠正的参数错误，不回显输入或混用指南与定义', () => {
  for (const input of [
    { module: 'agent', view: 'guide', names: ['agent_send'] },
    { module: 'agent', query: '示例内容', names: ['agent_send'] },
    { module: 'agent', names: [] }, { query: '示例内容', limit: 21 }, { module: '示例内容' },
  ]) {
    const result = searchExternalTools([], input)
    expect(result).toMatchObject({ error: 'tool_input_invalid' })
    expect(JSON.stringify(result)).not.toContain('示例内容')
  }
})
