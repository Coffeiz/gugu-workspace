import { conversationGateway } from './conversations.js'
import type { AcpProvider } from '../providers.js'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir, stat, rmdir } from 'node:fs/promises'
import { LoginRequired } from '../../../codex-home.js'
import { object, str, type Rpc } from '../../../rpc.js'

// 内置轻量版需要同时开启本机服务。保留随机端口和密码认证，不使用桌面应用的私有凭据。
const workBuddyArgs = ['--serve', '--host', '127.0.0.1', '--auth', 'password', '--acp', '--permission-mode', 'default']
async function workBuddyEnv() {
  const root = profile()
  await mkdir(root, { recursive: true, mode: 0o700 })
  return {
    ELECTRON_RUN_AS_NODE: '1', DISABLE_AUTOUPDATER: '1', CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
    CODEBUDDY_CONFIG_DIR: root, WORKBUDDY_CONFIG_DIR: root, CODEBUDDY_AUTH_FILE_PATH: join(root, 'auth', 'profile.info'),
  }
}

async function workBuddyIdentity(rpc: Pick<Rpc, 'call'>, login = false) {
  const read = async () => object((await rpc.call('_codebuddy.ai/getUserInfo', {})).userInfo)
  let info = await read()
  // authenticate 会强制重新登录，只允许用户主动操作且当前没有登录时调用。
  if (login && !info.userId) {
    await rpc.call('authenticate', { methodId: 'internal' }, 180000).catch(() => { throw new LoginRequired() })
    info = await read()
  }
  if (!str(info.userId)) throw new LoginRequired()
  return JSON.stringify([info.userId, info.enterpriseId])
}

const profile = () => join(homedir(), '.gugu', 'workbuddy')

// 空目录仅记录主动登录成功，不存账号或凭据。每次恢复都必须通过原生身份校验。
export function activation(root: string) {
  const marker = join(root, 'activated')
  return {
    async ready() {
      return (await stat(marker).catch(() => null))?.isDirectory() === true
    },
    async remember(enabled: boolean) {
      if (enabled) await mkdir(marker, { recursive: true, mode: 0o700 })
      else await rmdir(marker).catch(error => { if (error.code !== 'ENOENT') throw error })
    },
  }
}

export const workbuddy: AcpProvider = {
  conversationGateway,
  requireReplay: true,
  deferCreation: true,
  // 内置程序的终端继承进程目录，仅传 session/load.cwd 不会切换实际执行目录。
  workspaceProcess: true,
  permission: { confirm: 'default', auto: 'auto' },
  profile,
  async listModels(command) {
    // 轻量版帮助列出客户端支持的 ID。创建后仍由实际会话目录校验账号权限。
    const { stdout } = await command(['--help'])
    const supported = /^\s*--model <model>[^\r\n]*Currently supported:\s*\(([^)]+)\)/m.exec(stdout)?.[1]
    return [...new Set(supported?.split(',').map(id => id.trim()).filter(Boolean))].map(id => ({ id, label: id }))
  },
  bundledEnv: workBuddyEnv,
  activation: activation(profile()),
  args: () => [...workBuddyArgs],
  identity: (_, rpc, login) => workBuddyIdentity(rpc, login),
}
