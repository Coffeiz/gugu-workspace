// 只解析字面量与白名单调用。模板参数按值传递，不拼接或执行生成的源码。
type Argument = { key?: string; value: unknown }
type Block = { source: string; index: number; children: Block[]; drawing?: string }
export type Line = { content: string; index: number; children: Line[]; args: Argument[]; drawing?: string }
type Scope = Map<string, unknown>

function invalid(): never { throw new Error('智能视图语法无效') }

export function scalar(token: string): unknown {
  if (token.startsWith('"')) return JSON.parse(token)
  if (token === 'true' || token === 'false') return token === 'true'
  if (token === 'null') return null
  if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu.test(token)) return Number(token)
  return token
}

function parameters(source: string, scope: Scope, component?: string): Argument[] {
  const tokens = /"(?:\\.|[^"\\])*"|[^\s"()[\]{},:=]+/uy
  let pos = 0
  function eat(char: string) {
    while (/\s/u.test(source.charAt(pos))) pos++
    if (source[pos] !== char) return false
    pos++
    return true
  }
  function take() {
    while (/\s/u.test(source.charAt(pos))) pos++
    tokens.lastIndex = pos
    const token = tokens.exec(source)?.[0] ?? invalid()
    pos = tokens.lastIndex
    return scope.has(token) ? scope.get(token) : scalar(token)
  }
  function sequence(end: string): unknown[] {
    const values: unknown[] = []
    if (eat(end)) return values
    do { values.push(take()) } while (eat(','))
    if (!eat(end)) invalid()
    return values
  }
  function value(key?: string) {
    if (eat('[')) return sequence(']')
    const start = pos
    const v = take()
    const name = source.slice(start, pos)
    if (!eat('(')) return v
    const ids = sequence(')')
    if (ids.some(id => typeof id !== 'string' || !/^[a-z][\w-]*$/iu.test(id))) invalid()
    if (key === 'bind' && name === 'ratio' && ids.length === 2) return { type: 'ratio', numerator: ids[0], denominator: ids[1] }
    if (ids.length !== 1) invalid()
    if (key === 'bind' && ['count','sum'].includes(name)) return { type: name, source: ids[0] }
    if (key === 'filter' && ['lte','gte'].includes(name)) {
      return { operator: name, [component === 'list' ? 'slider' : 'source']: ids[0] }
    }
    return invalid()
  }
  const args: Argument[] = []
  while (pos < source.length) {
    // 仅在分栏首参数或 ratio 值处接受未加引号的数字比例，避免把左栏宽度当作字段名。
    const ratio = component === 'split' && /^\s*(ratio\s*:\s*)?(\d+\s*[:：]\s*\d+)\s*(?=,|$)/u.exec(source.slice(pos))
    if (ratio && (ratio[1] || !args.length)) {
      args.push({ key: ratio[1] ? 'ratio' : undefined, value: ratio[2] })
      pos += ratio[0].length
      if (!eat(',')) break
      continue
    }
    const field = /^\s*([\w.-]+)\s*:/u.exec(source.slice(pos))
    if (field) pos += field[0].length
    args.push({ key: field?.[1], value: value(field?.[1]) })
    if (!eat(',')) break
  }
  if (pos !== source.length) invalid()
  return args
}

/** 识别单行花括号块（如 `@header { @text("标题") }`），跳过引号内字符以避免误切括号或花括号。 */
function matchSingleLineBlock(text: string): [string, string] | null {
  if (!text.startsWith('@') || text.startsWith('@svg') || !text.endsWith('}')) return null
  let inString = false
  let parenDepth = 0
  let openBrace = -1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === '\\') i++
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === '(') parenDepth++
    else if (ch === ')' && parenDepth > 0) parenDepth--
    else if (ch === '{' && parenDepth === 0) { openBrace = i; break }
  }
  if (openBrace < 0) return null
  const head = text.slice(0, openBrace).trimEnd()
  const inner = text.slice(openBrace + 1, -1).trim()
  if (!/^@[a-z][\w-]*(?:\([\s\S]*\))?$/iu.test(head)) return null
  if (!/^@[a-z][\w-]*(?:\([\s\S]*\))?$/iu.test(inner)) return null
  return [head, inner]
}

