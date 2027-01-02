<script setup lang="ts">
import { computed, provide, ref } from 'vue'
import { BRAND_PROJECT_ID, createProjectFixture } from '@gugu/demo/projectFixtures'
import { createCalendarFixture, mindAccess } from '@gugu/demo/workspaceFixtures'
import { projectAccessKey } from '@/api/projects'
import { mindAccessKey } from '@/services/mindAccess'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import SegmentedTabs from '@/components/common/controls/SegmentedTabs.vue'
import GuguChatCitations from '@/components/common/chat/messages/GuguChatCitations.vue'
import { chatCalendarEventsKey } from '@/components/common/chat/messages/chatPresentationAccess'
import { renderMd } from '@/components/common/chat/messages/markdown'

// 只在本样板内解析示例引用，避免同页的其他组件读取演示数据。
const calendar = createCalendarFixture()
provide(chatCalendarEventsKey, async () => calendar.events)
provide(projectAccessKey, createProjectFixture().access)
provide(mindAccessKey, mindAccess)

const examples = [
  {
    key: 'dashboard', label: '看板',
    body: `@stack {
  @grid(2) {
    @metric(label: "交付总数", value: 24, unit: "件", span: 2)
    @metric(label: "已确认", value: 18, unit: "件")
    @metric(label: "待确认", value: 6, unit: "件")
  }
  @grid(2) {
    @chart(kind: bar, label: "各类交付物", unit: "件") {
      @point(label: "海报", value: 12)
      @point(label: "导览页", value: 8)
      @point(label: "邀请函", value: 4)
    }
    @section(label: "确认进度") {
      @progress(label: "海报", value: 10, max: 12, color: success)
      @progress(label: "导览页", value: 5, max: 8, color: info)
      @progress(label: "邀请函", value: 3, max: 4)
    }
  }
}`,
  },
  {
    key: 'review', label: '复测报告',
    body: `@panel("交付复测", detail: "本轮共 6 项 · 5 项通过", icon: check) {
  @table("抽检记录", detail: "按交付顺序列出", columns: [编号,项目,检查项,结论]) {
    @row("A01","海报","出血范围","通过")
    @row("A02","邀请函","纸张克重","通过")
    @row("A03","导览页","文字校对","待修改")
  }
  @grid(2) {
    @list("待处理", detail: "交付前复核") {
      @item("导览页", detail: "核对开放时间和入口编号")
    }
    @chart("检查结果", kind: pie, detail: "全部交付件") {
      @point("通过",5)
      @point("待修改",1)
    }
    @list("复核安排") {
      @item("文案校对", detail: "核对修改后的导览页")
      @item("印前检查", detail: "确认文件版本和出血范围")
    }
  }
  @collapse("复核说明", detail: "展开查看标准") {
    @section("抽检标准", icon: info) {
      @text("按印刷文件、纸张和文案逐项核对。")
    }
  }
}`,
  },
  {
    key: 'recovery', label: '布局恢复',
    body: `@panel {
  @header {
    @title("交付概览")
    @metric("设计稿", 24, unit: "份")
    @metric("已确认", 18, unit: "份")
    @metric("待确认", 6, unit: "份")
  }
  @unknownLayout {
    @section("待确认事项") {
      @item("导览页", detail: "复核文字与配色")
      @item("邀请函", detail: "核对印刷尺寸")
    }
  }
}`,
  },
  {
    key: 'diagnostic', label: '局部警告',
    body: `@table("行校验示例", detail: "第二条记录缺列。展开警告查看原因。", columns: [交付件,数量]) {
  @row("海报",8)
  @row(values: ["缺少数量"])
  @row("邀请函",12)
}`,
  },
  {
    key: 'objects', label: '卡片',
    body: `@stack {
  @grid(2) {
    @project(${BRAND_PROJECT_ID})
    @event(2)
  }
  @grid(2) {
    @section(label: "相关笔记") {
      @notes([1,2], density: compact)
    }
    @section(label: "相关项目") {
      @projects([4,8], density: compact)
    }
  }
}`,
  },
  {
    key: 'summary', label: '摘要',
    body: `@panel(surface: card, border: subtle, padding: md) {
  @row {
    @badge(label: "进行中", color: teal)
    @title("本周交付", size: lg, weight: bold)
  }
  @grid(2) {
    @ring(label: "完成率", value: 75, unit: "%", color: teal)
    @chart("近七天累计完成", kind: line, compact: true, color: teal, unit: "项") {
      @point("周一", 2)
      @point("周二", 5)
      @point("周三", 6)
      @point("周四", 10)
      @point("周五", 11)
      @point("周六", 15)
      @point("周日", 18)
    }
  }
  @divider
  @collapse(label: "查看明细") {
    @table(columns: [类别,已确认,总数]) {
      @row(values: [海报,9,12])
      @row(values: [导览页,6,8])
      @row(values: [邀请函,3,4])
    }
  }
}`,
  },
  {
    key: 'controls', label: '表单',
    body: `@grid(2) {
  @section(label: "印刷预算") {
    @slider(id: cost, label: "预计支出", min: 0, max: 5000, value: 3000)
    @input(id: budget, label: "预算上限（元）", inputType: number, value: 5000)
    @metric(label: "预算使用率", unit: "%", bind: ratio(cost, budget))
  }
  @section(label: "送印检查") {
    @checklist(id: proof, label: "确认以下项目") {
      @item(label: "核对成品尺寸")
      @item(label: "检查出血范围")
      @item(label: "确认印刷色样")
    }
    @progress(label: "已确认", max: 3, bind: count(proof))
  }
}`,
  },
]
const selected = ref(examples[0]!.key)
const showSource = ref(false)
const text = computed(() => ['```gugu-ui', examples.find(item => item.key === selected.value)!.body, '```'].join('\n'))
const html = computed(() => renderMd(text.value))
</script>

<template>
  <div class="guide-toolbar">
    <SegmentedTabs v-model="selected" :tabs="examples" size="compact" aria-label="智能视图示例" />
    <ActionButton fit size="sm" variant="secondary" :aria-pressed="showSource" @click="showSource = !showSource">
      {{ showSource ? '返回预览' : '查看源码' }}
    </ActionButton>
  </div>
  <p v-if="selected === 'recovery'">此例故意使用未知容器，演示如何按原顺序保留只读内容。编写视图时请用 @stack 或 @grid(2)。</p>
  <div v-show="!showSource" class="preview" :inert="selected === 'objects'">
    <GuguChatCitations :key="selected" :text="text" :html="html" :presenting="false" />
  </div>
  <pre v-if="showSource" class="source"><code>{{ text }}</code></pre>
</template>

<style scoped>
.guide-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
}
.preview, .source {
  padding: var(--space-lg);
  background: var(--surface-card-solid);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}
.preview :deep(.msg-bubble) { width: 100%; min-width: 0; }
.source {
  margin: 0;
  overflow: auto;
  font: var(--font-size-sm)/var(--line-height-body) var(--font-mono);
  color: var(--content-primary);
}
</style>
