import { describeSqliteMcpCredential as describe, stageSqliteMcpCredential as stage } from '@gugu/agent-store/interaction/credential'
import { readOwnedServer } from './interaction-consume.js'

export const stageSqliteMcpCredential = stage.bind(null, readOwnedServer)
export const describeSqliteMcpCredential = describe.bind(null, readOwnedServer)
