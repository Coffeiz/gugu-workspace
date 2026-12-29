import { canonicalAgentToolName, filterConfiguredAgentTools } from '../../tools/configuration.js'
import { allowedUserBotTools, normalizeUserBotTools } from '@gugu/agent/shared/im-user-bots'
type ImActor = { ownerId: string; platform: 'qq' | 'feishu' | 'wechat' | 'telegram'; botId: string; chatType: 'c2c' | 'group'; chatId: string | null; platformUserId: string; role: 'owner' | 'member' | 'unknown'; verifiedOwner: boolean; allowedToolNames?: readonly string[] | null }
import { isVerifiedImOwner, imOwnerAllowsTool, imFilePathPermission, imLocalReadPermission } from './owner/tools.js'
import { imMemberAllowsTool } from './member/tools.js'

const imSkillBlacklist = new Set(['im-bind'])
const imToolBlacklist = new Set(['open_item', 'canvas_focus_node'])
export function imAllowsTool(name: string, delivery?: 'app_card' | 'native'): boolean {
  return !imToolBlacklist.has(canonicalAgentToolName(name)) && !(name === 'send_item' && delivery === 'app_card')
}

/** 平台校验可信群事件和 Bot 绑定后，将发言者身份交给共享策略。 */
export function desktopImGroupToolAllowed(platform: ImActor['platform'], verifiedOwner: boolean, configured: unknown, name: string): boolean {
  if (name === imFilePathPermission || name === imLocalReadPermission) return isVerifiedImOwner({ role: verifiedOwner ? 'owner' : 'member', verifiedOwner }) && publicPlatforms.has(platform)
  return imCanUseTool({
    platform, chatType: 'group', role: verifiedOwner ? 'owner' : 'member', verifiedOwner,
    allowedToolNames: verifiedOwner ? null : normalizeUserBotTools(configured),
  }, name)
}

const delegationTools = new Set(['agent_message', 'agent_wait', 'agent_cancel', 'agent_inspect', 'subagent_result'])

// 对外事件只允许投影协作状态，工具参数和结果不进入 IM 流。
const collaborationEvents = new Set(['agent_list', 'agent_create', 'agent_send', 'agent_read', 'agent_set', 'agent_respond', 'agent_wait', 'agent_cancel', 'subagent_result'])
export function isImInternalDelegationTool(name: unknown): boolean {
  return typeof name === 'string' && collaborationEvents.has(name)
}

/** 复用现有发现/派发规则；平台不支持的工具在两个入口均不可见和不可执行。 */
export function imCanUseTool(actor: Pick<ImActor, 'platform' | 'chatType' | 'role' | 'verifiedOwner' | 'allowedToolNames'>, name: string, groupAutoReply = false): boolean {
  name = canonicalAgentToolName(name)
  if (!publicPlatforms.has(actor.platform) || !imAllowsTool(name)) return false
  if (name === 'choose_no_reply') return actor.chatType === 'group' && groupAutoReply === true
  if (actor.chatType === 'group' && name === 'bind_web_session') return false
  if (isVerifiedImOwner(actor)) return imOwnerAllowsTool(actor.platform, name)
  // 即使渠道允许列表误配，普通成员也不能发现或调用协作工具及内部动作。
  if (name.startsWith('agent_') || name.startsWith('session_') || name.startsWith('subagent_')) return false
  return imMemberAllowsTool(actor, name)
}

export function imVisibleToolNames(actor: ImActor, system: readonly string[], groupAutoReply = false): string[] {
  return system.filter(name => imCanUseTool(actor, name, groupAutoReply))
}

const safe = new Set(['get_current_time'])
const fixed = new Set(['call_tool', 'search_tools', 'use_skill', 'ask_user'])
// 群内可处理公共信息和本群资源。每个资源端口仍须验证当前群作用域。
const groupTools = new Set([
  ...allowedUserBotTools, ...safe, ...fixed, 'choose_no_reply', 'react', 'send_link_buttons',
  'deep_research', 'search_memory', 'list_scheduled_tasks', 'create_scheduled_task', 'update_scheduled_task',
])
const publicPlatforms = new Set(['qq', 'telegram', 'feishu', 'wechat'])

export function imAllowsBuiltinSkill(key: string | undefined): boolean {
  return !imSkillBlacklist.has(key ?? '')
}

/** 关联工具用于说明技能用途，业务工具仍在实际调用时单独授权。 */
export function imSkillToolsAvailable(skill: { readonly key?: string }, available: ReadonlySet<string>): boolean {
  return imAllowsBuiltinSkill(skill.key) && available.has('use_skill')
}

/** 只使用公开的工具名和场景规则生成错误，不泄漏私有注册器或 MCP 目录。 */
export function imUnavailableTool(name: string) {
  if (!imAllowsTool(name))
    return { error: '当前 IM 场景不支持此工具', error_code: 'tool_unsupported_in_scene' }
  if (groupTools.has(canonicalAgentToolName(name)) || delegationTools.has(name) || filterConfiguredAgentTools([name]).length)
    return { error: '没有权限使用此工具或工具当前未开放', error_code: 'tool_not_allowed' }
  return { error: '工具不存在', error_code: 'tool_not_found' }
}
