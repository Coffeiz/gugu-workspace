import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { arch, platform, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from 'kysely'
import type { AgentObservation } from '@gugu/agent/observation'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { createDesktopAgentSession } from '@gugu/core/host/sessions'
import { createDesktopAgentEventReader } from '@gugu/agent-host/desktop/agent-events'
import { createDesktopAgentRuns } from '../../.tools/agent/runtime.mjs'
import { closeHttpServer } from '../../tests/support/http-server.ts'

const retained = 32
const repeats = 7
const content = '这是用于测量会话准备时间的合成历史。'.repeat(5)
const message = '请仅回复完成。'

async function main(report: string) {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-history-bench-'))
  const path = join(dir, 'core.db')
  await initializeSqlite(path)
  const { runtime, ownerId } = await openSqliteRuntime(path)
  const read = createDesktopAgentEventReader(runtime.db, path, ownerId)
  const observations = new Map<string, { history?: number; selected?: number; prepare?: number; stages?: unknown; checkpoint?: unknown; assembly?: unknown }>()
  const requests: { received: number; bytes: number; historicalAssistant: number }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const received = performance.now()
    const body = Buffer.concat(chunks)
    const input = JSON.parse(body.toString()) as { stream?: boolean; messages?: { role: string; content: unknown }[] }
    if (!input.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '合成测量' }, finish_reason: 'stop' }] }))
      return
    }
    requests.push({ received, bytes: body.byteLength,
      historicalAssistant: input.messages?.filter(item => item.role === 'assistant' && JSON.stringify(item.content).includes(content)).length ?? 0 })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end('data: {"choices":[{"delta":{"content":"完成。"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('本地桩未启动')
  const runs = createDesktopAgentRuns(runtime, path, ownerId, () => {}, async (method: string) => {
    switch (method) {
      case 'agent.external.sessions': return ['gugu']
      case 'agent.tools.policy': return { disabledTools: [] }
      case 'agent.log.append':
      case 'agent.media.imageGeneration': return null
      case 'agent.im.snapshot': return { feishu: false, qq: false, wechat: false, telegram: false }
      case 'agent.im.authorizeGroupTool':
      case 'agent.search.deep_research.available':
      case 'agent.search.image_search.available': return false
      case 'agent.files.overview': return { total: 0, folders: [], files: [], partial: false }
      case 'agent.email.accounts': return []
      case 'agent.files.workspaceInstructions': return ''
      default: throw new Error('未预期的宿主请求')
    }
  }, undefined, {
    record(event: AgentObservation) {
      if (!['Initial conversation history', 'Agent context preparation breakdown'].includes(event.name)) return
      const record = observations.get(event.identity.runId) ?? {}
      if (event.name === 'Initial conversation history') {
        record.history = event.durationMs ?? undefined
        record.selected = Number(event.attributes?.row_count)
      } else {
        record.prepare = event.durationMs ?? undefined
        const output = event.output as Record<string, unknown>
        record.stages = output.stages_ms
        record.checkpoint = output.checkpoint_stages_ms
        record.assembly = output.assembly
      }
      observations.set(event.identity.runId, record)
    },
  })
  const rows = []
  try {
    const scenarios = [
      { count: 32, baseline: 0 }, { count: 1024, baseline: 0 }, { count: 4096, baseline: 0 },
      { count: 1024, baseline: 1024 - retained }, { count: 4096, baseline: 4096 - retained },
    ]
    for (let repetition = 0; repetition <= repeats; repetition++) {
      for (let index = 0; index < scenarios.length; index++) {
        const { count, baseline } = scenarios[(index + repetition) % scenarios.length]!
        const session = await runtime.db.transaction().execute(async tx => {
          const row = await createDesktopAgentSession(tx, ownerId, '合成测量')
          await sql`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<${count})
            INSERT INTO agent_messages(session_id,message_seq,role,content,created_at)
            SELECT ${row.id},n,CASE WHEN n%2=1 THEN 'user' ELSE 'assistant' END,${content},'2026-01-01 00:00:00' FROM seq`.execute(tx)
          await sql`UPDATE agent_sessions SET last_message_seq=${count},baseline_message_seq=${baseline} WHERE id=${row.id}`.execute(tx)
          return row
        })
        const offset = requests.length
        const started = performance.now()
        const { run_id: runId } = await runs.start(session.id, message, randomUUID(), {
          provider: 'local', api_format: 'openai', base_url: 'http://127.0.0.1:' + address.port + '/v1',
          api_key: '', model: 'synthetic', context_tokens: 1_000_000, max_tokens: 512, web_search_enabled: false,
        }, undefined, true)
        const ack = performance.now() - started
        while (requests.length === offset || ['preparing', 'running'].includes((await read(session.id, runId, 0, true)).status)) {
          if (performance.now() - started > 15_000) throw new Error('合成运行超时')
          await delay(20)
        }
        assert.equal((await read(session.id, runId, 0, true)).status, 'completed')
        assert.equal(requests.length, offset + 1)
        const { received, bytes, historicalAssistant } = requests[offset]!
        const observed = observations.get(runId)
        assert.equal(observed?.selected, count - baseline + 1)
        assert.equal(historicalAssistant, (count - baseline) / 2)
        rows.push({ repetition, count, baseline, ack, toRequestBody: received - started, bytes, historicalAssistant, ...observed })
      }
    }
    const summary = scenarios.map(scenario => {
      const samples = rows.filter(r => r.repetition > 0 && r.count === scenario.count && r.baseline === scenario.baseline)
      const fields = ['ack', 'history', 'prepare', 'toRequestBody', 'bytes'] as const
      return { ...scenario, summary: Object.fromEntries(fields.map(field => {
        const values = samples.map(sample => sample[field]!).sort((a, b) => a - b)
        assert.ok(values.every(Number.isFinite))
        return [field, { median: values[Math.floor(values.length / 2)], p90: values[Math.ceil(values.length * 0.9) - 1] }]
      })) }
    })
    await writeFile(report, JSON.stringify({ environment: { platform: platform(), arch: arch(), node: process.version }, repeats,
      summary, rows }, (_, value) => typeof value === 'number' ? Number(value.toFixed(3)) : value, 2) + '\n')
  } finally {
    await runs.close()
    await closeHttpServer(server)
    await runtime.close()
    await rm(dir, { recursive: true, force: true })
  }
}

const report = process.argv[2]
if (!report) throw new Error('请指定测量报告输出路径')
await main(report)
