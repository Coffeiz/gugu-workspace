// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createApp, effectScope, h, nextTick, reactive, shallowRef } from 'vue'
import { createPinia } from 'pinia'
import { i18n } from '@/i18n'
import { mindAccessKey } from '@/services/mindAccess'
import { skillAccessKey } from '@/services/resourceAccess'
import { webMindAccess } from '@web/mind/access'
import { projectAccessKey } from '@/api/projects'
import { webProjectAccess } from '@web/projects/access'
import { splitChatMessageQuotes } from '@/components/common/chat/messages/cards/chatDocText'
import ChatComposer from '@/components/common/chat/composer/ChatComposer.vue'
import { createWebChatModelCatalog } from '@web/chat/modelCatalog'
import { chatAttachmentImageKey, chatCitationSiteKey, chatModelCatalogKey, chatToolDetailsKey, type ChatModelCatalog } from '@/components/common/chat/messages/chatPresentationAccess'
import ChatMessageRow from '@/components/common/chat/messages/ChatMessageRow.vue'
import GuguChatCitations from '@/components/common/chat/messages/GuguChatCitations.vue'
import { decorateChatSources, readChatSources } from '@/components/common/chat/sessions/chatSources'
import { mapSessionMessageDelta } from '@/components/common/chat/sessions/sessionMessageSync'
import { findClickedChatReference, type ChatMessage, type ChatReference } from '@/components/common/chat/chatTypes'
import { useChatSources } from '@/components/common/chat/sessions/useChatSources'
import { renderChatMd } from '@/components/common/chat/messages/markdown'
import { sanitizeChatHtml } from '@/utils/markdown'
import { projectDeadlinePresentation } from '@/composables/shared/useProjectCardBasics'
import { runtime } from '@/interaction/runtime'
import { provideRuntime } from '@/interaction/runtime/vue'

it('本机文件路径可独立或行内打开，围栏代码保持原文', () => {
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(renderChatMd([
    '渲染输出', String.raw`D:\workspace\镜头\舞台.blend`, '/Users/demo/Render Output/场景.png',
    '普通文字 /Users/demo/ignore.png', '`/Users/demo/inline.png`', '', '```', '/Users/demo/block.png', '```',
  ].join('\n')))
  const links = Array.from(host.querySelectorAll('a'))
  expect(links.map(link => link.textContent)).toEqual(['舞台.blend', '场景.png', 'ignore.png', 'inline.png'])
  expect(links.map(link => link.title)).toEqual([String.raw`D:\workspace\镜头\舞台.blend`, '/Users/demo/Render Output/场景.png', '/Users/demo/ignore.png', '/Users/demo/inline.png'])
  expect(decodeURIComponent(links[0]!.getAttribute('href')!.split('/').at(-1)!))
    .toBe('file:///D:/workspace/%E9%95%9C%E5%A4%B4/%E8%88%9E%E5%8F%B0.blend')
})

it('文件和网页链接使用共用图标样式，保留点击目标及图片链接', () => {
  const host = document.createElement('div')
  const file = 'file:///Users/demo/test.ts#L8'
  host.innerHTML = sanitizeChatHtml(renderChatMd([
    `[示例文件](${file})、[项目源码](https://github.com/example/demo) 和 [参考文档](https://example.com/guide "使用手册")。`,
    '[![预览](https://example.com/preview.png)](https://example.com/preview)',
  ].join('\n\n')))
  const [local, github, website] = [...host.querySelectorAll<HTMLAnchorElement>('a.chat-inline-link')]
  expect(local?.title).toBe('/Users/demo/test.ts#L8')
  expect(github?.title).toBe('https://github.com/example/demo')
  expect(website?.title).toBe('https://example.com/guide\n使用手册')
  expect(local?.getAttribute('href')).toBe('#local-file/' + encodeURIComponent(file))
  expect(github?.getAttribute('href')).toBe('https://github.com/example/demo')
  expect(website?.getAttribute('href')).toBe('https://example.com/guide')
  expect(github?.querySelector('svg')?.innerHTML).not.toBe(website?.querySelector('svg')?.innerHTML)
  expect(host.querySelectorAll('.chat-inline-link-icon[aria-hidden="true"] svg')).toHaveLength(3)
  expect(host.querySelector('a:has(img)')?.classList.contains('chat-inline-link')).toBe(false)
})

function mountComposer(catalog: ChatModelCatalog, references: ChatReference[] = [],
  overrides: Partial<InstanceType<typeof ChatComposer>['$props']> = {}, skillList?: () => Promise<unknown>) {
  const onReferenceClick = vi.fn()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const noop = () => {}
  const props = {
    textOnly: true, modelValue: references.length ? '查看 @本机文件.txt 和 @合成项目' : '',
    references, pendingAtt: [], attUploading: false, recording: false, voiceInputAvailable: false,
    recordSecs: 0, expanded: false, ownerZ: 0, streaming: false, vw: 800,
    automaticModeEnabled: false, automaticModeAvailable: false, automaticModeSaving: false,
    onToggleAutomaticMode: noop, onRemoveAtt: noop, onOpenFile: noop, onStartRecord: noop, onCancelRecord: noop,
    onStopRecord: noop, onFilePicked: noop, onPaste: noop, onReferenceClick, onSend: noop, onStopStreaming: noop,
  }
  const composer = shallowRef<InstanceType<typeof ChatComposer>>()
  const app = createApp({
    setup() {
      provideRuntime(runtime)
      return () => h(ChatComposer, { ...props, ...overrides, ref: composer })
    },
  }).use(createPinia()).use(i18n)
  app.provide(mindAccessKey, webMindAccess)
  app.provide(projectAccessKey, webProjectAccess)
  app.provide(chatModelCatalogKey, catalog)
  if (skillList) app.provide(skillAccessKey, { api: { list: skillList } as never, configureWithChat: true })
  app.mount(host)
  return { app, host, composer, onReferenceClick }
}

it('聊天技能菜单使用当前宿主技能列表并只显示已启用技能', async () => {
  const list = vi.fn(async () => ({ skills: [{ id: 'demo', name: '文件技能', enabled: true }, { id: 'off', name: '停用技能', enabled: false }] }))
  const { app, host } = mountComposer(createWebChatModelCatalog(() => 42), [], { textOnly: false }, list)
  try {
    host.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.global.t('chat.addAttachment')}"]`)?.click()
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(document.body.textContent).toContain('文件技能'))
    expect(document.body.textContent).not.toContain('停用技能')
  } finally { app.unmount(); host.remove() }
})

it('后台运行时发送区可以中断，同时保留草稿的发送入口', () => {
  const onInterruptDetachedRun = vi.fn()
  const onSend = vi.fn()
  const { app, host } = mountComposer(createWebChatModelCatalog(() => null), [], {
    modelValue: '待发送草稿', canStopRun: true, onStopStreaming: onInterruptDetachedRun, onSend,
  })
  try {
    const stop = host.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.global.t('chatUi.interruptRun')}"]`)
    stop?.click()
    expect(onInterruptDetachedRun).toHaveBeenCalledOnce()
    host.querySelector<HTMLButtonElement>('.send-btn:not([aria-label])')?.click()
    expect(onSend).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
    host.remove()
  }
})

