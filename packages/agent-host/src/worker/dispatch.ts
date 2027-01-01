import { createWorkerAdmission } from './lifecycle.js'
import { createAgentChatService, type AgentChatServicePorts } from '@gugu/agent/chat-service'
import { createAgentDispatchSupervisor, type AgentDispatchSupervisorPorts } from '@gugu/agent/harness/scheduling/dispatch-supervisor'
import { createAgentDispatchWorker, type AgentDispatchRuntimeLease, type AgentDispatchWorkerPorts } from '@gugu/agent/harness/scheduling/dispatch-worker'

/** 持久 Chat、调度执行与恢复共用一个 Worker；Host 提供端口并显式启停。 */
export function createAgentDispatchRuntime<C, L extends AgentDispatchRuntimeLease, I>(options: {
  recover?(): Promise<boolean>
  chat: Omit<AgentChatServicePorts<C, I>, 'harness' | 'dispatch' | 'active'>
  worker: Omit<AgentDispatchWorkerPorts<C, L>, 'dispatch' | 'failStart'>
  dispatch: AgentDispatchWorkerPorts<C, L>['dispatch']
    & Pick<AgentChatServicePorts<C, I>, 'active'>
    & Pick<NonNullable<AgentChatServicePorts<C, I>['dispatch']>, 'requestCancel' | 'retryReconstruction'>
    & { failStart: AgentDispatchWorkerPorts<C, L>['failStart']; listReady: AgentDispatchSupervisorPorts['listReady'] }
  supervisor: Omit<AgentDispatchSupervisorPorts, 'kick' | 'listReady'>
}) {
  const admission = createWorkerAdmission(() => new Error('Worker 已停止接单'), !options.recover)
  const { dispatch } = options
  const worker = createAgentDispatchWorker({ ...options.worker, dispatch, failStart: lease => dispatch.failStart(lease) })
  const supervisor = createAgentDispatchSupervisor({ ...options.supervisor, listReady: limit => dispatch.listReady(limit), kick: worker.kick })
  const service = createAgentChatService<C, I>({
    ...options.chat,
    active: (owner, session, runId) => dispatch.active(owner, session, runId),
    dispatch: {
      kick: worker.kick,
      notify: supervisor.notify,
      diagnose: () => options.supervisor.diagnose('worker_failed'),
      requestCancel: (owner, session) => dispatch.requestCancel(owner, session),
      retryReconstruction: dispatch.retryReconstruction?.bind(dispatch),
    },
  })
  async function boot() {
    if (options.recover && !await options.recover()) return
    if (closing) return
    worker.reopen()
    const current = await supervisor.start()
    if (!closing) admission.reopen()
    return current
  }
  let running: ReturnType<typeof boot> | undefined
  let closing: Promise<void> | undefined
  return {
    service: {
      ...service,
      start: admission.bind(service.start),
      wake: admission.bind(service.wake),
      ...(service.retryReconstruction ? { retryReconstruction: admission.bind(service.retryReconstruction) } : {}),
    },
    async start() {
      if (closing) await closing
      running ??= boot()
      const current = running
      try {
        if (!await current && running === current) running = undefined
      } catch (error) {
        if (running === current) running = undefined
        throw error
      }
    },
    close() {
      if (closing) return closing
      const stopped = running?.then(current => current?.stop())
      closing = Promise.allSettled([admission.stop(), worker.close(), stopped]).then(results => {
        const failure = results.find(result => result.status === 'rejected')
        if (failure) throw failure.reason
      }).finally(() => { running = undefined; closing = undefined })
      return closing
    },
  }
}
