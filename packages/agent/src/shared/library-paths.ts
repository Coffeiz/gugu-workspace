// 协议路径、Web 持久化键和桌面物理目录是三套命名空间，不接受模型指定根目录。
export const librarySpaces = { personal: '/personal', project: '/project', workspace: '/workspace' } as const
export const webLibraryRoots = { personal: '个人文件', project: '项目文件', workspace: 'workspace' } as const
export const downloadDirectory = 'download'
export const downloadAliases = [downloadDirectory, '下载'] as const

export function personalLibraryPath(relativePath: string) {
  return `${librarySpaces.personal}/${relativePath}`
}

/** 仅展开个人下载目录简称。完整路径始终按字面解析，不跨目录查找。 */
export function downloadCandidates(path: string) {
  const slash = path.indexOf('/')
  if (slash < 1 || !downloadAliases.some(name => name === path.slice(0, slash))) return []
  return downloadAliases.map(name => personalLibraryPath(name + path.slice(slash)))
}
