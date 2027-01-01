// 同一窗口的展示批次共用一帧。输入时减少提交频率，消息接收和持久化不排队。
const pending = new Set<() => void>()
let frame = 0
let lastInput = -Infinity
let users = 0

function markInput() {
  lastInput = performance.now()
}

export function trackStreamInput() {
  if (++users === 1) document.addEventListener('beforeinput', markInput, true)
  return () => {
    if (--users === 0) {
      document.removeEventListener('beforeinput', markInput, true)
      lastInput = -Infinity
    }
  }
}

export function composingRecently() {
  return performance.now() - lastInput < 120
}

function flush() {
  frame = 0
  for (const commit of [...pending]) {
    if (pending.delete(commit)) commit()
  }
}

export function queueStreamPaint(commit: () => void) {
  pending.add(commit)
  if (!frame) frame = requestAnimationFrame(flush)
  return () => {
    if (!pending.delete(commit) || pending.size) return
    cancelAnimationFrame(frame)
    frame = 0
  }
}
