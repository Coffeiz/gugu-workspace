import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type BusinessExecutionContext,
  type CalendarBusinessPort,
  type ClientBusinessPort,
  type ProjectBusinessPort,
} from '@gugu/business-contracts'
import { createAgentRuntime } from '../dist/index.js'

test('createAgentRuntime 同时装配 projects、clients、calendar 三域切片工具', async () => {
  const projects: ProjectBusinessPort = {
    listProjects: async () => ({ ok: true, replayed: false, value: { projects: [] } }),
    addProjectTodo: async () => ({ ok: false, error: { code: 'not_found', message: '无', retryable: false } }),
  }
  const clients: ClientBusinessPort = {
    listClients: async () => ({
      ok: true,
      replayed: false,
      value: { clients: [{ id: 1, name: '小北', email: null, phone: null, notes: '' }] },
    }),
    createClient: async (_ctx, input, options) => ({
      ok: true,
      replayed: false,
      value: { clientId: 2, name: input.name },
      receiptId: options.operationId,
    }),
  }
  const calendar: CalendarBusinessPort = {
    listEvents: async () => ({
      ok: true,
      replayed: false,
      value: {
        events: [{
          id: 10,
          title: '交稿评审',
          date: '2026-12-28',
          time: '14:00',
          endTime: '15:00',
          type: 'event',
          projectId: null,
          description: null,
          version: 1,
        }],
      },
    }),
    createEvent: async (_ctx, input, options) => ({
      ok: true,
      replayed: false,
      value: { eventId: 11, title: input.title, date: input.date, version: 1 },
      receiptId: options.operationId,
    }),
  }

  const runtime = createAgentRuntime({ projects, clients, calendar })
  assert.deepEqual(
    runtime.tools.list().map(t => t.name).sort(),
    ['add_project_todo', 'create_contact', 'create_event', 'list_contacts', 'list_events', 'list_projects'],
  )

  const ctx: BusinessExecutionContext = { ownerId: 'owner-a', sessionId: '1', runId: 'r1', generation: 1, scopes: [] }
  const badDate = await runtime.tools.get('create_event')!.execute(
    ctx,
    { title: '坏日期', date: '2026/12/28' },
    { operationId: 'op-bad' },
  )
  assert.equal(badDate.ok, false)
  if (!badDate.ok) assert.equal(badDate.error.code, 'invalid_request')

  const okClient = await runtime.tools.get('create_contact')!.execute(
    ctx,
    { name: '新联系人' },
    { operationId: 'op-client-1' },
  )
  assert.equal(okClient.ok, true)
})