it('切换会话恢复各自模型，未选择的会话使用全局默认', async () => {
  const state = reactive({ sessionId: 10 })
  let resolveSessionModel!: (id: string) => void
  const sessionModel = new Promise<string>(resolve => { resolveSessionModel = resolve })
  const stored = new Map<number, string>([[20, '9']])
  const selectModel = vi.fn(async (id: number, modelId: string | null) => { stored.set(id, modelId ?? 'platform') })
  const catalog: ChatModelCatalog = {
    selectionKey: 'test:account',
    list: async () => ({ defaultId: '7', items: ['7', '8', '9'].map(id => ({ id, model: `模型 ${id}` })) }),
    read: async id => id === 20 ? sessionModel : stored.get(id) ?? null,
    select: selectModel,
  }
  const { app, host } = mountComposer(catalog, [], state)

  function trigger(root: HTMLElement) {
    return root.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.global.t('chatComposer.model')}"]`)
  }
  async function select(label: string) {
    trigger(host)?.click()
    await nextTick()
    const option = [...document.querySelectorAll<HTMLButtonElement>('.chat-composer-option')]
      .find(button => button.textContent?.trim() === label)
    expect(option).toBeDefined()
    option?.click()
    await vi.waitFor(() => expect(trigger(host)?.textContent?.trim()).toBe(label))
  }

  try {
    await vi.waitFor(() => expect(trigger(host)?.textContent?.trim()).toBe('模型 7'))
    await select('模型 8')
    expect(selectModel).toHaveBeenLastCalledWith(10, '8')
    const previousTrigger = trigger(host)
    state.sessionId = 20
    await nextTick()
    expect(trigger(host)).toBe(previousTrigger)
    expect(trigger(host)?.textContent?.trim()).toBe('模型 8')
    expect(trigger(host)?.disabled).toBe(true)
    resolveSessionModel('9')
    await vi.waitFor(() => expect(trigger(host)?.textContent?.trim()).toBe('模型 9'))
    state.sessionId = 30
    await vi.waitFor(() => expect(trigger(host)?.textContent?.trim()).toBe('模型 7'))
    state.sessionId = 10
    await vi.waitFor(() => expect(trigger(host)?.textContent?.trim()).toBe('模型 8'))
    expect(selectModel).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
    host.remove()
  }
})

it('点击输入框内的文件和项目引用会打开对应对象，点击普通文字不会', async () => {
  const references: ChatReference[] = [
    { type: 'file', id: 'drop-example', label: '本机文件.txt' },
    { type: 'project', id: 21, label: '合成项目' },
  ]
  const { app, host, onReferenceClick } = mountComposer({
    selectionKey: 'test:chat-model', read: async () => null, select: async () => {}, list: async () => ({ items: [] }),
  }, references)
  try {
    await vi.waitFor(() => expect(host.querySelectorAll('.mind-ref-label')).toHaveLength(references.length))
    host.querySelector('.chat-prosemirror p')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onReferenceClick).not.toHaveBeenCalled()
    for (const label of host.querySelectorAll<HTMLElement>('.mind-ref-label')) label.click()
    expect(onReferenceClick.mock.calls).toEqual(references.map(reference => [reference]))
  } finally {
    app.unmount()
    host.remove()
  }
})

it('含 Markdown 和 HTML 字符的引用仍可点击，并保留原始文件名和引用 ID', () => {
  const references: ChatReference[] = [
    { type: 'file', id: 'drop-example', label: '进度 & *复盘* [v2] <草稿>.txt' },
    { type: 'project', id: 21, label: '进度' },
  ]
  const message = document.createElement('div')
  message.innerHTML = sanitizeChatHtml(renderChatMd(
    `查看 @${references[0]!.label} 和 @进度，保留 **加粗**。`, references,
  ))
  const chips = [...message.querySelectorAll('.chat-reference')]
  expect(chips.map(chip => chip.textContent)).toEqual(references.map(reference => reference.label))
  expect(chips.map(chip => findClickedChatReference(chip.querySelector('.mind-ref-label'), references))).toEqual(references)
  expect(message.querySelector('strong')?.textContent).toBe('加粗')
})

it('代码和链接中的同名字面量保留普通文字', () => {
  const references: ChatReference[] = [{ type: 'file', id: 'drop-example', label: 'A & B.txt' }]
  const message = document.createElement('div')
  message.innerHTML = sanitizeChatHtml(renderChatMd(
    '`@A & B.txt` [@A & B.txt](https://example.test "查看 @A & B.txt") 和 @A & B.txt', references,
  ))
  expect(message.querySelector('code')?.textContent).toBe('@A & B.txt')
  expect(message.querySelector('a')?.textContent).toBe('@A & B.txt')
  expect(message.querySelector('a')?.title).toBe('https://example.test\n查看 @A & B.txt')
  expect(message.querySelectorAll('.chat-reference')).toHaveLength(1)
})

it.each(['', '查看 @合成项目'])('正文为 %j 时保留未写进正文的引用卡片', text => {
  const references: ChatReference[] = [
    { type: 'project', id: 21, label: '合成项目' },
    { type: 'file', id: 'drop-example', label: '原件 & 资料.txt' },
  ]
  const message = document.createElement('div')
  message.innerHTML = sanitizeChatHtml(renderChatMd(text, [...references, references[1]!]))
  const chips = [...message.querySelectorAll('.chat-reference')]
  expect(chips.map(chip => findClickedChatReference(chip, references))).toEqual(references)
})

it('联网引用仅合并紧邻的匹配链接，普通网页链接保留，旧协议降为文本', () => {
  const sources = readChatSources({ organic: [
    { link: 'https://a.example.test/a', site_name: '示例甲', title: '甲标题', snippet: '甲摘要' },
    { url: 'https://b.example.test/b', title: '乙标题', content: '乙摘要' },
    { url: 'https://a.example.test/other', title: '另一篇' },
  ] })
  const markdown = '参考 [甲](https://a.example.test/a) [乙](https://b.example.test/b)，另见 [普通](https://a.example.test/unmatched) 和 [项目](gugu://open-object/project/1)。\n\n[另一篇](https://a.example.test/other)'
  const decorated = decorateChatSources(renderChatMd(markdown), sources)
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(decorated.html)
  expect([...host.querySelectorAll('a')].map(anchor => anchor.textContent)).toEqual(['甲 +1', '普通', '另一篇'])
  expect(decorated.groups.map(group => group.map(item => item.title))).toEqual([['甲标题', '乙标题'], ['另一篇']])
  expect(decorated.groups.map(group => group.map(item => item.summary))).toEqual([['甲摘要', '乙摘要'], ['']])
})

it('主要来源独占一段时，下一段逐行排列的链接都显示为胶囊', () => {
  const html = renderChatMd('**主要来源：**\n\n[匹配文章](https://example.test/known)  \n[额外来源](https://example.test/additional)\n\n正文 [普通链接](https://example.test/other)')
  const { html: decorated } = decorateChatSources(html, readChatSources([{ url: 'https://example.test/known', title: '匹配文章' }]))
  const host = document.createElement('div')
  host.innerHTML = decorated
  expect([...host.querySelectorAll('.chat-source-pill')].map(link => link.textContent)).toEqual(['匹配文章', '额外来源'])
  expect(host.querySelector('a:not(.chat-source-pill)')?.textContent).toBe('普通链接')
})

