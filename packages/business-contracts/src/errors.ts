import { z } from 'zod'

/** 跨进程业务契约公开错误码（不含堆栈、凭据或内部实现细节）。 */
export const BusinessContractErrorCodeSchema = z.enum([
  'invalid_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'stale_generation',
  'version_mismatch',
  'confirmation_required',
  'storage_error',
  'internal_error',
])
export type BusinessContractErrorCode = z.infer<typeof BusinessContractErrorCodeSchema>

export const BusinessContractErrorSchema = z.strictObject({
  code: BusinessContractErrorCodeSchema,
  message: z.string().min(1).max(512),
  retryable: z.boolean().default(false),
})
export type BusinessContractError = z.infer<typeof BusinessContractErrorSchema>

export class BusinessContractErrorException extends Error {
  readonly code: BusinessContractErrorCode
  readonly retryable: boolean

  constructor(code: BusinessContractErrorCode, message: string, retryable = false) {
    super(message)
    this.name = 'BusinessContractErrorException'
    this.code = code
    this.retryable = retryable
  }

  toPublic(): BusinessContractError {
    return { code: this.code, message: this.message, retryable: this.retryable }
  }
}
