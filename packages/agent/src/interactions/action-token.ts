import { createHmac, randomBytes } from 'node:crypto'
import { dataContext } from '../shared/core-contracts.js'

const processInteractionKey = randomBytes(32)

/** 同一动作在历史和实时投影中使用相同令牌，数据库仍只保存摘要。 */
export function deriveInteractionActionToken(ownerId: string, promptId: number, actionId: number, secretKey?: string) {
  return createHmac('sha256', secretKey || processInteractionKey)
    .update(JSON.stringify(['gugu-interaction-action-v1', dataContext(ownerId).ownerId, promptId, actionId]))
    .digest().subarray(0, 24).toString('base64url')
}
