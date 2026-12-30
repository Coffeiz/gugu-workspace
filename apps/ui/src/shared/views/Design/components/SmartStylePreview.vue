<script setup lang="ts">
import { reactive } from 'vue'
import { PhCode } from '@phosphor-icons/vue'
import GuguChatCitations from '@/components/common/gugu-chat/messages/GuguChatCitations.vue'
import { renderMd } from '@/components/common/gugu-chat/messages/markdown'
const tasks = [['作品选片',8,8], ['展签校对',6,8], ['装裱交接',4,8]] as const
const values = [2,5,6,10,11,15,18]
const fence = (body:string) => ['```gugu-ui', body, '```'].join('\n')
const samples = [
  {
    title:'周报概览', phase:'P0', note:'容器层次、字号、对齐与跨列',
    current:`panel label=海岸线摄影展
  text text="第 3 周 · 布展进度"
  grid 3
    metric label=本周完成 value=18 unit=项
    metric label=剩余 value=6 unit=项
    metric label=完成率 value=75 unit=%
  progress label=总进度 value=18 max=24 unit=项 color=teal`,
    proposal:`panel label=海岸线摄影展 color=teal surface=accent border=subtle radius=lg padding=lg gap=sm
  text text="第 3 周 · 布展进度" size=sm
  grid 4 gap=sm
    metric label=本周完成 value=18 unit=项 span=2 size=2xl weight=bold surface=card radius=md padding=md
    metric label=剩余 value=6 unit=项 align=center surface=soft radius=md
    metric label=完成率 value=75 unit=% align=center surface=soft radius=md
  progress label=总进度 value=18 max=24 unit=项 color=teal surface=none`,
  },
  {
    title:'评审邀请', phase:'P1', note:'封面、大标题、徽标、头像、图标与提醒',
    current:`panel label=海岸线摄影展
  text text="待确认 · 展陈方案评审"
  list label=会议信息
    item label=时间 detail="12 月 31 日 14:00–15:00"
    item label=地点 detail="滨海展厅 · 二楼会议室"
    item label=参加人 detail="小北、阿澄"
  text text="请在 13:30 前确认入口主视觉。"`,
    proposal:`hero surface=card border=subtle radius=lg
  image src="/personal/coast.svg" alt=海岸灯塔
  row
    badge label=待确认 color=amber
    text text=海岸线摄影展 size=sm
  text text=展陈方案评审 size=xl weight=bold
  row
    icon name=calendar-blank
    text text="12 月 31 日 14:00–15:00"
  row
    icon name=map-pin
    text text="滨海展厅 · 二楼会议室"
  divider
  row
    avatar label=小北 color=teal
    avatar label=阿澄 color=indigo
  callout color=warning icon=clock
    text text="请在 13:30 前确认入口主视觉。"`,
  },
  {
    title:'海岸采风', phase:'SVG', note:'同一张活动卡，对比文件库封面与即时绘制。点击插画可放大。',
    current:`hero surface=card border=subtle radius=lg
  image src="/personal/coast.svg" alt=灯塔与帆船
  row
    badge label=外拍 color=sky
    text 01 月 04 日 · 16:30
  text 追光计划 · 海岸日落 size=xl weight=bold
  text 沿西侧栈道集合，拍摄日落与归航的帆船。`,
    proposal:`hero surface=card border=subtle radius=lg
  svg alt=暮色群山与归帆
    <svg viewBox="0 0 800 220">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stop-color="token:indigo"/>
          <stop offset=".52" stop-color="token:rose"/>
          <stop offset="1" stop-color="#ffd198"/>
        </linearGradient>
        <linearGradient id="bay" x2="0" y2="1">
          <stop stop-color="token:lavender"/>
          <stop offset="1" stop-color="#48577c"/>
        </linearGradient>
      </defs>
      <rect width="800" height="150" fill="url(#sky)"/>
      <circle cx="482" cy="117" r="48" fill="#fff1c8"/>
      <path d="M0 60L120 89 176 85 275 115 350 123 411 147 0 162Z" fill="#73668c"/>
      <path d="M800 43L729 75 700 72 655 100 598 108 520 146 800 163Z" fill="#665b83"/>
      <rect y="144" width="800" height="76" fill="url(#bay)"/>
      <path d="M442 144h80l-23 5 39 3-103 2 65 4-52 4 72 3-68 2 30 6-55-7 31-6-56-4 65-5Z" fill="#ffdea9"/>
      <path d="M0 78L109 108 144 132 238 150 271 165 0 172ZM800 88L697 130 609 155 800 159Z" fill="#414368"/>
      <path d="M0 146L100 169 157 173 245 220H0ZM800 132L748 156 684 168 638 201 570 220H800Z" fill="#222c4c"/>
      <path d="M0 0H800V220H0Z" fill="token:card" opacity=".14"/>
      <path d="M328 182l23-42v42zm27-36 12 36h-12z" fill="#fff2d1"/>
      <path d="M324 185h48l-8 5h-33z" fill="#222c4c"/>
      <path d="M245 46q12 0 19 7 5-8 19-8m-3 22q8 0 12 5 6-6 13-5" fill="none" stroke="token:primary" stroke-width="2"/>
    </svg>
  row
    badge label=外拍 color=sky
    text 01 月 04 日 · 16:30
  text 追光计划 · 海岸日落 size=xl weight=bold
  text 沿西侧栈道集合，拍摄日落与归航的帆船。`,
  },
  {
    title:'交付统计', phase:'P1', note:'环形进度、迷你趋势图、表格与折叠',
    current:`state more=false
stack
  progress label=完成率 value=75 max=100 unit=% color=teal
  chart kind=line label=近七天累计完成 unit=项
${values.map((v,i)=>`    point label=周${'一二三四五六日'[i]} value=${v}`).join('\n')}
  button label=查看交付明细 toggle=more
  when=more:true
    list label=交付明细
${tasks.map(([name,n,total])=>`      item label=${name} detail="${n} / ${total} 项"`).join('\n')}`,
    proposal:`panel surface=card border=subtle padding=lg
  grid 3 gap=md
    ring label=完成率 value=75 max=100 unit=% color=teal
    stack span=2
      row
        icon name=trend-up
        text text=近七天累计完成
      sparkline labels=[周一,周二,周三,周四,周五,周六,周日] values=[${values}] color=teal unit=项
  divider
  collapse label=查看交付明细
    table columns=["工序","已完成","总数"]
${tasks.map(row=>`      row values=${JSON.stringify(row)}`).join('\n')}`,
  },
].map(item => ({
  ...item, html:{ current:renderMd(fence(item.current)), proposal:renderMd(fence(item.proposal)) },
}))
const opened = reactive(new Set<string>())
function toggle(key:string) {
  if (opened.has(key)) opened.delete(key)
  else opened.add(key)
}
</script>

