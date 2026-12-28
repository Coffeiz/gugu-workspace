import { DatabaseSync, backup } from 'node:sqlite'
import { copyFile, link, lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { validNativeId } from '../../catalog.js'
import { draftSession, type Registry } from '../../store.js'
import type { AcpProfiles } from './profile.js'

async function info(path: string) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (stat?.isSymbolicLink()) throw new Error('无法迁移链接')
  return stat
}

async function copyConversation(home: string, target: string, id: string) {
  const parts = ['.gemini', 'antigravity-cli', 'conversations']
  const dir = join(target, ...parts)
  const name = id + '.db'
  const dest = join(dir, name)
  if ((await info(dest))?.isFile()) return
  const source = join(home, ...parts, name)
  if (!(await info(source))?.isFile()) throw new Error()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(dir, '.import-'))
  try {
    // 通过 SQLite 生成一致快照，包含已提交的 WAL 内容，不拷贝锁和账号文件。
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table'").get()) throw new Error()
      await backup(db, join(staging, name))
    } finally { db.close() }
    await link(join(staging, name), dest)
  } finally { await rm(staging, { recursive: true, force: true }) }
}

async function generations(dir: string) {
  const names = (await readdir(dir)).filter(n => /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/.test(n)).sort()
  if (!names.length) throw new Error()
  return Promise.all(names.map(async name => {
    const file = await info(join(dir, name))
    if (!file?.isFile() || !file.size) throw new Error()
    return { name, size: file.size, timestamp: file.mtimeMs, inode: file.ino }
  }))
}

async function copySession(home: string, root: string, id: string) {
  const source = join(home, '.dsh', 'sessions')
  const matches: string[] = []
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.isDirectory() && (await info(join(source, entry.name, id)))?.isDirectory()) matches.push(entry.name)
  }
  if (matches.length !== 1) throw new Error()
  const from = join(source, matches[0]!, id)
  const parent = join(root, matches[0]!)
  const dest = join(parent, id)
  if (await info(dest)) return void await generations(dest)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(parent, '.import-'))
  try {
    const files = await generations(from)
    for (const { name } of files) await copyFile(join(from, name), join(staging, name))
    if (JSON.stringify(files) !== JSON.stringify(await generations(from))) throw new Error()
    await rename(staging, dest)
  } finally { await rm(staging, { recursive: true, force: true }) }
}

// 只认领旧实例下已登记的会话。缺失、占用或格式不兼容时保留旧绑定，避免被新目录清理。
export async function migrateBindings(store: Registry, driver: 'antigravity' | 'dsh', legacy: string,
  instance: string, profiles: AcpProfiles, home = homedir()) {
  for (const b of store.list()) {
    if (b.driver !== driver || b.instance !== legacy) continue
    if (!draftSession(b)) {
      if (!validNativeId(b.native)) continue
      try {
        if (driver === 'antigravity') await copyConversation(home, profiles.agy, b.native)
        else await copySession(home, profiles.sessions, b.native)
      } catch { continue }
    }
    store.moveInstance(b, instance)
  }
}
