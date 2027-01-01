import type { HarnessUsage } from '../../../../shared/ui.js'
import { object, rows, str, type Frame } from '../../../rpc.js'
import { quotaWindow } from '../../usage.js'

export function agyUsage(data: Frame): HarnessUsage | undefined {
  const groups = rows(object(object(data.command).data).groups).flatMap(group => {
    const name = str(group.name).trim().slice(0, 60)
    const windows = rows(group.buckets).flatMap(b =>
      quotaWindow(b.window === 'weekly' ? 10080 : b.window === '5h' ? 300 : null,
        typeof b.remaining_fraction === 'number' && b.remaining_fraction >= 0 ? Math.min(100, b.remaining_fraction * 100) : null, Date.parse(str(b.reset_time)), b.disabled))
    return name && windows.length ? [{ name, windows: windows.sort((a, b) => a.window_minutes - b.window_minutes) }] : []
  })
  if (groups.length) return { type: 'quota', groups }
}
