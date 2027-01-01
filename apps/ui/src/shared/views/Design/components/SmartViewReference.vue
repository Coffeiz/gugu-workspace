<script setup lang="ts">
import delivery from '../../../../../references/delivery.dsl?raw'
import SmartViewExample from './SmartViewExample.vue'
import packing from '../../../../../references/packing.dsl?raw'
import dashboard from '../../../../../references/dashboard.dsl?raw'
import typography from '../../../../../references/typography.dsl?raw'
import brief from '../../../../../references/brief.dsl?raw'
import charts from '../../../../../references/charts.dsl?raw'
import exhibition from '../../../../../references/exhibition.dsl?raw'
import { PhSun, PhMoon } from '@phosphor-icons/vue'
import { defineComponent, getCurrentInstance, inject, provide, ref, onMounted, nextTick } from 'vue'
import { PROJECT_COLOR_OPTIONS } from '@/utils/projectColors'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import source from '../../../../../references/workbench.dsl?raw'
import coast from '../../../../../references/coast.svg'
import { chatCalendarEventsKey } from '@/components/common/chat/messages/chatPresentationAccess'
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

const sample = `@title("海岸线摄影展 · 布展资料")
@grid(2) {
  @project(11)
  @projects([12,13])
  @files(["/personal/布展资料/展览标识.svg","/personal/布展资料/branding-guide.pdf"])
  @folder("/personal/现场照片")
}
@collapse("查看关联对象") {
  @grid(2) {
    @event(21)
    @note(32)
    @canvas(41)
    @sticky(81)
    @scheduled-task(51)
    @client(61)
    @skill("U71")
  }
}`
const paused = ref(true)
const previewKey = ref(0)
function togglePreview(release: () => void) {
  if (paused.value) release()
  else previewKey.value++
  paused.value = !paused.value
}
// 只暂停当前示例的数据读取，保留真实的对象挂载、缓存与渲染路径。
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

