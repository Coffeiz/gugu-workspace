// 只解析字面量与白名单调用。模板参数按值传递，不拼接或执行生成的源码。
type Argument = { key?: string; value: unknown }
type Block = { source: string; index: number; children: Block[]; drawing?: string; repaired?: boolean }
export type Line = { content: string; index: number; children: Line[]; args: Argument[]; drawing?: string; repaired?: boolean }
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
    while (!eat(end)) {
      values.push(take())
      if (eat(end)) break
      if (!eat(',')) invalid()
    }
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

// 只合并参数间的换行。引号内保持单行 JSON 字符串，花括号和下一条指令始终是边界。
function readCall(rows: string[], start: number, first: string) {
  const head = /^(?:@[a-z][\w-]*|#(?:let\s+)?[a-z][\w-]*)\(/iu.exec(first)
  if (!head) return { text: first, end: start }
  const parts = [first]
  const closing = [')']
  let end = start
  for (let row = start; row < rows.length; row++) {
    const part = rows[row]!.trim()
    if (row > start) {
      if (!part || part.startsWith('//')) { end = row; continue }
      if (/^[@#{}]/u.test(part)) break
      parts.push(part)
      end = row
    }
    let quoted = false
    for (let i = row === start ? head[0].length : 0; i < part.length; i++) {
      const ch = part[i]
      if (quoted && ch === '\\') { i++; continue }
      if (ch === '"') { quoted = !quoted; continue }
      if (quoted) continue
      if (ch === '(' || ch === '[') closing.push(ch === '(' ? ')' : ']')
      else if (ch === ')' || ch === ']') {
        if (closing.pop() !== ch || !closing.length) return { text: parts.join(' '), end }
      } else if (ch === '{' || ch === '}') return { text: parts.join(' '), end }
    }
    if (quoted) return { text: parts.join(' '), end }
  }
  return { text: parts.join(' '), end, unfinished: true }
}

function blocks(source: string, partial: boolean, adjustments: number[]) {
  const rows = source.split('\n')
  const root: Block = { source: '', index: 0, children: [] }
  const stack = [root]
  for (let i = 0; i < rows.length; i++) {
    const first = rows[i]!.trim()
    if (!first || first.startsWith('//')) continue
    if (first === '}' && stack.length > 1) { stack.pop(); continue }
    const index = i + 1
    if (/^\)+$/u.test(first)) {
      if (!partial) adjustments.push(index)
      continue
    }
    const call = readCall(rows, i, first)
    i = call.end
    if (partial && call.unfinished && i === rows.length - 1) break
    // 仅终稿中单一完整字符串的展示节点可以补右括号，恢复后禁用行内链接。
    const repaired = !!call.unfinished && !partial && rows[i+1]?.trim() !== '{' &&
      /^@(text|title|hint|quote|highlight)\(\s*"(?:\\.|[^"\\])*"$/u.test(call.text)
    if (repaired) adjustments.push(index)
    const text = repaired ? call.text + ')' : call.text
    const singleLine = matchSingleLineBlock(text)
    if (singleLine) {
      stack.at(-1)!.children.push({
        source: singleLine[0],
        index,
        children: [{ source: singleLine[1], index: i + 1, children: [] }],
      })
      continue
    }
    // 容错处理 LLM 在无开花括号的 @组件(...) 行尾多写的孤立闭合 }（如 @item(...)}）。
    const cleanText = /^[#@][a-z][\w-]*\(.*\)\s*\}$/iu.test(text) && !text.endsWith('{')
      ? text.slice(0, -1).trimEnd()
      : text
    const block: Block = { source: cleanText, index, repaired, children: [] }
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

export function parseLines(source: string, partial: boolean, adjustments: number[] = []) {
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
        const params = signature.trim() ? signature.replace(/,\s*$/u, '').split(',').map(p => p.trim()) : []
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
    return [{ content: name, index, args, drawing, repaired: block.repaired, children: children.flatMap(c => expand(c, scope, depth+1, template)) }]
  }
  return blocks(source, partial, adjustments).flatMap(block => expand(block, constants, 0))
}
