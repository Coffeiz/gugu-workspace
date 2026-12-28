<script setup lang="ts">
import { reactive } from 'vue'

const panels = [
  ['个人设置', '个人信息', '账号安全', '通用设置'],
  ['邮箱', '收件箱', '已发送', '草稿箱'],
  ['联系人', '全部联系人', '常用联系人', '未分组'],
  ['智能体', '全部', '咕咕', 'Codex'],
]
const selected = reactive(panels.map(() => 1))
</script>

<template>
  <section class="subsection">
    <h3>侧栏导航 · <code>--sidebar-tab-height</code></h3>
    <div class="nav-examples">
      <div v-for="([title, ...items], i) in panels" :key="title">
        <strong>{{ title }}</strong>
        <button v-for="(item, n) in items" :key="item" type="button" class="mail-nav-row"
          :aria-pressed="selected[i] === n" @click="selected[i] = n">{{ item }}</button>
      </div>
    </div>
  </section>
</template>

<style scoped src="../../Mail/mail-layout.css"></style>
<style scoped>
.nav-examples { font-size: var(--font-size-sm); display: grid; gap: var(--space-md); grid-template-columns: repeat(auto-fit,minmax(140px,1fr)); }
.nav-examples > div { display: grid; gap: var(--option-gap); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: var(--space-sm); }
strong { padding: var(--space-sm); font-size: var(--font-size-xs); color: var(--content-secondary); }
</style>
