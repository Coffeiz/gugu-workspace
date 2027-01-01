/** 只存放已归还的空闲资源。领取先移除计时器，释放前先移除索引。 */
export class IdleResources<Key, Value> {
  private readonly entries = new Map<Key, { value: Value; weight: number; started: number; wallStarted: number; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly limit: number, private readonly ttl: number,
    private readonly release: (value: Value) => void, private readonly now = () => performance.now(), private readonly wallNow = Date.now, private readonly budget = Infinity) {}

  private total = 0
  get weight() { return this.total }
  get size() { return this.entries.size }

  peek(key: Key): Value | undefined {
    const entry = this.entries.get(key)
    if (!entry) return
    if (Math.max(this.now() - entry.started, this.wallNow() - entry.wallStarted) < this.ttl) return entry.value
    this.discard(key)
  }

  park(key: Key, value: Value, weight = 0) {
    this.discard(key)
    const wake = () => {
      const entry = this.entries.get(key)
      if (!entry || entry.timer !== timer) return
      const remaining = this.ttl - Math.max(this.now() - entry.started, this.wallNow() - entry.wallStarted)
      if (remaining <= 0) this.discard(key)
      else entry.timer = timer = setTimeout(wake, Math.ceil(remaining)).unref()
    }
    let timer = setTimeout(wake, this.ttl)
    timer.unref()
    this.total += weight
    this.entries.set(key, { value, weight, started: this.now(), wallStarted: this.wallNow(), timer })
    while (this.entries.size > this.limit || this.total > this.budget) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.discard(oldest.value)
    }
  }

  take(key: Key): Value | undefined {
    const value = this.peek(key)
    if (value !== undefined) this.remove(key)
    return value
  }

  discard(key: Key) {
    const entry = this.remove(key)
    if (entry) this.release(entry.value)
  }

  discardWhere(predicate: (value: Value) => boolean) {
    for (const [key, entry] of [...this.entries])
      if (predicate(entry.value)) this.discard(key)
  }

  sweep() {
    for (const key of [...this.entries.keys()]) this.peek(key)
  }

  clear() {
    this.discardWhere(() => true)
  }

  private remove(key: Key) {
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.delete(key)
    this.total -= entry.weight
    clearTimeout(entry.timer)
    return entry
  }
}
