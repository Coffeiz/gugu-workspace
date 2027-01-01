import { BackgroundShell as Shell } from '@gugu/core/host/sessions'
import { createAgentInbox } from '@gugu/agent-store/subagent/inbox'

/** Shell 负责本地进程，运行完成回执由同一事务的收件箱端口保存。 */
export class BackgroundShell extends Shell {
  constructor(db: ConstructorParameters<typeof Shell>[1], secret: string, wake: ConstructorParameters<typeof Shell>[3],
    engine: 'sqlite' | 'postgres' = 'sqlite') {
    super(createAgentInbox(db, secret), db, secret, wake, engine)
  }
}
