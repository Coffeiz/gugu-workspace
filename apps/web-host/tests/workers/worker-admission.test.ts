import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionWorker, WorkerAdmission } from '../../src/workers/admission.js'

test('未确认和防抖缓冲消息持续占用有界容量直到确认', () => {
  const admission = new WorkerAdmission(1)
  assert.equal(admission.capacity, 2)
  assert.equal(admission.claim(['m1', 'm2', 'm3']), 2)
  admission.buffer('m1')
  admission.dispatchFinished('m1')
  assert.equal(admission.claim(['m3']), 0)
  admission.acknowledge('m1')
  assert.equal(admission.claim(['m3']), 1)
})

test('本地仍在处理的过期认领不会重复派发', () => {
  const admission = new WorkerAdmission(2)
  admission.claim(['active', 'other'])
  admission.acknowledge('other')
  assert.equal(admission.claim(['active', 'new']), 1)
  assert.deepEqual(admission.pendingIds, ['active', 'new'])
})

test('提高并发上限后增加队列准入容量', () => {
  const admission = new WorkerAdmission(1)
  admission.claim(['first', 'second'])
  assert.equal(admission.claim(['third']), 0)
  admission.setConcurrency(2)
  assert.equal(admission.claim(['third', 'fourth']), 2)
})

test('同一会话的 Web、IM 和恢复任务顺序执行，并在任务失败后继续处理后续任务', async () => {
  const run = createSessionWorker()
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const started: string[] = []
  const web = run(async () => { started.push('web'); await hold; throw new Error('合成执行失败') }, '甲', '1')
  const im = run(async () => { started.push('im'); return 'im' }, '甲', '1')
  const resume = run(async () => { started.push('resume'); return 'resume' }, '甲', '1')
  await Promise.resolve()
  assert.deepEqual(started, ['web'])
  release()
  await assert.rejects(web, /合成执行失败/)
  assert.deepEqual(await Promise.all([im, resume]), ['im', 'resume'])
  assert.deepEqual(started, ['web', 'im', 'resume'])
})

test('空闲会话可越过同会话积压，不同账号的同号会话独立，共享并发上限', async () => {
  const run = createSessionWorker(2)
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const started: string[] = []
  const tasks = [
    run(async () => { started.push('甲1'); await first.promise }, '甲', '1'),
    run(async () => { started.push('甲1续') }, '甲', '1'),
    run(async () => { started.push('乙1'); await second.promise }, '乙', '1'),
    run(async () => { started.push('甲2') }, '甲', '2'),
  ]
  await Promise.resolve()
  assert.deepEqual(started, ['甲1', '乙1'])
  first.resolve()
  await tasks[0]
  assert.deepEqual(started, ['甲1', '乙1', '甲2'])
  second.resolve()
  await Promise.all(tasks)
  assert.deepEqual(started, ['甲1', '乙1', '甲2', '甲1续'])
})

test('拒绝无效并发配置，任务同步抛错后释放名额', async () => {
  for (const invalid of [0, -1, 1.5, Infinity]) assert.throws(() => createSessionWorker(invalid), RangeError)
  const run = createSessionWorker(1)
  await assert.rejects(run(() => { throw new Error('同步失败') }, '甲', '1'), /同步失败/)
  assert.equal(await run(async () => 42, '甲', '1'), 42)
})
