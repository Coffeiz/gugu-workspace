import assert from 'node:assert/strict'
import test from 'node:test'
import { repeatedSearchHint } from '../dist/tools/input-errors.js'
import { createSearchToolsTool, searchGrantedTools } from '../dist/tools/meta/tools.js'
import { rankToolSearch } from '../dist/tools/meta/search-tools.js'

const examples = [
  ['list_projects','查询项目列表','列出项目','项目清单','浏览工程','企划列表','list projects'],
  ['get_project','查看项目详情','读取项目','工程详情','查看企划','get project','项目详情'],
  ['create_project','新建项目','添加项目','建立企划','创建工程','新增项目','create project'],
  ['update_project','更新项目','修改工程','编辑企划','更新项目','更改项目','edit project'],
  ['list_contacts','列出联系人','通讯录','列出客户','浏览联系人','客户列表','list clients'],
  ['list_events','查询日历活动','活动列表','浏览会议','列出日程','日历列表','list events'],
  ['create_event','安排日程','安排会议','添加活动','新建日程','创建会议','add event'],
  ['canvas_list','列出画布','白板列表','列出画布','浏览白板','list canvas','画布列表'],
  ['canvas_search','搜索画布','查找白板','检索画布','搜索白板','find canvas','查画布'],
  ['note_search','搜索便签','查找笔记','搜索便签','检索记录本','find notes','查笔记'],
  ['note_create','新建笔记','添加笔记','新建便签','创建记录本','create note','新增笔记'],
  ['list_scheduled_tasks','独立定时任务','定时任务列表','列出任务','浏览待办','任务列表','list tasks'],
  ['list_workspaces','列出工作区','浏览工作区','工作区列表','列出工作区','list workspaces','工作区'],
  ['session_list','会话列表','列出会话','对话列表','浏览对话','list sessions','罗列会话'],
  ['session_send','发送会话消息','发送对话','会话发送','send session','发送会话','发出会话消息'],
  ['generate_image','生成图片','生图','绘图','文生图','生成照片','画图'],
  ['view_media','查看图片','看图','读图','识图','图片分析','查看照片'],
  ['image_search','图片搜索','搜图','搜索照片','查找图片','检索图像','image search'],
  ['list_mail','列出邮件','浏览邮箱','列出电邮','邮件列表','收件箱','list email'],
  ['agent_list','列出子代理','智能体列表','浏览子代理','列出智能体','list agents','子代理列表'],
] as const
const directory = examples.map(([name,description]) => ({name,schema:{description}}))
const negatives = ['查天气','天气 预报 温度 降雨','拍照','zzzz 完全不存在的工具用途','查询航班','读取血压','列出火车票','搜索星座','删除黑洞','查看彩票']
test('常见用途优先命中目标，未知对象不靠动作词补位', () => {
  for (const [name,,...queries] of examples) for (const query of queries)
    assert.equal(rankToolSearch(query,directory,5)[0]?.name,name,query)
  for (const query of negatives) assert.deepEqual(rankToolSearch(query,directory,5),[],query)
})

test('限定服务时拒绝同名伪前缀、其他服务和本机工具，目录不足不补位', async () => {
  const tools = Array.from({ length: 8 }, (_,i) => ({ name:'mcp_git_branch_'+i, mcpServer:'git', schema:{description:'列出仓库分支'} }))
  const mixed = [...tools, { name:'agent_list', schema:{description:'列出仓库分支'} }, {...tools[0]!, name:'mcp_git_bad',mcpServer:'git_lab'}, ...directory]
  const tool = createSearchToolsTool(async () => mixed)
  for (const limit of [5,10,20]) for (const server of ['Git','missing']) {
    const response = await tool.execute({query:'列出仓库分支',mcp_server:server,limit},scope,call)
    assert.equal(response.kind, 'completed')
    const value = response.value as { results: { name: string }[] }
    assert.deepEqual(value.results.map(t => t.name),
      server === 'missing' ? [] : tools.slice(0,limit).map(t=>t.name))
  }
})
const scope = {
  identity: { ownerId: 'owner-a', sessionId: 's', runId: 'r' },
  signal: new AbortController().signal, roundId: 'round', resolution: null,
  async execute(): Promise<never> { throw new Error('检索不得执行工具') },
}
const call = {id:'c',name:'search_tools',input:{}}
test('无工具命中才提示当前身份技能，不泄露正文、跨服务或未授权技能',async()=>{
  let allowed = false, reads = 0
  const skill = {id:'S11',name:'天气',description:'气温预报'}
  const tool = createSearchToolsTool(async()=>allowed?[{name:'use_skill',schema:{description:'读取技能'}}]:[],{
    async catalog(identity){assert.equal(identity.ownerId,'owner-a');reads++;return [{...skill,body:'内部内容'}]}
  })
  const lookup = async (input: Record<string, string | string[]>) => {
    const result = await tool.execute(input, scope, call)
    assert.equal(result.kind, 'completed')
    return result.value as { related_skills?: unknown, results: unknown[], next_action?: string }
  }
  const miss = await lookup({query:'天气'})
  assert.deepEqual(miss, searchGrantedTools([], {query:'天气'}))
  assert.equal('status' in miss && miss.status, 'no_match')
  assert.ok(miss.next_action)
  allowed=true
  await lookup({names:['天气']})
  await lookup({query:'天气',mcp_server:'git'})
  await lookup({query:'技能'})
  assert.equal(reads,0)
  const result = await lookup({query:'查天气'})
  assert.equal(Object.hasOwn(result, 'status'), false)
  assert.deepEqual(result.related_skills,[skill])
  assert.deepEqual(result.results,[])
  assert.match(result.next_action ?? '', /use_skill/)
  const revoked = createSearchToolsTool(async () => allowed ? [{ name:'use_skill', schema:{} }] : [], {
    async catalog() { allowed = false; return [skill] },
  })
  const denied = await revoked.execute({query:'weather'}, scope, call)
  assert.equal(denied.kind, 'completed')
  assert.deepEqual(denied.value, miss)
})
test('外部授权目录别名只参与排序，原生字段保真',()=>{
  const spec={name:'view_media',description:'查看图片',inputSchema:{enum:[false,0,'01',null]}}
  const result=searchGrantedTools([spec],{query:'analyze photo'})
  assert.deepEqual(result.results,[{name:spec.name,schema:{type:'function',function:{name:spec.name,description:spec.description,parameters:spec.inputSchema}}}])
  assert.deepEqual(searchGrantedTools([],{query:'analyze photo'}).results,[])
})

test('空查询不缓存授权，重复提示仅作用于本次运行和当前服务', () => {
  const input = {query:'weather'}
  const miss = searchGrantedTools([], input)
  const history = [{kind:'tool' as const, runId:'one', toolName:'search_tools', toolInput:input, toolResult:miss}]
  assert.notDeepEqual(repeatedSearchHint(miss, {query:' WEATHER ',limit:20}, history, 'one'), miss)
  assert.equal(repeatedSearchHint(miss, input, history, 'two'), miss)
  assert.equal(repeatedSearchHint(miss, {...input,mcp_server:'other'}, history, 'one'), miss)
  assert.equal(repeatedSearchHint(miss, {query:'mail'}, history, 'one'), miss)
  const hit = searchGrantedTools([{name:'weather',description:'天气',inputSchema:{type:'object'}}], input)
  assert.equal(hit.results.length,1)
  assert.equal(Object.hasOwn(hit,'status'),false)
  assert.equal(repeatedSearchHint(hit, input, history, 'one'), hit)
})
