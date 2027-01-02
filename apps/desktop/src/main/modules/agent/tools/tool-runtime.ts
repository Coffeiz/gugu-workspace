import { collaborationEventName, collaborationDirectory } from '@gugu/agent/tools/agents/directory'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { PreparedToolDefinition, RunIdentity } from '@gugu/agent/models'
import type { ToolPort } from '@gugu/agent/ports'
import type { ToolDefinition } from '@gugu/agent/tools/contracts'
import type { AgentSkillRuntimePorts } from '@gugu/core/skills'
import type { McpToolLookup } from '@gugu/core/mcp/tool-directory'
import type { AgentUsagePort } from '@gugu/agent/tools/agents/usage'
import type { createDesktopMcpCrypto } from '@gugu/core/host/tools'
import type { createOwnerToolRegistry } from '@gugu/agent-host/tools/owner'
import { createNodeProviderTransport, desktopTransportOptions, type NodeProviderTransportOptions } from '@gugu/model-gateway/providers/transport/node'
import { createDesktopMcpAgentRuntime } from '@gugu/core/mcp/desktop-agent-runtime'
import { createChatToolRegistry } from '@gugu/agent-host/tools/chat'
import { createMcpAgentToolPorts, type AgentMcpToolPortsOptions } from '@gugu/core/mcp/agent-tools'
import { createToolRegistry } from '@gugu/agent/tools/registry'
import { createSearchToolsTool, createUseSkillTool } from '@gugu/agent/tools/meta/index'
import { createTimeTool, type ToolClock } from '@gugu/agent/tools/time/index'
import { createCallToolAdapter, rejectAdapterCall, resolveCallTool } from '@gugu/agent/tools/meta/call-adapter'
import { createGroupContextSearchTool } from '@gugu/agent/tools/im/group-context'
import { createDesktopGroupContextSearch } from '@gugu/core/host/im'
import { desktopImGroupRunEvent } from '@gugu/core/host/im'
import { createHttpGetTool, type HttpGetPort } from '@gugu/agent/tools/web/index'
import { imCanUseTool, imFilePathPermission, imUnavailableTool } from '@gugu/agent/scenes/im/index'
import { canonicalAgentToolName } from '@gugu/agent/tools/configuration'

