<script setup lang="ts">
import { serializeSmartDsl } from '@/components/common/gugu-chat/messages/smart/serializeSmartDsl'

import { computed, getCurrentInstance, ref, onMounted } from 'vue'
import { PROJECT_COLOR_OPTIONS } from '@/utils/projectColors'
import GuguChatWindow from '@/components/common/gugu-chat/window/GuguChatWindow.vue'
import type { ChatMessage } from '@/components/common/gugu-chat/chatTypes'
import { chatCalendarEventsKey } from '@/components/common/gugu-chat/messages/chatPresentationAccess'
import { projectAccessKey, type ProjectAccess } from '@/api/projects'
import { mindAccessKey, type MindAccess } from '@/services/mindAccess'
import { encodeFileReferenceId } from '@gugu/core/file-reference'
import { scheduleAccessKey, type ScheduleAccess } from '@/services/scheduleAccess'
import { pathFileAccessKey, type PathFileAccess } from '@/services/pathFileAccess'
import { skillAccessKey } from '@/services/resourceAccess'
import type { userSkillsApi } from '@/services/api'
import { useTheme } from '@/composables/core/useTheme'

const { resolved, setTheme } = useTheme(async () => {})
const raw = ref<boolean[]>([])
const copied = ref(-1)
const date = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}
const projects = [
  { id: 11, color: PROJECT_COLOR_OPTIONS[2].value, name: '海岸线摄影展', stage: '展陈设计', progress: 75, due_date: date(2), next: '确认入口主视觉' },
  { id: 12, color: PROJECT_COLOR_OPTIONS[4].value, name: '城市漫游手册', stage: '内容校对', progress: 50, due_date: date(5), next: '校对地图标注' },
  { id: 13, color: PROJECT_COLOR_OPTIONS[0].value, name: '夏日明信片', stage: '印刷打样', progress: 25, due_date: date(-2), next: '核对纸张与色样' },
]
const meetings = [
  { id:21, title:'展陈方案评审', date:date(1), time:'14:00', endTime:'15:00', description:'滨海展厅 · 二楼会议室' },
  { id:22, title:'灯光测试', date:date(2), time:'09:30', endTime:'10:30', description:'主展墙 · 带上测光表' },
  { id:23, title:'开幕导览彩排', date:date(3), time:'16:00', endTime:'17:00', description:'入口集合 · 核对导览顺序' },
]
const notes = [
  { id:31, title:'布展检查清单', body:'核对入口主视觉、展签字号和灯光色温。' },
  { id:32, title:'印刷打样记录', body:'保留海面暗部层次。第二版样张与原片并排比对，确认后送印。' },
  { id:33, title:'志愿者交接', body:'入口备好导览手册，闭馆前清点借出的耳机。' },
]
const contacts = [
  {id:61,name:'小北',address:'滨海展厅',email:'xiaobei@example.com',notes:'现场协调 · 确认进场时间'},
  {id:62,name:'阿澄',address:'光影工作室',email:'cheng@example.com',notes:'灯光设计 · 确认色温'},
  {id:63,name:'林夏',address:'纸间印务',email:'linxia@example.com',notes:'印刷打样 · 寄送色样'},
]
const boards = ['展厅动线图','海报灵感板','导览脚本'].map((title,i)=>({id:41+i,title,updatedAt:date(-i)}))
const stickies = [
  ['入口照明','主灯向展墙偏转 15°，避开玻璃反光。','主展墙'],
  ['海面配色','取清晨的灰蓝与沙色，海报标题留白。','标题字样'],
  ['开场白','先请观众听一段潮声，再介绍拍摄地点。','海岸录音'],
].map(([title,body,other],i)=>({id:81+i,title:title!,body:body!,other,canvasId:41+i}))
const tasks = [
  {id:51,name:'每日布展提醒',enabled:true,cron:'0 9 * * *',payload:'核对今日布展进度和待办。'},
  {id:52,name:'周报汇总',enabled:true,cron:'0 17 * * 5',payload:'汇总本周完成项、逾期任务和下周计划。'},
  {id:53,name:'闭馆检查',enabled:false,cron:'30 18 * * *',payload:'提醒值班人员断电、关窗，核对展品数量。'},
]
const skills = [
  {id:'U71',enabled:true,name:'展签校对',description_short:'核对作品名称、拍摄时间和作者署名。',description_long:'输出逐项校对清单。'},
  {id:'U72',enabled:true,name:'导览稿润色',description_short:'把策展说明改写成口语讲解。',description_long:'标出停顿和观众互动点。'},
  {id:'U73',enabled:false,name:'预算复核',description_short:'比对报价单与预算表。',description_long:'标出超支项目和差额。'},
]
const folders = ['布展资料','印刷样张','现场照片']
const files = ['branding-guide.pdf','展览标识.svg','预算表.xlsx']
const app = getCurrentInstance()!.appContext.app
app.provide(chatCalendarEventsKey, async () => meetings)
app.provide(projectAccessKey, {
  async listContacts() { return contacts },
  async get(id: number) {
    const p = projects.find(item => item.id === id)!
    return { ...p, status: 'active', client: null, startDate: null, deadline: p.due_date,
      currentStage: 's0', archived: false, version: 1,
      createdAt: date(-12), stages: [{ key: 's0', label: p.stage, todos: Array.from({length:4}, (_, i) =>
        ({ id: String(i), text: p.next, done: i * 25 < p.progress })) }] }
  },
} as unknown as ProjectAccess)
app.provide(scheduleAccessKey, { async list(id?: number) { return { tasks: id ? [] : tasks } } } as unknown as ScheduleAccess)
app.provide(skillAccessKey, { api: { list: async () => ({ skills }) } as unknown as typeof userSkillsApi, configureWithChat:false })
app.provide(pathFileAccessKey, {
  async reference(file: Parameters<typeof encodeFileReferenceId>[0], type:string) { return { type, id:encodeFileReferenceId(file),label:file.relativePath.split('/').at(-1) } },
  async entries(_: unknown, folder:string) {
    return files.slice(0,3-folders.indexOf(folder)).map((name,i)=>({kind:'file',name,size:[245760,8192,53248][i],relativePath:folder+'/'+name}))
  },
  thumbnailUrl: () => '/brand/bird-colored.svg',
} as unknown as PathFileAccess)
app.provide(mindAccessKey, {
  async canvasNoteLocation(id:number) { return { canvasId:stickies.find(s=>s.id===id)!.canvasId } },
  async listCanvases() { return boards },
  async listCanvasItems(canvasId:number) {
    const s = stickies.find(item=>item.canvasId===canvasId)!
    return [{id:s.id,contentMd:'# '+s.title+'\n\n'+s.body,updatedAt:date(-1)}, {id:s.id+10,contentMd:'# '+s.other}]
      .map(node=>({canvasId,nodeId:node.id,node}))
  },
  async listCanvasRelations(id:number) { return [{from:id+40,to:id+50}] },
  async getNote(id:number) {
    const n = notes.find(item=>item.id===id)!
    return {id,contentMd:'# '+n.title+'\n\n'+n.body,updatedAt:date(30-id)}
  },
} as unknown as MindAccess)

