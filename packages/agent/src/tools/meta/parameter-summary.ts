import type { Json, PreparedToolDefinition } from '../../models.js'

function row(value: Json | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

export function publicDefinition(tool: PreparedToolDefinition) {
  return row(tool.schema.function) ?? tool.schema
}

// 仅剥离标准函数包装。含扩展字段的协议及历史记录原样保留。
export function discoveryText(item: Json): Json {
  const result = row(item)
  const schema = row(result?.schema)
  const fn = row(schema?.function)
  if (!result || !schema || !fn || schema.type !== 'function' || fn.name !== result.name
    || Object.keys(schema).some(key => key !== 'function' && key !== 'type')
    || Object.keys(result).some(key => key !== 'name' && key !== 'schema')) return item
  return fn
}
