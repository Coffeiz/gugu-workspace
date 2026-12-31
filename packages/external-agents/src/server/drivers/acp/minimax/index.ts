import { homedir } from 'node:os'
import { join } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { LoginRequired } from '../../../codex-home.js'
import { Rejected } from '../../../rpc.js'
import type { AcpProvider } from '../providers.js'
import { backgroundTaskNotice } from './notice.js'
import { questionnaireHistory, questionnairePrompt } from './questionnaire.js'

const MINIMAX_PROFILE = 'gugu'

/**
 * MiniMax Code (`mcode`) 标准 ACP 驱动。
 * - 使用独立 profile（`--profile gugu`，目录 `~/.minimax-gugu`），与用户默认 `~/.minimax` 隔离。
 * - 启动参数：`mcode acp --profile gugu`（stdin/stdout 走标准 JSON-RPC，日志走 stderr）。
 * - 身份探测：通过 ACP `session/list` 验证真实登录态（避免 `mcode acp` 启动自动建目录导致误判已登录），不读取模型凭据。
 * - 登录流程：`mcode login --profile gugu` 会自行拉起系统浏览器完成 OAuth 授权。
 * - 改名能力：标准 ACP `session/set_title` 由 `native.ts` 在握手声明支持后自动启用。
 */
export const minimax: AcpProvider = {
  requireReplay: false,
  // 原生历史里的后台任务完成通知是 MiniMax Code 自己的注入文本，仅在该驱动下投影为系统说明。
  historyNotice: backgroundTaskNotice,
  // MiniMax 把 ask_user 作答记录成带 XML 的用户消息，仅在该驱动下还原为咕咕原生问答摘要。
  historyQuestion: questionnaireHistory,
  // ask_user 在客户端未声明 elicitation.form 时借用权限请求下发，需还原成带选项的提问。
  permissionQuestion: questionnairePrompt,
  permission: { configId: 'permissionMode', values: { confirm: 'default', smart: 'auto', full: 'bypassPermissions' } },
  args: () => ['acp', '--profile', MINIMAX_PROFILE],
  async identity(command, rpc, login) {
    if (login) await command(['login', '--profile', MINIMAX_PROFILE], 180000)
    if (rpc) {
      try {
        await rpc.call('session/list', {}, 10000)
      } catch (error) {
        if (error instanceof Rejected && error.failure.code === 'authentication_failed') throw new LoginRequired()
        throw error
      }
    }
    const root = join(homedir(), `.minimax-${MINIMAX_PROFILE}`)
    const info = await stat(root, { bigint: true }).catch(() => null)
    if (!info?.isDirectory()) throw new LoginRequired()
    return JSON.stringify([await realpath(root), String(info.dev), String(info.ino), String(info.birthtimeNs)])
  },
}