type Sample = { id: number|string; name:string; info:string }
const sample = (id: number|string,name:string,info:string):Sample=>({id,name,info})
function group(kind:string,title:string,prompt:string,labels:string[],items:Sample[]) {
  const path = kind==='file'||kind==='folder'
  const block = (item:Sample,density='detail')=>({type:'object',kind,density,[path?'path':'id']:item.id})
  const list = {type:'object-list',kind,density:'detail',[path?'paths':'ids']:items.map(item=>item.id)}
  return {kind,title,prompt,items,list,blocks:items.map(item=>block(item)),
    sections:labels.map((label,i)=>({type:'section',label,children:[block(items[i]!,i===0?'detail':'compact')]}))}
}
const groups = [
  group('project','项目','手头的三个项目，哪个最需要我跟进？',['已逾期','两天后到期','五天后到期'],
    [projects[2]!,projects[0]!,projects[1]!].map(p=>sample(p.id,p.name,p.stage+' · '+p.progress+'% · '+p.next))),
  group('event','日程','接下来三天有什么安排？',['明天','后天','第三天'],meetings.map(e=>sample(e.id,e.title,e.date+' '+e.time+' · '+e.description))),
  group('note','笔记','布展前需要看哪些笔记？',['现场核对','送印前','交接时'],notes.map(n=>sample(n.id,n.title,n.body))),
  group('canvas','画布','找出展览筹备的三个画布。',['空间','视觉','讲解'],boards.map((c,i)=>sample(c.id,c.title,stickies[i]!.title+' · '+stickies[i]!.other))),
  group('sticky','画布便签','各画布里有哪些关键细节？',['灯光','配色','声音'],stickies.map(s=>sample(s.id,s.title,s.body))),
  group('scheduled-task','定时任务','哪些提醒正在运行，哪些暂停了？',['每天','每周','已暂停'],tasks.map(t=>sample(t.id,t.name,t.payload))),
  group('client','联系人','这次布展各环节分别找谁？',['现场协调','灯光设计','印刷打样'],contacts.map(c=>sample(c.id,c.name,c.email+' · '+c.notes))),
  group('skill','技能','哪些技能可以帮我准备展览？',['检查文案','准备讲解','核算费用'],skills.map(s=>sample(s.id,s.name,s.description_short))),
  group('file','文件','整理一下评审要用的三个文件。',['品牌规范','视觉素材','费用明细'],files.map(name=>sample('/personal/布展资料/'+name,name,'个人文件 / 布展资料'))),
  group('folder','文件夹','布展材料和照片分别放在哪？',['会前资料','印刷交付','现场记录'],folders.map(name=>sample('/personal/'+name,name,'个人文件 / '+name))),
]
const review = [groups[1]!.blocks[0]!,groups[0]!.blocks[1]!,groups[2]!.blocks[0]!]
const layouts = ['单列','自适应多列','咕咕自由组合']
const grid = (children:object[],columns=2)=>({type:'grid',columns,children})
const stack = (children:object[])=>({type:'stack',children})
const scenes = [
  {kind:'review',title:'评审准备',prompt:'明天评审前，我需要看哪些资料？',layouts:[
    stack(review),stack(review),stack([review[0]!,grid(review.slice(1).map((block,i)=>({type:'section',label:i?'现场核对':'项目进度',children:[block]})))]),
  ]},
  ...groups.map(g=>({kind:g.kind,title:g.title,prompt:g.prompt,layouts:[
    stack([g.list]), stack([g.list]),
    g.kind === 'project' ? stack([
      grid([{type:'metric',label:'已逾期',value:1,unit:'个',color:'danger'},
        {type:'metric',label:'七天内到期',value:2,unit:'个'}]),
      g.blocks[0]!, {type:'object-list',kind:'project',ids:[11,12],density:'compact'},
    ]) : stack([g.sections[0]!,grid(g.sections.slice(1))]),
  ]})),
]
const comparisons = scenes.map((scene,i)=>({
  id:scene.kind,title:scene.title,prompt:scene.prompt,
  panes:layouts.map((title,side)=>{
    const text = ['```gugu-ui',serializeSmartDsl({ layout:scene.layouts[side] }),'```'].join('\n')
    return {title,side,index:i*layouts.length+side,source:()=>text,
      messages:[{id:2,role:'ai',text,time:'09:41'}] as ChatMessage[]}
  }),
}))
onMounted(()=>requestAnimationFrame(()=>document.getElementById(location.hash.slice(1) || 'top')?.scrollIntoView()))
const showingRaw = computed(() => comparisons.every(row => row.panes.every(p => raw.value[p.index])))
function toggleRaw() {
  raw.value = Array<boolean>(comparisons.length * layouts.length).fill(!showingRaw.value)
}
const dialog = ref<HTMLDialogElement>()
const detail = ref<string[]>([])
function inspect(event: MouseEvent) {
  const target = (event.target as Element).closest<HTMLElement>('button[data-smart-kind], .artifact-file button')
  if (!target) return
  event.preventDefault()
  event.stopPropagation()
  const { smartKind, smartId } = target.dataset
  const filename = target.closest('.artifact-file')?.querySelector('.file-open')?.getAttribute('title')
  for (const g of groups) {
    const item = g.items.find(o=>filename ? o.name===filename : g.kind===smartKind && String(o.id)===smartId)
    if (item) {
      detail.value = [item.name, g.title, item.info]
      dialog.value?.showModal()
      return
    }
  }
}
async function copyRaw(text: string, index: number) {
  await navigator.clipboard.writeText(text)
  copied.value = index
  setTimeout(() => { if (copied.value === index) copied.value = -1 }, 1600)
}
const noop = () => {}
const previewProps = {
  previewOnly: true, textOnly: true, windowStyle: { position: 'relative' }, ownerZ: 1,
  resizing: false, automaticModeEnabled: false, automaticModeAvailable: false, automaticModeSaving: false,
  isChatDragging: false, currentSessionWorkspaceName: null,
  currentSessionGoalActive: false, currentSessionGoalStatus: null,
  sessionId: null, interactionAnswerMode: 'inline' as const,
  presenceKind: '', presenceText: '', presenceTitle: '', isGroupSession: false,
  voicePlayingId: null, voiceBars: [], sessionSettling: false, pendingQueue: [],
  inputText: '', references: [], pendingAtt: [], attUploading: false, recording: false,
  voiceInputAvailable: false, recordSecs: 0, vw: 0,
  onToggleAutomaticMode: noop, onRemoveAtt: noop, onStartRecord: noop, onCancelRecord: noop,
  onStopRecord: noop, onFilePicked: noop, onPaste: noop, onSend: noop, onToggleVoice: noop,
  onOpenFile: noop, onDownload: noop, onActionClick: noop, onInteractionSelect: noop,
  onInteractionTextSubmit: noop, onSecretSubmit: noop, onSecretCancel: noop, onReferenceClick: noop,
  onPromptConnect: noop, onRenameSession: noop, onRaiseChat: noop,
  onDragEnter: noop, onDragOver: noop, onDragLeave: noop, onDrop: noop,
}
</script>
<template>
  <main class="compare">
    <header>
      <h1>智能视图 · 三种排版</h1>
      <button class="switch" @click="toggleRaw">{{ showingRaw ? '显示效果' : '对照原文' }}</button>
      <button class="switch" @click="setTheme(resolved === 'dark' ? 'light' : 'dark')">{{ resolved === 'dark' ? '浅色' : '深色' }}</button>
    </header>
    <p class="prompt intro">同一组示例数据，10 类对象。A 和 B 使用相同原文，B 在本页按可用宽度自动分列。C 由咕咕用分组和网格安排主次。</p>
    <nav aria-label="跳转到对比场景">
      <a v-for="row in comparisons" :key="row.id" :href="'#' + row.id">{{ row.title }}</a>
    </nav>
    <section v-for="row in comparisons" :id="row.id" :key="row.id">
      <h2>{{ row.title }}</h2>
      <p class="prompt">{{ row.prompt }}</p>
      <div class="panes">
        <article v-for="pane in row.panes" :key="pane.index" :class="['single','auto-grid','composed'][pane.side]">
          <h3><b>{{ 'ABC'[pane.side] }}</b>{{ pane.title }}
            <button class="switch" @click="raw[pane.index] = !raw[pane.index]">{{ raw[pane.index] ? '查看效果' : '查看原文' }}</button>
          </h3>
          <div v-if="raw[pane.index]" class="chat-host source">
            <div><strong>咕咕回复 · Markdown</strong>
              <button class="switch" @click="copyRaw(pane.source(), pane.index)">{{ copied === pane.index ? '已复制' : '复制原文' }}</button>
            </div>
            <pre>{{ pane.source() }}</pre>
          </div>
          <div v-else class="chat-host" @click.capture="inspect">
            <GuguChatWindow v-bind="previewProps" class="chat-window--embedded" embedded :expanded="false"
              :current-session-title="row.title!" :messages="pane.messages" :streaming="false"
              status-kind="" status-typed="" :copied-id="null" :on-copy="() => copyRaw(pane.source(), pane.index)"
              :on-close="noop" :on-enter-expanded="noop" :on-exit-expanded="noop" :on-stop-streaming="noop">
              <template #composer><span hidden /></template>
            </GuguChatWindow>
         </div>
        </article>
      </div>
    </section>
    <dialog ref="dialog" @click.self="dialog?.close()">
      <h2>{{ detail[0] }}</h2><p v-for="line in detail.slice(1)" :key="line">{{ line }}</p>
      <button class="switch" @click="dialog?.close()">关闭</button>
    </dialog>
  </main>
