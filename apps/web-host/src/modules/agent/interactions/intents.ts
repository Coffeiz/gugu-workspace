import { createPostgresTrustedIntentStore as createIntentStore } from '@gugu/agent-store/interaction/postgres/intents'
import { decryptByokCredential, encryptByokEnvelope } from '../../byok/crypto.js'

/** 密钥版本和轮换归宿主。存储端口只接触本次操作的信封。 */
export function createPostgresTrustedIntentStore(keyForVersion: (version: number) => string, currentVersion: number) {
  if (!Number.isSafeInteger(currentVersion) || currentVersion < 1) throw new TypeError('凭据密钥版本无效')
  return createIntentStore({
    seal: plaintext => encryptByokEnvelope(plaintext, keyForVersion(currentVersion), currentVersion),
    open: row => decryptByokCredential(row, keyForVersion),
  })
}
