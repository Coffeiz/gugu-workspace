// 只记录本轮实际到达咕咕的审批，不推断原生客户端自行执行的命令。
export type Decision = 'allowed' | 'auto_allowed' | 'denied' | 'expired'

class Counter {
  requests = 0
  allowed = 0
  auto_allowed = 0
  denied = 0
  expired = 0

  finish(decision: Decision) {
    this[decision]++
  }
}

export class PermissionStats {
  readonly native = new Counter()
  readonly mcp = new Counter()

  snapshot() {
    const { native, mcp } = this
    return {
      permission_requests: native.requests + mcp.requests,
      permission_allowed: native.allowed + mcp.allowed,
      permission_auto_allowed: native.auto_allowed + mcp.auto_allowed,
      permission_denied: native.denied + mcp.denied,
      permission_expired: native.expired + mcp.expired,
      native: { ...native },
      mcp: { ...mcp },
    }
  }
}