<template>
  <div class="samples">
    <p>同一组摄影展数据，两种排版均使用应用内的智能视图渲染器。</p>
    <section v-for="(sample,i) in samples" :key="sample.title">
      <h2><span>{{ sample.phase }}</span>{{ sample.title }}<small>{{ sample.note }}</small></h2>
      <div class="pair">
        <article v-for="side in ['current','proposal'] as const" :key="side">
          <div class="bar">
            <strong>{{ sample.phase === 'SVG' ? (side === 'current' ? '引用图片' : '内嵌 SVG') : (side === 'current' ? '基础 DSL' : '增强 DSL') }}</strong>
            <button :aria-expanded="opened.has(side+i)" @click="toggle(side+i)">
              <PhCode :size="16"/>{{ opened.has(side+i) ? '收起原文' : '查看原文' }}
            </button>
          </div>
          <pre v-if="opened.has(side+i)">{{ fence(sample[side]) }}</pre>
          <div class="live">
            <GuguChatCitations :text="fence(sample[side])" :html="sample.html[side]" :presenting="false"/>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.samples {
  max-width:1200px;
  margin:var(--space-lg) auto var(--space-xl);
  font-size:var(--font-size-ui);
  line-height:1.5;
  --stroke:1px solid var(--border-subtle);
}
.samples * { box-sizing:border-box; min-width:0 }
p, small, button { color:var(--content-secondary) }
p, h2, pre { margin:0 }
h2, .bar, button { display:flex; align-items:center; gap:var(--space-sm) }
h2 { font-size:var(--font-size-lg); flex-wrap:wrap; margin:var(--space-xl) 0 var(--space-md) }
h2 span { font-size:var(--font-size-sm); padding:2px var(--space-sm); border-radius:var(--radius-sm); background:var(--surface-soft-hover) }
small { font-size:var(--font-size-sm); font-weight:normal }
.pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:var(--space-lg); align-items:start }
article { background:var(--surface-card-solid); border:var(--stroke); border-radius:var(--radius-lg); padding:var(--space-lg) }
.bar { justify-content:space-between; margin-bottom:var(--space-md) }
button { cursor:pointer; background:none; border:0; font:inherit; padding:var(--space-xs) var(--space-sm); border-radius:var(--radius-sm) }
button:hover { background:var(--surface-soft-hover); color:var(--content-primary) }
pre { padding:var(--space-md); background:var(--surface-soft); border-radius:var(--radius-md); margin-bottom:var(--space-md); font:var(--font-size-sm)/1.7 monospace; overflow:auto; user-select:text }
.live :deep(.msg-bubble) { width:100%; min-width:0 }
@media(max-width:800px) { .pair { grid-template-columns:1fr } }
@media(max-width:480px) {
  article { padding:var(--space-md) }
  h2 small { width:100% }
}
</style>
