import type { ExternalProbeFailure, NativeDriver } from '../shared/ui.js'
import { LoginRequired, Unsupported } from './drivers/native.js'
import { Rejected } from './rpc.js'

type Stage = 'binding' | 'model_catalog' | 'approval' | 'workspace' | 'client_connect' |
  'model_selection' | 'native_create' | 'local_save' | 'first_dispatch'
type Reason = ExternalProbeFailure['reason'] | 'changed' | 'empty_catalog' | 'denied' | 'unavailable'
export type CreationFailure = {
  driver: NativeDriver
  stage: Stage
  code: string
  reason: Reason
  elapsedMs: number
  catalogMs?: number
  connectMs?: number
  nativeCreateMs?: number
}

function classify(error: unknown): Reason {
  if (error instanceof LoginRequired) return 'authorization_required'
  if (error instanceof Unsupported) return 'incompatible'
  if (error instanceof Rejected) return 'rejected'
  if (error instanceof Error && (error.name === 'TimeoutError' ||
      ('code' in error && error.code === 'ETIMEDOUT'))) return 'timeout'
  return 'failed'
}

// 每次预览、提交或草稿首发独立计时。只保留阶段和枚举，不保存参数、路径、异常文本。
export class CreationDiagnostics {
  private readonly start = performance.now()
  private since = this.start
  private stage: Stage = 'binding'
  private readonly times: Partial<Record<'catalogMs' | 'connectMs' | 'nativeCreateMs', number>> = {}
  private readonly driver: NativeDriver
  private readonly report?: (failure: CreationFailure) => void
  private reason?: Reason
  constructor(driver: NativeDriver, report?: (failure: CreationFailure) => void) {
    this.driver = driver
    this.report = report
  }
  enter(stage: Stage) {
    const now = performance.now()
    const key = this.stage === 'model_catalog' ? 'catalogMs' : this.stage === 'client_connect' ? 'connectMs'
      : this.stage === 'native_create' ? 'nativeCreateMs' : undefined
    if (key) this.times[key] = (this.times[key] ?? 0) + Math.round(now - this.since)
    this.stage = stage
    this.since = now
  }
  capture(error: unknown, transport?: 'timeout' | 'process_exited') {
    this.reason = transport ?? classify(error)
  }
  fail(code: string, fallback: Reason = 'failed') {
    this.enter(this.stage)
    const reason = this.reason ?? fallback
    try {
      this.report?.({ driver: this.driver, stage: this.stage, code, reason,
        elapsedMs: Math.round(this.since - this.start), ...this.times })
    } catch { /* 日志不可用不能改变创建收据 */ }
    return { code, stage: this.stage, reason }
  }
}