</template>
<style scoped>
.compare { height:100dvh; overflow:auto; box-sizing:border-box; background:var(--surface-soft); color:var(--content-primary); padding:clamp(12px, 2vw, 28px); }
header,nav,section { max-width:1320px; margin:auto }
header,nav { display:flex; gap:var(--space-md); align-items:center }
header h1 { margin-right:auto }
section { padding-block:var(--space-xl); border-top:1px solid var(--content-divider) }
.prompt,small { font-size:var(--font-size-ui); font-weight:var(--font-weight-regular); color:var(--content-secondary) }
.prompt { margin:0 0 var(--space-lg) }
.intro { margin:var(--space-sm) 0 }
.panes { display:grid; grid-template-columns:minmax(300px, 1fr) minmax(0, 2fr); align-items:start; gap:var(--space-lg) }
.single { grid-row:span 2 }
.single :deep(.objects.files) { flex-direction:column }
.single :deep(.objects.files .artifact-file) { flex:none }
.auto-grid :deep(.objects.detail:not(.files)), #review .auto-grid :deep(.chat-smart-layout) {
  display:grid;
  grid-template-columns:repeat(auto-fit,minmax(min(100%,234px),1fr));
  gap:var(--space-sm);
}
#review .auto-grid :deep(.objects.detail) { height:100% }
.auto-grid :deep(.entry), .composed :deep(.entry) { align-content:start }
.auto-grid :deep(.entry-heading),.composed :deep(.entry-heading) { overflow-wrap:anywhere }
nav { position:sticky; top:0; z-index:5; padding-block:var(--space-xs); background:var(--surface-card-solid); border-radius:var(--radius-md) }
section { scroll-margin-top:64px }

