import { computed, ref, inject, provide, type InjectionKey } from 'vue'
import type { ExternalSessionDetail, ExternalAgentConnection } from '@gugu/external-agents/contracts'
import { getDemoLocale } from '../i18n'

export type Channel = 'wechat' | 'qq' | 'telegram' | 'feishu'
const storyKey: InjectionKey<Story> = Symbol('agent-story')
export function useStory() {
  const story = inject(storyKey)
  if (!story) throw new Error('Missing demo scenario')
  return story
}

type Agent = {
  id: 'gugu' | 'codex' | 'antigravity' | 'workbuddy' | 'dsh' | 'minimax'
  name: string
  title: string
  task?: string
  detail?: string
  result?: string
}
type Story = {
  agents: Agent[]
  phase: import('vue').Ref<number>
  channel: Channel
  english: boolean
  locale: string
  request: string
  ack: string
  summary: string
  gugu: string
}
export function provideStory(channel: Channel, still: boolean): Story {
  const locale = getDemoLocale()
  const english = locale === 'en-US'
  const t = (zh: string, en: string, ja: string) => (english ? en : locale === 'ja-JP' ? ja : zh)
  const gugu = t('咕咕', 'Gugu', 'Gugu')
  const request = t(
    '帮我检查咖啡节报名页。让 Codex 看手机布局，Antigravity 测报名流程。',
    'Have Codex check the festival page on mobile and Antigravity test signup.',
    'コーヒー祭の申込ページを確認して。Codex はスマホ表示、Antigravity は申込手順をお願い。',
  )
  const ack = t('好，检查完我会在这里汇总。', 'I will report back here.', '両方の結果をここにまとめます。')
  const summary = t(
    '两项检查都通过了。\n\n手机布局 · Codex\n三种屏宽下，报名按钮都完整可见。\n\n报名流程 · Antigravity\n提交、确认邮件、防重复报名，3 项全部通过。',
    'Both checks passed.\n\nLayout · Codex\nThe signup button fits at all three screen widths.\n\nSignup · Antigravity\n3/3 passed. Duplicate signups blocked.',
    '両方とも問題ありません。どの画面幅でもボタンが見え、重複申込も防げました。',
  )
  const agents: Agent[] = [
    { id: 'gugu', name: gugu, title: t('咖啡节上线检查', 'Festival launch check', 'コーヒー祭の申込ページ') },
    {
      id: 'codex',
      name: 'Codex',
      title: t('手机端布局检查', 'Mobile layout', 'スマホ表示'),
      task: t('检查手机上的报名按钮', 'Check the signup button', 'スマホで申込ボタンを確認'),
      result: t(
        '375、390、430 px 下均完整可见',
        'Visible at 375, 390 and 430 px',
        '375、390、430 px で表示を確認',
      ),
      detail: t(
        '检查了三种手机宽度，按钮和文字都没有被截断，页面没有横向滚动。',
        'The label and button fit at all three widths. No horizontal scrolling.',
        '3 種類の画面幅でボタンと文字がすべて表示されました。',
      ),
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      title: t('报名流程回归', 'Signup tests', '申込手順'),
      task: t('验证完整报名流程', 'Test the signup flow', '申込手順を確認'),
      result: t('3 / 3 通过，重复报名已拦截', '3/3 passed, duplicates blocked', '3 / 3 合格、重複防止を確認'),
      detail: t(
        '新用户提交成功，确认邮件已送达测试邮箱。再次提交同一地址时，页面提示已报名。',
        'Signup succeeded and the test inbox received a confirmation. A second submission was blocked.',
        '確認メールが届き、同じアドレスでの重複申込も防げました。',
      ),
    },
    {
      id: 'workbuddy',
      name: 'WorkBuddy',
      title: t('整理参展商资料', 'Vendor notes', '出展者資料の整理'),
      task: t('按展位整理参展商资料', 'Group vendors by booth', 'ブースごとに整理'),
      detail: t(
        '已按展位整理 12 家咖啡店的简介和菜单。',
        'Sorted the profiles and menus of 12 coffee shops by booth.',
        '12 店舗の紹介とメニューを整理しました。',
      ),
    },
    {
      id: 'dsh',
      name: 'DeepSeek Harness',
      title: t('活动页英文校对', 'English copy', '英語版の校正'),
      task: t('核对英文活动时间', 'Check the English dates', '英語版の日時を確認'),
      detail: t(
        '英文版的日期与中文版一致。',
        'The dates match the Chinese version.',
        '日本語版と日時が一致しました。',
      ),
    },
    {
      id: 'minimax',
      name: 'MiniMax Code',
      title: t('报名页脚本检查', 'Script check', '申込ページのスクリプト確認'),
      task: t('检查报名页脚本', 'Check the signup script', '申込ページのスクリプトを確認'),
      detail: t(
        '报名页的表单脚本没有报错，提交按钮可以正常点击。',
        'The signup form script runs without errors and the submit button works.',
        '申込フォームのスクリプトにエラーはなく、送信ボタンも正常に動きます。',
      ),
    },
  ]
  const phase = ref(still ? 5 : 0)

  const story = { agents, phase, channel, english, request, ack, summary, gugu, locale }
  provide(storyKey, story)
  return story
}
const models = ['MiniMax-M3.1-Flash', 'GPT-6-Luna', 'Gemini Flash', 'Hy4.1 flash', 'DeepSeek-V4-Pro', 'MiniMax-M3.1']
export const time = new Date().setHours(9, 41, 0, 0)
export function useExternalAgents() {
  const { phase, agents, request, ack, summary } = useStory()
  const driverFilter = ref('all')
  const searchQuery = ref('')
  const selectedSessionId = ref('gugu:1')
  const connections = ref<ExternalAgentConnection[]>(
    agents.slice(1).map((a) => ({
      driverId: a.id,
      displayName: a.name,
      state: 'available',
      mcpEnabled: true,
      cliCommand: '',
      installHint: '',
      capabilities: {
        discover: true,
        readHistory: true,
        resume: true,
        cancel: true,
        permission: true,
        question: true,
        modelSelect: true,
        image: true,
        audio: false,
        embeddedContext: true,
      },
    })),
  )
  const sessions = computed<ExternalSessionDetail[]>(() =>
    agents.map((a, i) => {
      const completed = i > 2 || phase.value >= [5, 3, 4][i]!
      const createdAt = new Date(time + i * 1000).toISOString()
      return {
        id: i === 0 ? 'gugu:1' : a.id,
        sessionNumber: i + 1,
        driverId: a.id,
        workspace: 'coffee-fest',
        title: a.title,
        state: completed ? 'completed' : i === 0 || phase.value >= 2 ? 'running' : 'idle',
        updatedAt: new Date(Date.now() - i * 60000).toISOString(),
        messageCount: 2,
        hasPendingInteraction: false,
        lastPreview: '',
        directoryId: 'coffee',
        approval: 'full',
        pendingInteraction: null,
        selectedModelId: models[i],
        models: [{ id: models[i]!, label: models[i]! }],
        messages: [
          {
            id: '1',
            role: 'user',
            text: a.task || request,
            createdAt,
            handoffFrom:
              i === 1 || i === 2
                ? { driverId: 'gugu', sessionNumber: 1, sessionTitle: agents[0]!.title }
                : undefined,
          },
          {
            id: '2',
            role: 'assistant',
            text: completed ? a.detail || summary : ack,
            createdAt,
            tools: [
              {
                toolId: 'check',
                title: 'shell',
                description: a.title,
                updatedAt: createdAt,
                durationMs: 1750,
                status: completed ? 'completed' : 'running',
                summary: a.result,
              },
            ],
          },
        ],
      }
    }),
  )
  const selectedDetail = computed(() => sessions.value.find((a) => a.id === selectedSessionId.value))
  const noop = () => {}
  return {
    sessions,
    connections,
    driverFilter,
    selectedSessionId,
    searchQuery,
    selectedDetail,
    displayedDetail: selectedDetail,
    selectedConnection: computed(() =>
      connections.value.find((a) => a.driverId === selectedDetail.value?.driverId),
    ),
    filteredSessions: computed(() =>
      sessions.value.filter(
        (a) =>
          (driverFilter.value === 'all' || driverFilter.value === a.driverId) &&
          (a.title + ' ' + a.workspace).toLowerCase().includes(searchQuery.value.toLowerCase()),
      ),
    ),
    selectSession(id: string) {
      selectedSessionId.value = id
    },
    setInitialModel: noop,
    loadInitial: noop,
    refreshAll: noop,
    backToListOnNarrow: noop,
    deleteSession: noop,
    probe: noop,
    refreshUsage: noop,
    listModels: async () => [],
    sendCurrentMessage: async () => false,
    listScrollTop: ref(0),
    sessionBadges: ref({}),
    draftIds: ref(new Set<string>()),
    draftText: ref(''),
    canSendInSelected: ref(true),
    canConfigureSelected: ref(true),
    initialLoading: ref(false),
    showDetailOnNarrow: ref(false),
    refreshing: ref(false),
    creating: ref(false),
    locating: ref(false),
    loggingIn: ref(null),
    changingMcp: ref(null),
    detailLoading: ref(false),
    detailFromCache: ref(false),
    reconciling: ref(false),
    savingPreference: ref(false),
    switchingWorkspace: ref(false),
    opening: ref(false),
  }
}
