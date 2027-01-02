import { createHash } from 'node:crypto'

export const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex')

export function acpInstance(driver: 'antigravity' | 'dsh', legacy: string, directory: string) {
  return fingerprint(JSON.stringify(['acp-v2', driver, legacy, directory]))
}