export function createDesktopToolRuntime(options: {
  db: SqlDataRuntime['db']
  ownerId: string
  sessionId: number
  interactive: boolean
  imSession: boolean
  groupChat: boolean
  registry: ReturnType<typeof createOwnerToolRegistry>
  mcpCrypto: ReturnType<typeof createDesktopMcpCrypto>
  mcpConfirmation?: AgentMcpToolPortsOptions['confirmation']
  authorizeMcp?: (identity: RunIdentity, signal: AbortSignal) => Promise<boolean>
  resolveProxy: NodeProviderTransportOptions['resolveProxy']
  authorize: (identity: RunIdentity) => Promise<boolean>
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  configuredAgentTools: (names: readonly string[], signal?: AbortSignal) => Promise<string[]>
  desktopPrivateImOwner: (identity: RunIdentity, signal?: AbortSignal) => Promise<Parameters<typeof imCanUseTool>[0] | null>
  skills: AgentSkillRuntimePorts
  agentClock: ToolClock
  groupScheduleList: ToolDefinition
  scheduleWrites: readonly ToolDefinition[]
  scheduleImTarget: (identity: RunIdentity) => Promise<unknown>
  researchAvailable: unknown
  imageSearchAvailable: unknown
  deepResearch: ToolDefinition
  imageSearch: ToolDefinition
  memberImageSearch?: ToolDefinition
  webSearch: ToolDefinition | undefined
  httpGet: HttpGetPort
  viewMedia: ToolDefinition
  sendFile: ToolDefinition | undefined
  memberSendFile?: ToolDefinition
  delegationTools: () => readonly ToolDefinition[]
  agentUsage?: AgentUsagePort
}) {
  const { db, ownerId, sessionId, interactive, imSession, groupChat, registry, mcpCrypto,
    resolveProxy, authorize, hostRequest, configuredAgentTools, desktopPrivateImOwner, skills, agentClock,
    groupScheduleList, scheduleWrites, scheduleImTarget, researchAvailable, imageSearchAvailable, deepResearch,
    imageSearch, webSearch, httpGet, sendFile, delegationTools, agentUsage } = options
  // 可用性只决定是否开放新调用。已有调用的收据查询保留原工具的参数校验与运行授权。
  const recoveryTools = [
    ...(researchAvailable === true ? [] : [deepResearch]),
    ...(imageSearchAvailable === true ? [] : [imageSearch]),
  ]
  const unavailableSearch = new Set(recoveryTools.map(tool => tool.definition.name))
  const searchRecovery = createToolRegistry({ tools: recoveryTools, authorize }).tools
  const mcpRuntime = createDesktopMcpAgentRuntime(db, ownerId, mcpCrypto, {
    transport: () => createNodeProviderTransport({ ...desktopTransportOptions(false, resolveProxy),
      connectTimeoutMs: 10_000, writeTimeoutMs: 10_000 }),
    builtinNames: async () => new Set(registry.catalog().map(tool => tool.name)),
  })
  const mcpTools = createChatToolRegistry(registry, options.mcpConfirmation ? {
    directory: mcpRuntime.directory,
    services: mcpRuntime.services,
    runtime: mcpRuntime,
    confirmation: options.mcpConfirmation,
    configured: async (_identity, name) => (await configuredAgentTools([name])).length === 1,
    async authorize(identity, _name, signal) {
      signal?.throwIfAborted()
      return identity.ownerId === ownerId && identity.sessionId === String(sessionId) && await authorize(identity)
        && (await options.authorizeMcp?.(identity, signal ?? new AbortController().signal) ?? true)
    },
  } : undefined)
  async function authorizeGroupTool(identity: RunIdentity, name: string, signal?: AbortSignal) {
    if (!await authorize(identity)) return false
    const receipt = await desktopImGroupRunEvent(db, identity)
    return receipt !== null && await hostRequest('agent.im.authorizeGroupTool', { ...receipt, name }, signal) === true
  }
  const groupSkillRegistry = {
    async catalog(identity: RunIdentity) {
      return (await configuredTools(identity)).some(tool => tool.name === 'use_skill')
        ? skills.skills.catalog(identity) : []
    },
  }
  const groupDefinitions = [
    createTimeTool(agentClock), createCallToolAdapter(), createSearchToolsTool(identity => configuredTools(identity), groupSkillRegistry),
    createUseSkillTool(skills),
    groupScheduleList, ...scheduleWrites,
    createGroupContextSearchTool(createDesktopGroupContextSearch(db, identity => authorizeGroupTool(identity, 'group_context_search'))),
    ...(webSearch ? [webSearch] : []),
    ...(imageSearchAvailable === true ? [imageSearch] : []),
    createHttpGetTool(httpGet), options.viewMedia,
    ...(sendFile ? [sendFile] : []),
  ]
  const groupNames = new Set(groupDefinitions.map(tool => tool.definition.name))
  const inherited = groupChat ? registry.registrations(groupNames) : undefined
  const groupRegistry = inherited ? createToolRegistry({
    ...inherited,
    unavailableTool: imUnavailableTool,
    tools: [...groupDefinitions, ...(inherited.tools ?? [])],
    async authorize(identity, name) {
      if (!(await configuredAgentTools([name])).length || !await authorizeGroupTool(identity, name)) return false
      if (['list_scheduled_tasks', 'create_scheduled_task', 'update_scheduled_task'].includes(name))
        return Boolean(await scheduleImTarget(identity))
      return true
    },
  }) : undefined
  const groupTools = groupRegistry ? createMcpAgentToolPorts({
    base: groupRegistry,
    directory: mcpRuntime.directory,
    services: mcpRuntime.services,
    runtime: mcpRuntime,
    confirmation: options.mcpConfirmation,
    configured: async (_identity, name, signal) => (await configuredAgentTools([name], signal)).length === 1,
    async authorize(identity, name, signal = new AbortController().signal) {
      return (await options.authorizeMcp?.(identity, signal) ?? true) && await authorizeGroupTool(identity, name, signal)
    },
  }) : undefined
  const delegation = (imSession || interactive) ? createToolRegistry({
    tools: delegationTools(), authorize,
  }) : undefined
  const delegationNames = new Set(delegation?.catalog().map(tool => tool.name))
  async function authorizedTools(identity: RunIdentity, lookup?: McpToolLookup): Promise<PreparedToolDefinition[]> {
    if (groupTools) {
      const [group, delegated] = await Promise.all([
        groupTools.capabilities(identity, lookup),
        lookup?.server || !delegation ? [] : delegation.capabilities(identity),
      ])
      const allowedDelegation = await Promise.all(delegated.filter(tool => delegationNames.has(tool.name)
        && canonicalAgentToolName(tool.name) !== 'call_tool').map(async tool =>
        await authorizeGroupTool(identity, tool.name) ? tool : null))
      const restricted = group.some(tool => tool.name === 'send_item' || tool.name === 'image_search')
        && !await authorizeGroupTool(identity, imFilePathPermission)
      const visible = restricted ? group.map(tool => {
        const member = tool.name === 'send_item' ? options.memberSendFile : tool.name === 'image_search' ? options.memberImageSearch : undefined
        return member ? { ...tool, schema: member.definition.schema } : tool
      }) : group
      return [...visible, ...allowedDelegation.filter((tool): tool is PreparedToolDefinition => tool !== null)]
    }
    const actor = imSession ? await desktopPrivateImOwner(identity) : null
    if (imSession && !actor) return []
    const definitions = [...await mcpTools.capabilities(identity, lookup),
      ...(lookup?.server || !delegation ? [] : await delegation.capabilities(identity))]
    const allowed = new Set(await configuredAgentTools(definitions.map(tool => tool.name).filter(name => !actor || imCanUseTool(actor, name))))
    return definitions.filter(tool => allowed.has(tool.name))
  }
  async function configuredTools(identity: RunIdentity, lookup?: McpToolLookup) {
    let definitions = await authorizedTools(identity, lookup)
    // 与 packages/agent/src/context/prepare.ts 的动态 gate 对齐：无在线且支持额度查询的驱动时不暴露 agent_usage。
    if (definitions.some(tool => tool.name === 'agent_usage')) {
      const drivers = agentUsage ? await agentUsage.drivers(identity).catch(() => null) : null
      if (!drivers || !drivers.length) definitions = definitions.filter(tool => tool.name !== 'agent_usage')
    }
    const names = collaborationDirectory(definitions).tools.map(t => t.name).filter(n => n.startsWith('agent_'))
    if (!names.length) return definitions
    const allowed = new Set(await configuredAgentTools(names))
    const denied = names.filter(n => !allowed.has(n))
    if (!denied.length) return definitions
    return definitions.map(tool => /^(session|agent)_/.test(tool.name) ?
      { ...tool, schema: { ...tool.schema, disabledCollaboration: denied } } : tool)
  }
  async function mayForward(name: string, identity: RunIdentity, signal?: AbortSignal) {
    const allowed = new Set((await configuredTools(identity, name.startsWith('mcp_') ? { names: [name] } : undefined)).map(tool => tool.name))
    signal?.throwIfAborted()
    return allowed.has('call_tool') && allowed.has(canonicalAgentToolName(name))
  }
  async function receiptTools(call: Parameters<ToolPort['reconcile']>[0], identity: RunIdentity, signal?: AbortSignal) {
    if (imSession && !groupTools) {
      const actor = await desktopPrivateImOwner(identity, signal)
      if (!actor || !imCanUseTool(actor, call.name)) return null
    }
    if (delegation && delegationNames.has(call.name)) return delegation.tools
    if (groupTools) return groupTools.tools
    if (unavailableSearch.has(call.name)) {
      if (call.adapter === 'call_tool' && !await mayForward('call_tool', identity, signal)) return null
      return searchRecovery
    }
    if (call.adapter === 'call_tool' && !await mayForward(call.name, identity, signal)) return null
    return mcpTools.tools
  }
  const tools: ToolPort = {
    ...(groupTools?.tools ?? mcpTools.tools),
    ...(imSession ? { unavailableTool: imUnavailableTool } : {}),
    async resolveCall(call, identity, signal) {
      const target = resolveCallTool(call)
      if ('error' in target) return target
      if (!await mayForward(target.call.name, identity, signal))
        return imSession ? imUnavailableTool(target.call.name) : { error: '工具不存在或未开放' }
      return { call: { ...target.call, adapter: 'call_tool' } }
    },
    async dispatch(call, scope) {
      const action = collaborationEventName(call.name, call.input)
      if (action.startsWith('agent_') && !(await configuredAgentTools([action], scope.signal)).length)
        return rejectAdapterCall('工具不存在或未开放')
      if (imSession && !groupTools) {
        const actor = await desktopPrivateImOwner(scope.identity, scope.signal)
        if (!actor || !imCanUseTool(actor, call.name)) {
          const rejection = imUnavailableTool(call.name)
          return rejectAdapterCall(rejection.error, rejection.error_code)
        }
      }
      if (groupTools && delegation && delegationNames.has(call.name)) {
        if (!await authorizeGroupTool(scope.identity, call.name)) return rejectAdapterCall('工具不存在或未开放')
        return delegation.tools.dispatch(call, scope)
      }
      if (groupTools) return groupTools.tools.dispatch(call, {
        ...scope, discoverRelatedTools: lookup => configuredTools(scope.identity, lookup),
      })
      if (delegation && delegationNames.has(call.name)) {
        if (!(await configuredAgentTools([call.name], scope.signal)).length) return rejectAdapterCall('工具不存在或未开放')
        return delegation.tools.dispatch(call, scope)
      }
      if (call.adapter === 'call_tool' && !await mayForward(call.name, scope.identity, scope.signal))
        return rejectAdapterCall('工具不存在或未开放')
      return mcpTools.tools.dispatch(call, {
        ...scope, discoverRelatedTools: lookup => configuredTools(scope.identity, lookup),
      })
    },
    async reconcile(call, identity) {
      const port = await receiptTools(call, identity)
      return await port?.reconcile(call, identity) ?? { kind: 'unknown' }
    },
    async reconcileAfterUnknown(call, identity, signal) {
      const port = await receiptTools(call, identity, signal)
      return await port?.reconcileAfterUnknown?.(call, identity, signal) ?? { kind: 'unknown' }
    },
  }
  return { tools, mcpRuntime, groupTools, groupSkillRegistry, delegation, configuredTools }
}
