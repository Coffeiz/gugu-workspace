import { confirmDialog } from '@/composables/core/useConfirmDialog'
import type { NativeDriver } from '../types'
import { local, label } from './locale'

export function confirmAutomaticApproval(driver: NativeDriver) {
  return confirmDialog({
    title: local('开启自动批准？', 'Enable automatic approval?', '自動承認を有効にしますか？'),
    message: (driver === 'codex'
        ? local(
            '此会话中的 Codex 将获得完全访问权限，可以在工作区外读写文件、运行命令和访问网络，不再逐项确认。',
            'Codex will have full access for this session, including files outside the workspace, commands and network access without further approval.',
            'この会話の Codex にフルアクセスを許可します。確認なしで作業領域外のファイル操作、コマンド実行、通信ができます。',
          )
        : driver === 'workbuddy' ? local(
            'WorkBuddy 将使用原生自动模式判断工具请求，部分操作仍需确认。',
            'WorkBuddy will use its native auto mode. Some operations may still require confirmation.',
            'WorkBuddy の自動モードを使用します。一部の操作では引き続き確認が必要です。',
          )
        : driver === 'dsh' ? local(
            'DeepSeek Harness 的工具请求将自动获得单次许可，包括执行命令、修改文件和访问网络。原生沙箱限制仍然有效。',
            'Automatically approve one-time DeepSeek Harness requests for commands, file changes and network access. Sandbox restrictions still apply.',
            'DeepSeek Harness のコマンド、ファイル変更、通信を一回ずつ自動承認します。サンドボックスの制限は維持されます。',
          )
        : driver === 'minimax' ? local(
            'MiniMax Code 的工具请求将自动获得单次许可，包括执行命令、修改文件和访问网络。原生权限限制仍然有效。',
            'Automatically approve one-time MiniMax Code requests for commands, file changes and network access. Native restrictions still apply.',
            'MiniMax Code のコマンド、ファイル変更、通信を一回ずつ自動承認します。元の制限は維持されます。',
          )
        : local(
            '此会话中的 Antigravity 将在沙箱内自动批准工具操作。',
            'Antigravity will automatically approve tool actions inside the sandbox for this session.',
            'この会話の Antigravity はサンドボックス内でツール操作を自動承認します。',
          )) + local(
      '从下一轮起生效，重启后保留，切换工作区或账号后恢复请求确认。',
      ' Applies from the next turn and persists after restart. Switching workspaces or accounts restores approval prompts.',
      '次のターンから適用され、再起動後も有効です。ワークスペースまたはアカウントを切り替えると確認モードに戻ります。',
    ),
    confirmText: local('自动批准', 'Auto-approve', '自動承認'),
    cancelText: label('取消'),
    tone: 'danger',
  })
}