it.each(['**来源：**', '## 主要来源'])('没有搜索元数据时识别来源标题 %s，保留普通列表链接', heading => {
  const html = renderChatMd([
    heading, '', '- [报告一](https://example.test/one)', '- [报告二](https://example.test/two)',
    '', '其他阅读：', '', '- [普通链接](https://example.test/other)',
  ].join('\n'))
  const result = decorateChatSources(html, [])
  const host = document.createElement('div')
  host.innerHTML = result.html
  expect([...host.querySelectorAll('.chat-source-pill')].map(link => link.textContent)).toEqual(['报告一', '报告二'])
  expect(host.querySelector('a:not(.chat-source-pill)')?.textContent).toBe('普通链接')
})

it('带说明的数据来源标题将分类列表中的链接统一显示为胶囊', () => {
  const html = renderChatMd([
    '- 正文 [普通链接](https://example.test/body)', '',
    '以下是数据来源与不确定性说明：', '',
    '- 行情与历史价格：[行情页](https://example.test/price)、[历史价格](https://example.test/history)',
    '- 评级：[机构甲](https://example.test/rating-a)、[机构乙](https://example.test/rating-b)', '',
    '其他阅读：', '', '- [延伸阅读](https://example.test/related)',
  ].join('\n'))
  const { html: decorated } = decorateChatSources(html, [{
    url: 'https://example.test/history', site: '历史站点', title: '历史价格', summary: '', date: '',
  }])
  const host = document.createElement('div')
  host.innerHTML = decorated
  expect([...host.querySelectorAll('.chat-source-pill')].map(anchor => anchor.textContent))
    .toEqual(['行情页', '历史价格', '机构甲', '机构乙'])
  expect([...host.querySelectorAll('a:not(.chat-source-pill)')].map(anchor => anchor.textContent))
    .toEqual(['普通链接', '延伸阅读'])
})

it('来源段的未匹配网页链接使用简版胶囊，保留正文链接和凭据地址原样', () => {
  const html = renderChatMd([
    '正文 [普通链接](https://example.test/body)。',
    '',
    '**来源**： [已匹配](https://example.test/matched) · [补充报道](https://example.test/report?q=1) · [带用户名](https://app@example.test/user) · [带密码](https://user:pass@example.test/password)',
  ].join('\n'))
  const sources = readChatSources([{ url: 'https://example.test/matched', title: '搜索标题', snippet: '搜索摘要' }])
  const decorated = decorateChatSources(html, sources)
  const host = document.createElement('div')
  host.innerHTML = decorated.html
  expect([...host.querySelectorAll('.chat-source-pill')].map(link => link.textContent)).toEqual(['已匹配', '补充报道', '带用户名', '带密码'])
  expect([...host.querySelectorAll('a:not(.chat-source-pill)')].map(link => link.textContent))
    .toEqual(['普通链接'])
  expect(decorated.groups.map(([source]) => [source?.title, source?.site, source?.summary]))
    .toEqual([['搜索标题', 'example.test', '搜索摘要'], ['补充报道', 'example.test', ''], ['带用户名', 'example.test', ''], ['带密码', 'example.test', '']])
})

