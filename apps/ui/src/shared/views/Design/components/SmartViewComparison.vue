<script setup lang="ts">
import delivery from '../../../../../references/delivery.dsl?raw'
import SmartViewExample from './SmartViewExample.vue'
import packing from '../../../../../references/packing.dsl?raw'
import dashboard from '../../../../../references/dashboard.dsl?raw'
import SmartStylePreview from './SmartStylePreview.vue'
import { PhSun, PhMoon } from '@phosphor-icons/vue'
import { defineComponent, getCurrentInstance, inject, provide, ref } from 'vue'
import { PROJECT_COLOR_OPTIONS } from '@/utils/projectColors'
import GuguChatCitations from '@/components/common/gugu-chat/messages/GuguChatCitations.vue'
import { renderMd } from '@/components/common/gugu-chat/messages/markdown'
import coast from '../../../../../references/coast.svg'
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
const date = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}
const projects = [
  { id:74, color:PROJECT_COLOR_OPTIONS[3].value, name:'编程数学三个月', stage:'代数与函数', progress:24, due_date:date(70), next:'复习指数与对数运算、数列与模运算' },
  { id:65, color:PROJECT_COLOR_OPTIONS[4].value, name:'咕咕 Desktop', stage:'上线验收', progress:43, due_date:date(1), next:'内测' },
  { id:79, color:PROJECT_COLOR_OPTIONS[1].value, name:'2027小样动画', stage:'开场制作', progress:34, due_date:date(46), next:'确认分镜' },
  { id: 11, color: PROJECT_COLOR_OPTIONS[2].value, name: '海岸线摄影展', stage: '展陈设计', progress: 75, due_date: date(2), next: '确认入口主视觉' },
  { id: 12, color: PROJECT_COLOR_OPTIONS[4].value, name: '城市漫游手册', stage: '内容校对', progress: 50, due_date: date(5), next: '复核沿海步道的地图标注、交通接驳点与志愿者集合地点，发给印刷组确认。' },
  { id: 13, color: PROJECT_COLOR_OPTIONS[0].value, name: '夏日明信片', stage: '印刷打样', progress: 25, due_date: date(-2), next: '核对纸张与色样' },
  { id:14, color:PROJECT_COLOR_OPTIONS[3].value, name:'开场动画', stage:'素材确认', progress:25, due_date:date(1), next:'' },
  { id:15, color:PROJECT_COLOR_OPTIONS[4].value, name:'春季摄影小样', stage:'选片', progress:50, due_date:date(45), next:'' },
  { id:16, color:PROJECT_COLOR_OPTIONS[2].value, name:'沿海口述史与影像采集计划', stage:'前期调研', progress:0, due_date:date(31), next:'整理三位受访者的口述资料和拍摄许可，核对录音时间与字幕中的地名。' },
  { id:17, color:PROJECT_COLOR_OPTIONS[0].value, name:'展览预约系统', stage:'原型设计', progress:25, due_date:date(31), next:'确认预约表单字段' },
]
const meetings = [
  { id:21, title:'展陈方案评审', date:date(1), time:'14:00', endTime:'15:00', description:'滨海展厅 · 二楼会议室。请携带打样文件与展签校对清单，现场确认灯光方案。' },
  { id:22, title:'灯光测试', date:date(2), time:'09:30', endTime:'10:30', description:'主展墙 · 带上测光表' },
  { id:23, title:'开幕导览彩排', date:date(3), time:'16:00', endTime:'17:00', description:'入口集合 · 核对导览顺序' },
]
const notes = [
  { id:31, title:'布展检查清单', body:'核对入口主视觉、展签字号和灯光色温。' },
  { id:32, title:'海岸线摄影展第二轮印刷打样与装裱交接记录', body:'保留海面暗部层次。第二版样张与原片并排比对，确认后送印。入口主视觉改为哑光纸，请在自然光与展厅灯光下分别检查高光、人物肤色和天空渐变，拍照记录两组色样的差异。' },
  { id:33, title:'志愿者交接', body:'入口备好导览手册，闭馆前清点借出的耳机。' },
]
const contacts = [
  {id:61,name:'小北',address:'滨海展厅',email:'xiaobei@example.com',notes:'现场协调 · 确认进场时间'},
  {id:62,name:'阿澄',address:'光影工作室',email:'cheng@example.com',notes:'灯光设计 · 确认色温'},
  {id:63,name:'林夏',address:'纸间印务',email:'linxia@example.com',notes:'印刷打样 · 寄送色样'},
]
const boards = ['展厅动线图','海报灵感板','导览脚本'].map((title,i)=>({id:41+i,title,updatedAt:date(-i)}))
const stickies = [
  ['入口照明','主灯向展墙偏转 15°，避开玻璃反光。入口换用柔光片，保留右侧的侧逆光。观众动线从序厅开始，请在入口和转角复测灯光，拍下现场照片作为最终布展参考。','主展墙'],
  ['海面配色','取清晨的灰蓝与沙色，海报标题留白。','标题字样'],
  ['开场白','先请观众听一段潮声，再介绍拍摄地点。','海岸录音'],
].map(([title,body,other],i)=>({id:81+i,title:title!,body:body!,other,canvasId:41+i}))
const tasks = [
  {id:51,name:'每日布展巡检与跨组进度同步提醒',enabled:true,cron:'0 9 * * *',payload:'核对今日布展进度和待办。重点确认摄影作品的到场数量、灯光调试情况、展签打样和入口导览安排。逐项标出负责人，整理需要现场协调的事项，在晨会前发送给各组。'},
  {id:52,name:'周报汇总',enabled:true,cron:'0 17 * * 5',payload:'汇总本周完成项、逾期任务和下周计划。按展厅归类现场记录，列出待确认的样张及负责人。开幕前一周增加安全通道复查与导览彩排的时间，附上每个任务的预计完成日期。'},
  {id:53,name:'闭馆检查',enabled:false,cron:'30 18 * * *',payload:'提醒值班人员断电、关窗，核对展品数量。'},
]
const skills = [
  {id:'U71',enabled:true,name:'展签校对',description_short:'核对作品名称、拍摄时间和作者署名。',description_long:'输出逐项校对清单。'},
  {id:'U72',enabled:true,name:'导览稿润色',description_short:'把策展说明改写成口语讲解。',description_long:'标出停顿和观众互动点。'},
  {id:'U73',enabled:false,name:'预算复核',description_short:'比对报价单与预算表。',description_long:'标出超支项目和差额。'},
]
const folders = ['布展资料','印刷样张','现场照片']
const files = ['branding-guide.pdf','展览标识.svg','布展检查清单.md']
const app = getCurrentInstance()!.appContext.app
app.provide(chatCalendarEventsKey, async () => meetings)
app.provide(projectAccessKey, {
  async listContacts() { return contacts },
  async get(id: number) {
    const p = projects.find(item => item.id === id)!
    return { ...p, status: 'active', client: null, startDate: null, deadline: p.due_date,
      currentStage: 's0', archived: false, version: 1,
      createdAt: date(-12), stages: [{ key: 's0', label: p.stage, todos: Array.from({length:100}, (_, i) =>
        ({ id: String(i), text: p.next, done: i < p.progress })) }] }
  },
} as unknown as ProjectAccess)
app.provide(scheduleAccessKey, { async list(id?: number) { return { tasks: id ? [] : tasks } } } as unknown as ScheduleAccess)
app.provide(skillAccessKey, { api: { list: async () => ({ skills }) } as unknown as typeof userSkillsApi, configureWithChat:false })
app.provide(pathFileAccessKey, {
  async reference(file: Parameters<typeof encodeFileReferenceId>[0], type:string) { return { type, id:encodeFileReferenceId(file),label:file.relativePath.split('/').at(-1) } },
  async entries(_: unknown, folder:string) {
    return files.slice(0,3-folders.indexOf(folder)).map((name,i)=>({kind:'file',name,size:[245760,8192,53248][i],relativePath:folder+'/'+name}))
  },
  thumbnailUrl: (file: Parameters<PathFileAccess["thumbnailUrl"]>[0]) => file.relativePath === 'coast.svg' ? coast : '/brand/bird-colored.svg',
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

const source = `@state(more: false, mode: a)
@stack {
  @hero {
    @svg(alt: "山海日落") {
      <svg viewBox="0 0 800 300">
        <defs>
          <linearGradient id="dusk" x2="0" y2="1">
            <stop stop-color="token:indigo"/>
            <stop offset=".7" stop-color="token:lavender"/>
            <stop offset="1" stop-color="#f9d5b9"/>
          </linearGradient>
          <linearGradient id="sea" x2="0" y2="1">
            <stop stop-color="#c9acc1"/>
            <stop offset="1" stop-color="#5275a4"/>
          </linearGradient>
        </defs>
        <rect width="800" height="214" fill="url(#dusk)"/>
        <circle cx="405" cy="156" r="55" fill="#ffda93"/>
        <path d="M0 178L94 134 180 168 288 105 367 171 458 114 553 163 645 119 753 171 800 146V214H0Z" fill="#9484aa"/>
        <path d="M0 209L88 167 173 201 278 151 354 203 480 158 579 195 666 156 800 204V214H0Z" fill="#56799d"/>
        <rect y="210" width="800" height="90" fill="url(#sea)"/>
        <path d="M389 216h32m-49 8h68m-58 8h42m-16 8h15" stroke="#ffe1b4" stroke-width="2" stroke-linecap="round"/>
        <path d="M198 94q8-9 16 0 8-9 16 0m305-15q6-7 12 0 6-7 12 0" stroke="#fff" opacity=".7" fill="none"/>
      </svg>
    }
    @text("咕咕 · 个人工作台", size: xl, weight: bold)
    @text("2026-12-30 · 进行中 7 个项目 · 未来 120 天内 10 项到期", variant: hint)
    @badge(label: "进行中", color: teal)
    @badge(label: "临近截止", color: amber)
  }
  @section(项目总览) {
    @grid(4) {
      @metric(label: "项目总数", value: 72, unit: "个")
      @metric(label: "进行中", value: 7, unit: "个")
      @metric(label: "120 天内到期", value: 10, unit: "项")
      @metric(label: "启用定时任务", value: 6, unit: "个")
    }
  }
  @split("60:40") {
    @primary {
      @section(label: "重点对象 · 详情卡") {
        @grid(2) {
          @project(11)
          @project(12)
          @event(21)
          @event(22)
        }
      }
    }
    @secondary {
      @section(label: "次要对象 · 紧凑列表") {
        @projects([13], density: compact)
        @notes([31], density: compact)
        @canvases([41], density: compact)
      }
    }
  }
  @section(label: "多项目进度概览") {
    @grid(2) {
      @project(14)
      @project(15)
      @project(16)
      @project(17)
    }
  }
  @section(label: "跨类型业务组合") {
    @grid(3) {
      @stack {
        @note(32)
        @sticky(81)
        @canvas(42)
      }
      @stack {
        @scheduled-task(51)
        @scheduled-task(52)
      }
      @stack {
        @client(61)
        @clients([62], density: compact)
        @skill("U71")
        @skills(["U72","U73"], density: compact)
      }
    }
  }
  @section(label: "文件与文件夹") {
    @grid(2) {
      @stack {
        @file("/personal/布展资料/展览标识.svg")
        @files(["/personal/布展资料/branding-guide.pdf","/personal/布展资料/布展检查清单.md"], density: compact)
      }
      @stack {
        @folder("/personal/印刷样张")
        @folders(["/personal/现场照片"], density: compact)
      }
    }
  }
  @section(label: "交互看板") {
    @switch(label: "视图", state: mode) {
      @option(id: a, label: "总览") {
        @grid(2) {
          @progress(label: "编程数学第0段", value: 12, max: 24, unit: "条", color: info)
          @chart(kind: bar, label: "车队积分", unit: "分", color: sky) {
            @point(label: "Mercedes", value: 43)
            @point(label: "McLaren", value: 25)
          }
        }
      }
      @option(id: b, label: "明细") {
        @slider(id: ptsW, label: "积分权重", min: 0, max: 10, value: 5)
        @metric(label: "当前权重", value: 5, unit: "分", bind: ptsW)
        @input(id: budget, label: "顾客预算元", inputType: number, value: 200)
        @input(id: minPrice, label: "最低档价元", inputType: number, value: 450)
        @metric(label: "预算占最低档比", unit: "%", bind: ratio(budget, minPrice))
        @checklist(id: reqFields, label: "头像类必填字段") {
          @item(label: "尺寸")
          @item(label: "用途")
          @item(label: "是否商用")
        }
        @metric(label: "已确认必填项", value: 0, unit: "项", bind: count(reqFields))
      }
    }
    @slider(id: lapGate, label: "最快圈门槛", min: 85, max: 90, value: 87, color: teal)
    @metric(label: "门槛内车手", value: 5, unit: "位", bind: count(gateList))
    @list(id: gateList, label: "门槛内最快圈", filter: lte(lapGate)) {
      @item(label: "Ari NORTH", detail: "Mercedes", value: 85.407)
      @item(label: "Bo SOUTH", detail: "Red Bull Racing", value: 86.142)
      @item(label: "Lin WEST", detail: "McLaren", value: 86.171)
      @item(label: "Lee EAST", detail: "Mercedes", value: 86.444)
    }
  }
  @section(图表配色) {
    @grid(2) {
      @chart(kind: line, label: "每周进度", labels: [周一,周二,周三]) {
        @series(label: "计划", values: [8,12,16], color: indigo)
        @series(label: "实际", values: [6,11,15], color: amber)
      }
      @chart(kind: bar, label: "印刷数量", labels: [首批,加印]) {
        @series(label: "手册", values: [80,40], color: teal)
        @series(label: "海报", values: [50,30], color: rose)
      }
    }
    @slider(id: pieces, label: "最少件数", min: 0, max: 6, value: 0, color: lavender)
    @chart(kind: pie, label: "交付构成", filter: gte(pieces)) {
      @point(label: "样张", value: 2, color: rose)
      @point(label: "手册", value: 6, color: teal)
      @point(label: "海报", value: 5, color: info)
      @point(label: "展签", value: 4)
    }
  }
  @section(label: "更多") {
    @button(label: "展开更多", toggle: more)
    @stack(when: "more:true") {
      @timeline(label: "到期时间轴") {
        @item(when: "2026-12-31", label: "动画剪辑交付截止", detail: "项目 14 / 日程 21")
        @item(when: "2027-01-01", label: "示例一 截止", detail: "项目 70")
        @item(when: "2027-02-14", label: "示例二 分镜脚本", detail: "项目 15 / 日程 22")
      }
    }
  }
}`
const sample = ['```gugu-ui', `@row {
  @project(11)
  @projects([12,13])
  @files(["/personal/布展资料/展览标识.svg","/personal/布展资料/branding-guide.pdf"])
  @folder("/personal/现场照片")
}`, '```'].join('\n')
const sampleHtml = renderMd(sample)
const paused = ref(true)
const previewKey = ref(0)
function togglePreview(release: () => void) {
  if (paused.value) release()
  else previewKey.value++
  paused.value = !paused.value
}
// 只暂停左侧示例的数据读取，保留真实的对象挂载、缓存与渲染路径。
const PendingPreview = defineComponent({
  setup(_, { slots }) {
    const projects = inject(projectAccessKey)!
    const files = inject(pathFileAccessKey)!
    let release: () => void
    const ready = new Promise<void>(resolve => { release = resolve })
    provide(projectAccessKey, { ...projects, async get(id) { await ready; return projects.get(id) } })
    provide(pathFileAccessKey, { ...files, async reference(...args) { await ready; return files.reference(...args) } })
    return () => slots.default?.({ release })
  },
})

const loadingPreview = ref<HTMLElement>()
const workbench = ref<HTMLElement>()
const dialog = ref<HTMLDialogElement>()
const detail = ref<string[]>([])
function inspect(event: MouseEvent) {
  const target = (event.target as Element).closest<HTMLElement>('button[data-smart-kind], .artifact-file button')
  if (!target) return
  event.preventDefault()
  event.stopPropagation()
  const { smartKind } = target.dataset
  const filename = target.closest('.artifact-file')?.querySelector('.file-open')?.getAttribute('title')
  const entry = target.closest('.entry')
  detail.value = filename ? [filename,'示例文件'] : [
    entry?.querySelector('strong,.identity')?.textContent || smartKind || '',
    entry?.querySelector('.facts,.entry-heading > span')?.textContent || '',
    entry?.querySelector('.summary')?.textContent || '',
  ]
  dialog.value?.showModal()
}
</script>
<template>
  <main class="compare">
    <header>
      <h1>智能视图 · 示例</h1>
      <button class="switch" @click="loadingPreview?.scrollIntoView()">加载预览 ↓</button>
      <button class="switch" @click="workbench?.scrollIntoView()">完整工作台 ↓</button>
      <button class="switch" @click="setTheme(resolved === 'dark' ? 'light' : 'dark')">
        <component :is="resolved === 'dark' ? PhSun : PhMoon" :size="16" />
        {{ resolved === 'dark' ? '浅色' : '深色' }}
      </button>
    </header>
    <SmartViewExample id="delivery" title="交付检查与跨行补位" :body="delivery" resizable @click.capture="inspect" />
    <SmartViewExample id="packing" title="多列排版与业务对象" :body="packing" resizable @click.capture="inspect" />
    <SmartViewExample id="dashboard" title="项目进度与筛选" :body="dashboard" resizable @click.capture="inspect" />
    <SmartStylePreview />
    <section id="loading" ref="loadingPreview">
      <div class="loading-pair" @click.capture="inspect">
        <PendingPreview :key="previewKey" v-slot="{ release }">
          <div>
            <div class="workbench">
              <h2>对象加载预览</h2>
              <button class="switch" @click="togglePreview(release)">{{ paused ? '完成加载' : '重新加载' }}</button>
            </div>
            <div class="chat-host"><GuguChatCitations :html="sampleHtml" :text="sample" :presenting="false" /></div>
          </div>
        </PendingPreview>
        <div>
          <div class="workbench"><h2>加载完成</h2></div>
          <div class="chat-host"><GuguChatCitations :html="sampleHtml" :text="sample" :presenting="false" /></div>
        </div>
      </div>
    </section>
    <div ref="workbench" class="workbench-host">
      <SmartViewExample id="review" title="完整工作台 · 10 类对象 · 26 条引用" :body="source" resizable @click.capture="inspect" />
    </div>
    <dialog ref="dialog" @click.self="dialog?.close()">
      <h2>{{ detail[0] }}</h2><p v-for="line in detail.slice(1)" :key="line">{{ line }}</p>
      <button class="switch" @click="dialog?.close()">关闭</button>
    </dialog>
  </main>
</template>
<style scoped>
.compare { height:100dvh; overflow:auto; box-sizing:border-box; background:var(--surface-soft); color:var(--content-primary); padding:clamp(12px, 2vw, 28px); }
header {display:flex; flex-wrap:wrap; align-items:center; gap:var(--space-sm); position:sticky; top:0; background:var(--surface-soft); z-index:10; padding-block:var(--space-sm)}
.compare > header, .workbench { max-width:1200px; margin-inline:auto; box-sizing:border-box }
.workbench { display:flex; align-items:center; justify-content:space-between; scroll-margin-top:72px }
button.switch { align-items:center; gap:var(--space-xs) }
header h1 {margin-right:auto}
#loading { scroll-margin-top:72px; max-width:1200px; margin:0 auto var(--space-xl) }
.loading-pair { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr)); gap:var(--space-lg) }
.loading-pair .workbench { min-height:var(--control-height-md); margin-bottom:var(--space-sm) }
:is(#delivery,#packing):not(.narrow) { max-width:850px }
.workbench-host { scroll-margin-top:90px }
h1 { font-size:var(--font-size-xl); font-weight:var(--font-weight-semibold); margin:0 }
.switch { display:flex; padding:3px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); background:var(--surface-soft) }
button { background:transparent; color:var(--content-secondary); cursor:pointer; border:0; font:inherit; font-size:var(--font-size-ui); padding:7px 12px; border-radius:var(--radius-sm) }
button.switch { padding:7px 14px }
button.switch:hover { color:var(--content-primary); background:var(--surface-soft-hover) }
.chat-host { flex:1; display:flex; min-height:120px; background:var(--gugu-chat-bg); border:1px solid var(--border-default); border-radius:var(--gugu-chat-radius); overflow:hidden }
#loading .chat-host { padding:var(--space-md) }
#loading :deep(.msg-bubble) { width:100%; min-width:0 }
dialog { margin:auto; max-width:min(92vw,440px); padding:var(--space-xl); border:1px solid var(--border-default); background:var(--surface-card-solid); color:inherit; border-radius:var(--radius-lg) }
dialog::backdrop { background:rgba(0,0,0,.32) }
dialog p { margin:var(--space-md) 0 }
h2 { font-size:var(--font-size-lg); margin-bottom:5px; flex-wrap:wrap }
@media(max-width:760px){header{gap:var(--space-xs)}h1{font-size:var(--font-size-md)}button.switch{padding:6px 9px}}
.compare {padding-block-start:0}
.compare > header {background:var(--surface-card-solid);padding-inline:var(--space-md);border-radius:0 0 var(--radius-md) var(--radius-md)}
</style>
