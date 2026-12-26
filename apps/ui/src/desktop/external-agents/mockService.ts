import type {
  CreateExternalSessionInput,
  ExternalAgentConnection,
  ExternalAgentDriverId,
  ExternalAgentsEvent,
  ExternalAgentsService,
  ExternalAttachment,
  ExternalDeliveryState,
  ExternalMessage,
  ExternalSessionDetail,
  ExternalSessionSummary,
  HandoffInput,
} from './types'

const DEMO_WORKSPACES = [
  '~/Projects/demo-app',
  '~/Projects/gugu-web',
  '~/Projects/notes-cli',
] as const

export { DEMO_WORKSPACES }

let idSeed = 100
function nextId(prefix: string): string {
  idSeed += 1
  return `${prefix}-${idSeed}`
}

function nowIso(): string {
  return new Date().toISOString()
}

function toSummary(detail: ExternalSessionDetail): ExternalSessionSummary {
  const lastMsg = detail.messages[detail.messages.length - 1]
  return {
    id: detail.id,
    driverId: detail.driverId,
    nativeSessionId: detail.nativeSessionId,
    title: detail.title,
    workspace: detail.workspace,
    state: detail.state,
    updatedAt: detail.updatedAt,
    messageCount: detail.messages.length,
    hasPendingInteraction: Boolean(detail.pendingInteraction && !detail.pendingInteraction.expired),
    lastPreview: lastMsg ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 80) : '暂无消息',
  }
}

