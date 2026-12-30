import { librarySpaces, webLibraryRoots } from '@gugu/agent/shared/library-paths'
import { CoreError } from '@gugu/core'
import { normalizeOwnerId } from '../../shared/owner-context.js'

export function workspaceDirectoryPath(rawOwnerId: string, name: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new CoreError('not_found', '工作区不存在')
  return `${normalizeOwnerId(rawOwnerId)}/${webLibraryRoots.workspace}/${name}`
}

export function personalFileRootPath(rawOwnerId: string): string {
  return `${normalizeOwnerId(rawOwnerId)}/${webLibraryRoots.personal}`
}

export function sandboxTarget(key: string): string {
  const [, space, ...tail] = key.split('/')
  const target = space === webLibraryRoots.project ? librarySpaces.project
    : space === webLibraryRoots.personal ? librarySpaces.personal
    : space === webLibraryRoots.workspace ? librarySpaces.workspace : null
  if (!target) throw new Error('工作区来源不属于可挂载的文件空间')
  return [target, ...tail].join('/')
}
