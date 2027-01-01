import { deliveryCallKey, deliveryFile, imFailure, type DeliveryFile } from '@gugu/agent/tools/files/delivery-file'
import { imOutboundMediaLimits } from '@gugu/gateway/media/limits'
import { downloadCandidates } from '@gugu/agent/shared/library-paths'
import { preflightImPath } from '@gugu/agent/tools/files/send-file'
import { CoreError } from '@gugu/core'
import { createWorkspaceFileReads } from '../../../workspaces/files.js'
import {createHmac,randomUUID} from 'node:crypto'
import type {Pool} from 'pg'
import type { RunIdentity } from '@gugu/agent/models'
import { downloadSendFileImage } from '@gugu/agent/tools/files/send-file-image'
import type { ImSendFileStatus } from '@gugu/agent/tools/files/send-file'
import type { ImSendFilePort, ImSendFileInput } from '@gugu/agent/tools/files/send-file'
import type {ImActor} from '@gugu/core/im/access'
import { imCanUseTool, isVerifiedImOwner } from '@gugu/agent/scenes/im/index'
import type {FileReadOperations} from '../../../files/browse.js'
import type {ImAttachmentScope} from '../inbound/attachments.js'
import type {NodeImBotBinding} from '../inbound/inbox.js'
import type {GatewayPlatformSender} from '../connections.js'
import {createImRunScope} from './scope.js'
import {createImRunArtifactSender} from '../delivery/artifacts.js'