function cloneDetail(detail: ExternalSessionDetail): ExternalSessionDetail {
  return {
    ...detail,
    messages: detail.messages.map(msg => ({
      ...msg,
      tools: msg.tools ? msg.tools.map(t => ({ ...t })) : undefined,
      handoffFrom: msg.handoffFrom ? { ...msg.handoffFrom } : undefined,
    })),
    pendingInteraction: detail.pendingInteraction
      ? {
          ...detail.pendingInteraction,
          options: detail.pendingInteraction.options?.map(o => ({ ...o })),
        }
      : null,
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function createMockExternalAgentsService(): ExternalAgentsService {
  const connections = new Map<ExternalAgentDriverId, ExternalAgentConnection>([
    [
      'codex',
      {
        driverId: 'codex',
        displayName: 'Codex',
        cliCommand: 'codex app-server',
        state: 'available',
        version: '0.42.0',
        accountLabel: 'local-demo@example.com',
        statusMessage: '已就绪（Mock 演示环境）',
        lastCheckedAt: nowIso(),
        installHint: '可通过官方渠道安装 Codex CLI 并执行一次原生登录后重新检测。',
        defaultModelId: 'gpt-5.3-codex',
        models: [
          { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', description: '默认编码模型' },
          { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex', description: '稳健长任务' },
          { id: 'o4-mini', label: 'o4-mini', description: '快速轻量推理' },
        ],
        capabilities: {
          discover: true,
          readHistory: true,
          resume: true,
          cancel: true,
          permission: true,
          question: true,
          modelSelect: true,
          image: true,
          audio: true,
          embeddedContext: true,
        },
      },
    ],
    [
      'antigravity',
      {
        driverId: 'antigravity',
        displayName: 'Antigravity',
        cliCommand: 'agy acp',
        state: 'available',
        version: '1.8.2',
        accountLabel: 'agy-demo',
        statusMessage: '已就绪（Mock 演示环境）',
        lastCheckedAt: nowIso(),
        installHint: '请确认本机已安装支持 ACP 协议的 Antigravity CLI 并完成登录。',
        defaultModelId: 'gemini-3-pro',
        models: [
          { id: 'gemini-3-pro', label: 'Gemini 3 Pro', description: '复杂推理与架构' },
          { id: 'gemini-3-flash', label: 'Gemini 3 Flash', description: '低延迟快速响应' },
          { id: 'claude-sonnet-4.5', label: 'Claude Sonnet 4.5', description: '代码审查与重构' },
        ],
        capabilities: {
          discover: true,
          readHistory: true,
          resume: true,
          cancel: true,
          permission: true,
          question: true,
          modelSelect: true,
          image: true,
          audio: true,
          embeddedContext: true,
        },
      },
    ],
  ])

  const sessions = new Map<string, ExternalSessionDetail>([
    [
      'sess-codex-1',
      {
        id: 'sess-codex-1',
        driverId: 'codex',
        nativeSessionId: 'thr_8a92c1',
        title: '修复列表筛选分页边界',
        workspace: '~/Projects/gugu-web',
        selectedModelId: 'gpt-5.3-codex',
        state: 'completed',
        updatedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
        messageCount: 2,
        hasPendingInteraction: false,
        lastPreview: '已定位到 offset 计算问题并补充回归用例，所有 14 条测试通过。',
        messages: [
          {
            id: 'msg-1',
            role: 'user',
            text: '检查任务列表在第二页切换筛选条件时的分页偏移量问题，并补一条回归测试。',
            createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
          },
          {
            id: 'msg-2',
            role: 'assistant',
            text: '已定位到切换筛选条件时未重置 `page` 为 1，导致请求仍携带旧的 `offset=20`。\n\n已完成以下修改：\n- 在筛选条件变化处理中统一重置分页状态；\n- 新增切换筛选后回到第一页的回归测试；\n- 相关测试 14/14 通过。',
            createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
            tools: [
              {
                toolId: 'tool-1',
                title: '编辑 src/composables/useTaskFilter.ts',
                summary: '筛选变更时重置 page = 1',
                status: 'completed',
                updatedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
              },
              {
                toolId: 'tool-2',
                title: '执行 vitest run useTaskFilter.test.ts',
                summary: '14 passed (14)',
                status: 'completed',
                updatedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
              },
            ],
          },
        ],
        pendingInteraction: null,
      },
    ],
    [
      'sess-agy-1',
      {
        id: 'sess-agy-1',
        driverId: 'antigravity',
        nativeSessionId: 'acp_3f07d4',
        title: '复核分页修复与边界风险',
        workspace: '~/Projects/gugu-web',
        selectedModelId: 'gemini-3-pro',
        state: 'waiting',
        updatedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
        messageCount: 2,
        hasPendingInteraction: true,
        lastPreview: '准备运行完整回归检查，需要你的执行许可。',
        messages: [
          {
            id: 'msg-10',
            role: 'user',
            text: '请复核 Codex 对分页偏移量问题的修复，并检查是否影响 URL 参数同步。',
            createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
            handoffFrom: {
              sessionId: 'sess-codex-1',
              sessionTitle: '修复列表筛选分页边界',
              driverId: 'codex',
            },
          },
          {
            id: 'msg-11',
            role: 'assistant',
            text: '已阅读 `useTaskFilter.ts` 变更，逻辑清晰。我准备执行一次包含 URL 同步用例的测试集来确认没有回归。',
            createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
            tools: [
              {
                toolId: 'tool-10',
                title: '读取 diff 与关联调用方',
                summary: '已核对 3 个文件',
                status: 'completed',
                updatedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
              },
            ],
          },
        ],
        pendingInteraction: {
          requestId: 'req-perm-1',
          deliveryId: 'dlv-agy-1',
          kind: 'permission',
          title: '允许执行测试命令？',
          target: 'pnpm test tests/useTaskFilter.test.ts',
          risk: 'low',
          description: 'Antigravity 请求在 ~/Projects/gugu-web 中运行测试命令，仅读取源码与运行单测。',
          options: [
            { id: 'allow_once', label: '允许本次执行', kind: 'allow_once' },
            { id: 'deny', label: '拒绝', kind: 'deny' },
          ],
          createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
        },
      },
    ],
    [
      'sess-codex-unknown',
      {
        id: 'sess-codex-unknown',
        driverId: 'codex',
        nativeSessionId: 'thr_5b10e9',
        title: '依赖升级检查（待核对）',
        workspace: '~/Projects/demo-app',
        selectedModelId: 'gpt-5.3-codex',
        state: 'unknown',
        updatedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
        messageCount: 1,
        hasPendingInteraction: false,
        lastPreview: '连接中断，暂未取得原生轮次终态。',
        lastError: '投递回执丢失，已阻止重复发送。请先核对原生会话状态。',
        messages: [
          {
            id: 'msg-20',
            role: 'user',
            text: '检查 demo-app 的过时依赖，先输出升级清单，不要直接修改锁文件。',
            createdAt: new Date(Date.now() - 25 * 60_000).toISOString(),
          },
        ],
        pendingInteraction: null,
      },
    ],
  ])

  const cancelFlags = new Set<string>()

  async function runSimulatedTurn(
    detail: ExternalSessionDetail,
    userText: string,
    onEvent: (event: ExternalAgentsEvent) => void,
    handoffFrom?: ExternalMessage['handoffFrom'],
    attachments?: readonly ExternalAttachment[],
  ) {
    const deliveryId = nextId('dlv')
    const userMsg: ExternalMessage = {
      id: nextId('msg'),
      role: 'user',
      text: userText,
      createdAt: nowIso(),
      attachments: attachments?.length ? attachments.map(item => ({ ...item })) : undefined,
      handoffFrom,
    }
    const nextMessages = [...detail.messages, userMsg]
    detail.messages = nextMessages
    detail.state = 'recorded'
    detail.updatedAt = nowIso()
    detail.lastError = undefined
    onEvent({ type: 'state.changed', sessionId: detail.id, deliveryId, state: 'recorded' })
    onEvent({ type: 'message.completed', sessionId: detail.id, deliveryId, message: userMsg })

    await delay(140)
    if (cancelFlags.has(detail.id)) {
      cancelFlags.delete(detail.id)
      detail.state = 'cancelled'
      onEvent({ type: 'run.cancelled', sessionId: detail.id, deliveryId, state: 'cancelled' })
      return
    }

    detail.state = 'running'
    onEvent({ type: 'state.changed', sessionId: detail.id, deliveryId, state: 'running' })

    const assistantId = nextId('msg')
    const toolId = nextId('tool')
    const toolRunning = {
      toolId,
      title: detail.driverId === 'codex' ? '分析工作区文件变更' : '检索相关模块引用',
      summary: '执行中…',
      status: 'running' as const,
      updatedAt: nowIso(),
    }
    onEvent({ type: 'tool.updated', sessionId: detail.id, deliveryId, messageId: assistantId, tool: toolRunning })

    const attSummary = attachments?.length
      ? `已收到 ${attachments.length} 个附件（${attachments.map(a => a.kind === 'audio' ? `语音 ${a.durationSecs ?? 0}s` : a.name).join('、')}）。`
      : ''
    const chunks = [
      `已收到请求（${detail.driverId === 'codex' ? 'Codex' : 'Antigravity'} · ${detail.selectedModelId ?? '默认模型'}）。`,
      attSummary,
      '正在核对目标目录 ',
      `\`${detail.workspace}\` `,
      '的相关上下文与约束。\n\n',
      '模拟结论：\n- 当前附件、语音与模型切换交互正常；\n- 接入 Phase 3 真实驱动后，此处将通过协议能力协商发送原生内容块。',
    ].filter(Boolean)

    let built = ''
    for (const chunk of chunks) {
      await delay(180)
      if (cancelFlags.has(detail.id)) {
        cancelFlags.delete(detail.id)
        const stoppedMsg: ExternalMessage = {
          id: assistantId,
          role: 'assistant',
          text: `${built}\n\n（已按用户要求停止）`,
          createdAt: nowIso(),
          tools: [{ ...toolRunning, status: 'failed', summary: '已取消', updatedAt: nowIso() }],
        }
        detail.messages = [...detail.messages, stoppedMsg]
        detail.state = 'cancelled'
        detail.updatedAt = nowIso()
        onEvent({ type: 'message.completed', sessionId: detail.id, deliveryId, message: stoppedMsg })
        onEvent({ type: 'run.cancelled', sessionId: detail.id, deliveryId, state: 'cancelled' })
        return
      }
      built += chunk
      onEvent({ type: 'message.delta', sessionId: detail.id, deliveryId, messageId: assistantId, text: chunk })
    }

    const toolDone = {
      ...toolRunning,
      status: 'completed' as const,
      summary: '已检查 2 个文件',
      updatedAt: nowIso(),
    }
    onEvent({ type: 'tool.updated', sessionId: detail.id, deliveryId, messageId: assistantId, tool: toolDone })

    const shouldAskQuestion = userText.includes('提问') || userText.includes('?') || userText.includes('？')
    if (shouldAskQuestion && !detail.pendingInteraction) {
      const assistantMsg: ExternalMessage = {
        id: assistantId,
        role: 'assistant',
        text: built,
        createdAt: nowIso(),
        tools: [toolDone],
      }
      detail.messages = [...detail.messages, assistantMsg]
      detail.state = 'waiting'
      detail.updatedAt = nowIso()
      const interaction = {
        requestId: nextId('req'),
        deliveryId,
        kind: 'question' as const,
        title: '请确认处理方式',
        risk: 'low' as const,
        description: '需要进一步确认你是希望仅输出排查报告，还是同时生成补丁？',
        placeholder: '输入回答，例如：仅输出排查报告',
        createdAt: nowIso(),
      }
      detail.pendingInteraction = interaction
      onEvent({ type: 'message.completed', sessionId: detail.id, deliveryId, message: assistantMsg })
      onEvent({ type: 'interaction.requested', sessionId: detail.id, deliveryId, interaction })
      return
    }

    const assistantMsg: ExternalMessage = {
      id: assistantId,
      role: 'assistant',
      text: built,
      createdAt: nowIso(),
      tools: [toolDone],
    }
    detail.messages = [...detail.messages, assistantMsg]
    detail.state = 'completed'
    detail.updatedAt = nowIso()
    onEvent({ type: 'message.completed', sessionId: detail.id, deliveryId, message: assistantMsg })
    onEvent({ type: 'run.completed', sessionId: detail.id, deliveryId, state: 'completed' })
  }

  return {
    isMock: true,

    async listConnections() {
      await delay(120)
      return [...connections.values()].map(item => ({ ...item, capabilities: { ...item.capabilities } }))
    },

    async probeConnection(driverId) {
      await delay(420)
      const current = connections.get(driverId)
      if (!current) throw new Error('未知驱动')
      const next: ExternalAgentConnection = {
        ...current,
        state: 'available',
        statusMessage: '探测完成（Mock 演示环境）',
        lastCheckedAt: nowIso(),
      }
      connections.set(driverId, next)
      return { ...next, capabilities: { ...next.capabilities } }
    },

    async listSessions() {
      await delay(100)
      return [...sessions.values()]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(toSummary)
    },

    async getSession(sessionId) {
      await delay(60)
      const found = sessions.get(sessionId)
      return found ? cloneDetail(found) : null
    },

    async createSession(input: CreateExternalSessionInput) {
      await delay(120)
      const id = nextId(`sess-${input.driverId}`)
      const conn = connections.get(input.driverId)
      const detail: ExternalSessionDetail = {
        id,
        driverId: input.driverId,
        nativeSessionId: `${input.driverId === 'codex' ? 'thr' : 'acp'}_${idSeed}`,
        title: input.title?.trim() || `${input.driverId === 'codex' ? 'Codex' : 'Antigravity'} 新任务`,
        workspace: input.workspace,
        selectedModelId: conn?.defaultModelId,
        state: 'idle',
        updatedAt: nowIso(),
        messageCount: 0,
        hasPendingInteraction: false,
        lastPreview: '暂无消息',
        messages: [],
        pendingInteraction: null,
      }
      sessions.set(id, detail)
      return cloneDetail(detail)
    },

    async setSessionModel(sessionId, modelId) {
      await delay(80)
      const detail = sessions.get(sessionId)
      if (!detail) throw new Error('会话不存在')
      detail.selectedModelId = modelId
      detail.updatedAt = nowIso()
      return cloneDetail(detail)
    },

    async sendMessage(sessionId, text, onEvent, attachments) {
      const detail = sessions.get(sessionId)
      if (!detail) throw new Error('会话不存在')
      if (detail.state === 'unknown') throw new Error('当前会话状态未知，请先核对后再发送')
      if (detail.state === 'running' || detail.state === 'waiting' || detail.state === 'stopping') {
        throw new Error('当前会话有在途任务，请等待完成或先停止')
      }
      await runSimulatedTurn(detail, text, onEvent, undefined, attachments)
    },

    async respondInteraction(sessionId, requestId, payload, onEvent) {
      const detail = sessions.get(sessionId)
      if (!detail || !detail.pendingInteraction) throw new Error('没有待处理的交互请求')
      if (detail.pendingInteraction.requestId !== requestId) throw new Error('交互请求已失效')
      const interaction = detail.pendingInteraction
      detail.pendingInteraction = null
      onEvent({ type: 'interaction.closed', sessionId, requestId })

      const isDeny = payload.optionId === 'deny'
      detail.state = 'running'
      detail.updatedAt = nowIso()
      onEvent({ type: 'state.changed', sessionId, deliveryId: interaction.deliveryId, state: 'running' })
      await delay(280)

      const replyText = interaction.kind === 'permission'
        ? (isDeny ? '已按你的选择拒绝执行该命令，未产生任何修改。' : '已获得本次执行许可，模拟命令执行完毕（14 passed, 0 failed）。')
        : `已收到你的回答：「${payload.answer || '（空）'}」。我会按此约束继续处理。`

      const assistantMsg: ExternalMessage = {
        id: nextId('msg'),
        role: 'assistant',
        text: replyText,
        createdAt: nowIso(),
      }
      detail.messages = [...detail.messages, assistantMsg]
      detail.state = 'completed'
      detail.updatedAt = nowIso()
      onEvent({ type: 'message.completed', sessionId, deliveryId: interaction.deliveryId, message: assistantMsg })
      onEvent({ type: 'run.completed', sessionId, deliveryId: interaction.deliveryId, state: 'completed' })
    },

    async cancelTurn(sessionId) {
      const detail = sessions.get(sessionId)
      if (!detail) throw new Error('会话不存在')
      if (detail.state === 'waiting') {
        detail.pendingInteraction = null
        detail.state = 'cancelled'
        detail.updatedAt = nowIso()
        return cloneDetail(detail)
      }
      if (detail.state === 'running' || detail.state === 'recorded') {
        cancelFlags.add(sessionId)
        detail.state = 'stopping'
        detail.updatedAt = nowIso()
      }
      return cloneDetail(detail)
    },

    async reconcileSession(sessionId) {
      await delay(350)
      const detail = sessions.get(sessionId)
      if (!detail) throw new Error('会话不存在')
      if (detail.state === 'unknown') {
        const reconciledState: ExternalDeliveryState = 'completed'
        detail.state = reconciledState
        detail.lastError = undefined
        detail.updatedAt = nowIso()
        detail.messages = [
          ...detail.messages,
          {
            id: nextId('msg'),
            role: 'system',
            text: '已向原生会话核对终态：上次任务已完成（Mock 演示结果）。现可继续发送消息。',
            createdAt: nowIso(),
          },
        ]
      }
      return cloneDetail(detail)
    },

    async handoffExcerpt(input: HandoffInput, onEvent) {
      const source = sessions.get(input.sourceSessionId)
      const target = sessions.get(input.targetSessionId)
      if (!source || !target) throw new Error('来源或目标会话不存在')
      await runSimulatedTurn(target, input.excerpt, onEvent, {
        sessionId: source.id,
        sessionTitle: source.title,
        driverId: source.driverId,
      })
    },

    async unlinkSession(sessionId) {
      await delay(100)
      sessions.delete(sessionId)
    },
  }
}