it('没有搜索结果时，来源段在回复收尾后也会显示简版胶囊', async () => {
  const text = '来源：[示例报道](https://example.test/article)'
  const presenting = shallowRef(true)
  const host = document.createElement('div')
  const app = createApp({ render: () => h(GuguChatCitations, {
    html: renderChatMd(text), text, presenting: presenting.value,
  }) }).use(i18n).use(createPinia())
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  try {
    app.mount(host)
    expect(host.querySelector('.chat-source-pill')).toBeNull()
    presenting.value = false
    await nextTick()
    expect(host.querySelector('.chat-source-pill')?.textContent).toBe('示例报道')
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('来源站点优先使用发布者名称，缺失时显示域名并标记待查询', () => {
  const sources = readChatSources({ results: [
    { url: 'https://news.163.com/article', title: '文章一' },
    { url: 'https://www.example.org/entry', publisher: { name: '示例媒体' }, title: '文章二' },
    { url: 'https://www.example.net/entry', title: '文章三' },
    { url: 'https://163.com.example.org/entry', title: '文章四' },
    { url: 'https://news.qq.com/entry', title: '文章五' },
    { url: 'https://ysxw.cctv.cn/entry', title: '文章六' },
    { url: 'https://paper.ce.cn/entry', title: '文章七' },
    { url: 'https://wallstreetcn.com/entry', title: '文章八' },
  ] })
  expect(sources.map(source => source.site)).toEqual([
    'news.163.com', '示例媒体', 'example.net', '163.com.example.org', 'news.qq.com', 'ysxw.cctv.cn', 'paper.ce.cn', 'wallstreetcn.com',
  ])
  expect(sources.map(source => source.needsSiteName === true)).toEqual([true, false, true, true, true, true, true, true])
})

it('来源胶囊保留 Markdown 名称，仅裸地址随站点查询更新', async () => {
  const links = ['https://example.org/a?tracking=synthetic', 'https://example.org/b']
  const sources = readChatSources(links.map(url => ({ url, title: '文章标题' })))
  let finish!: (value: { name: string }) => void
  const read = vi.fn(() => new Promise<{ name: string }>(resolve => { finish = resolve }))
  const text = `[示例媒体报道](${links[0]})，[${links[1]}](${links[1]})`
  const host = document.createElement('div')
  const app = createApp({ render: () => h(GuguChatCitations, {
    html: renderChatMd(text), text, sources, presenting: false,
  }) }).use(i18n).provide(chatCitationSiteKey, read)
  app.mount(host)
  const labels = () => [...host.querySelectorAll('.chat-source-pill')].map(link => link.textContent)
  try {
    expect(labels()).toEqual(['示例媒体报道', 'example.org'])
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith('https://example.org/a'))
    finish({ name: '示例站点' })
    await vi.waitFor(() => expect(labels()).toEqual(['示例媒体报道', '示例站点']))
  } finally { app.unmount() }
})

it('收尾只查询正文引用的站点，慢站点不阻塞其他胶囊，也不替换已聚焦的链接', async () => {
  const links = ['https://slow.test/a', 'https://fast.test/b', 'https://unused.test/c']
  const sources = readChatSources(links.map(url => ({ url, title: '报道' })))
  const slow = Promise.withResolvers<{ name: string }>()
  const read = vi.fn((url: string) => url === links[0] ? slow.promise : Promise.resolve({ name: '快站点' }))
  const text = links.slice(0, 2).map(url => `[${url}](${url})`).join('，')
  const host = document.body.appendChild(document.createElement('div'))
  const presenting = shallowRef(true)
  const app = createApp({ render: () => h(GuguChatCitations, {
    html: renderChatMd(text), text, sources, presenting: presenting.value,
  }) }).use(i18n).provide(chatCitationSiteKey, read)
  app.mount(host)
  const labels = () => [...host.querySelectorAll('.chat-source-pill')].map(link => link.textContent)
  try {
    expect(read).not.toHaveBeenCalled()
    presenting.value = false
    await nextTick()
    const first = host.querySelector<HTMLAnchorElement>('.chat-source-pill')!
    first.focus()
    await vi.waitFor(() => expect(labels()).toEqual(['slow.test', '快站点']))
    expect(document.activeElement === first).toBe(true)
    expect(read).toHaveBeenCalledTimes(2)
    slow.resolve({ name: '慢站点' })
    await vi.waitFor(() => expect(labels()).toEqual(['慢站点', '快站点']))
    expect(document.activeElement === first).toBe(true)
  } finally {
    slow.resolve({ name: '慢站点' })
    app.unmount()
    host.remove()
  }
})

it('联网来源忽略带凭据和非网页协议的地址', () => {
  const results = ['https://user:pass@example.test/', 'javascript:alert(1)', 'gugu://open-object/project/1', 'https://example.test/']
    .map(url => ({ url, title: '示例标题' }))
  expect(readChatSources({ results }).map(source => source.url)).toEqual(['https://example.test/'])
})

it('独立和句内旧对象链接只展示文字', () => {
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(renderChatMd('[甲](gugu://open-object/project/1)\n\n查看[乙](gugu://open-object/note/2)'))
  expect(host.querySelector('a')).toBeNull()
  expect(host.textContent).toContain('查看乙')
  expect(host.querySelector('[data-smart-objects]')).toBeNull()
})

it('项目引用和看板共用逾期、今天截止和相对日期口径', () => {
  const today = new Date(2026, 10, 21, 12)
  expect(projectDeadlinePresentation({ deadline: '2026-11-19', status: 'active' }, today))
    .toEqual({ label: '逾期 2 天', urgent: true, overdue: true })
  expect(projectDeadlinePresentation({ deadline: '2026-11-21', status: 'active' }, today).label).toBe('今天截止')
  expect(projectDeadlinePresentation({ deadline: '2026-11-28', status: 'pending' }, today).label).toBe('7天后')
  expect(projectDeadlinePresentation({ deadline: '2026-11-19', status: 'done' }, today))
    .toEqual({ label: '11/19', urgent: false, overdue: false })
})

it('来源图标只向固定服务发送域名，局域网地址不加载', () => {
  const sources = readChatSources({ results: [
    { url: 'https://news.example.org/one?private=1#section', title: '示例甲', site_icon: 'https://static.example.org/logo.png' },
    { url: 'https://127.0.0.1/two', title: '示例乙' },
    { url: 'https://news.local/one', title: '本地示例' },
  ] })
  expect(sources.map(item => item.icon)).toEqual([
    'https://icons.duckduckgo.com/ip3/news.example.org.ico', undefined, undefined,
  ])
})

it('历史回复只读取当前轮搜索详情，来源不会串到其他轮', async () => {
  const reference = { kind: 'timeline' as const, messageId: 10, index: 1 }
  const detail = vi.fn(async () => ({ toolResult: { results: [{ url: 'https://example.test/', title: '示例来源' }] } }))
  const reply: ChatMessage = { id: 3, role: 'ai', runId: 'active', text: '[示例](https://example.test/)', time: '' }
  const tool: ChatMessage = {
    id: 1, role: 'tool', runId: 'active', text: '', time: '', toolName: 'web_search', toolStatus: 'success',
    toolDetailsAvailable: true, _toolDetailsSource: reference,
  }
  const messages = [{ ...tool, id: 2, runId: 'older', _toolDetailsSource: { ...reference, index: 0 } }, tool, reply]
  const app = createApp({}).provide(chatToolDetailsKey, detail)
  const scope = effectScope()
  try {
    const sourcesFor = app.runWithContext(() => scope.run(() => useChatSources(() => 7, () => messages, () => [reply])))!
    await vi.waitFor(() => expect(sourcesFor(reply, 2)?.[0]?.title).toBe('示例来源'))
    expect(detail).toHaveBeenCalledExactlyOnceWith(7, reference)
    expect(sourcesFor({ ...reply, runId: 'unrelated' }, 2)).toBeUndefined()
  } finally {
    scope.stop()
  }
})

it('从历史响应恢复只含引用的消息后，可从消息行打开引用', async () => {
  const reference: ChatReference = { type: 'file', id: 'drop-example', label: '历史原件.txt' }
  const [msg] = mapSessionMessageDelta({
    messages: [{ id: 42, role: 'user', content: '', references: [reference], createdAt: '2026-01-01T00:00:00Z' }],
  }, () => 1, () => ({ role: 'user' }))
  const onReferenceClick = vi.fn()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(ChatMessageRow, {
    msg: msg!, sessionId: 17, isGroupSession: false, interactionAnswerMode: 'composer',
    copiedId: null, voicePlayingId: null, voiceBars: [], onReferenceClick,
  }).use(i18n)
  app.mount(host)
  try {
    await nextTick()
    const chip = host.querySelector<HTMLElement>('.chat-reference')
    expect(chip?.textContent).toBe(reference.label)
    chip?.click()
    expect(onReferenceClick).toHaveBeenCalledExactlyOnceWith(reference)
  } finally {
    app.unmount()
    host.remove()
  }
})

it('聊天中的本机文件链接转成应用内动作，浏览器不会直接导航到文件协议', () => {
  const url = 'file:///workspace/example/report.md'
  const content = document.createElement('template')
  content.innerHTML = sanitizeChatHtml(renderChatMd(`已生成 [报告](${url})。`))
  const link = content.content.querySelector('a')
  expect(link?.textContent).toBe('报告')
  expect(link?.getAttribute('href')).toBe('#local-file/' + encodeURIComponent(url))
  expect(link?.hasAttribute('target')).toBe(false)
})

it('推理滑块按会话和模型独立记忆，默认继承，未提供档位时隐藏', async () => {
  const state = reactive({ sessionId: 51 })
  const stored = new Map<number, string>()
  const { app, host, composer } = mountComposer({
    selectionKey: 'test:reasoning', read: async sid => stored.get(sid) ?? 'a',
    select: async (sid, id) => { stored.set(sid, id ?? 'a') },
    list: async () => ({ items: ['a', 'b', 'c'].map(id => ({
      id, model: id, reasoningEfforts: id === 'c' ? undefined : ['low', 'high'],
    })) }),
  }, [], state)
  const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.global.t('chatComposer.model') + '"]')!
  async function open() {
    await vi.waitFor(() => expect(trigger()?.disabled).toBe(false))
    trigger().click()
    await nextTick()
    return document.querySelector<HTMLInputElement>('input[type=range]')
  }
  async function select(id: string) {
    const item = [...document.querySelectorAll<HTMLButtonElement>('.chat-composer-option')].find(b => b.textContent?.trim() === id)!
    item.click()
    await vi.waitFor(() => expect(trigger()?.textContent?.trim()).toBe(id))
  }
  try {
    const slider = (await open())!
    expect(slider.value).toBe('0')
    const levels = document.querySelectorAll<HTMLButtonElement>('.effort-labels button')
    expect([...levels].map(button => button.textContent?.trim())).toEqual(['effortDefault', 'low', 'high'].map(
      key => i18n.global.t(key === 'effortDefault' ? 'chatComposer.effortDefault' : 'profileByokUi.' + key)))
    levels[1].click()
    await nextTick()
    expect(slider.value).toBe('1')
    expect(levels[1].getAttribute('aria-pressed')).toBe('true')
    const track = slider.previousElementSibling!
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 20))
    const scale = slider.parentElement!
    scale.setPointerCapture = vi.fn()
    const pointer = (name: string, x: number) => scale.dispatchEvent(Object.assign(
      new MouseEvent(name, { bubbles: true, clientX: x }), { pointerId: 1 }))
    pointer('pointerdown', 100)
    pointer('pointermove', 149)
    await nextTick()
    expect(levels[1].getAttribute('aria-pressed')).toBe('true')
    pointer('pointermove', 151)
    await nextTick()
    expect(levels[2].getAttribute('aria-pressed')).toBe('true')
    expect(composer.value?.effortFor()).toBe('low')
    pointer('pointerup', 160)
    await nextTick()
    expect(composer.value?.effortFor()).toBe('high')
    pointer('pointerdown', 200)
    pointer('pointerup', 0)
    pointer('lostpointercapture', 0)
    scale.click()
    await nextTick()
    expect(slider.value).toBe('0')
    expect(composer.value?.effortFor()).toBeUndefined()
    pointer('pointerdown', 180)
    await nextTick()
    pointer('pointercancel', 180)
    await nextTick()
    expect(levels[0].getAttribute('aria-pressed')).toBe('true')
    slider.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await nextTick()
    expect(slider.isConnected).toBe(true)
    slider.value = '2'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(composer.value?.effortFor()).toBe('high')
    await select('b')
    expect((await open())?.value).toBe('0')
    await select('a')
    expect((await open())?.value).toBe('2')
    await select('c')
    expect(await open()).toBeNull()
    await select('a')
    state.sessionId = 52
    await nextTick()
    expect((await open())?.value).toBe('0')
    state.sessionId = 51
    await nextTick()
    expect((await open())?.value).toBe('2')
    localStorage.removeItem('gugu_chat_reasoning')
    window.dispatchEvent(new StorageEvent('storage', { key: 'gugu_chat_reasoning' }))
    await nextTick()
    expect(composer.value?.effortFor()).toBeUndefined()
    expect(document.querySelector<HTMLInputElement>('input[type=range]')?.value).toBe('0')
  } finally {
    app.unmount()
    host.remove()
    localStorage.removeItem('gugu_chat_reasoning')
  }
})

