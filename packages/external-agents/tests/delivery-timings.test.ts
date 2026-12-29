import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { migrateExternalAgents } from '../../database/src/sqlite/external-agents.js'
import { fingerprint } from '../src/server/drivers/native.js'
import { Registry } from '../src/server/store.js'

describe('外部智能体投递时间戳持久化', () => {
  it('普通消息记录 started_at 与 completed_at，并按 source.digest 队列回填', () => {
    const db = new DatabaseSync(':memory:')
    try {
      migrateExternalAgents(db, 'apply')
      const store = new Registry(db, 'owner-test')
      const session = store.create({
        id: 'session-test-1',
        driver: 'antigravity',
        instance: 'default',
        native: 'agy-session-1',
        directory: '/tmp/ws',
        workspace: 'ws',
        identity: 'acct',
        title: '测试会话',
      })
      const text = '科技的有吗'
      const textDigest = fingerprint(text)
      const dedupDigest = fingerprint(JSON.stringify([text, [], null, null, 'auto']))
      const delivery = store.record(session.id, 'client-1', dedupDigest, JSON.stringify({ digest: textDigest }))
      expect(delivery).toBeTruthy()
      expect(store.deliveryTimings(session.id)).toMatchObject([
        { digest: dedupDigest, completedAt: null },
      ])
      expect(store.deliveryTimings(session.id)[0]!.startedAt).toBeTruthy()

      store.advance(delivery!, 'completed', 1)
      const timings = store.deliveryTimings(session.id)
      expect(timings).toHaveLength(1)
      const parsed = JSON.parse(timings[0]!.source!)
      expect(parsed.digest).toBe(textDigest)
      expect(timings[0]!.startedAt).toBeTruthy()
      expect(timings[0]!.completedAt).toBeTruthy()
      expect(timings[0]!.source).not.toContain(text)
    } finally {
      db.close()
    }
  })
})
