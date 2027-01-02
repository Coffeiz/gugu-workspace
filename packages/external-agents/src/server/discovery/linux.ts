import { join } from 'node:path'
import type { NativeDriver } from '../../shared/ui.js'

export function linuxBins(id: NativeDriver, home: string) {
  return [join(home, '.npm-global/bin'), '/usr/local/bin', '/usr/bin', '/snap/bin', '/opt/' + id + '/bin']
}
