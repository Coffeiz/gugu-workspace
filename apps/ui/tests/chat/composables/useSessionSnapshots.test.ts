import { effectScope } from 'vue'
import { expect, it, vi } from 'vitest'
import { accountBoundaryEpoch } from '@/utils/accountBoundary'
import { useSessionSnapshots } from '@/components/common/chat/sessions/useSessionSnapshots'

it('切回提升最近访问顺序，读取不延长快照有效期', () => {
  vi.useFakeTimers()
  const scope = effectScope()
  try {
    const cache = scope.run(() => useSessionSnapshots<number, string>(2, 100))!
    cache.set(1, '甲')
    cache.set(2, '乙')
    vi.advanceTimersByTime(80)
    expect(cache.get(1)).toBe('甲')
    cache.set(3, '丙')
    expect(cache.get(2)).toBeUndefined()
    vi.advanceTimersByTime(21)
    expect(cache.get(1)).toBeUndefined()
    expect(cache.get(3)).toBe('丙')
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

it('不同视图同名会话分别保存，账号切换同步清空所有快照', () => {
  const scope = effectScope()
  try {
    const a = scope.run(() => useSessionSnapshots<string, string>(4))!
    const b = scope.run(() => useSessionSnapshots<string, string>(24))!
    a.set('1', '甲')
    b.set('1', '乙')
    expect(a.get('1')).toBe('甲')
    expect(b.get('1')).toBe('乙')
    accountBoundaryEpoch.value++
    expect(a.get('1')).toBeUndefined()
    expect(b.get('1')).toBeUndefined()
  } finally { scope.stop() }
})
