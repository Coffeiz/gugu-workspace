import { CoreError } from '@gugu/core'
import { imGatewaySql } from '@gugu/database/postgres/migrations/0013_im_gateway'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import {link,mkdir,open,readFile,rename,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createImFileTools} from '../../../../src/modules/im/gateway/agent/files.js'
import {createImSaveAttachmentTool} from '../../../../src/modules/im/gateway/agent/downloads.js'
import {personalFileRootPath} from '../../../../src/modules/workspaces/roots.js'
import {createPostgresFileReadOperations} from '../../../../src/modules/files/browse.js'
import { createImSendFileTool } from '@gugu/agent/tools/files/send-file'
import { createToolRegistry } from '@gugu/agent/tools/registry'
import {imAttachmentScopeKey} from '../../../../src/modules/im/gateway/inbound/attachments.js'
import {context,receipt,platform,temporary,owner,other,data,stored} from '../run-sender.fixtures.js'

const url=process.env.GUGU_IM_GATEWAY_TEST_DATABASE_URL
async function fixture(work:(f:{pool:import('pg').Pool;root:string;c:ReturnType<typeof context>})=>Promise<void>, channel: 'telegram' | 'qq' = 'telegram'){
 await temporary(async root=>{
  const {Pool}=await import('pg'),schema=`im_files_${randomUUID().replaceAll('-','')}`,admin=new Pool({connectionString:url}),pool=new Pool({connectionString:url,options:`-c search_path=${schema}`,max:5}),c=context(channel)
  try{
   await admin.query(`CREATE SCHEMA "${schema}"`)
   await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE agent_sessions(id integer PRIMARY KEY,user_id uuid,source text,bot_id varchar(128),chat_type text,chat_id text);
    CREATE TABLE agent_messages(id integer PRIMARY KEY,session_id integer,run_id text,role text,chat_type text,platform_user_id text,message_seq integer,im_platform_message_id text,content_json jsonb);
    CREATE TABLE gugu_im_inbound_receipts(user_id uuid,session_id integer,message_id integer,run_id text,state text,platform text,bot_id varchar(128),chat_type text,scope_hash text,event_hash text,fingerprint text,sealed_payload jsonb);
    CREATE TABLE chat_attachments(attach_id text,user_id uuid,message_id integer,state text,platform text,extra jsonb,storage_key text,name text,ext text,mime text,size bigint,kind text DEFAULT 'file');
    CREATE TABLE projects(id integer,user_id uuid,name text,color text,start_date date,created_at timestamptz,deleted_at timestamptz);
    CREATE TABLE workspace_directories(id integer,user_id uuid,directory_name text,deleted_at timestamptz);
    CREATE TABLE files(id integer,user_id uuid,display_name text,ext text,space text,workspace_directory_id integer,storage_key text,project_id integer,stage_name text,mind_map_id integer,size text,size_bytes bigint,mime_type text,created_at timestamptz,deleted_at timestamptz,img_width integer,img_height integer,version integer,storage_backend text);`)
   await pool.query(imGatewaySql.fileTools)
   await pool.query('INSERT INTO users VALUES($1)',[owner]);await pool.query("INSERT INTO agent_sessions VALUES(91,$1,'web',NULL,NULL,NULL)",[owner])
   const r=receipt(c)
   await pool.query("INSERT INTO agent_messages VALUES(11,91,$1,'user','c2c',$2,3,'31')",[c.identity.runId,c.scope.platformUserId])
   await pool.query("INSERT INTO gugu_im_inbound_receipts VALUES($1,91,11,$2,'dispatched',$7,'91','c2c',$3,$4,$5,$6)",[owner,c.identity.runId,r.scope_hash,r.event_hash,r.fingerprint,r.sealed_payload,channel])
   await pool.query("INSERT INTO chat_attachments VALUES('attachment',$1,11,'attached',$5,$2,$3,'合成报告','txt','text/plain',$4)",[owner,{im_ingress_scope:imAttachmentScopeKey(c.scope)},stored,data.length,channel])
   await pool.query("INSERT INTO files(id,user_id,display_name,ext,storage_key,size_bytes,mime_type,created_at,version,storage_backend) VALUES(1,$1,'合成文本','txt',$2,$3,'text/plain',clock_timestamp(),1,'local')",[owner,stored,data.length])
   await work({pool,root,c})
  }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.end()}
 })
}
test('QQ 私聊下一轮可保存历史附件，拒绝跨会话、不同机器人、未来和已失效的附件', {skip:!url&&'需要显式隔离PG'},async t=>fixture(async ({pool,root,c})=>{
 const current = { ...c, identity: { ...c.identity, runId: 'next-run' },
   payload: { ...c.payload, message_id: '32', platform_message_id: '32' } }
 const r = receipt(current)
 await pool.query("INSERT INTO agent_messages VALUES(12,91,$1,'user','c2c',$2,4,'32')",[current.identity.runId,c.scope.platformUserId])
 await pool.query("INSERT INTO gugu_im_inbound_receipts VALUES($1,91,12,$2,'dispatched','qq','91','c2c',$3,$4,$5,$6)",
   [owner,current.identity.runId,r.scope_hash,r.event_hash,r.fingerprint,r.sealed_payload])
 const tool = createImSaveAttachmentTool({ ...current, pool, storageRoot:root, messageIds:['12'], authorize:async()=>true })
 const registry = createToolRegistry({ authorize:async()=>true, tools:[tool] })
 const scope = { identity:current.identity, roundId:'round', signal:new AbortController().signal, resolution:null, execute:async()=>{throw Error('不能执行Shell')} }
 const save = (id:string) => registry.tools.dispatch({id,name:'save_attachment',input:{attach_id:'attachment'}},scope)
 // 仅物理保存依赖 Linux 的目录句柄锚定，其他平台仍跑真实 PostgreSQL 权限检查。
 await t.test('通过目录句柄写入文件库', { skip: process.platform !== 'linux' }, async () => {
   const saved = await save('same-chat')
   assert.ok(saved.kind==='completed' && saved.successful)
   const {name,path} = saved.value as {name:string;path:string}
   assert.equal(path,`/personal/download/${name}`)
   assert.deepEqual(await readFile(join(root,personalFileRootPath(owner),'download',name)),data)
 })
 for (const [id,change,restore] of [
   ['another-chat',"UPDATE agent_messages SET session_id=92 WHERE id=11","UPDATE agent_messages SET session_id=91 WHERE id=11"],
   ['another-bot',"UPDATE gugu_im_inbound_receipts SET bot_id='92' WHERE message_id=11","UPDATE gugu_im_inbound_receipts SET bot_id='91' WHERE message_id=11"],
   ['future',"UPDATE agent_messages SET message_seq=5 WHERE id=11","UPDATE agent_messages SET message_seq=3 WHERE id=11"],
   ['expired',"UPDATE chat_attachments SET state='draft' WHERE attach_id='attachment'","UPDATE chat_attachments SET state='attached' WHERE attach_id='attachment'"],
 ]) {
   await pool.query(change!)
   const result = await save(id!)
   assert.ok(result.kind==='completed' && !result.successful && !result.mutated,id)
   assert.equal((result.value as {code:string}).code,'attachment_unavailable')
   await pool.query(restore!)
 }
 await pool.query('UPDATE agent_messages SET session_id=92 WHERE id=11')
 let lookups = 0
 const ownerAttachment = {
  ...tool,
  async execute(input) {
   assert.deepEqual(input, { attach_id: 'attachment' })
   lookups++
   return { kind: 'completed', successful: true, mutated: true, value: { name: '跨会话附件' } } as const
  },
 } satisfies typeof tool
 for (const verifiedOwner of [true, false]) {
  const candidate = createImSaveAttachmentTool({ ...current, actor: { ...current.actor, verifiedOwner },
   pool, storageRoot:root, messageIds:['12'], authorize:async()=>true, ownerAttachment })
  const result = await candidate.execute({ attach_id:'attachment' }, scope, { id:'cross-session', name:'save_attachment', input:{} })
  assert.ok(result.kind==='completed' && result.successful===verifiedOwner)
 }
 assert.equal(lookups,1)
},'qq'))
test('实际registry→文件ports→真实PG/本地FS→真实TG multipart，同调用并发只发一次，独立调用可重发', {skip:!url&&'需要显式隔离PG'},async()=>fixture(async f=>{
 let entered!:()=>void,release!:()=>void
 const started=new Promise<void>(resolve=>{entered=resolve}),blocked=new Promise<void>(resolve=>{release=resolve})
 const p=platform('telegram',async()=>{entered();await blocked});let allowed=true
 try{
  const ports=createImFileTools({...f.c,pool:f.pool,storageRoot:f.root,messageIds:['11'],files:createPostgresFileReadOperations(f.pool, f.root),sender:()=>p.sender,authorizeTool:async()=>allowed})
  const registry=createToolRegistry({authorize:async()=>allowed,tools:[createImSendFileTool(ports.sendFile)]})
  const scope={identity:f.c.identity,roundId:'round',signal:new AbortController().signal,resolution:null,execute:async()=>{throw Error('不能执行Shell')}}
  const first=registry.tools.dispatch({id:'first',name:'send_item',input:{attach_id:'attachment'}},scope)
  assert.equal(await Promise.race([started.then(() => true), first.then(() => false)]),true,'工具未进入平台发送阶段')
  const second=await registry.tools.dispatch({id:'first',name:'send_item',input:{attach_id:'attachment'}},scope)
  assert.deepEqual(second,{kind:'unknown'},'原发送尚未确认时不得猜测成功或再次发送')
  release()
  const result=await first
  assert.equal(result.kind,'completed');if(result.kind==='completed')assert.equal(result.successful,true);assert.ok(!('artifact' in result))
  assert.equal(p.requests.length,1);assert.match(Buffer.from(p.requests[0]!.body as Uint8Array).toString(),/合成报告\.txt/u)
  assert.equal(await ports.sendFile.recover({identity:f.c.identity,roundId:'later',toolCallId:'first',attachId:'attachment'}),'unknown')
  assert.equal(await ports.sendFile.recover({identity:f.c.identity,roundId:'round',toolCallId:'first',attachId:'attachment'}),'sent')
  assert.equal(p.requests.length,1)
  const batch={id:'batch',name:'send_item',input:{items:[{attach_id:'attachment'},{attach_id:'attachment'}]}}
  const repeated=await registry.tools.dispatch(batch,scope)
  assert.ok(repeated.kind==='completed' && repeated.successful)
  assert.deepEqual((repeated.value as {results:unknown[]}).results,[{index:1,status:'sent'},{index:2,status:'duplicate',duplicate_of:1}])
  assert.deepEqual(await registry.tools.reconcile(batch,{...scope.identity,roundId:'round'}),repeated)
  assert.equal(p.requests.length,2)
  await f.pool.query('UPDATE files SET user_id=$1',[other])
  allowed=false
  assert.equal(await ports.sendFile.send({identity:f.c.identity,roundId:'r',toolCallId:'revoked',attachId:'attachment',signal:scope.signal}),'failed')
  assert.equal(p.requests.length,2)
 }finally{release();await p.close()}
}))
test('成员/群不能按文件库 ID 发送；未知平台结果保持持久unknown并且不重发', {skip:!url&&'需要显式隔离PG'},async()=>fixture(async f=>{
 const p=platform('telegram',()=>{throw Error('synthetic-private-failure')})
 try{
  const ports=createImFileTools({...f.c,pool:f.pool,storageRoot:f.root,messageIds:['11'],files:createPostgresFileReadOperations(f.pool, f.root),sender:()=>p.sender,authorizeTool:async()=>true})
  const input={identity:f.c.identity,roundId:'r',toolCallId:'one',attachId:'attachment',signal:new AbortController().signal}
  assert.equal(await ports.sendFile.send(input),'unknown')
  const count=p.requests.length
  assert.equal(await ports.sendFile.send(input),'unknown')
  assert.equal(await ports.sendFile.recover(input),'unknown');assert.equal(p.requests.length,count)
  const member=context('telegram',true)
  const limited=createImFileTools({...member,pool:f.pool,storageRoot:f.root,messageIds:['11'],files:createPostgresFileReadOperations(f.pool, f.root),sender:()=>p.sender,authorizeTool:async()=>true})
  assert.equal(limited.sendFile.allowFilePath,false)
  assert.equal(createImSendFileTool(limited.sendFile).validate({file_id:1}).success,false)
 }finally{await p.close()}
}))

test('Web IM 路径预检失败不产生占位，平台接受后丢失回执时重建端口仍防重', { skip: !url && '需要显式隔离PG' }, async () => fixture(async f => {
 const p = platform('telegram')
 try {
  const create = () => createImFileTools({ ...f.c, pool: f.pool, storageRoot: f.root, messageIds: ['11'],
   files: createPostgresFileReadOperations(f.pool, f.root), sender: () => p.sender, authorizeTool: async () => true }).sendFile
  const input = { identity: f.c.identity, roundId: 'r', toolCallId: 'one', signal: new AbortController().signal }
  const port = create()
  const absent = { ...input, filePath: '/personal/missing.txt' }
  const result = await port.send(absent)
  assert.ok(typeof result === 'object' && 'message' in result && result.message.includes('文件不存在或不可访问'))
  assert.equal((await f.pool.query('SELECT * FROM gugu_im_file_tool_receipts')).rowCount, 0)
  assert.equal(p.requests.length, 0)
  await f.pool.query(`CREATE FUNCTION lose_ack() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.state='sent' THEN RAISE EXCEPTION '模拟回执丢失'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER lose_ack BEFORE UPDATE ON gugu_im_file_tool_receipts FOR EACH ROW EXECUTE FUNCTION lose_ack()`)
  const attachment = { ...input, attachId: 'attachment' }
  assert.equal(await port.send(attachment), 'unknown')
  assert.equal(p.requests.length, 1)
  assert.equal((await f.pool.query('SELECT state FROM gugu_im_file_tool_receipts')).rows[0]?.state, 'pending')
  const restored = create()
  assert.equal(await restored.recover(attachment), 'unknown')
  assert.equal(await restored.send(attachment), 'unknown')
  assert.equal(await restored.send({ ...attachment, identity: { ...input.identity, ownerId: other } }), 'failed')
  assert.equal(p.requests.length, 1)
 } finally { await p.close() }
}))

test('Web IM 同批失败保留原因，新调用独立占位，撤权后禁止读取收据', { skip: !url && '需要显式隔离PG' }, async () => fixture(async f => {
 let allowed = true
 const port = createImFileTools({ ...f.c, pool: f.pool, storageRoot: f.root, messageIds: ['11'],
  files: createPostgresFileReadOperations(f.pool, f.root), sender: () => null, authorizeTool: async () => allowed }).sendFile
 const tool = createImSendFileTool(port)
 const scope = { identity: f.c.identity, roundId: 'r', signal: new AbortController().signal, resolution: null,
  async execute(): Promise<never> { throw Error('不执行命令') } }
 const input = { items: [{ attach_id: 'attachment' }, { attach_id: 'attachment' }] }
 const send = (id: string) => tool.execute(input, scope, { id, name: 'send_item', input })
 const first = await send('first')
 assert.ok(first.kind === 'completed' && !first.successful)
 const results = (first.value as { results: { message: string; status: string }[] }).results
 assert.deepEqual(results.map(row => row.status), ['failed', 'failed'])
 assert.ok(results[0]?.message)
 assert.equal(results[0].message, results[1]?.message)
 const next = await send('next')
 assert.ok(next.kind === 'completed' && !next.successful)
 assert.deepEqual(next.value, first.value)
 allowed = false
 const denied = await send('revoked')
 assert.ok(denied.kind === 'completed' && !denied.successful)
 assert.equal(await port.recover({ identity: f.c.identity, roundId: 'r', toolCallId: 'first', attachId: 'attachment' }), 'unknown')
 assert.equal((await f.pool.query('SELECT * FROM gugu_im_file_tool_receipts')).rowCount, 2)
}))

test('Web IM 同文件可独立重发，同调用重放、超时与回执丢失不重复提交', { skip: !url && '需要显式隔离PG' }, async () => fixture(async f => {
 const p = platform('telegram')
 try {
  const root = join(f.root, personalFileRootPath(owner), 'download')
  await mkdir(root, { recursive: true })
  const path = join(root, 'a.txt')
  await writeFile(path, '')
  await link(path, join(root, 'b.txt'))
  // 非 Linux 环境没有锚定目录端口。仅替换沙盒打开操作，保留真实句柄、数据库及发送链路。
  const pathFiles = process.platform === 'linux' ? undefined : {
   async openSandboxPath(user: string, logical: string) {
    assert.equal(user, owner)
    if (logical.startsWith('/personal/下载/')) throw new CoreError('not_found', '未找到文件')
    assert.match(logical, /^\/personal\/download\/[abc]\.txt$/)
    const fileName = logical.split('/').at(-1)!
    const handle = await open(join(root, fileName), 'r')
    const info = await handle.stat()
    return { handle, size: info.size, identity: String(info.ino), fileName, mimeType: 'text/plain' }
   },
  }
  let allowed = true
  const create = () => createImFileTools({ ...f.c, pathFiles, pool: f.pool, storageRoot: f.root, messageIds: ['11'],
   files: createPostgresFileReadOperations(f.pool, f.root), sender: () => p.sender, authorizeTool: async () => allowed }).sendFile
  const input = (id: string, name = 'a') => ({ identity: f.c.identity, roundId: 'r', toolCallId: id,
   filePath: '/personal/download/' + name + '.txt', signal: AbortSignal.timeout(5000) })
  const port = create()
  assert.equal((await port.send(input('empty')) as {error_code:string}).error_code, 'file_empty')
  assert.equal((await f.pool.query('SELECT * FROM gugu_im_file_tool_receipts')).rowCount, 0)
  await writeFile(path, '甲')
  assert.equal(await port.send(input('first')), 'sent')
  assert.equal(await create().send(input('alias', 'b')), 'sent')
  assert.equal(p.requests.length, 2)
  allowed = false
  assert.equal(await port.send(input('denied')), 'failed')
  assert.equal(await port.recover(input('first')), 'unknown')
  allowed = true
  for (const identity of [{ ...f.c.identity, ownerId: other }, { ...f.c.identity, sessionId: '92' }]) {
   assert.equal(await port.send({ ...input('invalid'), identity }), 'failed')
   assert.equal(await port.recover({ ...input('first'), identity }), 'unknown')
  }
  await writeFile(path, '乙')
  await Promise.all([port.send(input('edit')), create().send(input('edit'))])
  assert.equal(p.requests.length, 3)
  await writeFile(join(root, 'replacement'), '乙')
  await rename(join(root, 'replacement'), path)
  assert.equal(await port.send(input('replace')), 'sent')
  assert.equal(await create().recover(input('first')), 'sent')
  assert.equal(p.requests.length, 4)
  f.c.identity = { ...f.c.identity, runId: 'another-run' }
  await f.pool.query('UPDATE agent_messages SET run_id=$1', [f.c.identity.runId])
  await f.pool.query('UPDATE gugu_im_inbound_receipts SET run_id=$1', [f.c.identity.runId])
  assert.equal(await create().send(input('next')), 'sent')
  assert.equal(p.requests.length, 5)
  // 同批别名只提交一次。用户重新发起的调用独立于之前的失败。
  assert.ok(p.sender.platform === 'telegram')
  const send = p.sender.sender.file
  let attempts = 0
  p.sender.sender.file = async () => {
   attempts++
   if (attempts > 2) throw new DOMException('超时', 'TimeoutError')
   return { outcome: 'rejected', platformMessageIds: [] }
  }
  await writeFile(join(root, 'b.txt'), '明确拒绝')
  await link(join(root, 'b.txt'), join(root, 'c.txt'))
  const tool = createImSendFileTool(create())
  const batch = { items: [{ path: '下载/b.txt' }, { path: '/personal/download/c.txt' }] }
  const result = await tool.execute(batch, { ...input('batch'), resolution: null,
   async execute(): Promise<never> { throw Error('不执行命令') } }, { id: 'batch', name: 'send_item', input: batch })
  assert.ok(result.kind === 'completed')
  assert.deepEqual((result.value as {results:{error_code:string}[]}).results.map(row => row.error_code),
    ['platform_rejected', 'platform_rejected'])
  assert.equal(attempts, 1)
  assert.equal((await create().send(input('retry', 'c')) as {error_code:string}).error_code, 'platform_rejected')
  assert.equal(attempts, 2)
  await writeFile(join(root, 'b.txt'), '模拟超时')
  assert.equal(await create().send(input('timeout', 'c')), 'unknown')
  assert.equal(await create().send(input('timeout', 'c')), 'unknown')
  assert.equal(attempts, 3)
  assert.equal(await create().recover(input('retry', 'c')), 'failed')
  p.sender.sender.file = send
  await f.pool.query(`CREATE FUNCTION drop_result() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.state='sent' THEN RAISE EXCEPTION '模拟写入中断'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER drop_result BEFORE UPDATE ON gugu_im_file_tool_receipts FOR EACH ROW EXECUTE FUNCTION drop_result()`)
  await writeFile(join(root, 'c.txt'), '平台已收，回执写入失败')
  assert.equal(await create().send(input('lost', 'b')), 'unknown')
  assert.equal(await create().recover(input('lost', 'b')), 'unknown')
  assert.equal(await create().send(input('lost', 'b')), 'unknown')
  assert.equal(p.requests.length, 6)
 } finally { await p.close() }
}))