function blocks(source: string, partial: boolean) {
  const rows = source.split('\n')
  const root: Block = { source: '', index: 0, children: [] }
  const stack = [root]
  for (let i = 0; i < rows.length; i++) {
    const text = rows[i]!.trim()
    if (!text || text.startsWith('//')) continue
    if (text === '}' && stack.length > 1) { stack.pop(); continue }
    const singleLine = matchSingleLineBlock(text)
    if (singleLine) {
      stack.at(-1)!.children.push({
        source: singleLine[0],
        index: i + 1,
        children: [{ source: singleLine[1], index: i + 1, children: [] }],
      })
      continue
    }
    // 容错处理 LLM 在无开花括号的 @组件(...) 行尾多写的孤立闭合 }（如 @item(...)}）。
    const cleanText = /^[#@][a-z][\w-]*\(.*\)\s*\}$/iu.test(text) && !text.endsWith('{')
      ? text.slice(0, -1).trimEnd()
      : text
    const block: Block = { source: cleanText, index: i + 1, children: [] }
    stack.at(-1)!.children.push(block)
    if (cleanText.endsWith('{')) block.source = cleanText.slice(0,-1).trimEnd()
    else if (rows[i+1]?.trim() === '{') i++
    else continue
    if (stack.length > 16) invalid()
    if (/^@svg\b/u.test(text)) {
      const start = ++i
      while (i < rows.length && rows[i]!.trim() !== '}') i++
      if (i < rows.length) block.drawing = rows.slice(start,i).join('\n').trim()
    } else stack.push(block)
  }
  if (!partial && stack[1]) stack[1].source = ''
  return root.children
}

export function parseLines(source: string, partial: boolean) {
  if (source.length > 24000) invalid()
  const constants: Scope = new Map()
  const templates = new Map<string, { params: string[]; body: Block[] }>()
  // 约束宏展开的中间树与重复文本，渲染层另按展开结果核对组件和对象限额。
  let budget = 512
  let remainingChars = 96000
  function expand(block: Block, scope: Scope, depth: number, template = false): Line[] {
    if (--budget < 0 || depth > 16) invalid()
    const { index, children, drawing } = block
    const bad = [{ content: /^[{[]/u.test(block.source) ? '{' : '', index, children: [], args: [] }]
    const definition = /^#let\s+([a-z][\w-]*)(?:\(([^()]*)\))?\s*=\s*(.*)$/iu.exec(block.source)
    if (definition && !depth) {
      const [, name, signature, literal] = definition
      if (!name || ['true','false','null'].includes(name) || constants.has(name) || templates.has(name)) return bad
      if (signature !== undefined) {
        const params = signature.trim() ? signature.split(',').map(p => p.trim()) : []
        if (literal || !children.length || new Set(params).size !== params.length ||
          params.some(p => ['true','false','null'].includes(p) || !/^[a-z][\w-]*$/iu.test(p))) return bad
        templates.set(name, { params, body: children })
      } else {
        try {
          const args = parameters(literal!, scope)
          if (children.length || args.length !== 1 || args[0]!.key || Array.isArray(args[0]!.value)) return bad
          constants.set(name, args[0]!.value)
        } catch { return bad }
      }
      return []
    }
    const match = /^([@#])([a-z][\w-]*)(?:\((.*)\))?$/iu.exec(block.source)
    if (!match) return bad
    const name = match[2]!
    let args: Argument[]
    try { args = parameters(match[3]?.trim() ?? '', scope, name) } catch {
      // 单独的损坏标题允许分区降级，含条件或其他字段时禁止放出子项。
      if (name !== 'section' || match[1] !== '@' || !/^label:\s*"[^",]*$/u.test(match[3] ?? '')) return bad
      args = [{key:'label', value:null}]
    }
    remainingChars -= JSON.stringify(args).length + (drawing?.length ?? 0)
    if (remainingChars < 0) invalid()
    if (match[1] === '#') {
      const def = templates.get(name)
      if (!def || template || children.length || args.some(a => a.key || Array.isArray(a.value)) ||
        args.length !== def.params.length) return bad
      const local = new Map(scope)
      def.params.forEach((p,i) => local.set(p,args[i]!.value))
      return def.body.flatMap(b => expand({ ...b, index }, local, depth+1, true))
    }
    return [{ content: name, index, args, drawing, children: children.flatMap(c => expand(c, scope, depth+1, template)) }]
  }
  return blocks(source, partial).flatMap(block => expand(block, constants, 0))
}
