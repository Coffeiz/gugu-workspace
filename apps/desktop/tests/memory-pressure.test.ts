import { expect, it } from 'vitest'
import { pressureHandler } from '../src/main/platform/memory-pressure.js'

it('压力升级立即执行，同级合并一分钟，未知信号不冒充恢复', () => {
  let time = 0
  const events: number[] = []
  const signal = pressureHandler(level => events.push(level), () => time)
  signal('1')
  signal('2')
  signal('2')
  signal('4')
  signal('0')
  time = 59_999
  signal('4')
  expect(events).toEqual([1, 2])
  time++
  signal('4')
  signal('1')
  signal('2')
  expect(events).toEqual([1, 2, 2, 0, 1])
})