it('首次发送前选择的推理强度只转入新建的会话', async () => {
  const state = reactive({ sessionId: null as number | null })
  const { app, host, composer } = mountComposer({
    selectionKey: 'test:draft-effort', read: async () => 'a', select: async () => {},
    list: async () => ({ defaultId: 'a', items: [{ id: 'a', model: 'a', reasoningEfforts: ['low', 'high'] }] }),
  }, [], state)
  try {
    const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.global.t('chatComposer.model') + '"]')
    await vi.waitFor(() => expect(trigger()?.disabled).toBe(false))
    trigger()!.click()
    await nextTick()
    const slider = document.querySelector<HTMLInputElement>('input[type=range]')!
    slider.value = '1'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(composer.value?.effortFor()).toBe('low')
    const save = composer.value!.captureDraft()
    state.sessionId = 61
    await nextTick()
    save(61)
    expect(composer.value?.effortFor(61, 'a')).toBe('low')
    expect(composer.value?.effortFor(62, 'a')).toBeUndefined()
  } finally {
    app.unmount()
    host.remove()
    localStorage.removeItem('gugu_chat_reasoning')
  }
})

it('紧凑模式只显示模型名，悬停与分组保留同名模型来源并按原 ID 切换', async () => {
  let selected: string | null = 'first'
  const select = vi.fn(async (_sid: number, id: string | null) => { selected = id })
  const { app, host } = mountComposer({
    selectionKey: 'test:providers', read: async () => selected, select,
    list: async () => ({ items: [
      { id: 'first', model: 'deepseek-flash', provider: 'deepseek' },
      { id: 'second', model: 'DeepSeek-Flash', provider: 'openai' },
      { id: 'third', model: 'MiniMax-M4', provider: 'minimax' },
    ] }),
  }, [], { sessionId: 72 })
  try {
    const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.global.t('chatComposer.model') + '"]')!
    const provider = i18n.global.t('adminAgentUi.providerOpenai')
    const label = () => trigger().querySelector<HTMLElement>('[title]')!
    await vi.waitFor(() => expect(trigger()?.textContent?.trim()).toBe('deepseek-flash'))
    expect(label().title).toContain(i18n.global.t('adminAgentUi.providerDeepseek'))
    trigger().click()
    await nextTick()
    const options = [...document.querySelectorAll<HTMLButtonElement>('.chat-composer-option')]
    const groups = [...document.querySelectorAll('.chat-model-group-title')].map(el => el.textContent)
    expect(groups).toContain(i18n.global.t('adminAgentUi.providerDeepseek'))
    expect(groups).toContain(provider)
    expect(options[0]?.textContent?.trim()).toBe('deepseek-flash')
    expect(options[1]?.textContent?.trim()).toBe('DeepSeek-Flash')
    expect(options[2]?.textContent?.trim()).toBe('MiniMax-M4')
    options[1]!.click()
    await vi.waitFor(() => expect(trigger().textContent?.trim()).toBe('DeepSeek-Flash'))
    expect(label().title).toBe('DeepSeek-Flash · ' + provider)
    expect(select).toHaveBeenCalledWith(72, 'second')
  } finally {
    app.unmount()
    host.remove()
  }
})

it('上下键回看本人消息后恢复草稿，组合键直接引导，输入法确认不发送', async () => {
  // jsdom 不提供文本行几何，模拟单行编辑区。
  const createRange = document.createRange.bind(document)
  const ranges = vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getClientRects: () => [new DOMRect(0, 0, 100, 20)],
  }))
  const onSend = vi.fn()
  const props = reactive({
    modelValue: '草稿', sessionId: 42, streaming: true, onSend,
    messages: ['第一条', '第二条', '回复', '群友'].map((text, id) => ({
      text, id, time: '', role: id < 2 ? 'user' : id === 2 ? 'assistant' : 'member',
    })),
    'onUpdate:modelValue': (value: string) => { props.modelValue = value },
  })
  const { app, host } = mountComposer(createWebChatModelCatalog(() => 42), [], props)
  try {
    await vi.waitFor(() => expect(host.querySelector('.chat-prosemirror')).toBeTruthy())
    const editor = host.querySelector<HTMLElement>('.chat-prosemirror')!
    const press = async (key: string, modifiers: KeyboardEventInit = {}) => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }))
      await nextTick()
    }
    await press('ArrowUp')
    expect(editor.textContent).toBe('第二条')
    await press('ArrowUp')
    expect(editor.textContent).toBe('第一条')
    await press('ArrowDown')
    expect(editor.textContent).toBe('第二条')
    await press('ArrowDown')
    expect(editor.textContent).toBe('草稿')
    await press('ArrowUp')
    // 切换后即使草稿恰好相同，也不能上翻到原会话。
    props.sessionId = 43
    props.messages = []
    await nextTick()
    await press('ArrowUp')
    expect(editor.textContent).toBe('第二条')
    await press('Enter', { isComposing: true })
    expect(onSend).not.toHaveBeenCalled()
    await press('Enter', { altKey: true })
    await press('Enter', { metaKey: true })
    await press('Enter')
    expect(onSend.mock.calls).toEqual([[true], [true], []])
  } finally {
    ranges.mockRestore()
    app.unmount()
    host.remove()
  }
})

