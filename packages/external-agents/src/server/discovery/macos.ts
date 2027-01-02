import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import type { NativeDriver } from '../../shared/ui.js'
import { products } from './types.js'

async function query(file: string, args: string[]) {
  return promisify(execFile)(file, args, { timeout: 5000, maxBuffer: 65536 })
    .then(r => r.stdout.trim(), () => '')
}

export function macEntry(id: NativeDriver, app: string) {
  return join(app, 'Contents/Resources', products[id].macEntry)
}

export async function matchesBundle(id: NativeDriver, app: string) {
  return await query('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(app, 'Contents/Info.plist')]) === products[id].bundle
}

export async function macApps(id: NativeDriver, spotlight: boolean) {
  const { bundle } = products[id]
  const output = spotlight
    ? await query('/usr/bin/mdfind', ['kMDItemCFBundleIdentifier == "' + bundle + '"'])
    : await query('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
        'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier("' + bundle + '").path.js'])
  return output.split('\n').filter(p => p.startsWith('/') && p.endsWith('.app') && !p.includes('/.Trash/'))
}
