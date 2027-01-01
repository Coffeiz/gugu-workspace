import type { Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import { createMcpServerConfigLister } from '@gugu/core/mcp/server-list'
import { consumeSqliteInteraction as consume, type ReadServer } from '@gugu/agent-store/interaction/consume'

export const readOwnedServer: ReadServer = async (tx, owner, id) =>
  (await createMcpServerConfigLister<Database>(tx, 'sqlite')(owner, tx, id))[0]
export const consumeSqliteInteraction = consume.bind(null, readOwnedServer)

export function consumeSqliteInteractionText(
  db: Kysely<Database>, identity: RunIdentity, promptId: number, text: string, eventId: string,
) {
  return consumeSqliteInteraction(db, identity, promptId, { text }, eventId)
}

export async function consumeSqliteInteractionChoice(
  db: Kysely<Database>, identity: RunIdentity, promptId: number, token: string, eventId: string,
) {
  return consumeSqliteInteraction(db, identity, promptId, { token }, eventId)
}
