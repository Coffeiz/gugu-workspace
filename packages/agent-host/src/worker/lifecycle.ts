/** 持久宿主共用的接单门。宿主负责事务、恢复与在途执行的取消，端口只跟踪接单过程。 */
export function createWorkerAdmission(unavailable: () => Error, initiallyOpen = true) {
  let stopping = !initiallyOpen
  const pending = new Set<Promise<unknown>>()
  return {
    /** 长任务由宿主的取消和排空机制负责，关停时只阻止新入口。 */
    guard<A extends unknown[], R>(run: (...args: A) => Promise<R>) {
      return async (...args: A) => {
        if (stopping) throw unavailable()
        return run(...args)
      }
    },
    bind<A extends unknown[], R>(accept: (...args: A) => Promise<R>) {
      return async (...args: A): Promise<R> => {
        if (stopping) throw unavailable()
        const operation = accept(...args)
        pending.add(operation)
        try { return await operation } finally { pending.delete(operation) }
      }
    },
    async stop() {
      stopping = true
      await Promise.allSettled([...pending])
    },
    reopen() { stopping = false },
  }
}

/** 在已绑定账号的桌面子进程内启动。非独占连接不得抢占原执行者。 */
export function createDesktopAgentWorker<T extends {
  reconcileInterruptedRuns(): Promise<void>
  close(): Promise<void>
}>(host: T, unavailable: () => Error) {
  const admission = createWorkerAdmission(unavailable)
  let recovery: Promise<void> | undefined
  let closing: Promise<void> | undefined
  return {
    bind: admission.bind,
    guard: admission.guard,
    recover: admission.bind(() => recovery ??= host.reconcileInterruptedRuns().catch(error => {
      recovery = undefined
      throw error
    })),
    close() { return closing ??= admission.stop().then(() => host.close()) },
  }
}
