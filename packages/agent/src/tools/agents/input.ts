import { z } from 'zod'

// JSON Schema 的长度单位是 Unicode 码点，运行时校验使用同一单位。
export function collaborationText(maxLength: number) {
  return z.string().trim().min(1)
    .refine(value => Array.from(value).length <= maxLength)
    .meta({ maxLength })
}