/** 已验证的 owner 可使用文件库路径；成员只能使用获准的来源。 */
export function createImFileTools(options:{pool:Pick<Pool,'query'>;secretKey:string;storageRoot:string;identity:RunIdentity;actor:ImActor;scope:ImAttachmentScope;
  messageIds:readonly string[];payload:Readonly<Record<string,unknown>>;files:Pick<FileReadOperations,'getFile'|'openContent'>;
  pathFiles?: Pick<ReturnType<typeof createWorkspaceFileReads>, 'openSandboxPath'>
  openImage?: Parameters<typeof downloadSendFileImage>[1];
  sender(binding:NodeImBotBinding):GatewayPlatformSender|null;authorizeTool(name:'send_item',signal?:AbortSignal):Promise<boolean>
}):{sendFile:ImSendFilePort}{
 const proof=createImRunScope({...options,authorize:async()=>await options.authorizeTool('send_item')})
 const canSendPath=isVerifiedImOwner(options.actor)
 const same=(i:RunIdentity)=>i.ownerId===options.identity.ownerId&&i.sessionId===options.identity.sessionId&&i.runId===options.identity.runId
 const allowed=async(name:'send_item',signal?:AbortSignal)=>{signal?.throwIfAborted();if(!imCanUseTool(options.actor,name)||!await options.authorizeTool(name,signal))return false;await proof.read();return true}
 const pathFiles = options.pathFiles ?? createWorkspaceFileReads(options.pool, options.storageRoot)
 const artifactSender=createImRunArtifactSender({...options,pathFiles,authorize:()=>options.authorizeTool('send_item')})
 const digest=(input:ImSendFileInput)=>{
  if(!same(input.identity)||!input.roundId||!input.toolCallId||[input.filePath,input.attachId,input.url].filter(value=>value!==undefined).length!==1||input.filePath!==undefined&&!canSendPath)throw new Error('IM 文件调用无效')
  const s=options.scope
  const source = input.filePath ?? input.attachId ?? input.url
  if (!source) throw new Error('文件投递来源无效')
  return createHmac('sha256',options.secretKey).update('gugu-im-send-file-v1\0').update(JSON.stringify([s.ownerId,s.botId,s.platform,s.chatType,s.chatId,s.platformUserId,deliveryCallKey(source, input),input.filePath ? null : input.attachId ? 'attachment' : 'url'])).digest('hex')
 }
 const values=(input:ImSendFileInput)=>[input.identity.ownerId,Number(input.identity.sessionId),input.identity.runId,digest(input)] as const
 async function inspect(owner: string, path: string) {
  try {
   const opened = await pathFiles.openSandboxPath(owner, path)
   try { return { identity: opened.identity, file: deliveryFile(await opened.handle.stat({ bigint: true })) } }
   finally { await opened.handle.close() }
  } catch (error) {
   if (error instanceof CoreError && error.code === 'not_found') return
   if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException)?.code ?? '')) return
   throw error
  }
 }
 async function readReceipt(input: ImSendFileInput): Promise<ImSendFileStatus | null> {
  const row = (await options.pool.query(`SELECT state FROM gugu_im_file_tool_receipts
   WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND artifact_hash=$4`, [...values(input)])).rows[0]
  if (!row) return null
  return row.state === 'sent' || row.state === 'failed' ? row.state : 'unknown'
 }
 const sendFile:ImSendFilePort={allowFilePath:canSendPath,allowRemoteImage:Boolean(options.openImage),
  async resolveSendPath(path, identity, signal) {
   if (!canSendPath || !same(identity) || !await allowed('send_item', signal)) return { error: '当前会话无权发送文件' }
   const aliases = downloadCandidates(path)
   let match: { path: string; identity: string; file: DeliveryFile } | undefined
   for (const candidate of aliases.length ? aliases : [path]) {
    signal.throwIfAborted()
    const target = await inspect(identity.ownerId, candidate)
    if (!target) continue
    if (match && match.identity !== target.identity) return { error: '两个下载目录有同名文件，请使用保存回执的 send_path 或完整文件库路径' }
    match = { path: candidate, ...target }
   }
   return match ?? (aliases.length ? { error: '未找到下载目录中的文件，请使用保存回执的 send_path 或完整文件库路径' } : { path })
  },
  async send(input, context){
   if(!same(input.identity)||!await allowed('send_item',input.signal))return 'failed'
   const filePath = input.filePath
   let file: DeliveryFile | undefined
   if (filePath) {
    if (!canSendPath) return 'failed'
    const checked = await preflightImPath(input.signal, imOutboundMediaLimits[options.scope.platform],
     async () => context?.file ?? (await inspect(input.identity.ownerId, filePath))?.file, () => readReceipt(input))
    if ('result' in checked) return checked.result
    file = checked.file
   }
   const key = values(input), attempt = randomUUID()
   const row = (await options.pool.query(`INSERT INTO gugu_im_file_tool_receipts(user_id,session_id,run_id,artifact_hash,state,attempt_id)
    VALUES($1,$2,$3,$4,'pending',$5)
    ON CONFLICT(user_id,session_id,run_id,artifact_hash) DO UPDATE SET artifact_hash=EXCLUDED.artifact_hash
    RETURNING state,attempt_id`, [...key,attempt])).rows[0]
   if(row?.state==='sent')return 'sent'
   if(row?.state==='failed')return 'failed'
   if(row?.state!=='pending'||row.attempt_id!==attempt)return 'unknown'
   let state:'sent'|'failed'|'unknown'='unknown'
   let reason = imFailure('delivery_failed')
   try{
    if(!await allowed('send_item',input.signal))state='failed'
    else{
     const image = input.url && options.openImage ? await downloadSendFileImage(input.url, options.openImage, input.signal) : undefined
     const acknowledgement = image && 'error' in image ? 'rejected' : await artifactSender(
       { identity: input.identity, deliveryId: key[3], artifact: input.filePath ? { file_path: input.filePath } : input.attachId ? { attach_id: input.attachId } : {} },
       input.signal, image, file && { revision: file.revision, fail(code) { reason = imFailure(code) } })
     const outcome=typeof acknowledgement==='string'?acknowledgement:acknowledgement.outcome
     state=outcome==='accepted'?'sent':outcome==='rejected'?'failed':'unknown'
    }
    const changed = await options.pool.query(`UPDATE gugu_im_file_tool_receipts SET state=$6
     WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND artifact_hash=$4 AND attempt_id=$5 AND state='pending'`,
     [...key,attempt,state])
    if (changed.rowCount !== 1) return 'unknown'
    return state === 'failed' && file ? reason : state
   }catch{input.signal.throwIfAborted();return 'unknown'}
  },
  async recover(input){try{if(!same(input.identity)||!await allowed('send_item'))return 'unknown';return await readReceipt(input) ?? 'unknown'}catch{return 'unknown'}},
 }
 return {sendFile}
}
