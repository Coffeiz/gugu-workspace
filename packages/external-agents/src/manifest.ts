/** 桌面静态选择，Web 构建不导入功能入口。 */
export const externalAgentsManifest = {
  id: 'gugu.external-agents',
  apiVersion: 1,
  hosts: ['desktop'],
  entries: { server: './server', contracts: './contracts' },
  requires: ['workspace.select', 'external-agent.execute'],
  page: '/agents',
} as const
