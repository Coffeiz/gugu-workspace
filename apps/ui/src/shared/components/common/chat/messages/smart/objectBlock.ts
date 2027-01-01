export const objectKinds = ['project','event','note','canvas','sticky','client','scheduled-task','skill','file','folder'] as const
export type ObjectKind = typeof objectKinds[number]
export type ObjectRef = { kind: ObjectKind; key: number | string }
export type ObjectBlock = { density: 'compact' | 'detail'; refs: ObjectRef[] }

export function isUserSkillId(value: string) {
  return /^(?:U[1-9]\d*|[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)$/u.test(value)
}

function invalid(): never { throw new Error('对象引用格式无效') }

export function parseObjectBlock(node: Record<string, unknown>): ObjectBlock {
  const kind = node.kind as ObjectKind
  const many = node.type === 'object-list'
  if ((!many && node.type !== 'object') || !objectKinds.includes(kind)) invalid()
  const file = kind === 'file' || kind === 'folder'
  const field = (file ? 'path' : 'id') + (many ? 's' : '')
  if (Object.keys(node).some(k => !['type','kind','density','when',field].includes(k))) invalid()
  const density = node.density === undefined ? many ? 'compact' : 'detail' : node.density
  if (density !== 'compact' && density !== 'detail') invalid()
  const keys = many ? node[field] : [node[field]]
  if (!Array.isArray(keys) || !keys.length || keys.length > 30 || new Set(keys).size !== keys.length) invalid()
  return { density, refs: keys.map((key: unknown) => {
    if (file) {
      if (typeof key !== 'string' || key.length > 4096 || !/^\/(personal|project|workspace)\//u.test(key)
        || /[\\\u0000-\u001f\u007f]/u.test(key) || key.slice(1).split('/').some(p => !p || p === '..' || p === '.')) invalid()
    } else if (kind === 'skill') {
      if (typeof key !== 'string' || (!isUserSkillId(key) && !/^S[1-9]\d*$/u.test(key))) invalid()
    } else if (typeof key !== 'number' || !Number.isSafeInteger(key) || key <= 0) invalid()
    return { kind, key }
  }) }
}
