import {combineAccountModels} from '@gugu/model-gateway/catalog'
import { modelNetwork, modelTransport, providerNetwork } from '@gugu/model-gateway'
import { createModelCatalog } from './model-catalog.js'
import { createByokListService, type ByokEnvelope } from '@gugu/agent/config/index'
import { createProviderCapabilityPreview } from '@gugu/core/byok/capabilities-preview'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { Pool } from 'pg'
import { resolveConfigOverridePath } from '../../adapters/config/config-override-file.js'
import { withPostgresTransaction } from '../../adapters/database/postgres-transaction.js'
import { createCredentialCreator, createCredentialDeletion, createPostgresByokListReader, createCredentialPatch, createLlmSelectionWriter } from './store.js'
import { createByokGateReader } from './policy.js'
import { createByokMediaCapabilityProbeRunner, createByokMediaCapabilityProbe } from './checks/capabilities.js'
import { createByokModelsPreviewFetcher, createCredentialModelsPreview } from './checks/models.js'
import { createByokCredentialTestProbe, createCredentialSavedTest, createCredentialTestPreview } from './checks/connection.js'
import { createConfiguredByokEnvelope } from './crypto.js'

import { createDesktopByokInference } from './desktop-inference.js'

export function createByokService(db: SqlDataRuntime['db'], pool: Pool, env: NodeJS.ProcessEnv,
  desktop?: Pick<Parameters<typeof createDesktopByokInference>[1], 'secret' | 'createTransport' | 'platform'>) {
  const enabled = createByokGateReader(resolveConfigOverridePath(env), env)
  const encrypt = (value: string, allowEmpty: boolean) => createConfiguredByokEnvelope(env).encrypt(value, allowEmpty)
  const decrypt = (row: ByokEnvelope) => createConfiguredByokEnvelope(env).decrypt({
    ciphertext: row.encrypted_value,
    nonce: row.nonce,
    encryptedDataKey: row.encrypted_data_key,
    keyVersion: row.key_version,
  })
  const test = { enabled, decrypt, probe: createByokCredentialTestProbe(env, { createTransport: local => modelTransport(modelNetwork(env), local) }) }
  return {
    modelCatalog: createModelCatalog(pool,resolveConfigOverridePath(env),env),
    credentialCreate: { create: createCredentialCreator({
      enabled, encrypt,
      transaction: work => withPostgresTransaction(pool, client =>
        work((sql, values) => client.query<Record<string, unknown>>(sql, [...values]))),
    }) },
    credentialList: { list: createByokListService({
      enabled, readOwned: createPostgresByokListReader(pool),
      verifyEnvelope: async row => { await decrypt(row) },
    }) },
    credentialDelete: { remove: createCredentialDeletion(db, enabled) },
    selectLlm: createLlmSelectionWriter(db, { enabled, decrypt }),
    desktopByokInference: desktop ? createDesktopByokInference(pool, { ...desktop, enabled, decrypt }) : undefined,
    credentialPatch: { patch: createCredentialPatch(db, { enabled, encrypt, decrypt }) },
    credentialModelsPreview: { preview: createCredentialModelsPreview(db, {
      enabled, decrypt, fetchModels: createByokModelsPreviewFetcher(env),
    }) },
    credentialTestPreview: {
      preview: createCredentialTestPreview(db, test),
      savedTest: createCredentialSavedTest(db, test),
    },
    credentialMediaProbe: { probe: createByokMediaCapabilityProbe(db, {
      enabled, decrypt, probe: createByokMediaCapabilityProbeRunner(env, config => providerNetwork(env, config.provider)),
    }) },
    providerCapabilityPreview: { preview: createProviderCapabilityPreview(enabled) },
  }
}

/** 会话菜单与工具使用相同的可用模型，不向工具传递凭据和服务地址。 */
export async function sessionCatalog(db:SqlDataRuntime['db'],pool:Pool,env:NodeJS.ProcessEnv,owner:string){
 const service=createByokService(db,pool,env)
 const host=await service.modelCatalog.list(owner,'llm')
 const enabled=await createByokGateReader(resolveConfigOverridePath(env),env)()
 const personal=enabled?await service.credentialList.list(owner):undefined
 return combineAccountModels(host,personal?.status==='ready'?personal.items.filter(item=>item.capability==='llm'):[])
}
