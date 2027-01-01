import { execFile } from 'node:child_process'

export type Pressure = 0 | 1 | 2

/** Darwin 仅接纳明确的正常、警告和严重信号。未知值不改变状态。 */
export function pressureHandler(apply: (level: Pressure) => void, now = () => performance.now()) {
  let current: Pressure = 0
  let last = -Infinity
  return (signal: string) => {
    const level = signal === '1' ? 0 : signal === '2' ? 1 : signal === '4' ? 2 : undefined
    if (level === undefined || (level === current && (!level || now() - last < 60_000))) return
    current = level
    last = now()
    apply(level)
  }
}

export function watchMemoryPressure(apply: (level: Pressure) => void) {
  if (process.platform !== 'darwin') return () => {}
  const receive = pressureHandler(apply)
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  function check() {
    execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 2000 }, (error, output) => {
      if (stopped) return
      if (!error) receive(output.trim())
      timer = setTimeout(check, 15_000).unref()
    })
  }
  check()
  return () => { stopped = true; clearTimeout(timer) }
}
