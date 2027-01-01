import type { DeliveryMode, ReplyRoute, RunCompletion } from '../contracts.js'

/** 只判断实时业务资格。等待确认由交互通道处理，不开启新的后台、错误或外部声音。 */
export function decideRunNotification(completion: RunCompletion | null,
  route: ReplyRoute | undefined, mode: DeliveryMode) {
  const reason = mode !== 'live' ? mode
    : !completion ? 'intermediate'
    : completion.status !== 'completed' ? completion.status
    : completion.backgroundWait ? 'background_wait'
    : completion.reply !== 'visible' ? completion.reply
    : completion.origin === 'im' && route === 'owner' ? 'reply'
    : completion.origin !== 'chat' ? completion.origin
    : route !== 'local' ? 'remote' : 'reply'
  return reason === 'reply'
    ? { kind: 'reply', priority: 1, reason } as const
    : { kind: 'none', priority: 0, reason } as const
}
