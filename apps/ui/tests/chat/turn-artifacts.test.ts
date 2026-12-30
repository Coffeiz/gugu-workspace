// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { pathFileAccessKey } from '@/services/pathFileAccess'
import { pathFilesApi } from '@/services/api'
import { i18n } from '@/i18n'
import TurnArtifacts from '@/components/common/gugu-chat/messages/tools/TurnArtifacts.vue'
import FileCardSurface from '@/components/common/gugu-chat/messages/tools/FileCardSurface.vue'
import { describe, expect, it, vi } from 'vitest'
import { extractTurnArtifacts, needsSentFileDetails } from '@/components/common/gugu-chat/messages/tools/turnArtifacts'
import { encodeFileReferenceId } from '@gugu/core/file-reference'
import type { ChatMessage } from '@/components/common/gugu-chat/chatTypes'

const { openMindRef } = vi.hoisted(() => ({ openMindRef: vi.fn().mockResolvedValue(true) }))
vi.mock('@/composables/mind/useMindRefActions', () => ({ useMindRefActions: () => ({ openMindRef }) }))

function toolMsg(id: number, overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id,
    role: 'tool',
    text: '',
    toolName: 'send_item',
    toolStatus: 'success',
    ...overrides,
  }
}

describe('extractTurnArtifacts IM send_item 回执提取', () => {
  it('同一工具的文件库引用优先于路径，按引用去重，同名文件和文件夹独立展示', () => {
    const file = { kind: 'library_file', name: '报告.pdf', sourceCallId: 'sent',
      referenceId: encodeFileReferenceId({ directoryId: 'personal', relativePath: '报告.pdf' }) }
    const folder = { ...file, kind: 'library_folder',
      referenceId: encodeFileReferenceId({ directoryId: 'personal', relativePath: '其他/报告.pdf' }) }
    const { artifacts, artifactCardIds } = extractTurnArtifacts([
      { msg: toolMsg(1, {}), tools: [toolMsg(1, { toolCallId: 'sent', toolInput: { path: '/personal/报告.pdf' },
        toolResult: { delivery_status: 'sent' } })] },
      { msg: { id: 2, role: 'ai', text: '', files: [file, file, folder] } },
    ])
    expect(artifacts.map(item => item.file)).toEqual([file, folder])
    expect([...artifactCardIds]).toEqual(['2'])
  })

  it('不解析正文 HTML，重复路径合并，不同目录的同名文件均保留', () => {
    const paths = ['/personal/a/报告.pdf', '/personal/a/报告.pdf', '/personal/b/报告.pdf']
    const { artifacts, artifactCardIds } = extractTurnArtifacts([
      { msg: { id: 5, role: 'ai', text: '报告.pdf', html: '<p>报告.pdf</p>' } },
      { msg: toolMsg(1, {}), tools: paths.map((path, i) => toolMsg(i, {
        toolInput: { path }, toolResult: { delivery_status: 'sent' },
      })) },
    ])
    expect(artifacts.map(item => item.file.file_path)).toEqual([...new Set(paths)])
    expect(artifactCardIds.size).toBe(0)
  })

  it('needsSentFileDetails 识别历史缺失 input/result 的成功 send_item 调用', () => {
    expect(needsSentFileDetails(toolMsg(1, { toolInput: undefined, toolResult: undefined }))).toBe(true)
    expect(needsSentFileDetails(toolMsg(2, { toolInput: { path: '/a' }, toolResult: undefined }))).toBe(true)
    expect(needsSentFileDetails(toolMsg(3, { toolInput: { path: '/a' }, toolResult: { delivery_status: 'sent' } }))).toBe(false)
    expect(needsSentFileDetails(toolMsg(4, { toolStatus: 'error', toolInput: undefined, toolResult: undefined }))).toBe(false)
  })

  it('批量 partial 回执仅提取 status=sent 的项，排除 failed 与 unknown', () => {
    const { artifacts } = extractTurnArtifacts([{
      msg: { id: 2, role: 'ai', text: '' },
      tools: [toolMsg(20, {
        toolInput: {
          items: [
            { path: '/personal/a.png' },
            { path: '/personal/b.png' },
            { path: '/personal/c.png' },
          ],
        },
        toolResult: {
          delivery_status: 'partial',
          count: 1,
          results: [
            { index: 1, status: 'sent' },
            { index: 2, status: 'failed' },
            { index: 3, status: 'unknown' },
          ],
        },
      })],
    }])
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]).toMatchObject({ kind: 'file', file: { name: 'a.png' } })
  })

  it('产物区直接打开文件和文件夹，不显示消息操作或将名称解释为 Markdown', () => {
    const host = document.createElement('div')
    const { artifacts } = extractTurnArtifacts([{ msg: { id: 1, role: 'ai', text: '', files: [
      { name: '[报告](示例).md', kind: 'library_file', referenceId: 'drop-synthetic' },
      { name: '资料', kind: 'library_folder', referenceId: 'folder-synthetic' },
    ] } }])
    const app = createApp(() => h(TurnArtifacts, { artifacts })).use(i18n)
    try {
      app.mount(host)
      expect(host.textContent).toContain('[报告](示例).md')
      expect(host.querySelector('a')).toBeNull()
      const buttons = host.querySelectorAll('button')
      expect(buttons).toHaveLength(2)
      buttons.forEach(button => button.click())
      expect(openMindRef.mock.calls.map(args => args.slice(0, 2))).toEqual([
        ['file', 'drop-synthetic'], ['folder', 'folder-synthetic'],
      ])
    } finally { app.unmount() }
  })

  it('产物图片从授权引用显示缩略图，文件夹与普通文件不加载，失败仍能打开', async () => {
    const host = document.createElement('div')
    const thumbnailUrl = vi.fn(({relativePath}) => '/thumb/' + relativePath)
    const files = ['海报.PNG','预览.gif','图标.svg','材料.pdf','目录.png'].map((name,index) => ({
      name, kind:index === 4 ? 'library_folder' : 'library_file',
      referenceId:encodeFileReferenceId({directoryId:'personal',relativePath:name}),
    }))
    const { artifacts } = extractTurnArtifacts([{msg:{id:2,role:'ai',text:'',files}}])
    const app = createApp(() => h(TurnArtifacts,{artifacts})).use(i18n)
      .provide(pathFileAccessKey,{...pathFilesApi,thumbnailUrl})
    try {
      app.mount(host)
      const images = [...host.querySelectorAll('img')]
      expect(images.map(el=>el.getAttribute('src'))).toEqual(['/thumb/海报.PNG','/thumb/预览.gif','/thumb/图标.svg'])
      const button = images[0]!.closest('button')!
      images[0]!.dispatchEvent(new Event('error'))
      await nextTick()
      expect(button.querySelector('img')).toBeNull()
      expect(button.querySelector('svg')).not.toBeNull()
      button.click()
      expect(openMindRef).toHaveBeenLastCalledWith('file',files[0]!.referenceId,{revealUnsupportedFile:true})
    } finally { app.unmount() }
  })

  it('仅有名称时不提供虚假操作，有附件时打开与下载分离，名称按文本展示', () => {
    const host = document.createElement('div')
    const actions: string[] = []
    const app = createApp(() => [
      h(FileCardSurface, { name: '<img>.md' }),
      h(FileCardSurface, { name: '报告.pdf', size: 1024, interactive: true, canDownload: true,
        onOpen: () => actions.push('open'), onDownload: () => actions.push('download') }),
    ]).use(i18n)
    try {
      app.mount(host)
      expect(host.textContent).toContain('<img>.md')
      expect(host.querySelector('img')).toBeNull()
      expect(host.textContent).toContain('PDF · 1')
      const buttons = host.querySelectorAll('button')
      expect(buttons).toHaveLength(2)
      buttons.forEach(button => button.click())
      expect(actions).toEqual(['open', 'download'])
    } finally { app.unmount() }
  })
})
