import { withTransferStorage, subagentTransfer, type TransferStorage, type TransferDelivery } from '../attachments/transfer.js'
import { transferItems, prepareTransfer, type ReadTransfer, type TransferItems } from '@gugu/agent/attachments/transfer'
import { z } from 'zod'
import type { Json, ToolResult } from '@gugu/agent/models'
import { SubagentServiceError, type createSubagentService } from './service.js'
import type { ToolDefinition, ToolScope } from '@gugu/agent/tools/contracts'

const childId = z.string().regex(/^[0-9a-f]{8}$/u)
const childInput = z.strictObject({ childId })
export const waitInput = childInput.extend({ runId: z.string().uuid().optional(), timeout: z.number().int().min(1).max(600).optional().describe('最多等待的秒数') })
const inboxWaitInput = waitInput.partial({ childId: true }).refine(input => input.childId !== undefined || (input.timeout === undefined && input.runId === undefined))
const inspectInput = z.union([z.strictObject({include_creators:z.boolean().optional(),limit:z.number().int().min(1).max(50).optional(),cursor:z.string().min(1).max(256).optional()}),
  z.strictObject({childId,history:z.literal(true),limit:z.number().int().min(1).max(50).default(20),cursor:z.string().max(1024).optional(),runId:z.string().min(1).max(256).optional()}), z.strictObject({childId,statusOnly:z.literal(true)}), z.strictObject({ childId, round: z.number().int().min(1) }),
  z.strictObject({ childId, lastRounds: z.number().int().min(1).max(5).optional() })])
const text = (limit: number) => z.string().trim().min(1).refine(value => Array.from(value).length <= limit)
const sendToParentInput = z.strictObject({ action: z.literal('send'), target: z.literal('parent'), message: text(12_000), items: transferItems.optional() })
const messageInput = z.union([
  z.strictObject({ action: z.literal('spawn'), agentId: text(128), task: text(32_000),
    resourceRefs: z.array(text(512)).max(32).optional(), allowBackgroundReport: z.boolean().optional() }),
  z.strictObject({ action: z.literal('send'), childId, message: text(12_000), items: transferItems.optional() }),
])

/** 按可信父 Run 注册。工具输入不携带 owner 或父 Run 身份。 */
export function createSubagentServiceTools(service: ReturnType<typeof createSubagentService>, audience: 'parent' | 'child' = 'parent', backgroundWait = false, transfer?: TransferStorage & { readFiles: ReadTransfer }): ToolDefinition[] {
  function tool<T>(name: string, description: string, schema: z.ZodType<T>, effect: 'read' | 'write',
    invoke: (input: T, scope: ToolScope, callId: string, files?: TransferDelivery) => Promise<unknown>): ToolDefinition {
    const { $schema: _version, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' })
    return {
      definition: { name, schema: { ...(name==='agent_message'?{delegationAudience:audience}:{}), type: 'function', function: {
        name, description, parameters: JSON.parse(JSON.stringify({ type: 'object', ...inputSchema })) as Json,
      } } },
      effect,
      validate: input => schema.safeParse(input),
      async execute(input, scope, call): Promise<ToolResult> {
        scope.signal.throwIfAborted()
        try {
          const items = name === 'agent_message' ? (input as { items?: TransferItems }).items : undefined
          const prepared = items && await prepareTransfer(transfer?.readFiles, scope.identity, items, scope.signal)
          if (prepared?.issue) return { kind: 'completed', successful: false, mutated: false, value: prepared.issue }
          const files = prepared?.files
          const result = files && transfer
            ? await withTransferStorage(transfer, scope.identity.ownerId, files, scope.signal, attach =>
              invoke(input as T, scope, call.id, subagentTransfer(transfer, scope.identity, files, attach, (input as { message: string }).message)))
            : await invoke(input as T, scope, call.id)
          return { kind: 'completed', successful: true, mutated: false, value: result }
        } catch (error) {
          if (!(error instanceof SubagentServiceError)) throw error
          const next = error.code === 'WAIT_NOT_ALLOWED' ? '用 agent_read 查看进度，等待原轮次完成，不要重复派单。'
            : error.code === 'AGENT_UNAVAILABLE' ? '请核对当前工作区和子会话授权，不能沿用其他工作区的历史。'
            : error.code === 'SESSION_NOT_RESUMABLE' ? '先用 agent_read 核对失败或取消原因，需要重做时用 agent_create 新建子任务。'
            : error.code === 'RUN_NOT_FOUND' ? '用 agent_list({type:"subagent"}) 核对本会话可见的目标和最新执行编号。'
            : error.code === 'RUN_TERMINAL' ? '用 agent_read 读取结果，确认状态后再决定是否续聊。' : undefined
          return { kind: 'completed', successful: false, mutated: false, value: {
            error: { code: error.code, message: error.message }, ...(next && { next_action: next }),
          } }
        }
      },
    }
  }

  if (audience === 'child') return [
    tool('agent_message', '向委派当前任务的父 Agent 发送消息，可用 items 回传授权文件和图片。', sendToParentInput, 'write',
      (input, scope, id, files) => service.sendToParent(scope.identity, id, input.message, scope.signal, files)),
  ]

  return [
    tool('agent_message', '用 spawn 创建目录中的子 Agent（Searcher 的 agentId 为 builtin:searcher），用 send 向短 ID 对应的子运行追加消息及可选的 items 文件和图片。委派文件或目录时，在 resourceRefs 中提供本轮已授权的路径引用键。', messageInput, 'write',
      (input, scope, id, files) => input.action === 'spawn'
        ? service.spawn(scope.identity, id, input.agentId, { task: input.task, resourceRefs: input.resourceRefs, allowBackgroundReport: input.allowBackgroundReport }, scope.signal)
        : service.send(scope.identity, id, input.childId, input.message, scope.signal, files)),
    tool('agent_wait', '子会话默认等待最新执行，指定 runId 可核对对应执行的结果。等待本轮后台 Shell 回执时传空对象 {}，恢复后核对任务 ID。' + (backgroundWait
      ? '有运行中的后台 Shell 时，空参数登记等待并释放前台，回执到达后自动续跑。等待指定子 Agent。传入 childId，工具立即返回当前状态。若子任务尚未完成，当前 Run 会结束，完成或超时时会重新唤醒；超时后子任务继续。正文通过子任务结果回投。'
      : '等待指定子 Agent 完成并返回状态。传入 childId，当前 Run 暂停并在完成或超时时恢复；超时后子任务继续。正文通过子任务结果回投。'), inboxWaitInput, 'read',
      async (input, scope) => input.childId ? service.wait(scope.identity, input.childId, scope.signal, input.runId) : { status: 'check_inbox' }),
    tool('agent_cancel', '请求取消指定子运行。', childInput.extend({revision:z.string().min(1).max(256).optional(),runId:z.string().min(1).max(256).optional()}), 'write',
      (input, scope) => service.cancel(scope.identity, input.childId,input.revision,input.runId)),
    tool('agent_inspect', '列出子运行，或查看指定子运行的当前活动。可用 round 精查单轮，或用 lastRounds 查看最近 1 至 5 轮。', inspectInput, 'read',
      (input, scope) => 'history' in input ? service.history(scope.identity,input.childId,input.limit,input.cursor,input.runId)
        : 'statusOnly' in input ? service.inspectStatus(scope.identity, input.childId, true) : 'childId' in input ? service.inspect(scope.identity, input.childId, 'round' in input ? input.round : undefined, 'lastRounds' in input ? input.lastRounds : undefined) : service.list(scope.identity, input.limit, input.cursor, input.include_creators)),
  ]
}
