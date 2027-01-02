import { previewText, getDemoLocale } from '../i18n'
import { pathFileAccessKey, type PathFileAccess } from '@/services/pathFileAccess'
import type { PathFileEntry, PathFileRef } from '@/services/api'

/**
 * 项目文件夹具：站点的「项目编辑卡」右栏要展示真实的文件浏览、预览与编辑。
 * 列表、预览、保存都走上游同一套接口（pathFileAccessKey），这里只把后端换成内存里的一棵树。
 *
 * 两条边界：
 * - contentUrl 指向 assets 下的真实静态文件——上游预览会直接 fetch 这个地址，
 *   返回 blob:/data: 会被缩略图与刷新逻辑追加的 query 弄坏。
 * - saveText 只改内存里的这份（大小与 revision 会跟着变）；上游保存后不会重新拉列表，
 *   静态文件也不跟着改，所以关掉预览再打开看到的是初始内容。官网演示不需要持久化。
 */
interface FileNode extends PathFileEntry {
  /** 父目录的 relativePath，根目录为 ''。 */
  parent: string
  /** assets 下的实际文件名；缺省时与 relativePath 同名。 */
  publicPath?: string
  /** saveText 之后的最新内容（仅内存）。 */
  content?: string
  revisionSeq: number
}

const BASE = import.meta.env.BASE_URL


function file(name: string, parent: string, size: number, mimeType: string, publicPath?: string): FileNode {
  return {
    name, kind: 'file', relativePath: parent ? `${parent}/${name}` : name,
    size, mimeType, parent, publicPath, revision: '1', revisionSeq: 1,
  }
}

function folder(name: string, parent: string): FileNode {
  return {
    name, kind: 'directory', relativePath: parent ? `${parent}/${name}` : name,
    size: 0, mimeType: null, parent, revision: '1', revisionSeq: 1,
  }
}

const parentOf = (relativePath: string) => relativePath.split('/').slice(0, -1).join('/')
const nameOf = (relativePath: string) => relativePath.split('/').at(-1) ?? relativePath

export function createPathFileFixture(): PathFileAccess {
  // 每个挂载点一份：编辑卡里改过的文件不会串到别的特写里。
  const briefSize = { 'zh-CN': 1679, 'en-US': 1569, 'ja-JP': 1833 }[getDemoLocale()]
  const referenceFolder = previewText('file.references')
  const seed = [
    file(previewText('file.brief'), '', briefSize, 'text/markdown', 'project-brief.md'),
    file(previewText('file.schedule'), '', 279, 'application/json', 'schedule.json'),
    file(previewText('file.meeting'), '', 283, 'text/plain', 'meeting-notes.txt'),
    folder(referenceFolder, ''),
    file(previewText('file.planA'), referenceFolder, 2101, 'image/png', 'references/plan-a.png'),
    file(previewText('file.planB'), referenceFolder, 1750, 'image/png', 'references/plan-b.png'),
  ]
  const nodes = new Map<string, FileNode>(seed.map(node => [node.relativePath, structuredClone(node)]))

  const childrenOf = (parent: string) => [...nodes.values()].filter(node => node.parent === parent)
  const subtree = (relativePath: string) =>
    [...nodes.values()].filter(node => node.relativePath === relativePath || node.relativePath.startsWith(`${relativePath}/`))

  const toEntry = (node: FileNode): PathFileEntry => {
    const entry: PathFileEntry = {
      name: node.name,
      kind: node.kind,
      relativePath: node.relativePath,
      size: node.size,
      mimeType: node.mimeType,
      revision: node.revision,
    }
    if (node.kind === 'directory') {
      const children = childrenOf(node.relativePath)
      entry.fileCount = children.filter(child => child.kind === 'file').length
      entry.folderCount = children.filter(child => child.kind === 'directory').length
    }
    return entry
  }

  const locale = getDemoLocale()
  const publicUrl = (node: FileNode) => {
    const path = node.publicPath ?? node.relativePath
    const localized = locale !== 'zh-CN' && node.mimeType?.startsWith('image/') === false
    return `${BASE}demo-files/${localized ? locale + '/' : ''}${path}`
  }

  const require = (file: PathFileRef) => {
    const node = nodes.get(file.relativePath)
    if (!node) throw new Error(previewText('error.fileMissing', { path: file.relativePath }))
    return node
  }

  return {
    async entries(_directoryId, relativePath = '') {
      return childrenOf(relativePath).map(toEntry)
    },

    contentUrl(file, download = false) {
      return publicUrl(require(file)) + (download ? '?download=1' : '')
    },

    thumbnailUrl(file) {
      const node = require(file)
      // 上游会在缩略图地址后拼 `&revision=…`，所以这里必须自带一个 query。
      return node.mimeType?.startsWith('image/') ? `${publicUrl(node)}?v=1` : ''
    },

    async reference(file, kind = 'file') {
      return { type: kind, id: file.relativePath, label: nameOf(file.relativePath) }
    },

    async createFolder(file) {
      const relativePath = file.relativePath
      if (!nodes.has(relativePath)) nodes.set(relativePath, folder(nameOf(relativePath), parentOf(relativePath)))
      return { ok: true }
    },

    async move(file, destination) {
      const node = require(file)
      const moved = subtree(node.relativePath).map(item => {
        const next = structuredClone(item)
        next.relativePath = destination + next.relativePath.slice(node.relativePath.length)
        next.parent = parentOf(next.relativePath)
        if (next === undefined) return next
        next.name = nameOf(next.relativePath)
        return next
      })
      subtree(node.relativePath).forEach(item => nodes.delete(item.relativePath))
      moved.forEach(item => nodes.set(item.relativePath, item))
      return { ok: true, moveReceipt: `site-move:${destination}` }
    },

    async copy(file, destination) {
      const node = require(file)
      subtree(node.relativePath).forEach(item => {
        const next = structuredClone(item)
        next.relativePath = destination + item.relativePath.slice(node.relativePath.length)
        next.parent = parentOf(next.relativePath)
        next.name = nameOf(next.relativePath)
        nodes.set(next.relativePath, next)
      })
      return { ok: true, creationReceipt: `site-copy:${destination}` }
    },

    async moveToTrash(file) {
      const node = require(file)
      subtree(node.relativePath).forEach(item => nodes.delete(item.relativePath))
      return { id: node.relativePath, receipt: `site-trash:${node.relativePath}` }
    },

    async upload(target, content, onProgress, overwrite = false) {
      const relativePath = target.relativePath
      if (nodes.has(relativePath) && !overwrite) {
        throw Object.assign(new Error(previewText('error.fileExists')), { status: 409 })
      }
      const buffer = new Uint8Array(await content.arrayBuffer())
      const node = nodes.get(relativePath) ?? file(content.name, parentOf(relativePath), 0, content.type || null)
      node.size = buffer.byteLength
      node.mimeType = content.type || node.mimeType
      node.revisionSeq += 1
      node.revision = String(node.revisionSeq)
      nodes.set(relativePath, node)
      onProgress(100)
      return { ok: true }
    },

    async saveText(file, content) {
      const node = require(file)
      node.content = content
      node.size = new TextEncoder().encode(content).byteLength
      node.revisionSeq += 1
      node.revision = String(node.revisionSeq)
      return { ok: true }
    },

    async download(file) {
      const anchor = document.createElement('a')
      anchor.href = this.contentUrl(file, true)
      anchor.download = nameOf(file.relativePath)
      anchor.click()
    },
  }
}

export { pathFileAccessKey }