it.each(['codex', 'antigravity'] as const)('%s 引用复用编辑器原子节点，正文能从历史恢复并可整块退格删除', async author => {
  const update = vi.fn()
  const { app, host, composer } = mountComposer(createWebChatModelCatalog(() => 42), [], { 'onUpdate:modelValue': update })
  try {
    await nextTick()
    composer.value!.insertMessageQuote('第一行\n**第二行**', false, author)
    await nextTick()
    const draft = update.mock.lastCall![0] as string
    expect(draft.toLowerCase()).toContain(author)
    expect(splitChatMessageQuotes(draft + '\n继续')).toEqual({ quotes: ['第一行\n**第二行**'], body: '继续' })
    const editor = host.querySelector('.chat-prosemirror')!
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    await nextTick()
    expect(update.mock.lastCall![0]).toBe('')
    expect(editor.querySelector('blockquote')).toBeNull()
  } finally { app.unmount(); host.remove() }
})

it('单图附件按原始比例预留高度，旧附件重新挂载时复用已加载的尺寸', () => {
  const file = { name: '示例.png', ext: 'png', attach_id: 'sample-image' }
  const readImage = vi.fn(async () => new Blob())
  const mountImage = (attachment: typeof file & { _thumbUrl?: string; img_width?: number; img_height?: number }) => {
    const host = document.createElement('div')
    const app = createApp(ChatMessageRow, {
      msg: { id: 1, role: 'user', time: '', text: '', files: [attachment] },
      sessionId: null, isGroupSession: false, interactionAnswerMode: 'composer',
      copiedId: null, voicePlayingId: null, voiceBars: [],
    }).use(i18n).provide(chatAttachmentImageKey, readImage)
    app.mount(host)
    const image = host.querySelector('img')!
    return { app, image, style: image.parentElement!.style }
  }
  const known = mountImage({ ...file, _thumbUrl: 'blob:example', img_width: 400, img_height: 800 })
  try {
    expect(known.style.inlineSize).toBe('130px')
    expect(known.style.aspectRatio).toBe('400 / 800')
  } finally { known.app.unmount() }
  const first = mountImage(file)
  try {
    expect(readImage).toHaveBeenCalledWith(file.attach_id)
    Object.defineProperties(first.image, { naturalWidth: { value: 400 }, naturalHeight: { value: 800 } })
    first.image.dispatchEvent(new Event('load'))
  } finally { first.app.unmount() }
  const again = mountImage(file)
  try {
    expect(again.style.inlineSize).toBe('130px')
    expect(again.style.aspectRatio).toBe('400 / 800')
  } finally { again.app.unmount() }
})

it('仅目标草稿可独立开启持续模式，无常规档位也能选择，退出目标后清除', async () => {
  const draft = reactive({ sessionId: 10, modelValue: '/goal 验证合成数据' })
  const { app, host, composer } = mountComposer({
    selectionKey: 'test:account',
    list: async () => ({ defaultId: '7', items: [{ id: '7', model: '模型 7', persistentReasoning: true }] }),
    read: async () => null, select: async () => {},
  }, [], draft)
  try {
    const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.global.t('chatComposer.model') + '"]')
    await vi.waitFor(() => expect(trigger()?.textContent?.trim()).toBe('模型 7'))
    trigger()!.click()
    await nextTick()
    const toggle = document.querySelector<HTMLButtonElement>('.effort-persistent')!
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    toggle.click()
    await nextTick()
    expect(composer.value?.persistentGoal()).toBe(true)
    expect(host.textContent).toContain(i18n.global.t('profileByokUi.persistent'))
    draft.modelValue = '普通问题'
    await nextTick()
    expect(composer.value?.persistentGoal()).toBe(false)
    expect(document.querySelector('.effort-persistent')).toBeNull()
  } finally { app.unmount(); host.remove() }
})

it('段后来源单独成行并合并相邻引用，换行前后的导航链接保持原位', () => {
  const host = document.createElement('div')
  const result = decorateChatSources(renderChatMd([
    '参见 [帮助](https://example.test/help)。',
    '来源：[甲](https://example.test/a) [乙](https://example.test/b) [甲](https://example.test/a)',
    '下一步 [导航](https://example.test/next)。',
  ].join('\n')), [])
  host.innerHTML = sanitizeChatHtml(result.html)
  expect(result.groups.map(group => group.map(source => source.title))).toEqual([['甲','乙']])
  expect(host.querySelector('.chat-source-line')?.textContent?.trim()).toBe('来源：甲 +1')
  expect([...host.querySelectorAll('a:not(.chat-source-pill)')].map(a => a.textContent)).toEqual(['帮助','导航'])
})

it('配对引用只去掉紧邻的外括号，保留普通括号和链接外的文字', () => {
  const host = document.createElement('div')
  host.innerHTML = decorateChatSources(renderChatMd('事实（[甲](https://example.test/a)），补充[[乙](https://example.test/b)]。（见 [导航](https://example.test/help)）'), []).html
  expect(host.textContent?.trim()).toBe('事实甲，补充乙。（见 导航）')
  expect(host.querySelectorAll('.chat-source-pill')).toHaveLength(2)
})

it('数字脚注支持短注、链接和重复引用，未匹配、重复定义及代码保留原文', () => {
  const host = document.createElement('div')
  const html = renderChatMd('正文[^1]与[^1]、[^2]、[^3]、[^4]、`[^1]`。\n\n[^1]: 解释\n\n[^2]: [报告](https://example.test/doc)\n\n[^4]: 甲\n\n[^4]: 乙')
  host.innerHTML = sanitizeChatHtml(decorateChatSources(html, []).html)
  expect([...host.querySelectorAll('sup')].map(n => n.textContent)).toEqual(['1','1','2','1','2'])
  expect(host.textContent).toContain('解释')
  expect(host.querySelector('.chat-note a.chat-source-pill')?.textContent).toBe('报告')
  expect(host.querySelector('code')?.textContent).toBe('[^1]')
  expect(host.textContent).toContain('[^3]')
  expect(host.textContent).toContain('[^4]: 甲')
  expect(host.querySelectorAll('a')).toHaveLength(1)
})

it('智能视图仅显式来源说明与来源列复用胶囊，不改普通导航、动作和安全降级', () => {
  const host = document.createElement('div')
  const url = 'https://example.test/doc'
  const html = renderChatMd(['```gugu-ui', '@panel {',
    `  @hint("来源：[报告](${url}) [禁用](javascript:alert(1))")`,
    `  @text("[普通](${url})")`, `  @button("操作", url: "${url}")`,
    '  @table(columns: ["来源"]) {', `    @row(values: ["[数据](${url})"])`, '  }','}', '```'].join('\n'))
  host.innerHTML = sanitizeChatHtml(decorateChatSources(html,readChatSources([{url,title:'报告'}])).html)
  expect([...host.querySelectorAll('.chat-source-pill')].map(a=>a.textContent)).toEqual(['报告','数据'])
  expect([...host.querySelectorAll('a:not(.chat-source-pill)')].map(a=>a.textContent)).toEqual(['普通','操作'])
})

