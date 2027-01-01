import type { Kysely, Transaction } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { PendingInteraction, RunIdentity } from '@gugu/agent/models'
import { createSqliteConfirmationStore, readDelegatedConfirmationAction } from '@gugu/agent-store/interaction/confirmation'
import { describeDesktopConfirmation, type DesktopConfirmationAction, type DescribeConfirmationTarget } from '@gugu/core/host/sessions'

export function createSqliteToolConfirmation(
  db: Kysely<Database>,
  authorize: (db: Kysely<Database>, identity: RunIdentity, signal: AbortSignal) => Promise<boolean>,
  action: DesktopConfirmationAction,
  describeTarget?: DescribeConfirmationTarget,
) {
  return createSqliteConfirmationStore(db, authorize, action, (tx, identity, request, snapshot) =>
    describeDesktopConfirmation(tx, identity, request, action, snapshot, describeTarget))
}

export async function describeSqliteDelegatedConfirmation(tx: Transaction<Database>, identity: RunIdentity, request: PendingInteraction) {
  const action = await readDelegatedConfirmationAction<DesktopConfirmationAction>(tx, identity, request)
  return createSqliteToolConfirmation(tx, async () => false, action).describe(tx, identity, request)
}
