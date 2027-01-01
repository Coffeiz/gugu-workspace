import { createHash } from 'node:crypto'
import { stableJson } from '../context/history/canonical-history.js'

export function sessionDecisionDigest(approval: boolean, input: unknown) {
  return createHash('sha256').update(JSON.stringify([approval, stableJson(input)])).digest('hex')
}