it('说明末尾连续来源使用胶囊，前后导航仍可预览，动作行不嵌套链接', () => {
  const host = document.createElement('div')
  const html = renderChatMd(['```gugu-ui', '@list {',
    '  @item("新闻", detail: "见[原文](https://example.test/doc)。**来源：**[甲](https://example.test/a)、[乙](https://example.test/b)。另见[导航](https://example.test/help)")',
    '  @item("打开", detail: "来源：[不可点击](https://example.test/x)", open: "project:7")',
    '}', '```'].join('\n'))
  host.innerHTML = sanitizeChatHtml(decorateChatSources(html, []).html)
  expect([...host.querySelectorAll('.chat-source-pill')].map(a => a.textContent)).toEqual(['甲', '乙'])
  expect([...host.querySelectorAll('a:not(.chat-source-pill)[data-chat-source]')].map(a => a.textContent)).toEqual(['原文', '导航'])
  expect(host.querySelectorAll('a')).toHaveLength(4)
  expect(host.querySelector('[data-smart-id="7"]')?.textContent).toContain('不可点击')
})

it('英文来源仅延续到连续链接，普通数字导航保留原位', () => {
  const host = document.createElement('div')
  const html = renderChatMd(['```gugu-ui', '@text("News. Sources: [Report](https://example.test/r), [Data](https://example.test/d). Page [2](https://example.test/p)")', '```'].join('\n'))
  host.innerHTML = decorateChatSources(html, []).html
  expect([...host.querySelectorAll('.chat-source-pill')].map(a => a.textContent)).toEqual(['Report', 'Data'])
  expect(host.querySelector('a:not(.chat-source-pill)')?.textContent).toBe('2')
})

it('智能视图内数字脚注只和本围栏中的唯一定义配对', () => {
  const host = document.createElement('div')
  const html = renderChatMd(['正文[^1]', '', '```gugu-ui', '@panel {', '  @text("说明[^1]")',
    '  @hint("[^1]: 资料")', '}', '```'].join('\n'))
  host.innerHTML = sanitizeChatHtml(decorateChatSources(html, []).html)
  expect(host.querySelectorAll('.chat-smart-view sup')).toHaveLength(2)
  expect(host.textContent).toContain('正文[^1]')
})

it('智能视图收尾后普通表格链接可聚焦查看真实网址并复制', async () => {
  const url = 'https://example.test/path?q=1'
  const text = ['```gugu-ui', '@table(columns: ["名称"]) {', `  @row(values: ["[完整标题](${url})"])`, '}', '```'].join('\n')
  const presenting = shallowRef(true)
  const host = document.createElement('div')
  const app = createApp({ render: () => h(GuguChatCitations, {
    html: renderChatMd(text), text, presenting: presenting.value,
  }) }).use(i18n).use(createPinia())
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  try {
    document.body.append(host)
    app.mount(host)
    expect(host.querySelector('[data-chat-source]')).toBeNull()
    presenting.value = false
    await nextTick()
    const link = host.querySelector<HTMLAnchorElement>('td a')!
    expect(link.classList.contains('chat-source-pill')).toBe(false)
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await nextTick()
    const preview = document.body.querySelector('.chat-citation-preview')!
    expect(preview.textContent).toContain('完整标题')
    expect(preview.textContent).toContain(url)
    preview.querySelector('button')!.click()
    expect(writeText).toHaveBeenCalledWith(url)
  } finally {
    app.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('生成时智能视图提前排版来源与脚注，保留展开状态，收尾才请求站点和图标', async () => {
  const url = 'https://example.org/news'
  const sources = readChatSources([{ url, title: '报道' }])
  const read = vi.fn(async () => ({ name: '示例站点' }))
  const text = ['来源：[正文](https://example.test/other)', '', '~~~gugu-ui', '@collapse("资料") {',
    `  @text("消息[^1]。来源：[报道](${url})")`, '  @hint("[^1]: 注解")', '}', '~~~'].join('\n')
  const presenting = shallowRef(true)
  const host = document.createElement('div')
  const app = createApp({ render: () => h(GuguChatCitations, {
    html: renderChatMd(text), text, sources, presenting: presenting.value,
  }) }).use(i18n).use(createPinia()).provide(chatCitationSiteKey, read)
  try {
    app.mount(host)
    await nextTick()
    const details = host.querySelector('details')!
    details.open = true
    expect(host.querySelectorAll('.chat-source-pill')).toHaveLength(1)
    expect(details.querySelector('.chat-source-pill')?.textContent).toBe('报道')
    expect(details.querySelectorAll('sup')).toHaveLength(2)
    expect(details.querySelector('img')).toBeNull()
    expect(read).not.toHaveBeenCalled()
    presenting.value = false
    await nextTick()
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(url))
    expect(host.querySelector('details[open]')).toBe(details)
    expect(details.querySelector('.chat-source-pill img')).toBeTruthy()
    expect(host.querySelectorAll('.chat-source-pill')).toHaveLength(2)
  } finally { app.unmount() }
})

it('助手代码块只在输出结束后提供运行入口，路由中不放命令', async () => {
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const { terminalsApi } = await import('@/services/api')
  const previousLocale = i18n.global.locale.value
  const list = vi.spyOn(terminalsApi, 'list').mockResolvedValue({ enabled: true, ptyEnabled: true, items: [] })
  const { takeShellCommand, terminalInput } = await import('@/views/Terminals/shellCommand')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: {} }, { path: '/terminals', name: 'Terminals', component: {} },
  ] })
  await router.push('/')
  const source = shallowRef(['```sh', 'echo sample', '```', '', '```js', 'echo other', '```'].join('\n'))
  const presenting = shallowRef(true)
  const host = document.createElement('div')
  const app = createApp({ render: () => h(GuguChatCitations, {
    html: renderChatMd(source.value), text: source.value, presenting: presenting.value,
  }) }).use(i18n).use(createPinia()).use(router)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  try {
    app.mount(host)
    await nextTick()
    expect(host.querySelector('.md-run-btn')).toBeNull()
    presenting.value = false
    await nextTick()
    expect(host.querySelectorAll('.md-copy-btn')).toHaveLength(2)
    expect(host.querySelectorAll('.md-run-btn')).toHaveLength(1)
    for (const [locale, label] of [['en-US', 'Run'], ['ja-JP', '実行'], ['zh-CN', '运行']] as const) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(host.querySelector('.md-run-btn')?.textContent).toBe(label)
    }
    host.querySelector<HTMLButtonElement>('.md-run-btn')!.click()
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('.shell-targets button')?.disabled).toBe(false), { timeout: 8000 })
    document.querySelector<HTMLButtonElement>('.shell-targets button')!.click()
    await vi.waitFor(() => expect(document.querySelector('.shell-picker code')?.textContent).toBe('echo sample'), { timeout: 8000 })
    expect(router.currentRoute.value.path).toBe('/')
    document.querySelector<HTMLButtonElement>('.confirm-dialog-cancel')!.click()
    await vi.waitFor(() => expect(document.querySelector('.confirm-dialog-confirm')).toBeNull())
    expect(router.currentRoute.value.path).toBe('/')
    host.querySelector<HTMLButtonElement>('.md-run-btn')!.click()
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('.shell-targets button')?.disabled).toBe(false), { timeout: 8000 })
    document.querySelector<HTMLButtonElement>('.shell-targets button')!.click()
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('.confirm-dialog-confirm')?.disabled).toBe(false))
    expect(list).toHaveBeenCalledTimes(2)
    document.querySelector<HTMLButtonElement>('.confirm-dialog-confirm')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('Terminals'))
    expect(router.currentRoute.value.fullPath).not.toContain('sample')
    const key = router.currentRoute.value.query.shellDraft
    expect(takeShellCommand(router, key)).toEqual({ key, command: 'echo sample', target: { directory: 'personal' } })
    expect(takeShellCommand(router, key)).toBeUndefined()
    await router.push('/')
    list.mockResolvedValue({ enabled: true, ptyEnabled: true, items: [{
      id: 'live', mode: 'interactive-pty', source: 'user', status: 'running', name: '本地服务', workspaceId: null,
    } as import('@/services/api').TerminalItem] })
    await vi.waitFor(() => expect(document.querySelector('.shell-targets')).toBeNull())
    host.querySelector<HTMLButtonElement>('.md-run-btn')!.click()
    await vi.waitFor(() => expect(document.querySelector('.shell-targets button:last-child')?.textContent).toBe('本地服务'))
    const running = document.querySelector<HTMLButtonElement>('.shell-targets button:last-child')!
    expect(document.querySelector('.shell-targets')?.textContent?.replace(/\s+/g, '')).toBe('新建终端本地服务')
    expect(running.title).toContain('个人文件')
    running.click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('Terminals'))
    expect(takeShellCommand(router, router.currentRoute.value.query.shellDraft)?.target).toEqual({ id: 'live', directory: 'personal' })
    await router.push('/')
    source.value = '```sh\npwd  # 目录\necho "hello world"\n```'
    await nextTick()
    for (const [choice, expected] of [['.shell-line', 'pwd'], ['button', terminalInput('pwd  # 目录\necho "hello world"')]] as const) {
      host.querySelector<HTMLButtonElement>('.md-run-btn')!.click()
      await vi.waitFor(() => expect(document.querySelectorAll('.shell-line')).toHaveLength(2))
      document.querySelector<HTMLButtonElement>('.shell-targets ' + choice)!.click()
      await vi.waitFor(() => expect(document.querySelector('.shell-targets button:last-child')?.textContent).toBe('本地服务'))
      document.querySelector<HTMLButtonElement>('.shell-targets button:last-child')!.click()
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('Terminals'))
      expect(takeShellCommand(router, router.currentRoute.value.query.shellDraft)?.command).toBe(expected)
      await router.push('/')
      await vi.waitFor(() => expect(document.querySelector('.shell-targets')).toBeNull())
    }
    const loop = 'for p in a b; do\n  echo "$p"\ndone'
    source.value = '```sh\n' + loop + '\n```'
    await nextTick()
    host.querySelector<HTMLButtonElement>('.md-run-btn')!.click()
    await vi.waitFor(() => expect(document.querySelectorAll('.shell-line')).toHaveLength(1))
    document.querySelector<HTMLButtonElement>('.shell-targets button')!.click()
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('.shell-new')?.disabled).toBe(false))
    document.querySelector<HTMLButtonElement>('.shell-new')!.click()
    await vi.waitFor(() => expect(document.querySelector('.shell-picker code')?.textContent).toBe(loop))
    document.querySelector<HTMLButtonElement>('.confirm-dialog-confirm')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('Terminals'))
    const input = takeShellCommand(router, router.currentRoute.value.query.shellDraft)?.command
    expect(input).toContain('for p in a b')
    expect(input).not.toMatch(/[\r\n]/)
  } finally {
    i18n.global.locale.value = previousLocale
    list.mockRestore()
    app.unmount()
    vi.unstubAllGlobals()
  }
})

