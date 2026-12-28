import { expect, it } from 'vitest'
import { EXTERNAL_GUIDE_MODULES, externalGuideResources, readExternalGuideResource, searchExternalTools } from '../../src/host/external-business.js'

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
