import { homedir } from 'node:os'
import { join } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { LoginRequired } from '../../../codex-home.js'
import type { AcpProvider } from '../providers.js'

/**
 * MiniMax Code (`mcode`) 标准 ACP 驱动。
 * - 启动参数：`mcode acp`（stdin/stdout 走标准 JSON-RPC，日志走 stderr）。
 * - 身份探测：基于本机 `~/.minimax` 配置目录（不读取模型凭据）；目录缺失时提示 `mcode login`。
 * - 改名能力：标准 ACP `session/set_title` 由 `native.ts` 在握手声明支持后自动启用。
 */
export const minimax: AcpProvider = {
  requireReplay: false,
  permission: 'once',
  args: () => ['acp'],
  async identity(command, _rpc, login) {
    if (login) await command(['login'], 180000)
    const root = join(homedir(), '.minimax')
    const info = await stat(root, { bigint: true }).catch(() => null)
    if (!info?.isDirectory()) throw new LoginRequired()
    return JSON.stringify([await realpath(root), String(info.dev), String(info.ino), String(info.birthtimeNs)])
  },
}
