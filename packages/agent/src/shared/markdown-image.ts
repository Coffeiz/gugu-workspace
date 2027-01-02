/** 仅用于展示，不授予宿主网络访问权。聊天页面自身不能充当图片基址。 */
export function remoteMarkdownImage(raw: string, documentUrl?: string): string | undefined {
  const value = raw.trim()
  if (!value || /[\\\u0000-\u001f\u007f]/u.test(value) || /^[?#]|^\/\//u.test(value)) return
  if (/^[a-z][\w+.-]*:/iu.test(value) && !/^https:\/\/[^/]/iu.test(value)) return
  try {
    const url = new URL(value, documentUrl)
    const host = url.hostname.replace(/\.$/u, '')
    if (url.protocol !== 'https:' || url.username || url.password || !host.includes('.')
      || host.startsWith('[') || /^\d+(?:\.\d+){3}$/u.test(host)
      || /\.(?:localhost|local|internal|lan|home|arpa)$/iu.test(host)) return
    for (const key of url.searchParams.keys()) {
      if (/^(?:(?:access[_-]?)?token|api[_-]?key|password|secret|authorization|signature|sig|x-amz-signature|x-goog-signature)$/iu.test(key)) return
    }
    return url.href
  } catch { return }
}
