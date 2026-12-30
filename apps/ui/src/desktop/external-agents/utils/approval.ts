import type { ApprovalMode } from '@gugu/external-agents/contracts'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import type { NativeDriver } from '../types'
import { local, label } from './locale'

export function confirmAutomaticApproval(driver: NativeDriver, mode: Exclude<ApprovalMode, 'confirm'>) {
  const smart = mode === 'smart'
  const message = smart
    ? driver === 'codex'
      ? local(
          'Codex 将使用原生智能审阅（auto_review）评估沙箱外读写、联网与 MCP 等权限请求，按风险自动放行或拒绝。工作区仍受 workspace-write 沙箱约束。',
          'Codex will use native auto_review to assess permission requests such as sandbox escapes, network access and MCP prompts based on risk. Workspace stays under workspace-write sandbox.',
          'Codex はネイティブの auto_review でリスクを判定し、承認リクエストを自動判断します。作業領域は workspace-write サンドボックス内に制限されます。',
        )
      : driver === 'antigravity'
        ? local(
            'Antigravity 将使用原生 Auto 模式（autoReview），在沙箱内自动批准文件编辑与安全命令，不可逆操作仍会询问。',
            'Antigravity will use native Auto mode (autoReview) to approve edits and safe commands inside the sandbox, while still asking before irreversible actions.',
            'Antigravity はネイティブの Auto モード（autoReview）を使用し、サンドボックス内の編集と安全なコマンドを自動承認します。不可逆な操作は確認します。',
          )
        : driver === 'minimax'
          ? local(
              'MiniMax Code 将使用原生 Auto 模式（permissionMode: auto），自动处理常规操作（含公网 HTTP(S) 读取），必要时仍会询问。',
              'MiniMax Code will use native Auto mode (permissionMode: auto) to handle routine actions automatically while still asking when needed.',
              'MiniMax Code はネイティブの Auto モード（permissionMode: auto）を使用し、通常の操作を自動処理しつつ必要な場合は確認します。',
            )
        : local(
            'WorkBuddy 将使用原生自动模式判断工具请求，部分操作仍需确认。',
            'WorkBuddy will use its native auto mode. Some operations may still require confirmation.',
            'WorkBuddy の自動モードを使用します。一部の操作では引き続き確認が必要です。',
          )
    : driver === 'codex'
      ? local(
          '此会话中的 Codex 将获得完全访问权限，可以在工作区外读写文件、运行命令和访问网络，不再逐项确认。',
          'Codex will have full access for this session, including files outside the workspace, commands and network access without further approval.',
          'この会話の Codex にフルアクセスを許可します。確認なしで作業領域外のファイル操作、コマンド実行、通信ができます。',
        )
      : driver === 'dsh'
        ? local(
            'DeepSeek Harness 的工具请求将自动获得单次许可，包括执行命令、修改文件和访问网络。原生沙箱限制仍然有效。',
            'Automatically approve one-time DeepSeek Harness requests for commands, file changes and network access. Sandbox restrictions still apply.',
            'DeepSeek Harness のコマンド、ファイル変更、通信を一回ずつ自動承認します。サンドボックスの制限は維持されます。',
          )
        : driver === 'minimax'
          ? local(
              'MiniMax Code 的工具请求将自动获得单次许可，包括执行命令、修改文件和访问网络。原生权限限制仍然有效。',
              'Automatically approve one-time MiniMax Code requests for commands, file changes and network access. Native restrictions still apply.',
              'MiniMax Code のコマンド、ファイル変更、通信を一回ずつ自動承認します。元の制限は維持されます。',
            )
          : local(
              '此会话中的 Antigravity 将在沙箱内自动批准工具操作。',
              'Antigravity will automatically approve tool actions inside the sandbox for this session.',
              'この会話の Antigravity はサンドボックス内でツール操作を自動承認します。',
            )
  return confirmDialog({
    title: smart
      ? local('开启智能授权？', 'Enable smart approval?', 'スマート承認を有効にしますか？')
      : local('开启完全授权？', 'Enable full access?', 'フルアクセスを有効にしますか？'),
    message: message + local(
      '从下一轮起生效，重启后保留，切换工作区或账号后恢复请求确认。',
      ' Applies from the next turn and persists after restart. Switching workspaces or accounts restores approval prompts.',
      '次のターンから適用され、再起動後も有効です。ワークスペースまたはアカウントを切り替えると確認モードに戻ります。',
    ),
    confirmText: smart
      ? local('智能授权', 'Smart approval', 'スマート承認')
      : local('完全授权', 'Full access', 'フルアクセス'),
    cancelText: label('取消'),
    tone: 'danger',
  })
}
