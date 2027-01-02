/** 流中只等待可能成为标签的短尾部；隐藏思考区不能作为普通正文提前flush。 */
export class ThinkingTextFilter {
  #pending = ''
  #hidden = false
  get isThinking(): boolean { return this.#hidden }
  feed(chunk: string): string {
    this.#pending += chunk
    let output = ''
    while (this.#pending) {
      const tag = this.#hidden ? '</think>' : '<think>'
      const value = this.#pending, index = value.indexOf(tag), closing = this.#hidden ? -1 : value.indexOf('</think>')
      if (closing >= 0 && (index < 0 || closing < index)) { output += value.slice(0, closing); this.#pending = value.slice(closing + 8); continue }
      if (index >= 0) {
        if (!this.#hidden) output += this.#pending.slice(0, index)
        this.#pending = this.#pending.slice(index + tag.length)
        this.#hidden = !this.#hidden
        continue
      }
      let tail = 0
      for (const candidate of this.#hidden ? [tag] : ['<think>', '</think>'])
        for (let size = 1; size < candidate.length && size <= value.length; size++) if (candidate.startsWith(value.slice(-size))) tail = Math.max(tail, size)
      const ready = this.#pending.slice(0, this.#pending.length - tail)
      if (!this.#hidden) output += ready
      this.#pending = tail ? this.#pending.slice(-tail) : ''
      break
    }
    return output
  }
  flush(): string {
    const value = this.#hidden ? '' : this.#pending; this.#pending = ''
    return value.length > 1 && ['<think>', '</think>'].some(tag => tag.startsWith(value)) ? '' : value
  }
}
const INVOKE_OPEN_PREFIX = '<invoke'
const INVOKE_CLOSE_TAG = '</invoke>'
const INVOKE_OPEN_PATTERN = /^<invoke\s[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')[^>]*>$/i
const MAX_INVOKE_OPEN_TAG = 4096

/**
 * 流式剥离模型偶发泄出的 Anthropic/MiniMax 风格伪工具调用 XML（`<invoke name="...">...</invoke>`）。
 * 围栏代码块与行内代码内的示例保持原样，避免误伤正常回复。
 */
export class PseudoToolCallFilter {
  #pending = ''
  #hidden = false
  #atLineStart = true
  #fenceChar = ''
  #fenceLen = 0
  #inlineTicks = 0
  #droppedNewlineAfterHidden = false
  #dropLeadingNewline = false
  #sawPseudoToolCall = false

  get sawPseudoToolCall(): boolean { return this.#sawPseudoToolCall }

  feed(chunk: string): string {
    if (!chunk && !this.#pending) return ''
    this.#pending += chunk
    let output = ''

    while (this.#pending) {
      if (this.#dropLeadingNewline) {
        if (this.#pending.startsWith('\r\n')) {
          this.#pending = this.#pending.slice(2)
          this.#dropLeadingNewline = false
          continue
        }
        if (this.#pending[0] === '\n') {
          this.#pending = this.#pending.slice(1)
          this.#dropLeadingNewline = false
          continue
        }
        if (this.#pending[0] === '\r' && this.#pending.length === 1) break
        this.#dropLeadingNewline = false
      }
      if (this.#hidden) {
        const lower = this.#pending.toLowerCase()
        const close = lower.indexOf(INVOKE_CLOSE_TAG)
        if (close >= 0) {
          let after = close + INVOKE_CLOSE_TAG.length
          if (this.#droppedNewlineAfterHidden) {
            if (after === this.#pending.length) {
              this.#pending = ''
              this.#hidden = false
              this.#droppedNewlineAfterHidden = false
              this.#dropLeadingNewline = true
              break
            }
            if (this.#pending.startsWith('\r\n', after)) after += 2
            else if (this.#pending[after] === '\n') after += 1
          }
          this.#pending = this.#pending.slice(after)
          this.#hidden = false
          this.#droppedNewlineAfterHidden = false
          continue
        }
        let hold = 0
        for (let size = 1; size < INVOKE_CLOSE_TAG.length && size <= lower.length; size++) {
          if (INVOKE_CLOSE_TAG.startsWith(lower.slice(-size))) hold = Math.max(hold, size)
        }
        this.#pending = hold ? this.#pending.slice(-hold) : ''
        break
      }

      if (this.#fenceChar) {
        const nl = this.#pending.indexOf('\n')
        if (nl < 0) {
          if (this.#atLineStart && this.#couldStartFenceClose(this.#pending)) break
          output += this.#pending
          this.#atLineStart = false
          this.#pending = ''
          break
        }
        const line = this.#pending.slice(0, nl + 1)
        output += line
        this.#pending = this.#pending.slice(nl + 1)
        if (this.#atLineStart && this.#isFenceClose(line)) {
          this.#fenceChar = ''
          this.#fenceLen = 0
        }
        this.#atLineStart = true
        continue
      }

      if (this.#inlineTicks > 0) {
        const tick = this.#pending.indexOf('`')
        if (tick < 0) {
          output += this.#pending
          this.#atLineStart = this.#pending.endsWith('\n')
          this.#pending = ''
          break
        }
        let end = tick
        while (end < this.#pending.length && this.#pending[end] === '`') end++
        if (end === this.#pending.length) {
          output += this.#pending.slice(0, tick)
          this.#pending = this.#pending.slice(tick)
          break
        }
        const run = end - tick
        output += this.#pending.slice(0, end)
        this.#atLineStart = false
        this.#pending = this.#pending.slice(end)
        if (run === this.#inlineTicks) this.#inlineTicks = 0
        continue
      }

      if (this.#atLineStart && this.#couldStartFenceOpen(this.#pending)) {
        const nl = this.#pending.indexOf('\n')
        if (nl < 0) break
        const line = this.#pending.slice(0, nl + 1)
        const match = /^ {0,3}(`{3,}|~{3,})/.exec(line)
        if (match) {
          this.#fenceChar = match[1]![0]!
          this.#fenceLen = match[1]!.length
          output += line
          this.#pending = this.#pending.slice(nl + 1)
          this.#atLineStart = true
          continue
        }
      }

      const nextLt = this.#pending.indexOf('<')
      const nextTick = this.#pending.indexOf('`')
      const nextIdx = nextLt < 0 ? nextTick : nextTick < 0 ? nextLt : Math.min(nextLt, nextTick)

      if (nextIdx < 0) {
        output += this.#pending
        this.#atLineStart = this.#pending.endsWith('\n')
        this.#pending = ''
        break
      }

      if (nextIdx > 0) {
        const plain = this.#pending.slice(0, nextIdx)
        output += plain
        this.#atLineStart = plain.endsWith('\n')
        this.#pending = this.#pending.slice(nextIdx)
      }

      if (this.#pending[0] === '`') {
        let end = 0
        while (end < this.#pending.length && this.#pending[end] === '`') end++
        if (end === this.#pending.length) break
        output += this.#pending.slice(0, end)
        this.#pending = this.#pending.slice(end)
        this.#atLineStart = false
        this.#inlineTicks = end
        continue
      }

      // 当前位置以 '<' 开头
      const lower = this.#pending.toLowerCase()
      if (lower.length < INVOKE_OPEN_PREFIX.length) {
        if (INVOKE_OPEN_PREFIX.startsWith(lower)) break
        output += this.#pending[0]
        this.#pending = this.#pending.slice(1)
        this.#atLineStart = false
        continue
      }
      if (!lower.startsWith(INVOKE_OPEN_PREFIX)) {
        output += this.#pending[0]
        this.#pending = this.#pending.slice(1)
        this.#atLineStart = false
        continue
      }
      if (lower.length === INVOKE_OPEN_PREFIX.length) break
      const nextChar = this.#pending[INVOKE_OPEN_PREFIX.length]!
      if (!/\s/.test(nextChar)) {
        output += this.#pending[0]
        this.#pending = this.#pending.slice(1)
        this.#atLineStart = false
        continue
      }

      const closeGt = this.#findTagClose(this.#pending)
      if (closeGt < 0) {
        if (this.#pending.length > MAX_INVOKE_OPEN_TAG) {
          output += this.#pending[0]
          this.#pending = this.#pending.slice(1)
          this.#atLineStart = false
          continue
        }
        break
      }

      const tag = this.#pending.slice(0, closeGt + 1)
      if (!INVOKE_OPEN_PATTERN.test(tag)) {
        output += this.#pending[0]
        this.#pending = this.#pending.slice(1)
        this.#atLineStart = false
        continue
      }

      const selfClosing = tag.endsWith('/>')
      this.#sawPseudoToolCall = true
      let after = closeGt + 1
      if (selfClosing) {
        if (this.#atLineStart) {
          if (this.#pending.startsWith('\r\n', after)) after += 2
          else if (this.#pending[after] === '\n') after += 1
        }
        this.#pending = this.#pending.slice(after)
        continue
      }

      this.#droppedNewlineAfterHidden = this.#atLineStart
      this.#pending = this.#pending.slice(after)
      this.#hidden = true
    }

    return output
  }

  flush(): string {
    if (this.#hidden) {
      this.#pending = ''
      this.#hidden = false
      this.#droppedNewlineAfterHidden = false
      return ''
    }
    const rest = this.#pending
    this.#pending = ''
    if (/^<invoke\s[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')/i.test(rest)) return ''
    return rest
  }

  #findTagClose(value: string): number {
    let quote = ''
    for (let i = 1; i < value.length; i++) {
      const ch = value[i]!
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        return i
      }
    }
    return -1
  }

  #couldStartFenceOpen(value: string): boolean {
    let i = 0
    while (i < value.length && i < 3 && value[i] === ' ') i++
    if (i === value.length) return true
    const ch = value[i]
    if (ch !== '`' && ch !== '~') return false
    let count = 0
    while (i + count < value.length && value[i + count] === ch) count++
    if (i + count === value.length) return true
    return count >= 3
  }

  #couldStartFenceClose(value: string): boolean {
    let i = 0
    while (i < value.length && i < 3 && value[i] === ' ') i++
    if (i === value.length) return true
    if (value[i] !== this.#fenceChar) return false
    let count = 0
    while (i + count < value.length && value[i + count] === this.#fenceChar) count++
    if (i + count === value.length) return true
    return count >= this.#fenceLen
  }

  #isFenceClose(line: string): boolean {
    const pattern = new RegExp(`^ {0,3}${this.#fenceChar === '~' ? '~' : '`'}{${this.#fenceLen},}[ \\t]*\\r?\\n?$`)
    return pattern.test(line)
  }
}

export function stripPseudoToolCalls(text: string): string {
  const filter = new PseudoToolCallFilter()
  return filter.feed(text) + filter.flush()
}

export function stripThinking(text: string): string {
  let pending = text, hidden = false, output = ''
  while (pending) {
    const open = pending.indexOf('<think>'), close = pending.indexOf('</think>')
    if (hidden) { if (close < 0) break; pending = pending.slice(close + 8); hidden = false; continue }
    if (close >= 0 && (open < 0 || close < open)) { output += pending.slice(0, close); pending = pending.slice(close + 8) }
    else if (open >= 0) { output += pending.slice(0, open); pending = pending.slice(open + 7); hidden = true }
    else { output += pending; break }
  }
  return stripPseudoToolCalls(output)
}

/** 厂商已确认的内部尾标记一旦出现即截断；普通厂商不会套用MiniMax规则。 */
export class ProviderStreamSanitizer {
  readonly #thinking = new ThinkingTextFilter()
  readonly #pseudoTools = new PseudoToolCallFilter()
  #pending = ''
  #cut = false
  constructor(readonly markers: readonly string[] = []) {}
  get isThinking(): boolean { return !this.#cut && this.#thinking.isThinking }
  get sawPseudoToolCall(): boolean { return this.#pseudoTools.sawPseudoToolCall }
  feed(chunk: string): string {
    if (this.#cut) return ''
    this.#pending += chunk
    const positions = this.markers.map(marker => this.#pending.indexOf(marker)).filter(index => index >= 0)
    if (positions.length) {
      const output = this.#pending.slice(0, Math.min(...positions))
      this.#pending = ''
      this.#cut = true
      return this.#pseudoTools.feed(this.#thinking.feed(output))
    }
    let hold = 0
    for (const marker of this.markers) for (let length = 1; length < marker.length && length <= this.#pending.length; length++)
      if (marker.startsWith(this.#pending.slice(-length))) hold = Math.max(hold, length)
    const output = this.#pending.slice(0, this.#pending.length - hold)
    this.#pending = hold ? this.#pending.slice(-hold) : ''
    return this.#pseudoTools.feed(this.#thinking.feed(output))
  }
  flush(): string {
    if (this.#cut) return ''
    const output = this.#pending; this.#pending = ''
    return this.#pseudoTools.feed(this.#thinking.feed(output) + this.#thinking.flush()) + this.#pseudoTools.flush()
  }
}
export function sanitizeProviderText(text: string, markers: readonly string[]): string { const filter = new ProviderStreamSanitizer(markers); return filter.feed(text) + filter.flush() }
