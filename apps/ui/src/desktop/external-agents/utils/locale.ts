import { getLocale } from '@/i18n'

// 仅由桌面智能体异步页面载入。
const labels: Record<string, readonly [string, string]> = {
  'Codex 未找到原生会话。咕咕会在核实后自动清理记录。': [
    'Codex could not find this session. Gugu will remove the entry after verification.',
    'Codex で会話が見つかりません。確認後に Gugu の記録を自動的に削除します。',
  ],
  'Antigravity 未找到原生会话。咕咕会在核实后自动清理记录。': [
    'Antigravity could not find this session. Gugu will remove the entry after verification.',
    'Antigravity で会話が見つかりません。確認後に Gugu の記録を自動的に削除します。',
  ],
  'Codex 尚未释放会话写锁，暂时无法核对执行结果。': [
    'Codex still holds the session write lock. The result cannot be verified yet.',
    'Codex が書き込みロックを保持しているため、実行結果を確認できません。',
  ],
  '消息未发送。Codex 仍持有此会话的写锁，释放后可重新发送。': [
    'Message not sent. Retry after Codex releases the session write lock.',
    '未送信です。Codex の書き込みロックが解除されてから再送してください。',
  ],
  'WorkBuddy 在当前工作区未返回已有会话的历史，请核对目录后重新加载。': [
    'WorkBuddy returned no history for this existing session. Check the workspace and reload.',
    'WorkBuddy が現在のワークスペースで既存の履歴を返しませんでした。ディレクトリを確認して再読み込みしてください。',
  ],
  'Antigravity 暂未能读取原会话。连接恢复后会重新加载，也可以手动刷新。': [
    'Antigravity could not load this session. It will reload after reconnecting, or you can refresh manually.',
    'Antigravity のセッションを読み込めませんでした。再接続後に読み込むか、手動で更新してください。',
  ],
  '原生历史暂不可用，请检查登录账号和工作区后刷新。': [
    'Check your account and workspace, then reload history.',
    'アカウントとワークスペースを確認して履歴を再読み込みしてください。',
  ],
  '请求未能执行，请检查原生账号、目录授权及客户端版本。': [
    'Check your sign-in, folder access and CLI version.',
    'ログイン、フォルダ権限、CLI のバージョンを確認してください。',
  ],
  '请求已过期或取消，未授权本次操作。': [
    'Request expired or cancelled. No permission granted.',
    '期限切れまたはキャンセルのため許可されませんでした。',
  ],
  '模型服务暂时不可用，请稍后重试或切换模型。': ['Model service temporarily unavailable. Try again later or switch models.', 'モデルが一時的に利用できません。後で再試行するか、モデルを変更してください。'],
  '请求过于频繁，请稍后重试。': ['Too many requests. Try again later.', 'リクエストが多すぎます。後で再試行してください。'],
  '模型额度不足，请检查余额或套餐。': ['Insufficient quota. Check your balance or plan.', '利用枠が不足しています。残高やプランを確認してください。'],
  '登录或凭据已失效，请重新连接。': ['Sign-in or credentials expired. Reconnect to continue.', 'ログインまたは認証情報が失効しました。再接続してください。'],
  '上下文超出模型限制，请缩短内容或新建会话。': ['Context limit exceeded. Shorten the input or start a new session.', 'コンテキストの上限を超えました。入力を短くするか、新しいセッションを開始してください。'],
  '操作未获授权，请检查权限。': ['Action denied. Check permissions.', '操作が許可されませんでした。権限を確認してください。'],
  '智能体连接中断，请先核对任务执行结果。': ['Agent connection lost. Check the task outcome first.', '接続が切れました。先にタスクの実行結果を確認してください。'],
  '智能体内部运行异常，请在目标会话中核对详情。': ['Internal agent error. Check the target session for details.', 'エージェントの内部エラーです。対象セッションで詳細を確認してください。'],
  '原生客户端拒绝了请求。': ['The CLI declined the request.', 'CLI が要求を拒否しました。'],
  '已达到原生执行限制。': ['The CLI reached its execution limit.', 'CLI の実行上限に達しました。'],
  '原生执行失败，请检查客户端。': [
    'Execution failed. Check the native client.',
    '実行に失敗しました。クライアントを確認してください。',
  ],
  可用: ['Ready', '利用可能'],
  待登录: ['Sign in', 'ログインが必要'],
  未安装: ['Not installed', '未インストール'],
  不兼容: ['Incompatible', '非対応'],
  异常: ['Error', 'エラー'],
  空闲: ['Idle', '待機中'],
  等待交互: ['Waiting for input', '入力待ち'],
  停止中: ['Stopping', '停止中'],
  已完成: ['Completed', '完了'],
  失败: ['Failed', '失敗'],
  已停止: ['Stopped', '停止済み'],
  状态未知: ['Unknown', '状態不明'],
  恢复中: ['Restoring', '復元中'],
  待确认: ['Pending', '確認待ち'],
  新建会话: ['New session', '新規セッション'],
  选择一个会话: ['Select a session', 'セッションを選択'],
  '查看执行记录、处理审批或新建任务开始对话。': [
    'Review activity, respond to requests or create a task.',
    '実行履歴の確認、承認、新規タスクの作成ができます。',
  ],
  选择智能体: ['Choose an agent', 'エージェントを選択'],
  工作区: ['Workspace', 'ワークスペース'],
  个人文件: ['Personal files', '個人ファイル'],
  选择工作区: ['Choose a workspace', 'ワークスペースを選択'],
  取消: ['Cancel', 'キャンセル'],
  关闭: ['Close', '閉じる'],
  创建: ['Create', '作成'],
  全部: ['All', 'すべて'],
  咕咕: ['Gugu', 'Gugu'],
  刷新: ['Refresh', '更新'],
  外部智能体: ['External agents', '外部エージェント'],
  智能体分类与连接: ['Agents and connections', 'エージェントと接続'],
  咕咕会话: ['Gugu session', 'Gugu セッション'],
  本机连接状态: ['Local connections', 'ローカル接続'],
  外部智能体会话详情: ['Session details', 'セッションの詳細'],
  返回列表: ['Back', '一覧に戻る'],
  '正在读取会话…': ['Loading session…', '読み込み中…'],
  '会话已就绪，不传递咕咕历史、记忆或凭据。': [
    'Ready. Gugu history, memory and credentials are not shared.',
    '準備完了。Gugu の履歴、記憶、認証情報は共有されません。',
  ],
  发送消息给外部智能体: ['Message the agent', 'エージェントに送信'],
  '正在执行中，可点击停止…': ['Running. Select Stop to interrupt…', '実行中です。停止できます…'],
  '输入消息，按 ⌘ / Ctrl + Enter 发送': ['Message · ⌘ / Ctrl + Enter to send', '⌘ / Ctrl + Enter で送信'],
  原生默认模型: ['Default model', '既定のモデル'],
  当前会话模型: ['Session model', 'セッションのモデル'],
  停止: ['Stop', '停止'],
  发送: ['Send', '送信'],
  外部智能体会话列表: ['Sessions', 'セッション一覧'],
  '筛选会话或目录…': ['Filter sessions or folders…', 'セッションやフォルダを検索…'],
  未找到匹配会话: ['No matches', '該当なし'],
  暂无会话: ['No sessions yet', 'セッションはありません'],
  尝试换一个关键词或切换左侧筛选: ['Try another filter or search term', '検索条件を変更してください'],
  点击左侧新建按钮发起任务: ['Select New session to start', '新規セッションで開始'],
  高风险: ['High risk', '高リスク'],
  中风险: ['Medium risk', '中リスク'],
  低风险: ['Low risk', '低リスク'],
  输入你的回答: ['Your answer', '回答を入力'],
  提交回答: ['Submit answer', '回答を送信'],
  需要回答: ['Question', '質問'],
  请求修改文件: ['File change request', 'ファイル変更の確認'],
  '请核对操作范围，仅本次有效。': ['Check the scope before allowing this action once.', '操作範囲を確認してください。今回のみ有効です。'],
  '无法核实操作范围或客户端未提供单次许可，只能拒绝。': [
    'The scope is unclear or the client offers no one-time approval. Only rejection is available.',
    '操作範囲を確認できないか、今回のみの許可が提供されていないため、拒否のみ可能です。',
  ],
  请求执行操作: ['Action requested', '操作の確認'],
  '允许修改会话设置？': ['Allow session settings changes?', '会話設定の変更を許可しますか？'],
  '修改会话设置，可能改变费用或数据接收方。': [
    'Changing session settings may affect costs or who receives your data.',
    '会話設定の変更により、費用やデータの送信先が変わる場合があります。',
  ],
  '允许外部智能体读取详情？': ['Allow the external agent to read details?', '外部エージェントに詳細の読み取りを許可しますか？'],
  '内容将发送给当前智能体的模型服务商，仅允许本次读取。': [
    'Content will be sent to this agent’s model provider. Permission applies only to this read.',
    '内容はこのエージェントのモデル提供元に送信されます。今回の読み取りにのみ適用されます。',
  ],
  向其他会话发送消息: ['Send a message to another session', '別の会話にメッセージを送信'],
  仅本次允许: ['Allow once', '今回のみ許可'],
  拒绝: ['Deny', '拒否'],
  删除咕咕会话: ['Delete Gugu session', 'Gugu セッションを削除'],
  删除会话: ['Delete session', 'セッションを削除'],
  删除: ['Delete', '削除'],
  暂无消息: ['No messages', 'メッセージなし'],
  已删除咕咕会话: ['Session deleted', 'セッションを削除しました'],
  已删除会话: ['Session deleted', 'セッションを削除しました'],
  '当前会话正在回复，请先停止后再删除': ['Stop the task before deleting', '停止してから削除してください'],
  '当前会话有在途任务，请先停止或核对后再删除': [
    'Stop or verify the task before deleting',
    '削除する前に停止または確認してください',
  ],
  刚刚: ['Just now', 'たった今'],
  '安装 Codex CLI 后运行 codex login': [
    'Install Codex CLI and run codex login',
    'Codex CLI をインストールして codex login を実行',
  ],
  '安装 WorkBuddy 桌面版，首次使用需微信登录': ['Install WorkBuddy Desktop and sign in with WeChat', 'WorkBuddy デスクトップ版をインストールし、WeChat でログインしてください'],
  '安装 DeepSeek Harness 并配置 ACP 模型': ['Install DeepSeek Harness and configure an ACP model', 'DeepSeek Harness をインストールして ACP モデルを設定してください'],
  '安装 Antigravity CLI，首次使用需 Google 登录': [
    'Install Antigravity CLI and sign in with Google',
    'Antigravity CLI をインストールして Google でログインしてください',
  ],
}

export function label(text: string) {
  const locale = getLocale()
  return locale === 'zh-CN' ? text : (labels[text]?.[locale === 'en-US' ? 0 : 1] ?? text)
}

export function local(zh: string, en: string, ja: string) {
  const locale = getLocale()
  return locale === 'zh-CN' ? zh : locale === 'en-US' ? en : ja
}
