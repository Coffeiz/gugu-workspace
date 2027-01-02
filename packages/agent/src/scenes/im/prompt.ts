import type { UserBotImPlatform } from '../../shared/im-user-bots.js'
import { isVerifiedImOwner } from './owner/tools.js'

export const imPlatformNames = { qq: 'QQ', feishu: '飞书', wechat: '微信', telegram: 'Telegram' } as const satisfies Record<UserBotImPlatform, string>

/** 仅包含枚举与布尔值。原始事件、群号、发言人标识和凭据不得进入提示词或静态缓存键。 */
export type ImPromptFacts = {
  platform: UserBotImPlatform
  chatType: 'c2c' | 'group'
  speaker: 'owner' | 'member' | 'unknown'
  format: 'plain' | 'qq' | 'feishu' | 'telegram'
  confirmation: 'none' | 'digits' | 'native'
  groupCharts: boolean
}

export function projectImPromptFacts(actor: Pick<ImPromptFacts, 'platform' | 'chatType'> & {
  role: 'owner' | 'member' | 'unknown'; verifiedOwner: boolean
}, qqFormat?: unknown): ImPromptFacts {
  const { platform, chatType } = actor
  if (!Object.hasOwn(imPlatformNames, platform) || !['group', 'c2c'].includes(chatType))
    throw new TypeError('IM 会话范围无效')
  if (platform === 'qq' && qqFormat !== 'markdown' && qqFormat !== 'compat')
    throw new TypeError('QQ 消息格式无效')
  const speaker = isVerifiedImOwner(actor) && actor.verifiedOwner === true ? 'owner'
    : actor.role === 'member' ? 'member' : 'unknown'
  const format = platform === 'wechat' || (platform === 'qq' && qqFormat === 'compat') ? 'plain' : platform
  return {
    platform, chatType, speaker, format,
    confirmation: platform === 'wechat' || speaker !== 'owner' ? 'none' : format === 'plain' ? 'digits' : 'native',
    groupCharts: chatType === 'group' && platform !== 'wechat',
  }
}

const markdown = { telegram: '由网关转换为 MarkdownV2', feishu: '飞书卡片', qq: 'QQ Markdown' }
const identities = { owner: '已验证的主人', member: '普通成员', unknown: '身份未验证' }
const confirmations = {
  none: '不提供主人操作确认。',
  digits: '数字回复，按系统提示操作。',
  native: '支持原生交互，文字确认按系统提示回复数字。',
}

export function formatImChannelPrompt(facts?: ImPromptFacts): string {
  const lines = ['## 当前渠道', '当前会话是即时通讯。不输出 gugu-ui 围栏、应用卡片或 SVG。']
  // 多目的地定时任务没有单一入站平台或发言人。
  if (!facts) return [...lines, '按目标渠道交付，优先使用纯文本和编号。需要引用时在对应要点后另起一行写来源名称和完整网址。'].join('\n')
  const { platform, chatType, speaker, format, confirmation, groupCharts } = facts
  const group = chatType === 'group'
  lines.push(
    '平台：' + imPlatformNames[platform] + '。会话：' + (group ? '群聊，群成员可见' : '私聊') + '。当前发言人：' + identities[speaker] + '。',
    format === 'plain' ? 'Markdown：未启用。使用纯文本、换行、编号和完整网址，不使用 Markdown 表格或格式标记。需要引用时在对应要点后换行写来源名称和完整网址，网址不插入句中。'
      : 'Markdown：已启用（' + markdown[format] + '）。使用简洁列表和链接，复杂表格改为分项说明。需要引用时在对应要点末尾附简短的命名链接。',
    '引用格式以本渠道为准，优先保留关键依据，按用户要求补全，避免脚注和重复链接。',
    '图片与文件：渠道支持原生附件，能否发送以本轮工具权限和回执为准。' + (speaker === 'owner' ? '' : '不可发送本地路径中的文件。'),
    '交互确认：' + confirmations[confirmation] + '不要自行生成确认按钮、确认码或授权指令。',
    groupCharts ? '群回复可将 Mermaid 和 TeX 转为图片，附上简短文字要点。' : '图表和公式应附文字要点。'
  )
  return lines.join('\n')
}