// 复现实际回复的结构，使用合成网址，不写入用户的搜索记录。
it.each([true, false])('加粗来源标题单换行后十个全角竖线分隔的引用都可预览，搜索元数据 %s', withSearch => {
  const urls = Array.from({ length: 10 }, (_, i) => `https://news.example.test/story/${i}?id=${i}`)
  const sources = withSearch ? readChatSources(urls.map((url, i) => ({
    link: i === 6 ? url + '&path=sample&app=reader&redirect_pc=1' : url,
    title: '搜索标题', snippet: '搜索摘要',
  }))) : []
  const row = urls.map((url, i) => `[报道${i}](${url})`).join('｜')
  const { html, groups } = decorateChatSources(renderChatMd('**来源**：\n' + row + '\n继续阅读 [目录](https://example.test/index)'), sources)
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(html)
  expect([...host.querySelectorAll<HTMLAnchorElement>('.chat-source-pill')].map(a => a.href)).toEqual(urls)
  expect(groups.flat()[6]).toMatchObject({ title: '报道6', summary: '', url: urls[6] })
  expect(groups.flat()[7]?.summary).toBe(withSearch ? '搜索摘要' : '')
  expect(host.querySelector('a:not(.chat-source-pill)')?.textContent).toBe('目录')
})

it('跨段标题可跟加粗链接或多行引用，正文和下一段恢复导航样式', () => {
  const md = '### 参考文献\n\n**[甲](https://example.test/a)** ｜ [乙](https://example.test/b)\n[丙](https://example.test/c)\n\n[普通](https://example.test/d)'
  expect(decorateChatSources(renderChatMd(md), []).groups.flat().map(s => s.title)).toEqual(['甲', '乙', '丙'])
})

it('纯链接行可由相邻的已知来源带出简版胶囊，不扩散至操作、正文或无证据的导航组', () => {
  const sources = readChatSources([{ url: 'https://example.test/a', snippet: '已知' }])
  const md = ['[左](https://example.test/b)｜[甲](https://example.test/a) · [右](https://example.test/c)',
    '[甲](https://example.test/a)｜[下载](https://example.test/d)',
    '点这里 [甲](https://example.test/a)｜[帮助](https://example.test/help)',
    '[目录](https://example.test/index)｜[设置](https://example.test/settings)'].join('\n\n')
  const { groups } = decorateChatSources(renderChatMd(md), sources)
  expect(groups.flat().map(s => s.title)).toEqual(['左', '甲', '右', '甲', '甲'])
})

it('追踪参数只影响外观匹配，业务参数、片段和原始目标保留，摘要只给精确网址', () => {
  const page = 'https://example.test/detail'
  const exact = page + '?id=42&utm_source=news'
  const sources = readChatSources([{ url: exact, title: '原始标题', snippet: '摘要', date: '2026-01-01' }])
  const hrefs = [exact, page + '?id=42', page + '?gclid=x&id=42', page + '?id=43', page, page + '?id=42#section', page + '?id=42&path=other']
  const md = hrefs.map((url, i) => `查看 [链接${i}](${url})`).join('\n\n')
  const { groups } = decorateChatSources(renderChatMd(md), sources)
  expect(groups.flat().map(s => s.url)).toEqual(hrefs.slice(0, 3))
  expect(groups.flat().map(s => [s.title, s.summary, s.date])).toEqual([
    ['原始标题', '摘要', '2026-01-01'], ['链接1', '', ''], ['链接2', '', ''],
  ])
})