@media(max-width:910px){.panes { grid-template-columns: minmax(0,1fr) }.single { grid-row:auto } section { scroll-margin-top:112px }}
h1 { font-size:var(--font-size-xl); font-weight:var(--font-weight-semibold); margin:0 }
nav { margin-block:14px; gap:var(--space-xs); flex-wrap:wrap }
nav a { padding:5px 9px; border-radius:var(--radius-sm); color:var(--content-secondary); text-decoration:none; font-size:var(--font-size-ui) }
nav a:hover,nav a:focus-visible { background:var(--action-soft); color:var(--action-primary) }
h3 .switch { margin-left:auto; font-weight:var(--font-weight-regular) }
.chat-host.source { flex-direction:column; padding:var(--space-lg); box-sizing:border-box; gap:var(--space-sm); font-size:var(--font-size-md) }
.source > div { display:flex; align-items:center; justify-content:space-between; gap:var(--space-xs) }
.source pre { margin:0; padding:var(--space-md); border-radius:var(--radius-md); background:var(--surface-soft); overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:var(--font-size-ui)/1.65 monospace; user-select:text }
.source p { margin:0 0 var(--space-sm); user-select:text }
.switch { display:flex; padding:3px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); background:var(--surface-soft) }
button { background:transparent; color:var(--content-secondary); cursor:pointer; border:0; font:inherit; font-size:var(--font-size-ui); padding:7px 12px; border-radius:var(--radius-sm) }
button.switch { padding:7px 14px }
button.switch:hover { color:var(--content-primary); background:var(--surface-soft-hover) }
article { min-width:0; flex:1; display:flex; flex-direction:column }
h2,h3 { display:flex; align-items:center; gap:var(--space-sm); font-size:var(--font-size-lg); font-weight:var(--font-weight-semibold); margin:0 0 var(--space-md) }
b { display:grid; place-items:center; width:24px; height:24px; background:var(--action-soft); color:var(--action-primary); border-radius:var(--radius-sm); font-size:var(--font-size-sm) }
.chat-host { flex:1; display:flex; min-height:120px; background:var(--gugu-chat-bg); border:1px solid var(--border-default); border-radius:var(--gugu-chat-radius); overflow:hidden }
.chat-host :deep(.chat-header) { display:none }
.chat-host :deep(.chat-window--embedded), .chat-host :deep(.chat-main),
.chat-host :deep(.chat-message-viewport), .chat-host :deep(.chat-messages) { height:auto; flex-basis:auto }
.chat-host :deep(.chat-messages) { overflow:visible }
h3 { flex-wrap:wrap }
.source pre { max-height:480px }
dialog { margin:auto; max-width:min(92vw,440px); padding:var(--space-xl); border:1px solid var(--border-default); background:var(--surface-card-solid); color:inherit; border-radius:var(--radius-lg) }
dialog::backdrop { background:rgba(0,0,0,.32) }
dialog p { margin:var(--space-md) 0 }
h2 { font-size:var(--font-size-lg); margin-bottom:5px; flex-wrap:wrap }
@media(max-width:760px){.panes {display:block}article+article{margin-top:var(--space-xl)}header{gap:var(--space-xs)}h1{font-size:var(--font-size-lg)}button.switch{padding:6px 9px}}
</style>
