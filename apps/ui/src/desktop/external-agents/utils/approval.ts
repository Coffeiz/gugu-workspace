import type { ApprovalMode } from '@gugu/external-agents/contracts'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import type { NativeDriver } from '../types'
import { local, label } from './locale'

export function confirmAutomaticApproval(driver: NativeDriver, _mode: Exclude<ApprovalMode, 'confirm'>) {
  const scopeHint = driver === 'codex'
    ? local('（含工作区外文件与网络）', ' (including outside the workspace and network)', '（作業領域外と通信を含む）')
    : ''
  return confirmDialog({
    title: local('开启完全授权？', 'Enable full access?', 'フルアクセスを有効にしますか？'),
    message: local(
      '后续操作将不再逐项确认，可能修改文件或执行命令',
      'Actions will run without asking, including edits and commands',
      '以降の操作は確認なしで実行されます',
    ) + scopeHint + local(
      '。下一轮生效，切换工作区或账号后重置。',
      '. Applies next turn; resets on workspace or account switch.',
      '。次のターンから有効、切替時にリセットされます。',
    ),
    confirmText: local('完全授权', 'Full access', 'フルアクセス'),
    cancelText: label('取消'),
    tone: 'neutral',
  })
}
