export type ImModelIssue = 'selection' | 'default'

export function imModelNotice(issue: ImModelIssue, host: 'desktop' | 'web') {
  const app = host === 'desktop' ? '咕咕桌面端' : '咕咕网页端'
  return issue === 'selection'
    ? `此会话的模型已不可用，请在${app}为此会话重新选择模型后再发送。`
    : `尚未设置默认模型，请在${app}的「模型配置」中设置后再发送。`
}
