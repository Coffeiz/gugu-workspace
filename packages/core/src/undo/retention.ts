import { sql, type Kysely } from 'kysely'
import { databaseTime, nowUtc, type Clock } from '../data/codec.js'
import type { Backend } from '../data/repositories.js'
import type { Database } from '../data/schema.js'

export function expiredUndoSnapshots(failureCode: string) {
  return { status: 'expired', failure_code: failureCode, before_state: '{}', after_state: '{}', base_versions: '{}' } as const
}

/** 清空不可使用的快照，保留宿主清理文件副本所需的引用和幂等状态。 */
export async function purgeUndoSnapshots(db: Kysely<Database>, backend: Backend, clock: Clock = nowUtc) {
  const deadline = databaseTime(clock(), backend)
  await db.updateTable('undo_operations').set({
    ...expiredUndoSnapshots('retention_expired'),
    failure_code: sql`coalesce(failure_code,'retention_expired')`,
  }).where(eb => eb.or([
    eb('status', '=', 'expired'),
    eb.and([eb('expires_at', 'is not', null), eb('expires_at', '<=', deadline)]),
  ])).where(sql<boolean>`(CAST(before_state AS text)<>'{}' OR CAST(after_state AS text)<>'{}' OR CAST(base_versions AS text)<>'{}')`).execute()
}

/** 只清理已作废操作专属的技能暂存目录。正常技能目录不参与清理。 */
export async function removeHeldUndoSkill(ownerDirectory: string, operationId: string): Promise<void> {
  if (!/^op-[0-9a-f]{32}$/u.test(operationId)) return
  const { lstat, realpath, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  try {
    const root = await realpath(ownerDirectory)
    let path = root
    for (const segment of ['.agent', '.skill-undo', operationId]) {
      path = join(path, segment)
      const stat = await lstat(path)
      if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path) !== path)
        throw new Error('技能撤销暂存路径无效')
    }
    await rm(path, { recursive: true, force: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export const skillArtifactsCleaned = 'retention_skill_artifacts_cleaned'

/** 文件清理可重试。标记时再次限定所有者和过期状态，不改写并发恢复的记录。 */
export async function cleanupExpiredSkillArtifacts(db: Kysely<Database>, ownerId: string, ownerFilesRoot: string) {
  const parked = await db.selectFrom('undo_operations').select('id')
    .where('user_id', '=', ownerId.replaceAll('-', '')).where('status', '=', 'expired')
    .where('resource', '=', 'skills').where('action', 'in', ['install', 'remove'])
    .where(eb => eb.or([eb('failure_code', 'is', null), eb('failure_code', '!=', skillArtifactsCleaned)]))
    .orderBy('created_at', 'asc').limit(100).execute()
  for (const { id } of parked) {
    await removeHeldUndoSkill(ownerFilesRoot, id)
    await db.updateTable('undo_operations').set({ failure_code: skillArtifactsCleaned })
      .where('user_id', '=', ownerId.replaceAll('-', '')).where('id', '=', id).where('status', '=', 'expired').execute()
  }
}
