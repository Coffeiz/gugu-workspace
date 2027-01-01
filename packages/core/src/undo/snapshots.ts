import { isDeepStrictEqual } from 'node:util'

export function undoObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

// 保留归属和版本校验字段。其余字段在原值与新值不同的时候才写入。
const guardFields = new Set(['id', 'kind', 'version', 'deleted_at', 'canvas_id', 'node_id', 'src_node_id', 'dst_node_id'])

export function compactUndoSnapshots(resource: string, action: string, before: unknown, after: unknown) {
  if (action !== 'update' || !['mind', 'projects', 'calendar'].includes(resource))
    return { beforeState: before, afterState: after }
  const beforeState = undoObject(before), afterState = undoObject(after)
  const previous = undoObject(beforeState.items), next = undoObject(afterState.items)
  const beforeItems = { ...previous }, afterItems = { ...next }
  for (const [key, entry] of Object.entries(next)) {
    if (!Object.hasOwn(previous, key)) continue
    const old = undoObject(previous[key]), current = undoObject(entry)
    const keep = (field: string) => {
      if (resource === 'mind' && field === 'content_plain' && typeof old.content_md === 'string'
        && typeof current.content_md === 'string') return false
      return guardFields.has(field) || !isDeepStrictEqual(old[field], current[field])
    }
    beforeItems[key] = Object.fromEntries(Object.entries(old).filter(([field]) => keep(field)))
    afterItems[key] = Object.fromEntries(Object.entries(current).filter(([field]) => keep(field)))
  }
  return {
    beforeState: { ...beforeState, items: beforeItems },
    afterState: { ...afterState, items: afterItems },
  }
}
