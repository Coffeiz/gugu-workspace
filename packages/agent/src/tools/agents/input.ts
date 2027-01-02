import { z } from 'zod'

// JSON Schema 的长度单位是 Unicode 码点，运行时校验使用同一单位。
export function collaborationText(maxLength: number) {
  return z.string().trim().min(1)
    .refine(value => Array.from(value).length <= maxLength)
    .meta({ maxLength })
}

const questionId = collaborationText(256)
const selected = z.array(questionId).min(1).max(100).refine(ids => new Set(ids).size === ids.length)
export const sessionAnswers = z.array(z.union([
  z.strictObject({ question_id: questionId, option_ids: selected }),
  z.strictObject({ question_id: questionId, text: collaborationText(240) }),
])).min(1).max(20).refine(items => new Set(items.map(item => item.question_id)).size === items.length &&
  JSON.stringify(items).length <= 8000)
