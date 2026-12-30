<script setup lang="ts">
import SmartViewExample from './SmartViewExample.vue'
const tasks = [['作品选片',8,8], ['展签校对',6,8], ['装裱交接',4,8]] as const
const values = [2,5,6,10,11,15,18]
const rows = tasks.map(row=>`@row(values: ${JSON.stringify(row)})`).join('\n      ')
const samples = [
  {
    title:'周报概览',
    body:`@panel(label: "海岸线摄影展", color: teal, surface: accent, border: subtle, radius: lg, padding: lg, gap: sm) {
  @text(text: "第 3 周 · 布展进度", size: sm)
  @grid(4, gap: sm) {
    @metric(label: "本周完成", value: 18, unit: "项", span: 2, size: 2xl, weight: bold, surface: card, radius: md, padding: md)
    @metric(label: "剩余", value: 6, unit: "项", align: center, surface: soft, radius: md)
    @metric(label: "完成率", value: 75, unit: "%", align: center, surface: soft, radius: md)
  }
  @progress(label: "总进度", value: 18, max: 24, unit: "项", color: teal, surface: none)
}`,
  },
  {
    title:'评审邀请',
    body:`@hero {
  @image(src: "/personal/coast.svg", alt: "海岸灯塔")
  @row {
    @badge(label: "待确认", color: amber)
    @text(text: "海岸线摄影展", size: sm)
  }
  @text(text: "展陈方案评审", size: xl, weight: bold)
  @row {
    @icon(name: calendar-blank)
    @text(text: "12 月 31 日 14:00–15:00")
  }
  @row {
    @icon(name: map-pin)
    @text(text: "滨海展厅 · 二楼会议室")
  }
  @divider
  @row {
    @avatar(label: "小北", color: teal)
    @avatar(label: "阿澄", color: indigo)
  }
  @callout(color: warning, icon: clock) {
    @text(text: "请在 13:30 前确认入口主视觉。")
  }
}`,
  },
  {
    title:'海岸采风',
    body:`@hero {
  @svg(alt: "暮色群山与归帆") {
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
  }
  @row {
    @badge(label: "外拍", color: sky)
    @text("01 月 04 日 · 16:30")
  }
  @text("追光计划 · 海岸日落", size: xl, weight: bold)
  @text("沿西侧栈道集合，拍摄日落与归航的帆船。")
}`,
  },
  {
    title:'交付统计',
    body:`@panel(surface: card, border: subtle, padding: lg) {
  @grid(3, gap: md) {
    @ring(label: "完成率", value: 75, max: 100, unit: "%", color: teal)
    @stack(span: 2) {
      @row {
        @icon(name: trend-up)
        @text(text: "近七天累计完成")
      }
      @sparkline(labels: [周一,周二,周三,周四,周五,周六,周日], values: [${values}], color: teal, unit: "项")
    }
  }
  @divider
  @collapse(label: "查看交付明细") {
    @table(columns: ["工序","已完成","总数"]) {
      ${rows}
    }
  }
}`,
  },
]
</script>

<template>
  <div class="samples">
    <SmartViewExample v-for="sample in samples" :key="sample.title" v-bind="sample" />
  </div>
</template>

<style scoped>
.samples { display:grid; max-width:1200px; margin:auto; grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr)); column-gap:var(--space-lg) }
.samples > * { width:100% }
</style>