const chapters = [
  { id:'typography', label:'文字排版', title:'布展简报', body:brief },
  { id:'text-lab', label:'文字测试台', title:'文字样式测试台 · 示例数据', body:typography },
  { id:'charts', label:'图表', title:'交付分析', body:charts },
  { id:'cards', label:'卡片与插画', title:'展览周报', body:exhibition },
  { id:'loading', label:'业务对象', title:'项目资料', body:sample },
  { id:'delivery', label:'交付检查', title:'交付进度与权重', body:delivery },
  { id:'packing', label:'交互控件', title:'控件联动与视角切换', body:packing },
  { id:'dashboard', label:'项目看板', title:'项目看板 · 资源跨列与控件组合', body:dashboard },
  { id:'review', label:'完整工作台', title:'个人工作台 · 分区自适应与软分组补位', body:source },
]
const narrow = ref(false)
const viewport = ref<HTMLElement>()
const active = ref(chapters[0]!.id)
function trackChapter() {
  const root = viewport.value!
  const top = root.getBoundingClientRect().top + root.clientHeight * 0.2
  const current = Array.from(root.children).reverse().find(section => section.getBoundingClientRect().top <= top)
  active.value = current?.id ?? chapters[0]!.id
}
function jumpTo(id: string) {
  if (chapters.some(chapter => chapter.id === id)) document.getElementById(id)?.scrollIntoView()
}
async function toggleWidth() {
  const id = active.value
  const root = viewport.value!
  const top = root.getBoundingClientRect().top
  // 对比同一段内容时跟随可见卡片，避免在长工作台里重新找位置。
  const anchor = Array.from(root.querySelectorAll<HTMLElement>('.chat-smart-objects, .chat-smart-timeline, .smart-ratio, .chat-smart-chart'))
    .find(el => {
      const box = el.getBoundingClientRect()
      return box.bottom > top && box.top < top + root.clientHeight / 3
    })
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0
  narrow.value = !narrow.value
  await nextTick()
  if (!anchor) return jumpTo(id)
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  root.scrollTop += anchor.getBoundingClientRect().top - top - offset
}
onMounted(() => jumpTo(location.hash.slice(1)))
const dialog = ref<HTMLDialogElement>()
const detail = ref<string[]>([])
function inspect(event: MouseEvent) {
  if ((event.target as Element).closest('a[href="https://example.org/delivery"]')) {
    event.preventDefault()
    event.stopPropagation()
    jumpTo('delivery')
    return
  }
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
  <div class="reference">
    <header>
      <div class="toolbar">
        <h1>智能视图参考</h1>
        <ActionButton fit size="sm" variant="secondary" :aria-pressed="narrow" @click="toggleWidth">
          {{ narrow ? '还原宽度' : '窄窗' }}
        </ActionButton>
        <ActionButton fit size="sm" variant="secondary" @click="setTheme(resolved === 'dark' ? 'light' : 'dark')">
          <component :is="resolved === 'dark' ? PhSun : PhMoon" :size="16" />
          {{ resolved === 'dark' ? '浅色' : '深色' }}
        </ActionButton>
      </div>
      <nav aria-label="示例目录">
        <a v-for="chapter in chapters" :key="chapter.id" :href="'#'+chapter.id"
          :aria-current="active === chapter.id ? 'location' : undefined">{{ chapter.label }}</a>
      </nav>
    </header>
    <main ref="viewport" @scroll.passive="trackChapter" :class="{ narrow }" @click.capture="inspect">
      <section v-for="chapter in chapters" :id="chapter.id" :key="chapter.id" :aria-label="chapter.label">
        <PendingPreview v-if="chapter.id === 'loading'" :key="previewKey" v-slot="{ release }">
          <SmartViewExample :title="chapter.title" :body="chapter.body">
            <template #actions>
              <ActionButton fit size="sm" variant="secondary" @click="togglePreview(release)">{{ paused ? '完成加载' : '重新加载' }}</ActionButton>
            </template>
          </SmartViewExample>
        </PendingPreview>
        <SmartViewExample v-else :title="chapter.title" :body="chapter.body" />
      </section>
    </main>
    <dialog ref="dialog" @click.self="dialog?.close()">
      <h2>{{ detail[0] }}</h2><p v-for="line in detail.slice(1)" :key="line">{{ line }}</p>
      <ActionButton fit size="sm" variant="secondary" @click="dialog?.close()">关闭</ActionButton>
    </dialog>
  </div>
</template>
<style scoped>
.reference { height:100dvh; display:flex; flex-direction:column; background:var(--surface-soft); color:var(--content-primary) }
header { padding:var(--space-md) var(--page-content-inset) var(--space-sm); background:var(--surface-card-solid); border-bottom:1px solid var(--content-divider) }
.toolbar,nav { display:flex; align-items:center; gap:var(--space-sm); flex-wrap:wrap }
h1 { margin:0 auto 0 0; font-size:var(--font-size-lg); font-weight:var(--font-weight-semibold) }
nav { margin-top:var(--space-sm); gap:var(--space-xs) }
nav a { padding:var(--space-xs) var(--space-sm); font-size:var(--font-size-ui); color:var(--content-secondary); border-radius:var(--radius-sm); text-decoration:none }
nav a:hover,nav a[aria-current] { background:var(--surface-soft-hover); color:var(--content-primary) }
nav a[aria-current] { font-weight:var(--font-weight-semibold) }
main { scroll-padding-top:var(--space-lg); overflow:auto; min-height:0; flex:1; padding:var(--space-lg) var(--page-content-inset) }
section,.toolbar,nav { max-width:1060px; margin-inline:auto; min-width:0 }
section + section { margin-top:var(--space-xl) }
main.narrow section { max-width:360px }
dialog { margin:auto; max-width:min(92vw,440px); padding:var(--space-xl); border:1px solid var(--border-default); background:var(--surface-card-solid); color:inherit; border-radius:var(--radius-lg) }
dialog p { margin:var(--space-md) 0 }
dialog h2 { font-size:var(--font-size-lg); margin:0 }
</style>
